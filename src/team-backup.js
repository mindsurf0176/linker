import { backup, DatabaseSync } from "node:sqlite";
import { chmodSync, closeSync, fsyncSync, linkSync, lstatSync, mkdtempSync, openSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeLang, translateServerMessage } from "./i18n.js";

const sqliteSidecars = ["-wal", "-shm", "-journal"];
const requiredTables = ["team_accounts", "channels", "channel_members", "messages", "private_drafts", "project_goals",
  "project_documents", "project_document_versions", "project_decisions", "project_proposals", "project_tasks",
  "project_task_entries", "project_requests", "project_audit", "ai_connections"];
const usage = "사용법: npm run team:backup -- create <팀 DB> <새 백업 파일>\n        npm run team:backup -- verify <백업 파일>\n        npm run team:backup -- restore <백업 파일> <새 팀 DB>";

function openSource(path) {
  if (!lstatSync(path).isFile()) throw new Error("입력은 일반 SQLite 파일이어야 합니다.");
  return new DatabaseSync(path, { readOnly: true });
}

function assertTeamSchema(db) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(({ name }) => name));
  if (!requiredTables.every(name => tables.has(name))) throw new Error("링커 팀 DB가 아닙니다. 팀 서버의 DB 또는 그 백업을 선택해 주세요.");
}

function verifyDb(db) {
  assertTeamSchema(db);
  const rows = db.prepare("PRAGMA integrity_check").all();
  if (rows.length !== 1 || rows[0].integrity_check !== "ok" || db.prepare("PRAGMA foreign_key_check").get()) {
    throw new Error("DB 무결성 검사에 실패했습니다. 다른 백업을 확인해 주세요.");
  }
}

function assertUnused(path) {
  for (const suffix of ["", ...sqliteSidecars]) {
    try { lstatSync(path + suffix); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    throw new Error("대상 파일 또는 SQLite 보조 파일이 이미 있습니다. 새 경로를 선택해 주세요.");
  }
}

function flushFile(path) {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function prepareSnapshot(path, restore) {
  const db = new DatabaseSync(path);
  try {
    if (db.prepare("PRAGMA journal_mode=DELETE").get().journal_mode !== "delete") {
      throw new Error("백업을 단일 SQLite 파일로 저장하지 못했습니다.");
    }
    let revoked = 0;
    if (restore) {
      // Connections may have been revoked after the snapshot. Never reactivate them on restore.
      const now = new Date().toISOString();
      db.exec("BEGIN IMMEDIATE");
      // One-time links may have been used or revoked since the snapshot.
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='team_invitations'").get()) {
        db.prepare("UPDATE team_invitations SET revoked_at=? WHERE revoked_at IS NULL AND accepted_by IS NULL").run(now);
      }
      db.prepare(`INSERT INTO project_audit(project_id, account_id, connection_id, action, target_id, outcome, created_at)
        SELECT project_id, account_id, id, 'restore_revoke', id, 'ok', ? FROM ai_connections WHERE revoked_at IS NULL`).run(now);
      revoked = db.prepare(`UPDATE ai_connections SET revoked_at = ?, updated_at = ?, revision = revision + 1
        WHERE revoked_at IS NULL`).run(now, now).changes;
      db.exec("COMMIT");
    }
    verifyDb(db);
    return revoked;
  } finally { db.close(); }
}

export async function teamBackup(action, sourcePath, destPath, { lang = normalizeLang(process.env.LINKER_LANG, "ko") } = {}) {
  const err = (text) => new Error(translateServerMessage(text, lang));
  try {
    if (!["create", "verify", "restore"].includes(action) || !sourcePath || (action === "verify" ? destPath !== undefined : !destPath)) {
      throw new Error(usage);
    }
    // Node's POSIX file modes do not give a Windows ACL guarantee.
    if (action !== "verify" && process.platform === "win32") throw new Error("백업 생성과 복원은 macOS 또는 Linux에서 실행해 주세요.");
    const source = openSource(resolve(sourcePath));
    let staging;
    try {
      if (action === "verify") {
        verifyDb(source);
        return {};
      }
      assertTeamSchema(source);
      const dest = resolve(destPath);
      assertUnused(dest);
      staging = mkdtempSync(join(dirname(dest), ".linker-backup-"));
      const snapshot = join(staging, "snapshot.db");
      closeSync(openSync(snapshot, "wx", 0o600));
      chmodSync(snapshot, 0o600);
      await backup(source, snapshot);
      const revoked = prepareSnapshot(snapshot, action === "restore");
      flushFile(snapshot);
      assertUnused(dest);
      // Publish only a complete, validated snapshot, without replacing an existing name.
      try { linkSync(snapshot, dest); }
      catch (error) {
        if (error.code === "EEXIST") throw new Error("대상 파일이 이미 있습니다. 새 경로를 선택해 주세요.");
        throw error;
      }
      return { revoked };
    } finally {
      try { source.close(); }
      finally { if (staging) rmSync(staging, { recursive: true, force: true }); }
    }
  } catch (error) {
    if (lang === "en" && error instanceof Error && !error.code) throw err(error.message);
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const lang = normalizeLang(process.env.LINKER_LANG, "ko");
  const t = (text) => translateServerMessage(text, lang);
  try {
    const [action, source, dest, ...extra] = process.argv.slice(2);
    if (action === "--help" && source === undefined) console.log(t(usage));
    else {
      if (extra.length) throw new Error(usage);
      const { revoked } = await teamBackup(action, source, dest, { lang });
      console.log(t(action === "restore" ? `새 팀 DB를 복원했습니다. 기존 AI 연결 ${revoked}개를 폐기했습니다.`
        : action === "create" ? "팀 DB 백업을 만들고 무결성을 확인했습니다." : "팀 DB 백업의 무결성을 확인했습니다."));
    }
  } catch (error) {
    console.error(t(error.code === "ENOENT" ? "입력 파일과 대상 폴더가 있는지 확인해 주세요."
      : error.code === "ERR_SQLITE_ERROR" ? "SQLite 파일을 처리하지 못했습니다. 파일 형식과 상태를 확인해 주세요." : error.message));
    process.exitCode = 1;
  }
}
