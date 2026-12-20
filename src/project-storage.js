export const taskActivity = "outcome='ok' AND action IN ('start_work','finish_work','create_task','update_task','append_task_entry','report_git_scope','request_work','respond_work_request','resolve_proposal','save_document','restore_document','set_rule','set_memory','scan_memory_candidates','resolve_memory_candidate','save_goal','save_github')";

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
    CREATE TABLE IF NOT EXISTS project_work_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES channels(id),
      requester_account_id INTEGER NOT NULL REFERENCES team_accounts(id),
      creator_connection_id INTEGER REFERENCES ai_connections(id),
      recipient_account_id INTEGER NOT NULL REFERENCES team_accounts(id),
      title TEXT NOT NULL, description TEXT NOT NULL, resources TEXT NOT NULL,
      review_task_id INTEGER REFERENCES project_tasks(id), depends_on_task_id INTEGER REFERENCES project_tasks(id),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','declined','cancelled')),
      task_id INTEGER UNIQUE REFERENCES project_tasks(id), response_note TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      updated_by INTEGER NOT NULL REFERENCES team_accounts(id),
      CHECK(requester_account_id != recipient_account_id),
      CHECK((status='accepted') = (task_id IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS work_requests_by_project ON project_work_requests(project_id, id);
    DROP INDEX IF EXISTS project_activity;
    CREATE TABLE IF NOT EXISTS project_rules (
      project_id INTEGER NOT NULL REFERENCES channels(id), document_id INTEGER NOT NULL REFERENCES project_documents(id),
      document_revision INTEGER NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id),
      PRIMARY KEY(project_id, document_id)
    );
    CREATE TABLE IF NOT EXISTS project_memories (
      project_id INTEGER NOT NULL REFERENCES channels(id), document_id INTEGER NOT NULL REFERENCES project_documents(id),
      document_revision INTEGER NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id),
      PRIMARY KEY(project_id, document_id)
    );
    CREATE TABLE IF NOT EXISTS project_memory_candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES channels(id),
      fingerprint TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('architecture','decision_rule','issue_fix','recurring','feature_status','commit_reason','open_issue')),
      source TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','dismissed')),
      document_id INTEGER REFERENCES project_documents(id),
      revision INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by INTEGER NOT NULL REFERENCES team_accounts(id),
      UNIQUE(project_id, fingerprint)
    );
    CREATE INDEX IF NOT EXISTS memory_candidates_by_project ON project_memory_candidates(project_id, status, id);
    CREATE TABLE IF NOT EXISTS project_github (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES channels(id),
      task_id INTEGER NOT NULL REFERENCES project_tasks(id), url TEXT NOT NULL, title TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('open','closed','merged')), revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL, updated_by INTEGER NOT NULL REFERENCES team_accounts(id),
      UNIQUE(project_id, task_id, url)
    );
    DROP INDEX IF EXISTS project_activity_v3;
    DROP INDEX IF EXISTS project_activity_v4;
    DROP INDEX IF EXISTS project_activity_v5;
    CREATE INDEX IF NOT EXISTS project_activity_v6 ON project_audit(project_id,id) WHERE ${taskActivity};
    CREATE INDEX IF NOT EXISTS entries_by_task ON project_task_entries(project_id,task_id,id);
    CREATE INDEX IF NOT EXISTS project_task_scope ON project_tasks(project_id, status);
    -- Replace legacy triggers in the store's migration transaction. Record only rows
    -- about to change, using SQLite's statement-stable 'now' for both timestamps.
    DROP TRIGGER IF EXISTS revoke_team_connections;
    DROP TRIGGER IF EXISTS revoke_channel_connections;
    CREATE TRIGGER IF NOT EXISTS revoke_team_connections_v2 AFTER UPDATE OF is_member ON team_accounts
      WHEN OLD.is_member = 1 AND NEW.is_member = 0 BEGIN
        INSERT INTO project_audit(project_id,account_id,connection_id,action,outcome,created_at)
          SELECT project_id,account_id,id,'membership_revoke','ok',strftime('%Y-%m-%dT%H:%M:%fZ','now')
          FROM ai_connections WHERE account_id = NEW.id AND revoked_at IS NULL;
        UPDATE ai_connections SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), revision = revision + 1,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = NEW.id
          WHERE account_id = NEW.id AND revoked_at IS NULL;
      END;
    CREATE TRIGGER IF NOT EXISTS revoke_channel_connections_v2 AFTER DELETE ON channel_members BEGIN
      INSERT INTO project_audit(project_id,account_id,connection_id,action,outcome,created_at)
        SELECT project_id,account_id,id,'membership_revoke','ok',strftime('%Y-%m-%dT%H:%M:%fZ','now')
        FROM ai_connections WHERE account_id = OLD.account_id AND project_id = OLD.channel_id AND revoked_at IS NULL;
      UPDATE ai_connections SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), revision = revision + 1,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = OLD.account_id
        WHERE account_id = OLD.account_id AND project_id = OLD.channel_id AND revoked_at IS NULL;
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
    project_tasks: { git_scope: "TEXT", source_handoff_id: "INTEGER REFERENCES project_task_entries(id)" },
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
