import { z } from "zod";
import { ProjectError } from "./team-ai.js";
import { createHash, randomBytes } from "node:crypto";

// Deliberately outside the scrypt hash format. Password login can never match it.
const PERSONAL_OWNER = "desktop-personal-v1";
const TEAM_DB_ID = 0x4c4e4b54;
const LOCAL_DB_ID = 0x4c4e4b4c;
const MESSAGE_FIELDS = "id, author, kind, text, decision_id, created_at, account_id, channel_id, thread_id";

// Call within the store's schema transaction so the marker and migration commit together.
export function configureTeamStorage(db, mode) {
  const { application_id: databaseId } = db.prepare("PRAGMA application_id").get();
  if (mode === "team") {
    if (databaseId !== TEAM_DB_ID && databaseId !== 0) throw new Error("팀 채팅에는 팀 DB가 필요합니다.");
    if (databaseId === 0) db.exec(`
      CREATE TABLE team_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        is_member INTEGER NOT NULL CHECK (is_member IN (0, 1))
      );
      ALTER TABLE messages ADD COLUMN account_id INTEGER REFERENCES team_accounts(id);
      ALTER TABLE messages ADD COLUMN request_key TEXT;
      CREATE UNIQUE INDEX team_message_request ON messages (account_id, request_key);
      PRAGMA application_id = ${TEAM_DB_ID};
    `);
    if (!db.prepare("PRAGMA table_info(messages)").all().some((column) => column.name === "channel_id")) {
      db.exec(`
        CREATE TABLE channels (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
        INSERT INTO channels (id, name) VALUES (1, 'general');
        CREATE TABLE channel_members (
          channel_id INTEGER NOT NULL REFERENCES channels(id),
          account_id INTEGER NOT NULL REFERENCES team_accounts(id),
          PRIMARY KEY (channel_id, account_id)
        );
        INSERT INTO channel_members SELECT 1, id FROM team_accounts WHERE is_member = 1;
        ALTER TABLE messages ADD COLUMN channel_id INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE messages ADD COLUMN thread_id INTEGER REFERENCES messages(id);
        CREATE INDEX team_message_scope ON messages (channel_id, thread_id, id);
      `);
    }
    if (!db.prepare("PRAGMA table_info(team_accounts)").all().some((c) => c.name === "role")) db.exec(`
      ALTER TABLE team_accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner','approver','member'));
      ALTER TABLE team_accounts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE channels ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
    `);
    db.exec(`
      CREATE TABLE IF NOT EXISTS team_admin_requests (
        actor_id INTEGER NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
        PRIMARY KEY(actor_id,request_key)
      );
      CREATE TABLE IF NOT EXISTS private_drafts (
        account_id INTEGER NOT NULL REFERENCES team_accounts(id), project_id INTEGER NOT NULL REFERENCES channels(id),
        target TEXT NOT NULL, payload TEXT NOT NULL, revision INTEGER NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id,project_id,target)
      );
      CREATE TABLE IF NOT EXISTS team_admin_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL, action TEXT NOT NULL,
        target_id INTEGER, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS team_invitations (
        id INTEGER PRIMARY KEY AUTOINCREMENT, token_hash TEXT NOT NULL UNIQUE,
        issuer_id INTEGER NOT NULL REFERENCES team_accounts(id),
        channel_id INTEGER NOT NULL REFERENCES channels(id), expires_at TEXT NOT NULL,
        revoked_at TEXT, accepted_by INTEGER REFERENCES team_accounts(id)
      );
      CREATE TABLE IF NOT EXISTS team_sessions (
        token_hash TEXT PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES team_accounts(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS team_sessions_expires ON team_sessions (expires_at);
      CREATE TRIGGER IF NOT EXISTS invalidate_invitations AFTER UPDATE OF role,is_member ON team_accounts
        WHEN OLD.role='owner' AND (NEW.role!='owner' OR NEW.is_member=0) BEGIN
          UPDATE team_invitations SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE issuer_id=NEW.id AND revoked_at IS NULL AND accepted_by IS NULL;
        END;
      CREATE TRIGGER IF NOT EXISTS keep_last_owner BEFORE UPDATE OF role,is_member ON team_accounts
        WHEN OLD.role='owner' AND OLD.is_member=1 AND (NEW.role!='owner' OR NEW.is_member=0)
          AND (SELECT count(*) FROM team_accounts WHERE role='owner' AND is_member=1)=1
        BEGIN SELECT RAISE(ABORT,'마지막 소유자는 제거할 수 없습니다.'); END;
      CREATE TRIGGER IF NOT EXISTS keep_last_owner_delete BEFORE DELETE ON team_accounts
        WHEN OLD.role='owner' AND OLD.is_member=1
          AND (SELECT count(*) FROM team_accounts WHERE role='owner' AND is_member=1)=1
        BEGIN SELECT RAISE(ABORT,'마지막 소유자는 제거할 수 없습니다.'); END;
    `);
    return;
  }
  if (databaseId !== 0 && databaseId !== LOCAL_DB_ID) {
    throw new Error("로컬 MCP 저장소에서 팀 DB를 열 수 없습니다.");
  }
  if (mode === "local" && databaseId === 0) db.exec(`PRAGMA application_id = ${LOCAL_DB_ID}`);
}

export function teamStoreMethods(db, clock, atomic) {
  const accountByName = db.prepare("SELECT id, username, password_hash, role, revision, is_member FROM team_accounts WHERE username = ?");
  const memberById = db.prepare("SELECT id, username, role, revision FROM team_accounts WHERE id = ? AND is_member = 1");
  const createAccount = db.prepare("INSERT INTO team_accounts (username, password_hash, is_member) VALUES (?, ?, ?) RETURNING id, username");
  const setMembership = db.prepare("UPDATE team_accounts SET is_member = ?, revision=revision+1 WHERE username = ?");
  const positiveId = z.number().int().positive().safe();
  const write = { request_key: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) };
  const schemas = {
    invite: z.object({ ...write, channel_id: positiveId }).strict(),
    revoke_invite: z.object({ ...write, id: positiveId }).strict(),
    create_channel: z.object({ ...write, name: z.string().trim().min(1).max(40) }).strict(),
    update_account: z.object({ ...write, id: positiveId, expected_revision: positiveId,
      role: z.enum(["owner", "approver", "member"]), is_member: z.boolean() }).strict(),
    channel_membership: z.object({ ...write, id: positiveId, account_id: positiveId,
      expected_revision: positiveId, member: z.boolean() }).strict(),
  };
  const deny = (status, message) => { throw new ProjectError(status, message); };
  const requireOwner = (accountId) => {
    if (memberById.get(accountId)?.role !== "owner") deny(403, "소유자만 관리할 수 있습니다.");
  };
  const checkRevision = (row, expected) => {
    if (!row) deny(404, "없는 계정 또는 채널입니다.");
    if (row.revision !== expected) deny(409, "다른 수정이 있습니다. 초안을 보관하고 다시 읽어 주세요.");
  };
  const log = (actor, action, target) => db.prepare("INSERT INTO team_admin_audit(actor_id,action,target_id,created_at) VALUES(?,?,?,?)")
    .run(actor, action, target, clock());
  const digest = token => createHash("sha256").update(token).digest("hex");
  const active = "accepted_by IS NULL AND revoked_at IS NULL AND expires_at > ?";
  const findInvite = db.prepare(`SELECT id, channel_id FROM team_invitations WHERE token_hash=? AND ${active}`);
  const activeInvite = token => {
    const row = findInvite.get(digest(token), clock());
    if (!row) deny(410, "사용할 수 없는 초대입니다. 소유자에게 새 링크를 요청하세요.");
    return row;
  };
  const draftWrite = z.object({ ...write, expected_revision: z.number().int().nonnegative().safe(),
    payload: z.object({ fields: z.record(z.string().max(40), z.string().max(4000)),
      base_revision: z.number().int().nonnegative().safe().nullable(), submission_key: write.request_key.nullable() }).strict() }).strict();
  function draftTarget(accountId, projectId, target) {
    if (!db.prepare(`SELECT 1 FROM channel_members m JOIN team_accounts a ON a.id=m.account_id
      WHERE m.account_id=? AND m.channel_id=? AND a.is_member=1`).get(accountId, projectId)) deny(403, "채널에 접근할 수 없습니다.");
    if (/^review:[1-9]\d{0,14}$/.test(target)) {
      const row = db.prepare("SELECT 1 FROM project_work_requests WHERE project_id=? AND task_id=? AND review_task_id IS NOT NULL")
        .get(projectId, Number(target.split(":")[1]));
      if (!row) deny(404, "없는 초안 대상입니다.");
      return ["result"];
    }
    if (target === "work-request:new") return ["recipient_account_id", "title", "description", "resources", "review_task_id", "depends_on_task_id"];
    const match = /^(chat|goal|document|task|task-entry|handoff|task-handoff|task-from|decision-from|decision|resolve|restore)(?::(new|root|[1-9]\d{0,14}))?(?::(approved|rejected|[1-9]\d{0,14}))?$/.exec(target);
    if (!match || target.length > 80) deny(400, "지원하지 않는 초안 대상입니다.");
    const [, kind, item, suffix] = match;
    const check = (table, n) => {
      if (!Number.isSafeInteger(Number(n)) || !db.prepare(`SELECT 1 FROM ${table} WHERE id=? AND project_id=?`).get(Number(n), projectId)) deny(404, "없는 초안 대상입니다.");
    };
    if (kind === "goal") { if (item || suffix) deny(400, "잘못된 목표 초안입니다."); }
    else if (kind === "chat") {
      if (suffix || !item || item === "new") deny(400, "잘못된 채팅 초안입니다.");
      if (item !== "root" && !db.prepare("SELECT 1 FROM messages WHERE id=? AND channel_id=? AND thread_id IS NULL").get(Number(item), projectId)) deny(404, "없는 스레드입니다.");
    } else if (["task-from", "decision-from"].includes(kind)) {
      if (suffix || !/^[1-9]\d{0,14}$/.test(item ?? "") || !db.prepare("SELECT 1 FROM messages WHERE id=? AND channel_id=?").get(Number(item), projectId)) deny(404, "없는 출처 메시지입니다.");
    } else if (["handoff", "task-handoff"].includes(kind)) {
      if (suffix || !/^[1-9]\d{0,14}$/.test(item ?? "")) deny(400, "잘못된 인계 초안입니다.");
      check(kind === "handoff" ? "project_tasks" : "project_task_entries", item);
      if (kind === "task-handoff") {
        const entry = db.prepare("SELECT kind,handoff FROM project_task_entries WHERE id=?").get(Number(item));
        if (entry.kind !== "handoff" || !entry.handoff || JSON.parse(entry.handoff).next_account_id !== accountId) deny(403, "지정된 다음 담당자의 초안만 준비할 수 있습니다.");
      }
    } else if (kind === "resolve") {
      if (!["approved", "rejected"].includes(suffix)) deny(400, "잘못된 확정 초안입니다.");
      check("project_proposals", item);
    } else if (kind === "restore") {
      check("project_documents", item);
      if (!/^[1-9]\d{0,14}$/.test(suffix ?? "") || !db.prepare("SELECT 1 FROM project_document_versions WHERE document_id=? AND project_id=? AND revision=?").get(Number(item), projectId, Number(suffix))) deny(404, "없는 문서 버전입니다.");
    } else {
      if (suffix || !item || item === "root" || (kind === "task-entry" && item === "new")) deny(400, "잘못된 초안 대상입니다.");
      if (item !== "new") check(kind === "document" ? "project_documents" : kind === "decision" ? "project_decisions" : "project_tasks", item);
    }
    const source = ["origin_channel_id", "origin_message_id", "origin_thread_id", "evidence", "blocked_reason"];
    return kind === "chat" ? ["text"] : ["goal", "resolve", "restore"].includes(kind) ? [kind === "goal" ? "body" : "reason"]
      : kind === "handoff" ? ["result", "remaining_work", "blocked_points", "next_account_id", "evidence", "task_status"]
      : kind === "task-entry" ? ["kind", "body"] : ["task", "task-from", "task-handoff"].includes(kind) ? ["title", "description", "owner_account_id", "resources", "status", "links", ...source]
        : ["title", "body", ...source];
  }

  return {
    personalOwner() {
      return db.prepare("SELECT id FROM team_accounts WHERE password_hash=? AND role='owner' AND is_member=1").get(PERSONAL_OWNER);
    },
    // Only bootstrap a pristine local database, never adopt an existing account.
    createPersonalOwner(username) {
      return atomic(() => {
        if (db.prepare("SELECT 1 FROM team_accounts LIMIT 1").get()) return null;
        const account = createAccount.get(username, PERSONAL_OWNER, 1);
        db.prepare("INSERT INTO channel_members VALUES (1, ?)").run(account.id);
        db.prepare("UPDATE team_accounts SET role='owner',revision=revision+1 WHERE id=?").run(account.id);
        log(account.id, "initialize_owner", account.id);
        return memberById.get(account.id);
      });
    },
    createAccount({ username, passwordHash, member = true }) {
      return atomic(() => {
        const account = createAccount.get(username, passwordHash, Number(member));
        if (member) db.prepare("INSERT INTO channel_members VALUES (1, ?)").run(account.id);
        return account;
      });
    },
    findAccount: (username) => accountByName.get(username),
    findMember: (accountId) => memberById.get(accountId),
    // Local desktop bootstrap only; no HTTP/MCP route exposes this method.
    localSetupStatus() {
      const accounts = db.prepare("SELECT id,username,role,is_member FROM team_accounts ORDER BY id").all();
      return { accounts, needs_owner: !accounts.some((account) => account.role === "owner" && account.is_member === 1) };
    },
    readPrivateDrafts(accountId, projectId, target) {
      return atomic(() => {
        draftTarget(accountId, projectId, target ?? "goal");
        const rows = target === undefined ? db.prepare("SELECT * FROM private_drafts WHERE account_id=? AND project_id=? ORDER BY target").all(accountId, projectId)
          : db.prepare("SELECT * FROM private_drafts WHERE account_id=? AND project_id=? AND target=?").all(accountId, projectId, target);
        return { drafts: rows.map(({ account_id, ...row }) => ({ ...row, payload: JSON.parse(row.payload) })) };
      });
    },
    savePrivateDraft(accountId, projectId, target, input) {
      return atomic(() => {
        const allowed = draftTarget(accountId, projectId, target);
        const parsed = draftWrite.safeParse(input);
        if (!parsed.success) deny(400, "초안 형식이 맞지 않습니다.");
        const a = parsed.data;
        if (Object.keys(a.payload.fields).some((name) => !allowed.includes(name))) deny(400, "이 대상에 저장할 수 없는 초안 필드입니다.");
        const actor = `draft:${accountId}`;
        const fingerprint = createHash("sha256").update(JSON.stringify([projectId, target, a])).digest("hex");
        const previous = db.prepare("SELECT * FROM project_requests WHERE actor=? AND request_key=?").get(actor, a.request_key);
        if (previous) {
          if (previous.fingerprint !== fingerprint) deny(409, "다른 초안 요청에 쓴 키입니다.");
          return JSON.parse(previous.result);
        }
        const old = db.prepare("SELECT revision FROM private_drafts WHERE account_id=? AND project_id=? AND target=?").get(accountId, projectId, target);
        if ((old?.revision ?? 0) !== a.expected_revision) deny(409, "다른 창에서 초안이 바뀌었습니다. 입력을 남기고 비교해 주세요.");
        const payload = JSON.stringify(a.payload);
        if (Buffer.byteLength(payload) > 16000) deny(413, "초안은 16,000바이트까지 보관합니다.");
        // shortcut: cleared slots retain revisions; add explicit retirement before exceeding 500 targets per account/project.
        if (!old && db.prepare("SELECT count(*) AS n FROM private_drafts WHERE account_id=? AND project_id=?").get(accountId, projectId).n >= 500) deny(409, "프로젝트별 초안 대상은 500개까지 보관합니다.");
        const result = db.prepare(`INSERT INTO private_drafts(account_id,project_id,target,payload,revision,updated_at) VALUES(?,?,?,?,1,?)
          ON CONFLICT(account_id,project_id,target) DO UPDATE SET payload=excluded.payload,revision=private_drafts.revision+1,updated_at=excluded.updated_at
          RETURNING target,revision,updated_at`).get(accountId, projectId, target, payload, clock());
        // Private content never goes into project responses or audit rows; receipts hold metadata only.
        db.prepare("INSERT INTO project_requests VALUES(?,?,?,?)").run(actor, a.request_key, fingerprint, JSON.stringify(result));
        return result;
      });
    },
    initializeOwner(username) {
      return atomic(() => {
        if (db.prepare("SELECT id FROM team_accounts WHERE role='owner' AND is_member=1").get()) deny(409, "소유자가 이미 있습니다. 소유자 화면에서 역할을 바꾸세요.");
        const account = accountByName.get(username);
        if (!account?.is_member) deny(404, "먼저 활성 계정을 등록해 주세요.");
        db.prepare("UPDATE team_accounts SET role='owner',revision=revision+1 WHERE id=?").run(account.id);
        log(account.id, "initialize_owner", account.id);
        return memberById.get(account.id);
      });
    },
    checkInvitation(token) {
      activeInvite(token);
    },
    acceptInvitation(token, username, passwordHash) {
      return atomic(() => {
        // Recheck after the password hash finishes and serialize competing claims.
        const invitation = activeInvite(token);
        if (accountByName.get(username)) deny(409, "이미 등록된 계정입니다.");
        // Do not grant membership in general when the owner chose another project.
        const account = createAccount.get(username, passwordHash, 1);
        this.setChannelMembership(invitation.channel_id, account.id, true);
        db.prepare("UPDATE team_invitations SET accepted_by=? WHERE id=?").run(account.id, invitation.id);
        log(account.id, "accept_invite", invitation.id);
        return account;
      });
    },
    teamAdministration(accountId, { invitations = false } = {}) {
      requireOwner(accountId);
      return {
        ...(invitations ? { invitations: db.prepare(`SELECT id,channel_id,expires_at FROM team_invitations
          WHERE ${active} ORDER BY id DESC`).all(clock()) } : {}),
        accounts: db.prepare("SELECT id,username,role,is_member,revision FROM team_accounts ORDER BY id").all(),
        channels: db.prepare("SELECT id,name,revision FROM channels ORDER BY id").all(),
        memberships: db.prepare("SELECT channel_id,account_id FROM channel_members ORDER BY channel_id,account_id").all(),
        audit: db.prepare("SELECT * FROM team_admin_audit ORDER BY id DESC LIMIT 100").all(),
      };
    },
    teamAdminRequest(accountId, action, input) {
      return atomic(() => {
        requireOwner(accountId);
        const parsed = schemas[action]?.safeParse(input);
        if (!parsed?.success) deny(400, "입력 형식이 맞지 않습니다.");
        const a = parsed.data;
        const fingerprint = JSON.stringify({ action, ...a });
        const previous = db.prepare("SELECT * FROM team_admin_requests WHERE actor_id=? AND request_key=?").get(accountId, a.request_key);
        if (previous) {
          if (previous.fingerprint !== fingerprint) deny(409, "다른 요청에 쓴 키입니다.");
          return JSON.parse(previous.result);
        }
        let result;
        let secret;
        if (action === "invite") {
          if (!db.prepare("SELECT 1 FROM channels WHERE id=?").get(a.channel_id)) deny(404, "없는 채널 또는 계정입니다.");
          const expires = new Date(Date.parse(clock()) + 24 * 3600_000).toISOString();
          secret = randomBytes(32).toString("hex");
          result = db.prepare(`INSERT INTO team_invitations(token_hash,issuer_id,channel_id,expires_at)
            VALUES(?,?,?,?) RETURNING id,channel_id,expires_at`).get(digest(secret), accountId, a.channel_id, expires);
        } else if (action === "revoke_invite") {
          const now = clock();
          result = db.prepare(`UPDATE team_invitations SET revoked_at=? WHERE id=? AND ${active} RETURNING id`).get(now, a.id, now);
          if (!result) deny(410, "사용할 수 없는 초대입니다. 소유자에게 새 링크를 요청하세요.");
        } else if (action === "create_channel") {
          if (db.prepare("SELECT id FROM channels WHERE name=?").get(a.name)) deny(409, "같은 이름의 채널이 있습니다.");
          result = this.createChannel(a.name);
          this.setChannelMembership(result.id, accountId, true);
          result = db.prepare("SELECT * FROM channels WHERE id=?").get(result.id);
        } else if (action === "update_account") {
          const old = db.prepare("SELECT * FROM team_accounts WHERE id=?").get(a.id);
          checkRevision(old, a.expected_revision);
          if (old.role === "owner" && old.is_member && (a.role !== "owner" || !a.is_member)
            && db.prepare("SELECT count(*) AS n FROM team_accounts WHERE role='owner' AND is_member=1").get().n === 1) deny(409, "마지막 소유자는 제거할 수 없습니다.");
          result = db.prepare("UPDATE team_accounts SET role=?,is_member=?,revision=revision+1 WHERE id=? RETURNING id,username,role,is_member,revision")
            .get(a.role, Number(a.is_member), a.id);
          if (old.is_member === 0 && a.is_member) db.prepare("DELETE FROM team_sessions WHERE account_id=?").run(a.id);
        } else {
          const channel = db.prepare("SELECT * FROM channels WHERE id=?").get(a.id);
          checkRevision(channel, a.expected_revision);
          const account = db.prepare("SELECT id,is_member FROM team_accounts WHERE id=?").get(a.account_id);
          if (!account || (a.member && !account.is_member)) deny(400, "활성 계정만 채널에 넣을 수 있습니다.");
          this.setChannelMembership(a.id, a.account_id, a.member);
          result = db.prepare("SELECT * FROM channels WHERE id=?").get(a.id);
        }
        log(accountId, action, a.id ?? result.id);
        db.prepare("INSERT INTO team_admin_requests VALUES(?,?,?,?)").run(accountId, a.request_key, fingerprint, JSON.stringify(result));
        return secret ? { ...result, token: secret } : result;
      });
    },
    healthCheck() {
      return Boolean(db.prepare("SELECT 1 AS ok").get());
    },
    needsBootstrap() {
      return !db.prepare("SELECT 1 FROM team_accounts LIMIT 1").get();
    },
    bootstrapOwner(username, passwordHash) {
      return atomic(() => {
        if (db.prepare("SELECT 1 FROM team_accounts LIMIT 1").get()) deny(409, "이미 초기 설정이 완료되었습니다.");
        const account = createAccount.get(username, passwordHash, 1);
        db.prepare("INSERT INTO channel_members VALUES (1, ?)").run(account.id);
        db.prepare("UPDATE team_accounts SET role='owner',revision=revision+1 WHERE id=?").run(account.id);
        log(account.id, "initialize_owner", account.id);
        return memberById.get(account.id);
      });
    },
    saveSession(tokenHash, accountId, expiresAtMs, nowMs = Date.now()) {
      return atomic(() => {
        db.prepare("DELETE FROM team_sessions WHERE expires_at <= ?").run(nowMs);
        if (db.prepare("SELECT count(*) AS n FROM team_sessions").get().n >= 1000) return false;
        db.prepare("INSERT INTO team_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)").run(tokenHash, accountId, expiresAtMs);
        return true;
      });
    },
    getSession(tokenHash, nowMs = Date.now()) {
      const row = db.prepare("SELECT account_id, expires_at FROM team_sessions WHERE token_hash = ?").get(tokenHash);
      if (!row) return null;
      if (row.expires_at <= nowMs) {
        db.prepare("DELETE FROM team_sessions WHERE token_hash = ?").run(tokenHash);
        return null;
      }
      return { accountId: row.account_id, expiresAt: row.expires_at };
    },
    deleteSession(tokenHash) {
      db.prepare("DELETE FROM team_sessions WHERE token_hash = ?").run(tokenHash);
    },
    deleteAccountSessions(accountId) {
      db.prepare("DELETE FROM team_sessions WHERE account_id = ?").run(accountId);
    },
    setMembership(username, member) {
      return atomic(() => {
        const previous = accountByName.get(username);
        const changed = setMembership.run(Number(member), username).changes > 0;
        if (changed && member && previous?.is_member === 0) {
          db.prepare("DELETE FROM team_sessions WHERE account_id = ?").run(previous.id);
        }
        return changed;
      });
    },
    createChannel(name) {
      return db.prepare("INSERT INTO channels (name) VALUES (?) RETURNING id, name, revision").get(name);
    },
    setChannelMembership(channelId, accountId, member) {
      if (!db.prepare("SELECT id FROM channels WHERE id = ?").get(channelId)) return false;
      if (!db.prepare("SELECT id FROM team_accounts WHERE id = ?").get(accountId)) return false;
      if (member) db.prepare("INSERT OR IGNORE INTO channel_members VALUES (?, ?)").run(channelId, accountId);
      else db.prepare("DELETE FROM channel_members WHERE channel_id = ? AND account_id = ?").run(channelId, accountId);
      db.prepare("UPDATE channels SET revision=revision+1 WHERE id=?").run(channelId);
      return true;
    },
    findChannelMember(accountId, channelId) {
      return db.prepare(`SELECT a.id, a.username, a.role FROM team_accounts a JOIN channel_members m ON m.account_id = a.id
        WHERE a.id = ? AND a.is_member = 1 AND m.channel_id = ?`).get(accountId, channelId);
    },
    listChannels(accountId) {
      return db.prepare(`SELECT c.id, c.name FROM channels c JOIN channel_members m ON m.channel_id = c.id
        JOIN team_accounts a ON a.id = m.account_id WHERE a.id = ? AND a.is_member = 1 ORDER BY c.id`).all(accountId);
    },
    getTeamMessage(id) {
      return db.prepare(`SELECT ${MESSAGE_FIELDS} FROM messages WHERE id = ?`).get(id);
    },
    listThreads(channelId) {
      return db.prepare(`SELECT ${MESSAGE_FIELDS.split(", ").map((field) => `p.${field}`).join(", ")}, (SELECT count(*) FROM messages r WHERE r.thread_id = p.id) AS reply_count
        FROM messages p WHERE p.channel_id = ? AND p.thread_id IS NULL ORDER BY p.id DESC LIMIT 100`).all(channelId);
    },
    searchChannelMessages(accountId, channelId, query, beforeId, limit = 30) {
      if (!this.findChannelMember(accountId, channelId)) deny(403, "채널에 접근할 수 없습니다.");
      if (typeof query !== "string" || !query.trim() || query.length > 200 || !Number.isInteger(limit) || limit < 1 || limit > 50) deny(400, "검색어는 1~200자, 개수는 1~50입니다.");
      return db.prepare(`SELECT ${MESSAGE_FIELDS} FROM messages WHERE channel_id=? AND instr(lower(text),lower(?))>0
        AND (? IS NULL OR id<?) ORDER BY id DESC LIMIT ?`).all(channelId, query.trim(), beforeId ?? null, beforeId ?? null, limit);
    },
    readChannelMessages({ channelId = 1, threadId = null, afterId, beforeId, limit = 50 } = {}) {
      const scope = "channel_id = ? AND thread_id IS ?";
      if (beforeId !== undefined) return db.prepare(`SELECT * FROM (SELECT ${MESSAGE_FIELDS} FROM messages WHERE ${scope} AND id < ? ORDER BY id DESC LIMIT ?) ORDER BY id`).all(channelId, threadId, beforeId, limit);
      if (afterId !== undefined) return db.prepare(`SELECT ${MESSAGE_FIELDS} FROM messages WHERE ${scope} AND id > ? ORDER BY id LIMIT ?`).all(channelId, threadId, afterId, limit);
      return db.prepare(`SELECT * FROM (SELECT ${MESSAGE_FIELDS} FROM messages WHERE ${scope} ORDER BY id DESC LIMIT ?) ORDER BY id`).all(channelId, threadId, limit);
    },
    sendTeamMessage({ accountId, text, requestKey, channelId = 1, threadId = null }) {
      return atomic(() => {
        if (!this.findChannelMember(accountId, channelId)) return { created: false };
        if (threadId !== null) {
          const parent = this.getTeamMessage(threadId);
          if (!parent || parent.channel_id !== channelId || parent.thread_id !== null) return { created: false };
        }
        const message = db.prepare(`INSERT INTO messages (author, kind, text, created_at, account_id, request_key, channel_id, thread_id)
          SELECT a.username, 'human', ?, ?, a.id, ?, m.channel_id, ? FROM team_accounts a
          JOIN channel_members m ON m.account_id = a.id WHERE a.id = ? AND a.is_member = 1 AND m.channel_id = ?
          ON CONFLICT (account_id, request_key) DO NOTHING RETURNING ${MESSAGE_FIELDS}`).get(text, clock(), requestKey, threadId, accountId, channelId);
        if (message) return { message, created: true };
        return { message: db.prepare(`SELECT ${MESSAGE_FIELDS} FROM messages WHERE account_id = ? AND request_key = ?`).get(accountId, requestKey), created: false };
      });
    },
  };
}
