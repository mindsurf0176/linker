import { DatabaseSync } from "node:sqlite";
import { MAX_PROPOSALS_PER_DAY, STATUSES } from "./limits.js";
import { configureTeamStorage, teamStoreMethods } from "./team-store.js";
import { configureProjectStorage, projectStoreMethods } from "./team-ai.js";

export class LimitError extends Error {}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'web'
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('human','ai')),
  text TEXT NOT NULL,
  decision_id INTEGER,
  created_at TEXT NOT NULL
);
`;

const utcDay = (iso) => iso.slice(0, 10);

function transaction(db, operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function openStore(dbPath = process.env.BOARD_DB || "./board.db", clock = () => new Date().toISOString(), { mode = "legacy" } = {}) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 3000");
    transaction(db, () => {
      db.exec(SCHEMA);
      configureTeamStorage(db, mode);
      if (mode === "team") configureProjectStorage(db);
    });
    db.exec("PRAGMA journal_mode = WAL");
  } catch (error) {
    db.close();
    throw error;
  }

  const messageFields = mode === "team"
    ? "id, author, kind, text, decision_id, created_at, account_id, channel_id, thread_id"
    : "id, author, kind, text, decision_id, created_at";
  const q = {
    insertDecision: db.prepare(
      "INSERT INTO decisions (title, decision, reason, owner, status, created_by, created_at, source) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)"
    ),
    countToday: db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE created_by = ? AND source = 'mcp' AND substr(created_at, 1, 10) = ?"),
    getDecision: db.prepare("SELECT * FROM decisions WHERE id = ?"),
    listAll: db.prepare("SELECT * FROM decisions ORDER BY id DESC LIMIT ?"),
    listByStatus: db.prepare("SELECT * FROM decisions WHERE status = ? ORDER BY id DESC LIMIT ?"),
    listByOwner: db.prepare("SELECT * FROM decisions WHERE owner = ? ORDER BY id DESC LIMIT ?"),
    listByStatusOwner: db.prepare("SELECT * FROM decisions WHERE status = ? AND owner = ? ORDER BY id DESC LIMIT ?"),
    search: db.prepare(
      `SELECT * FROM decisions
       WHERE instr(lower(title), lower(?)) > 0 OR instr(lower(decision), lower(?)) > 0 OR instr(lower(reason), lower(?)) > 0
       ORDER BY (instr(lower(title), lower(?)) > 0) DESC, id DESC LIMIT ?`
    ),
    setStatus: db.prepare("UPDATE decisions SET status = ? WHERE id = ? AND status = 'pending'"),
    insertMessage: db.prepare("INSERT INTO messages (author, kind, text, decision_id, created_at) VALUES (?, ?, ?, ?, ?)"),
    messagesAfter: db.prepare(`SELECT ${messageFields} FROM messages WHERE id > ? ORDER BY id ASC LIMIT ?`),
    messagesLatest: db.prepare(`SELECT * FROM (SELECT ${messageFields} FROM messages ORDER BY id DESC LIMIT ?) ORDER BY id ASC`),
    fingerprint: db.prepare("SELECT id, status FROM decisions ORDER BY id"),
  };
  const plain = (row) => (row ? { ...row } : null);

  function resolveDecision(id, status) {
    if (!STATUSES.includes(status) || status === "pending") throw new Error(`잘못된 상태: ${status}`);
    const { changes } = q.setStatus.run(status, id);
    return changes ? plain(q.getDecision.get(id)) : null;
  }

  return {
    ...(mode === "team" ? teamStoreMethods(db, clock, (operation) => transaction(db, operation)) : {}),
    ...(mode === "team" ? projectStoreMethods(db, clock, (operation) => transaction(db, operation)) : {}),
    proposeDecision({ title, decision, reason = "", owner = "" }, { createdBy, source }) {
      if (source === "mcp") {
        const { n } = q.countToday.get(createdBy, utcDay(clock()));
        if (n >= MAX_PROPOSALS_PER_DAY) {
          throw new LimitError(`하루 제안 한도(${MAX_PROPOSALS_PER_DAY}건)를 넘었다.`);
        }
      }
      const { lastInsertRowid } = q.insertDecision.run(title, decision, reason, owner, createdBy, clock(), source);
      return plain(q.getDecision.get(Number(lastInsertRowid)));
    },
    getDecision: (id) => plain(q.getDecision.get(id)),
    listDecisions({ status, owner, limit = 20 } = {}) {
      if (status && owner) return q.listByStatusOwner.all(status, owner, limit).map(plain);
      if (status) return q.listByStatus.all(status, limit).map(plain);
      if (owner) return q.listByOwner.all(owner, limit).map(plain);
      return q.listAll.all(limit).map(plain);
    },
    searchDecisions: (query, limit = 10) => q.search.all(query, query, query, query, limit).map(plain),
    resolveDecision,
    resolveTeamDecision(id, status, accountId, lang = "ko") {
      return transaction(db, () => {
        const member = this.findChannelMember(accountId, 1);
        if (!member || !["owner", "approver"].includes(member.role)) return undefined;
        const updated = resolveDecision(id, status);
        if (updated) {
          const text = lang === "en"
            ? `${status === "approved" ? "Approved" : "Rejected"} decision #${id}.`
            : `결정 #${id}을(를) ${status === "approved" ? "승인" : "반려"}했다.`;
          db.prepare("INSERT INTO messages (author, kind, text, decision_id, created_at, account_id) VALUES (?, 'human', ?, ?, ?, ?)")
            .run(member.username, text, id, clock(), member.id);
        }
        return updated;
      });
    },
    postMessage({ author, kind, text, decisionId = null }) {
      const { lastInsertRowid } = q.insertMessage.run(author, kind, text, decisionId, clock());
      return { id: Number(lastInsertRowid), author, kind, text, decision_id: decisionId };
    },
    readMessages({ limit = 50, afterId } = {}) {
      return (afterId === undefined ? q.messagesLatest.all(limit) : q.messagesAfter.all(afterId, limit)).map(plain);
    },
    boardFingerprint: () => JSON.stringify(q.fingerprint.all().map((r) => [r.id, r.status])),
    close: () => db.close(),
  };
}
