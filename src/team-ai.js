import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { join } from "node:path";

const id = z.number().int().positive().safe();
const text = z.string().trim().min(1).max(4000);
const title = z.string().trim().min(1).max(200);
const revision = z.number().int().nonnegative().safe();
const key = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const write = { request_key: key };
const edit = { ...write, expected_revision: revision };
const states = ["planned", "active", "blocked", "done", "cancelled"];
export const resourceSchema = z.object({
  repo_id: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/),
  kind: z.enum(["file", "dir"]),
  path: z.string().min(1).max(500).refine((p) => p.trim().length > 0 && !p.includes("\\") && !/[:*?\[\]{}\x00-\x1f]/.test(p)
    && p.split("/").every((s) => s && s !== "." && s !== ".."), "상대 POSIX 경로가 필요합니다."),
}).strict();
const httpLink = z.string().max(1000).refine((v) => {
  try { const u = new URL(v); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password; }
  catch { return false; }
}, "http/https 링크만 받습니다.");
const links = z.array(httpLink).max(10).default([]);
const evidence = z.array(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("document"), id }).strict(),
  z.object({ kind: z.literal("decision"), id }).strict(),
  z.object({ kind: z.literal("thread"), id }).strict(),
  z.object({ kind: z.literal("pr"), url: httpLink }).strict(),
])).max(20);
const provenance = {
  origin_channel_id: id.nullable().optional(), origin_message_id: id.nullable().optional(), origin_thread_id: id.nullable().optional(),
  evidence: evidence.optional(), blocked_reason: z.string().trim().max(2000).optional(),
};
const handoffSchema = z.object({ result: text, remaining_work: z.string().max(4000), blocked_points: z.string().max(2000),
  next_account_id: id, evidence: evidence.default([]) }).strict();
const task = { title, description: z.string().max(4000).default(""), resources: z.array(resourceSchema).min(1).max(20),
  status: z.enum(states).default("planned"), links, ...provenance };
export const projectSchemas = {
  get_project_context: z.object({}).strict(),
  get_context_document: z.object({ id }).strict(),
  get_decision: z.object({ id }).strict(),
  list_tasks: z.object({}).strict(),
  check_scope_overlap: z.object({ resources: z.array(resourceSchema).min(1).max(20), exclude_task_id: id.optional() }).strict(),
  create_task: z.object({ ...write, ...task, owner_account_id: id.optional(), source_handoff_id: id.optional() }).strict(),
  update_task: z.object({ ...edit, id, ...task, owner_account_id: id.optional() }).strict(),
  append_task_entry: z.object({ ...edit, id, kind: z.enum(["result", "handoff", "proposal"]), body: text, links,
    handoff: handoffSchema.optional(), task_status: z.enum(states).optional() }).strict(),
  propose_change: z.object({ ...write, kind: z.enum(["goal", "document", "decision"]), target_id: id.optional(),
    expected_revision: revision.optional(), title, body: text, assignee_account_id: id.nullable().optional(), ...provenance }).strict(),
  save_goal: z.object({ ...edit, body: text }).strict(),
  save_document: z.object({ ...write, id: id.optional(), expected_revision: revision.optional(), title, body: text, ...provenance }).strict(),
  list_document_versions: z.object({ id }).strict(),
  restore_document: z.object({ ...edit, id, source_revision: id, reason: z.string().trim().min(1).max(2000) }).strict(),
  resolve_proposal: z.object({ ...edit, id, status: z.enum(["approved", "rejected"]), reason: z.string().trim().min(1).max(2000).optional() }).strict(),
  list_connections: z.object({}).strict(),
  issue_connection: z.object({ ...write, label: title, document_ids: z.array(id).max(100), decision_ids: z.array(id).max(100),
    expires_at: z.string().datetime() }).strict(),
  revoke_connection: z.object({ ...edit, id }).strict(),
  list_audit: z.object({}).strict(),
};

export class ProjectError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => { throw new ProjectError(status, message); };
const sha = (value) => createHash("sha256").update(value).digest("hex");
const stable = (v) => JSON.stringify(v, (_, value) => value && !Array.isArray(value) && typeof value === "object"
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
const overlaps = (a, b) => a.repo_id === b.repo_id && (a.path === b.path
  || (a.kind === "dir" && b.path.startsWith(`${a.path}/`)) || (b.kind === "dir" && a.path.startsWith(`${b.path}/`)));
const storedTime = z.string().datetime({ offset: true });
// shortcut: sub-millisecond fractions expire at the preceding millisecond; upgrade if finer clocks are needed.
const timeValue = (value) => storedTime.safeParse(value).success ? Date.parse(value) : NaN;
const unexpired = (expiresAt, now) => timeValue(expiresAt) > timeValue(now);

export function configureProjectStorage(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_goals (
      project_id INTEGER PRIMARY KEY REFERENCES channels(id), body TEXT NOT NULL,
      revision INTEGER NOT NULL, updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id)
    );
    CREATE TABLE IF NOT EXISTS project_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES channels(id),
      title TEXT NOT NULL, body TEXT NOT NULL, revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id)
    );
    CREATE TABLE IF NOT EXISTS project_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES channels(id),
      title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('approved','superseded')),
      replaces_id INTEGER REFERENCES project_decisions(id), revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id)
    );
    CREATE TABLE IF NOT EXISTS ai_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES channels(id),
      account_id INTEGER NOT NULL REFERENCES team_accounts(id), label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
      document_ids TEXT NOT NULL, decision_ids TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT,
      revision INTEGER NOT NULL, updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id)
    );
    CREATE TABLE IF NOT EXISTS project_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES channels(id),
      owner_account_id INTEGER NOT NULL REFERENCES team_accounts(id), creator_connection_id INTEGER REFERENCES ai_connections(id),
      title TEXT NOT NULL, description TEXT NOT NULL, resources TEXT NOT NULL, status TEXT NOT NULL,
      links TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id)
    );
    CREATE TABLE IF NOT EXISTS project_task_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES channels(id),
      task_id INTEGER NOT NULL REFERENCES project_tasks(id), kind TEXT NOT NULL, body TEXT NOT NULL, links TEXT NOT NULL,
      revision INTEGER NOT NULL, updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id)
    );
    CREATE TABLE IF NOT EXISTS project_proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES channels(id),
      kind TEXT NOT NULL, target_id INTEGER, expected_revision INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      status TEXT NOT NULL, creator_connection_id INTEGER REFERENCES ai_connections(id),
      revision INTEGER NOT NULL, updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id)
    );
    CREATE TABLE IF NOT EXISTS project_requests (
      actor TEXT NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
      PRIMARY KEY(actor, request_key)
    );
    CREATE TABLE IF NOT EXISTS project_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, account_id INTEGER,
      connection_id INTEGER, action TEXT NOT NULL, target_id INTEGER, outcome TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS project_task_scope ON project_tasks(project_id, status);
    CREATE TRIGGER IF NOT EXISTS revoke_team_connections AFTER UPDATE OF is_member ON team_accounts
      WHEN NEW.is_member = 0 BEGIN
        UPDATE ai_connections SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), revision = revision + 1,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = NEW.id
          WHERE account_id = NEW.id AND revoked_at IS NULL;
        INSERT INTO project_audit(project_id,account_id,connection_id,action,outcome,created_at)
          SELECT project_id,account_id,id,'membership_revoke','ok',revoked_at FROM ai_connections
          WHERE account_id = NEW.id;
      END;
    CREATE TRIGGER IF NOT EXISTS revoke_channel_connections AFTER DELETE ON channel_members BEGIN
      UPDATE ai_connections SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), revision = revision + 1,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = OLD.account_id
        WHERE account_id = OLD.account_id AND project_id = OLD.channel_id AND revoked_at IS NULL;
      INSERT INTO project_audit(project_id,account_id,connection_id,action,outcome,created_at)
        SELECT project_id,account_id,id,'membership_revoke','ok',revoked_at FROM ai_connections
        WHERE account_id = OLD.account_id AND project_id = OLD.channel_id;
    END;
  `);
  for (const table of ["project_documents", "project_tasks", "project_proposals", "project_decisions"]) {
    const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [name, type] of Object.entries({ origin_channel_id: "INTEGER REFERENCES channels(id)",
      origin_message_id: "INTEGER REFERENCES messages(id)", origin_thread_id: "INTEGER REFERENCES messages(id)",
      evidence: "TEXT NOT NULL DEFAULT '[]'", blocked_reason: "TEXT NOT NULL DEFAULT ''" })) {
      if (!columns.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }
  for (const [table, fields] of Object.entries({
    project_tasks: { source_handoff_id: "INTEGER REFERENCES project_task_entries(id)" },
    project_task_entries: { handoff: "TEXT", creator_connection_id: "INTEGER REFERENCES ai_connections(id)" },
    project_audit: { returned_refs: "TEXT NOT NULL DEFAULT '[]'" },
    project_proposals: { assignee_account_id: "INTEGER REFERENCES team_accounts(id)", resolved_by: "INTEGER REFERENCES team_accounts(id)", resolved_at: "TEXT", resolution_reason: "TEXT NOT NULL DEFAULT ''" },
    project_decisions: { assignee_account_id: "INTEGER REFERENCES team_accounts(id)", approved_by: "INTEGER REFERENCES team_accounts(id)", approved_at: "TEXT", approval_reason: "TEXT NOT NULL DEFAULT ''",
      source_proposal_id: "INTEGER REFERENCES project_proposals(id)" },
  })) {
    const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [name, type] of Object.entries(fields)) if (!columns.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_document_versions (
      document_id INTEGER NOT NULL REFERENCES project_documents(id), project_id INTEGER NOT NULL REFERENCES channels(id),
      revision INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      origin_channel_id INTEGER, origin_message_id INTEGER, origin_thread_id INTEGER,
      evidence TEXT NOT NULL, blocked_reason TEXT NOT NULL,
      updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id),
      restored_from_revision INTEGER, change_reason TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(document_id,revision)
    );
    INSERT INTO project_audit(project_id,account_id,action,target_id,outcome,created_at)
      SELECT project_id,updated_by,'document_history_seed',id,'ok',strftime('%Y-%m-%dT%H:%M:%fZ','now')
        FROM project_documents d WHERE NOT EXISTS(SELECT 1 FROM project_document_versions v WHERE v.document_id=d.id);
    INSERT INTO project_document_versions(document_id,project_id,revision,title,body,origin_channel_id,origin_message_id,origin_thread_id,evidence,blocked_reason,updated_at,updated_by)
      SELECT id,project_id,revision,title,body,origin_channel_id,origin_message_id,origin_thread_id,evidence,blocked_reason,updated_at,updated_by
        FROM project_documents d WHERE NOT EXISTS(SELECT 1 FROM project_document_versions v WHERE v.document_id=d.id);
    CREATE TRIGGER IF NOT EXISTS immutable_document_version_update BEFORE UPDATE ON project_document_versions
      BEGIN SELECT RAISE(ABORT,'문서 이력은 바꿀 수 없습니다.'); END;
    CREATE TRIGGER IF NOT EXISTS immutable_document_version_delete BEFORE DELETE ON project_document_versions
      BEGIN SELECT RAISE(ABORT,'문서 이력은 지울 수 없습니다.'); END;
  `);
}

export function projectStoreMethods(db, clock, atomic) {
  const get = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  const all = (table, projectId) => db.prepare(`SELECT * FROM ${table} WHERE project_id = ? ORDER BY id`).all(projectId);
  const JSON_FIELDS = new Set([
    "resources", "links", "document_ids", "decision_ids",
    "evidence", "handoff", "returned_refs",
  ]);
  const decode = (row) => row && Object.fromEntries(Object.entries(row).map(([k, v]) =>
    [k, JSON_FIELDS.has(k) && typeof v === "string" ? JSON.parse(v) : v]));
  const member = (accountId, projectId) => db.prepare(`SELECT a.id,a.role FROM team_accounts a JOIN channel_members m ON a.id = m.account_id
    WHERE a.id = ? AND a.is_member = 1 AND m.channel_id = ?`).get(accountId, projectId);
  const audit = (p, action, target, outcome, refs = []) => db.prepare(`INSERT INTO project_audit
    (project_id, account_id, connection_id, action, target_id, outcome, created_at, returned_refs) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(p.projectId, p.accountId ?? null, p.connectionId ?? null, action, target ?? null, outcome, clock(), JSON.stringify(refs));
  function contextItem(kind, row) {
    if (!row) return null;
    return { ...decode(row), context_ref: { kind, project_id: row.project_id, source_id: row.id ?? row.document_id ?? row.project_id,
      revision: row.revision ?? null, updated_at: row.updated_at ?? row.created_at,
      state: kind === "decision" && row.status === "superseded" ? "superseded" : "current" } };
  }
  function returnedRefs(result, projectId) {
    const refs = new Map();
    function visit(value) {
      if (!value || typeof value !== "object") return;
      if (value.context_ref) {
        const ref = value.context_ref;
        refs.set(stable(ref), ref);
      } else if (value.permitted === false && Number.isSafeInteger(value.id)) {
        const ref = { kind: "decision_reference", project_id: projectId, source_id: value.id, revision: null, updated_at: null, state: "not_permitted" };
        refs.set(stable(ref), ref);
      }
      for (const [key, child] of Object.entries(value)) if (key !== "context_ref") visit(child);
    }
    visit(result);
    return [...refs.values()];
  }
  function authenticate(auth, projectId) {
    if (auth.bearer !== undefined) {
      const row = typeof auth.bearer === "string" && /^[a-f0-9]{64}$/.test(auth.bearer)
        ? db.prepare("SELECT * FROM ai_connections WHERE token_hash = ?").get(sha(auth.bearer)) : null;
      if (!row || row.project_id !== projectId) fail(403, "접근할 수 없습니다.");
      if (row.revoked_at || !unexpired(row.expires_at, clock()) || !member(row.account_id, projectId)) fail(403, "연결을 사용할 수 없습니다.");
      const connection = decode(row);
      return { projectId, accountId: row.account_id, connectionId: row.id, connection };
    }
    if (!member(auth.accountId, projectId)) fail(403, "접근할 수 없습니다.");
    return { projectId, accountId: auth.accountId, connectionId: null };
  }
  function visible(p, table, targetId) {
    const row = get(table, targetId);
    if (!row || row.project_id !== p.projectId) fail(404, "항목을 볼 수 없습니다.");
    if (p.connection) {
      const permitted = table === "project_documents" ? p.connection.document_ids
        : table === "project_decisions" ? p.connection.decision_ids : null;
      if (permitted && !permitted.includes(targetId)) fail(404, "항목을 볼 수 없습니다.");
    }
    return decode(row);
  }
  const human = (p) => { if (p.connection) fail(403, "사람만 바꿀 수 있습니다."); };
  const approver = (p) => {
    human(p);
    if (!["owner", "approver"].includes(member(p.accountId, p.projectId)?.role)) fail(403, "소유자 또는 승인자만 확정할 수 있습니다.");
  };
  const checkRevision = (row, expected) => {
    if ((row?.revision ?? 0) !== expected) fail(409, "다른 수정이 있습니다. 초안을 보관하고 다시 읽어 주세요.");
  };
  const ownTask = (p, row) => {
    if (p.connection && (row.owner_account_id !== p.accountId || row.creator_connection_id !== p.connectionId)) {
      fail(403, "이 연결의 작업만 바꿀 수 있습니다.");
    }
  };
  function warnings(p, resources, exclude) {
    const candidates = db.prepare("SELECT * FROM project_tasks WHERE status IN ('planned','active','blocked')").all();
    const matches = []; let hidden = false;
    for (const row of candidates) {
      if (row.id === exclude) continue;
      if (!JSON.parse(row.resources).some((b) => resources.some((a) => overlaps(a, b)))) continue;
      if (row.project_id === p.projectId) matches.push(contextItem("task", { id: row.id, project_id: row.project_id, revision: row.revision,
        updated_at: row.updated_at, title: row.title, owner_account_id: row.owner_account_id }));
      else hidden = true;
    }
    return { tasks: matches, hidden_overlap: hidden, warning_only: true };
  }
  function target(p, a) {
    if (a.kind === "goal") {
      if (a.target_id !== undefined) fail(400, "목표에는 번호를 지정하지 않습니다.");
      return db.prepare("SELECT * FROM project_goals WHERE project_id = ?").get(p.projectId);
    }
    if (a.kind === "document" && a.target_id === undefined) fail(400, "문서 번호가 필요합니다.");
    return a.target_id === undefined ? null : visible(p, a.kind === "document" ? "project_documents" : "project_decisions", a.target_id);
  }
  function provenanceFor(p, a, old = {}) {
    const value = Object.fromEntries(Object.keys(provenance).map((name) => [name,
      a[name] !== undefined ? a[name] : old[name] ?? (name === "evidence" ? [] : name === "blocked_reason" ? "" : null)]));
    if ((value.origin_message_id || value.origin_thread_id) && value.origin_channel_id === null) value.origin_channel_id = p.projectId;
    if (value.origin_channel_id !== null && (value.origin_channel_id !== p.projectId || !member(p.accountId, value.origin_channel_id))) fail(400, "출처는 현재 프로젝트 채널이어야 합니다.");
    const message = (messageId) => {
      const row = get("messages", messageId);
      if (!row || row.channel_id !== p.projectId) fail(400, "출처 메시지를 사용할 수 없습니다.");
      return row;
    };
    if (value.origin_thread_id !== null && message(value.origin_thread_id).thread_id !== null) fail(400, "출처 스레드에는 부모 메시지 번호가 필요합니다.");
    if (value.origin_message_id !== null) {
      const row = message(value.origin_message_id);
      if (value.origin_thread_id !== null && row.id !== value.origin_thread_id && row.thread_id !== value.origin_thread_id) fail(400, "메시지와 스레드가 다릅니다.");
    }
    for (const ref of value.evidence) {
      if (ref.kind === "document") visible(p, "project_documents", ref.id);
      else if (ref.kind === "decision") visible(p, "project_decisions", ref.id);
      else if (ref.kind === "thread" && message(ref.id).thread_id !== null) fail(400, "근거 스레드에는 부모 메시지 번호가 필요합니다.");
      // PR URLs are manual evidence; they grant no remote access and are never fetched.
    }
    return value;
  }
  function attachProvenance(table, rowId, value) {
    return decode(db.prepare(`UPDATE ${table} SET origin_channel_id=?,origin_message_id=?,origin_thread_id=?,evidence=?,blocked_reason=? WHERE id=? RETURNING *`)
      .get(value.origin_channel_id, value.origin_message_id, value.origin_thread_id, JSON.stringify(value.evidence), value.blocked_reason, rowId));
  }
  function saveDocument(p, a, restoredFrom = null, reason = "") {
    human(p);
    const old = a.id === undefined ? null : visible(p, "project_documents", a.id);
    if (old) checkRevision(old, a.expected_revision);
    const source = provenanceFor(p, a, old ?? {});
    const meta = [clock(), p.accountId];
    const row = old ? db.prepare("UPDATE project_documents SET title=?,body=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? RETURNING *").get(a.title, a.body, ...meta, a.id)
      : db.prepare("INSERT INTO project_documents(project_id,title,body,revision,updated_at,updated_by) VALUES(?,?,?,1,?,?) RETURNING *").get(p.projectId, a.title, a.body, ...meta);
    const result = attachProvenance("project_documents", row.id, source);
    db.prepare(`INSERT INTO project_document_versions(document_id,project_id,revision,title,body,origin_channel_id,origin_message_id,origin_thread_id,evidence,blocked_reason,updated_at,updated_by,restored_from_revision,change_reason)
      SELECT id,project_id,revision,title,body,origin_channel_id,origin_message_id,origin_thread_id,evidence,blocked_reason,updated_at,updated_by,?,? FROM project_documents WHERE id=?`)
      .run(restoredFrom, reason, row.id);
    return contextItem("document", result);
  }
  function decisionIndex(records) {
    return { byId: new Map(records.map((record) => [record.id, record])),
      successor: new Map(records.filter((record) => record.replaces_id !== null).map((record) => [record.replaces_id, record])) };
  }
  function decisionWithChain(p, row, { byId, successor } = decisionIndex(all("project_decisions", p.projectId))) {
    let first = row; const seen = new Set();
    while (first.replaces_id && !seen.has(first.id)) {
      seen.add(first.id);
      const previous = byId.get(first.replaces_id);
      if (!previous) break;
      first = previous;
    }
    const chain = []; seen.clear(); let current = first;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      const permitted = !p.connection || p.connection.decision_ids.includes(current.id);
      chain.push(permitted ? { id: current.id, status: current.status, replaces_id: current.replaces_id,
        approved_by: current.approved_by, approved_at: current.approved_at, approval_reason: current.approval_reason,
        context_ref: contextItem("decision", current).context_ref }
        : { id: current.id, permitted: false });
      current = successor.get(current.id);
    }
    return { ...contextItem("decision", row), replacement_chain: chain };
  }
  const entryItem = (row) => ({ ...contextItem("task_entry", row), structured_handoff: Boolean(row.handoff) });
  function handoffSource(p, entryId, owner) {
    const entry = visible(p, "project_task_entries", entryId);
    if (entry.kind !== "handoff" || !entry.handoff || entry.handoff.next_account_id !== owner || owner !== p.accountId) fail(403, "지정된 다음 담당자가 자기 후속 작업만 만들 수 있습니다.");
    if (!member(owner, p.projectId)) fail(403, "다음 담당자가 현재 프로젝트 소속이 아닙니다.");
    return entry;
  }
  function perform(p, action, a) {
    const time = clock();
    const meta = [time, p.accountId];
    switch (action) {
      case "get_project_context": {
        const documents = all("project_documents", p.projectId).filter((r) => !p.connection || p.connection.document_ids.includes(r.id));
        const decisionRecords = all("project_decisions", p.projectId);
        const indexedDecisions = decisionIndex(decisionRecords);
        const decisions = decisionRecords.filter((r) => !p.connection || p.connection.decision_ids.includes(r.id));
        return { project_id: p.projectId, project: db.prepare("SELECT id,name FROM channels WHERE id=?").get(p.projectId),
          access: { account_id: p.accountId, connection_id: p.connectionId, expires_at: p.connection?.expires_at ?? null,
            document_ids: p.connection?.document_ids ?? documents.map((r) => r.id), decision_ids: p.connection?.decision_ids ?? decisions.map((r) => r.id),
            shared: ["goal", "tasks", "task_entries"], writes: p.connection ? ["own_connection_tasks", "own_task_entries", "change_proposals"] : ["human_project_content", "tasks", "change_proposals", "own_connections"],
            excluded: ["chat_body", "private_drafts", "global_board", "unpermitted_documents", "unpermitted_decisions"] },
          goal: contextItem("goal", db.prepare("SELECT * FROM project_goals WHERE project_id = ?").get(p.projectId)),
          documents: documents.map((r) => contextItem("document", r)), decisions: decisions.map((r) => decisionWithChain(p, r, indexedDecisions)), tasks: all("project_tasks", p.projectId).map((r) => contextItem("task", r)),
          ...(!p.connection ? { role: member(p.accountId, p.projectId).role, proposals: all("project_proposals", p.projectId).map((r) => contextItem("proposal", r)),
            connection_guide: { node_path: process.versions.electron ? process.env.LINKER_MCP_NODE || null : process.execPath,
              platform: process.platform, runtime_file: process.versions.electron ? process.env.LINKER_RUNTIME_FILE || null : null,
              adapter_path: fileURLToPath(new URL("./team-mcp.js", import.meta.url)),
              codex_config_example: join(homedir(), ".codex", "config.toml"),
              claude_config_example: fileURLToPath(new URL("../.mcp.json", import.meta.url)),
              token_directory_example: join(homedir(), ".config", "linker"),
              token_file_example: join(homedir(), ".config", "linker", `project-${p.projectId}.token`) },
            members: db.prepare(`SELECT a.id, a.username, a.role FROM team_accounts a JOIN channel_members m ON a.id=m.account_id
              WHERE a.is_member=1 AND m.channel_id=?`).all(p.projectId) } : {}) };
      }
      case "get_context_document": return contextItem("document", visible(p, "project_documents", a.id));
      case "get_decision": return decisionWithChain(p, visible(p, "project_decisions", a.id));
      case "list_document_versions": {
        human(p); visible(p, "project_documents", a.id);
        return { versions: db.prepare("SELECT * FROM project_document_versions WHERE document_id=? AND project_id=? ORDER BY revision DESC").all(a.id, p.projectId).map((r) => contextItem("document_version", r)) };
      }
      case "restore_document": {
        human(p); const current = visible(p, "project_documents", a.id); checkRevision(current, a.expected_revision);
        const version = decode(db.prepare("SELECT * FROM project_document_versions WHERE document_id=? AND project_id=? AND revision=?").get(a.id, p.projectId, a.source_revision));
        if (!version) fail(404, "없는 문서 버전입니다.");
        return saveDocument(p, { ...version, id: a.id, expected_revision: a.expected_revision }, a.source_revision, a.reason);
      }
      case "list_tasks": {
        return { tasks: all("project_tasks", p.projectId).map((r) => ({ ...contextItem("task", r),
          entries: db.prepare("SELECT * FROM project_task_entries WHERE task_id = ? ORDER BY id").all(r.id).map(entryItem) })) };
      }
      case "check_scope_overlap":
        if (a.exclude_task_id !== undefined) visible(p, "project_tasks", a.exclude_task_id);
        return warnings(p, a.resources, a.exclude_task_id);
      case "create_task": {
        const owner = a.owner_account_id ?? p.accountId;
        if (p.connection && owner !== p.accountId) fail(403, "담당 계정을 바꿀 수 없습니다.");
        if (!member(owner, p.projectId)) fail(400, "담당 계정을 사용할 수 없습니다.");
        if (a.source_handoff_id !== undefined) handoffSource(p, a.source_handoff_id, owner);
        const source = provenanceFor(p, a);
        const row = db.prepare(`INSERT INTO project_tasks(project_id,owner_account_id,creator_connection_id,title,description,resources,status,links,revision,updated_at,updated_by)
          VALUES(?,?,?,?,?,?,?,?,1,?,?) RETURNING *`).get(p.projectId, owner, p.connectionId, a.title, a.description, JSON.stringify(a.resources), a.status, JSON.stringify(a.links), ...meta);
        if (a.source_handoff_id !== undefined) db.prepare("UPDATE project_tasks SET source_handoff_id=? WHERE id=?").run(a.source_handoff_id, row.id);
        return { task: contextItem("task", attachProvenance("project_tasks", row.id, source)), overlaps: warnings(p, a.resources, row.id) };
      }
      case "update_task": {
        const row = visible(p, "project_tasks", a.id); ownTask(p, row); checkRevision(row, a.expected_revision);
        const owner = a.owner_account_id ?? row.owner_account_id;
        if (p.connection && owner !== p.accountId) fail(403, "담당 계정을 바꿀 수 없습니다.");
        if (!member(owner, p.projectId)) fail(400, "담당 계정을 사용할 수 없습니다.");
        const source = provenanceFor(p, a, row);
        const updated = db.prepare(`UPDATE project_tasks SET owner_account_id=?,title=?,description=?,resources=?,status=?,links=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? RETURNING *`)
          .get(owner, a.title, a.description, JSON.stringify(a.resources), a.status, JSON.stringify(a.links), ...meta, a.id);
        return { task: contextItem("task", attachProvenance("project_tasks", updated.id, source)), overlaps: warnings(p, a.resources, a.id) };
      }
      case "append_task_entry": {
        const row = visible(p, "project_tasks", a.id); ownTask(p, row); checkRevision(row, a.expected_revision);
        if ((a.handoff || a.task_status) && a.kind !== "handoff") fail(400, "구조화 인계와 상태 변경은 인계 기록에서만 받습니다.");
        if (a.handoff) {
          if (!member(a.handoff.next_account_id, p.projectId)) fail(400, "다음 담당자는 현재 프로젝트 소속이어야 합니다.");
          provenanceFor(p, { evidence: a.handoff.evidence });
        }
        const entry = db.prepare(`INSERT INTO project_task_entries(project_id,task_id,kind,body,links,revision,updated_at,updated_by,handoff,creator_connection_id)
          VALUES(?,?,?,?,?,1,?,?,?,?) RETURNING *`).get(p.projectId, a.id, a.kind, a.body, JSON.stringify(a.links), ...meta, a.handoff ? JSON.stringify(a.handoff) : null, p.connectionId);
        db.prepare("UPDATE project_tasks SET status=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=?").run(a.task_status ?? row.status, ...meta, a.id);
        return { entry: entryItem(entry), task_revision: row.revision + 1 };
      }
      case "save_goal": {
        human(p); const old = db.prepare("SELECT * FROM project_goals WHERE project_id=?").get(p.projectId);
        checkRevision(old, a.expected_revision);
        return contextItem("goal", db.prepare(`INSERT INTO project_goals VALUES(?,?,1,?,?) ON CONFLICT(project_id) DO UPDATE SET body=excluded.body,
          revision=project_goals.revision+1,updated_at=excluded.updated_at,updated_by=excluded.updated_by RETURNING *`).get(p.projectId, a.body, ...meta));
      }
      case "save_document": return saveDocument(p, a);
      case "propose_change": {
        const row = target(p, a); checkRevision(row, a.expected_revision ?? 0);
        if (a.kind === "decision" && row && row.status !== "approved") fail(409, "현재 결정만 교체할 수 있습니다.");
        const source = provenanceFor(p, a, row ?? {});
        const proposal = db.prepare(`INSERT INTO project_proposals(project_id,kind,target_id,expected_revision,title,body,status,creator_connection_id,revision,updated_at,updated_by,assignee_account_id)
          VALUES(?,?,?,?,?,?,'pending',?,1,?,?,?) RETURNING *`).get(p.projectId, a.kind, a.target_id ?? null, row?.revision ?? 0, a.title, a.body, p.connectionId, ...meta, a.assignee_account_id === undefined ? row?.assignee_account_id ?? null : a.assignee_account_id);
        return contextItem("proposal", attachProvenance("project_proposals", proposal.id, source));
      }
      case "resolve_proposal": {
        approver(p); const row = visible(p, "project_proposals", a.id); checkRevision(row, a.expected_revision);
        // Older successful requests may replay without a reason; new resolutions require it.
        if (!a.reason) fail(400, "확정 이유를 입력해 주세요.");
        if (row.status !== "pending") fail(409, "대기 중인 제안이 아닙니다.");
        if (a.status === "approved") {
          const old = target(p, { ...row, target_id: row.target_id ?? undefined }); checkRevision(old, row.expected_revision);
          if (row.kind === "goal") {
            perform(p, "save_goal", { body: row.body, expected_revision: row.expected_revision });
          } else if (row.kind === "document") {
            saveDocument(p, { ...row, id: row.target_id, expected_revision: row.expected_revision });
          } else {
            if (row.assignee_account_id !== null && !member(row.assignee_account_id, p.projectId)) fail(409, "제안의 담당자가 더 이상 프로젝트에 속하지 않습니다.");
            if (old) {
              if (old.status !== "approved") fail(409, "현재 결정만 교체할 수 있습니다.");
              db.prepare("UPDATE project_decisions SET status='superseded',revision=revision+1,updated_at=?,updated_by=? WHERE id=?").run(...meta, old.id);
            }
            const source = provenanceFor(p, row);
            const decision = db.prepare(`INSERT INTO project_decisions(project_id,title,body,status,replaces_id,revision,updated_at,updated_by,approved_by,approved_at,approval_reason,source_proposal_id,assignee_account_id)
              VALUES(?,?,?,'approved',?,1,?,?,?,?,?,?,?) RETURNING *`).get(p.projectId, row.title, row.body, old?.id ?? null, ...meta, p.accountId, time, a.reason, row.id, row.assignee_account_id);
            attachProvenance("project_decisions", decision.id, source);
          }
        }
        return contextItem("proposal", db.prepare("UPDATE project_proposals SET status=?,revision=revision+1,updated_at=?,updated_by=?,resolved_by=?,resolved_at=?,resolution_reason=? WHERE id=? RETURNING *")
          .get(a.status, ...meta, p.accountId, time, a.reason, a.id));
      }
      case "list_connections": {
        human(p); return { connections: all("ai_connections", p.projectId).filter((r) => r.account_id === p.accountId)
          .map(({ token_hash, ...r }) => contextItem("connection", r)) };
      }
      case "issue_connection": {
        human(p);
        const expiry = timeValue(a.expires_at), now = timeValue(time);
        if (!(expiry > now && expiry <= now + 30 * 86400000)) fail(400, "만료는 지금부터 30일 이내여야 합니다.");
        for (const n of a.document_ids) visible(p, "project_documents", n);
        for (const n of a.decision_ids) visible(p, "project_decisions", n);
        const token = randomBytes(32).toString("hex");
        const row = db.prepare(`INSERT INTO ai_connections(project_id,account_id,label,token_hash,document_ids,decision_ids,expires_at,revision,updated_at,updated_by)
          VALUES(?,?,?,?,?,?,?,1,?,?) RETURNING id,revision,expires_at`).get(p.projectId, p.accountId, a.label, sha(token), JSON.stringify(a.document_ids), JSON.stringify(a.decision_ids), new Date(expiry).toISOString(), ...meta);
        return { ...row, token };
      }
      case "revoke_connection": {
        human(p); const row = visible(p, "ai_connections", a.id);
        if (row.account_id !== p.accountId) fail(404, "항목을 볼 수 없습니다.");
        checkRevision(row, a.expected_revision);
        return db.prepare(`UPDATE ai_connections SET revoked_at=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? RETURNING id,revision,revoked_at`).get(time, ...meta, a.id);
      }
      case "list_audit": human(p); return { audit: db.prepare("SELECT * FROM project_audit WHERE project_id=? ORDER BY id DESC LIMIT 100").all(p.projectId).map((r) => contextItem("audit", r)) };
      default: fail(404, "없는 동작입니다.");
    }
  }
  return {
    verifyProjectBearer(bearer, projectId) {
      try { authenticate({ bearer }, projectId); }
      catch (error) {
        if (error instanceof ProjectError) this.recordProjectDenial({ bearer }, projectId, error.status);
        throw error;
      }
    },
    recordProjectDenial(auth, projectId, status) {
      let p = { projectId };
      if (typeof auth.bearer === "string" && /^[a-f0-9]{64}$/.test(auth.bearer)) {
        const row = db.prepare("SELECT id,account_id,project_id FROM ai_connections WHERE token_hash=?").get(sha(auth.bearer));
        if (row?.project_id === projectId) p = { ...p, accountId: row.account_id, connectionId: row.id };
      } else if (member(auth.accountId ?? null, projectId)) p.accountId = auth.accountId;
      atomic(() => audit(p, "http_reject", undefined, `denied:${status}`));
    },
    projectRequest(auth, projectId, action, input = {}) {
      let p = { projectId }; let a;
      try {
        return atomic(() => {
          // Authentication and scope checks run again after an HTTP body has arrived.
          p = authenticate(auth, projectId);
          const parsed = projectSchemas[action]?.safeParse(input);
          if (!parsed?.success) fail(400, "입력 형식이 맞지 않습니다.");
          a = parsed.data;
          // Check current object authority BEFORE replaying a saved response.
          if (["get_context_document", "save_document", "restore_document", "list_document_versions"].includes(action) && a.id !== undefined) {
            visible(p, "project_documents", a.id);
          }
          if (action === "get_decision") {
            visible(p, "project_decisions", a.id);
          }
          if (["update_task", "append_task_entry"].includes(action)) ownTask(p, visible(p, "project_tasks", a.id));
          if (action === "create_task" && a.source_handoff_id !== undefined) {
            handoffSource(p, a.source_handoff_id, a.owner_account_id ?? p.accountId);
          }
          if (action === "propose_change") {
            target(p, a);
            if (a.assignee_account_id !== undefined) {
              human(p);
              if (a.kind !== "decision" || (a.assignee_account_id !== null && !member(a.assignee_account_id, p.projectId))) fail(400, "현재 프로젝트에 속한 담당자를 선택하세요.");
            }
          }
          if (["save_goal", "save_document", "restore_document", "list_document_versions", "resolve_proposal", "issue_connection", "revoke_connection", "list_connections", "list_audit"].includes(action)) human(p);
          if (action === "resolve_proposal") approver(p);
          const actor = p.connectionId ? `ai:${p.connectionId}` : `human:${p.accountId}`;
          const fingerprint = sha(stable({ projectId, action, a }));
          if (a.request_key) {
            const previous = db.prepare("SELECT * FROM project_requests WHERE actor=? AND request_key=?").get(actor, a.request_key);
            if (previous) {
              if (previous.fingerprint !== fingerprint) fail(409, "다른 요청에 쓴 키입니다.");
              if (action === "issue_connection") {
                const receipt = JSON.parse(previous.result);
                const connection = visible(p, "ai_connections", receipt.id);
                if (connection.account_id !== p.accountId || connection.revoked_at || !unexpired(connection.expires_at, clock())) {
                  fail(403, "연결을 사용할 수 없습니다.");
                }
                for (const id of connection.document_ids) visible(p, "project_documents", id);
                for (const id of connection.decision_ids) visible(p, "project_decisions", id);
              }
              const result = JSON.parse(previous.result);
              audit(p, action, a.id, "replay", returnedRefs(result, p.projectId));
              return result;
            }
          }
          const result = perform(p, action, a);
          authenticate(auth, projectId);
          if (a.request_key) {
            // A connection secret is shown once; retries return only its receipt.
            const saved = action === "issue_connection" ? { id: result.id, revision: result.revision, expires_at: result.expires_at, token: null } : result;
            db.prepare("INSERT INTO project_requests VALUES(?,?,?,?)").run(actor, a.request_key, fingerprint, JSON.stringify(saved));
          }
          audit(p, action, a.id ?? result.id ?? result.task?.id, "ok", returnedRefs(result, p.projectId));
          return result;
        });
      } catch (error) {
        // The failed write is rolled back; denial metadata survives separately.
        if (error instanceof ProjectError) {
          if (p.accountId === undefined && typeof auth.bearer === "string" && /^[a-f0-9]{64}$/.test(auth.bearer)) {
            const row = db.prepare("SELECT id,account_id,project_id FROM ai_connections WHERE token_hash=?").get(sha(auth.bearer));
            if (row?.project_id === projectId) p = { ...p, accountId: row.account_id, connectionId: row.id };
          }
          atomic(() => audit(p, action, undefined, `denied:${error.status}`));
        }
        throw error;
      }
    },
  };
}
