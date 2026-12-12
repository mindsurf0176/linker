import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openStore } from "../src/store.js";
import { hashPassword } from "../src/team-auth.js";
import { teamBackup } from "../src/team-backup.js";
import { tempDbPath } from "./helpers.js";

const posix = { skip: process.platform === "win32" };

test("열린 팀 DB를 백업하고 인계와 담당자를 새 파일에 복원한다", posix, async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  const source = openStore(dbPath, undefined, { mode: "team" });
  let restored;
  t.after(() => { restored?.close(); source.close(); cleanup(); });
  const passwordHash = await hashPassword("backup-test-only");
  const alice = source.createAccount({ username: "alice", passwordHash });
  const bob = source.createAccount({ username: "bob", passwordHash });
  source.initializeOwner("alice");
  const call = (action, args, account = alice) => source.projectRequest({ accountId: account.id }, 1, action, args);
  const proposal = call("propose_change", { request_key: "decision", kind: "decision", title: "테스트 결정", body: "결정 근거" });
  call("resolve_proposal", { request_key: "approve", id: proposal.id, expected_revision: proposal.revision, status: "approved", reason: "복원 시험" });
  const decision = call("get_project_context", {}).decisions[0];
  const { task } = call("create_task", { request_key: "task", title: "원작업", resources: [{ repo_id: "fixture", kind: "file", path: "src/board.js" }] });
  const { entry } = call("append_task_entry", { request_key: "handoff", id: task.id, expected_revision: task.revision, kind: "handoff", body: "다음 담당에게 인계", task_status: "done", handoff: { result: "완료", remaining_work: "확인", blocked_points: "", next_account_id: bob.id, evidence: [{ kind: "decision", id: decision.id }] } });
  const { task: followup } = call("create_task", { request_key: "followup", title: "후속 작업", resources: task.resources, source_handoff_id: entry.id }, bob);
  const connection = call("issue_connection", { request_key: "connect", label: "백업 시험", document_ids: [], decision_ids: [decision.id], expires_at: new Date(Date.now() + 600000).toISOString() });
  const snap = join(dirname(dbPath), "backup.db"), dest = join(dirname(dbPath), "restored.db");
  assert.ok(statSync(`${dbPath}-wal`).size > 0);
  await teamBackup("create", dbPath, snap);
  await teamBackup("verify", snap);
  assert.equal(statSync(snap).mode & 0o777, 0o600);
  assert.equal(existsSync(`${snap}-wal`), false);
  const before = readFileSync(snap);
  call("revoke_connection", { request_key: "revoke", id: connection.id, expected_revision: connection.revision });
  call("save_goal", { request_key: "later", expected_revision: 0, body: "백업 뒤의 변경" });
  assert.deepEqual(await teamBackup("restore", snap, dest), { revoked: 1 });
  assert.deepEqual(readFileSync(snap), before);
  assert.equal(statSync(dest).mode & 0o777, 0o600);
  restored = openStore(dest, undefined, { mode: "team" });
  const read = (action) => restored.projectRequest({ accountId: alice.id }, 1, action, {});
  assert.equal(read("get_project_context").decisions[0].body, "결정 근거");
  assert.equal(read("get_project_context").goal, null);
  const tasks = read("list_tasks").tasks;
  const original = tasks.find(row => row.id === task.id);
  assert.equal(original.owner_account_id, alice.id);
  assert.equal(original.entries[0].handoff.next_account_id, bob.id);
  assert.equal(tasks.find(row => row.id === followup.id).source_handoff_id, entry.id);
  assert.equal(tasks.find(row => row.id === followup.id).owner_account_id, bob.id);
  assert.ok(read("list_audit").audit.some(row => row.action === "restore_revoke" && row.connection_id === connection.id));
  assert.throws(() => restored.projectRequest({ bearer: connection.token }, 1, "get_project_context", {}), { status: 403 });
  assert.equal(call("get_project_context", {}).goal.body, "백업 뒤의 변경");
});

test("기존 파일·심볼릭 링크·SQLite 보조 파일을 덮어쓰지 않는다", posix, async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  openStore(dbPath, undefined, { mode: "team" }).close();
  const dir = dirname(dbPath);
  const existing = join(dir, "existing.db"), link = join(dir, "link.db"), withWal = join(dir, "with-wal.db");
  writeFileSync(existing, "keep");
  symlinkSync(join(dir, "missing"), link);
  writeFileSync(`${withWal}-wal`, "keep WAL");
  for (const dest of [dbPath, existing, link, withWal]) {
    await assert.rejects(teamBackup("create", dbPath, dest), /이미 있습니다/);
    await assert.rejects(teamBackup("restore", dbPath, dest), /이미 있습니다/);
  }
  assert.equal(readFileSync(existing, "utf8"), "keep");
  assert.equal(readFileSync(`${withWal}-wal`, "utf8"), "keep WAL");
  assert.equal(existsSync(withWal), false);
});

test("동시 백업은 한 명령만 같은 대상에 결과를 쓴다", posix, async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  openStore(dbPath, undefined, { mode: "team" }).close();
  const dest = join(dirname(dbPath), "backup.db");
  const results = await Promise.allSettled([teamBackup("create", dbPath, dest), teamBackup("create", dbPath, dest)]);
  assert.deepEqual(results.map(row => row.status).sort(), ["fulfilled", "rejected"]);
  await teamBackup("verify", dest);
  assert.equal(readdirSync(dirname(dbPath)).some(name => name.startsWith(".linker-backup-")), false);
});

test("일반 SQLite, 손상된 파일, 참조가 깨진 팀 DB는 배포하지 않는다", posix, async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const dir = dirname(dbPath);
  const other = join(dir, "other.db"), malformed = join(dir, "malformed.db"), dest = join(dir, "backup.db");
  const sqlite = new DatabaseSync(other);
  sqlite.exec("CREATE TABLE example (id INTEGER)");
  sqlite.close();
  writeFileSync(malformed, "not SQLite");
  openStore(dbPath, undefined, { mode: "team" }).close();
  const dangling = new DatabaseSync(dbPath, { enableForeignKeyConstraints: false });
  dangling.exec("INSERT INTO project_goals (project_id,body,revision,updated_at,updated_by) VALUES (1,'missing owner',1,'2026-12-02',999)");
  dangling.close();
  await assert.rejects(teamBackup("verify", other), /팀 DB가 아닙니다/);
  await assert.rejects(teamBackup("create", malformed, dest));
  await assert.rejects(teamBackup("create", dbPath, dest), /무결성 검사에 실패/);
  assert.equal(existsSync(dest), false);
  assert.equal(readdirSync(dir).some(name => name.startsWith(".linker-backup-")), false);
});

test("LINKER_LANG=en 환경에서 백업 CLI는 영문 도움말, 성공 메시지, 오류를 출력한다", posix, (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const dir = dirname(dbPath);
  const store = openStore(dbPath, undefined, { mode: "team" });
  store.createAccount({ username: "alice", passwordHash: "synthetic-hash" });
  store.initializeOwner("alice");
  store.close();

  const cliPath = fileURLToPath(new URL("../src/team-backup.js", import.meta.url));
  const runEn = (args) => spawnSync(process.execPath, [cliPath, ...args], {
    env: { ...process.env, LINKER_LANG: "en" }, encoding: "utf8", timeout: 5000,
  });

  const help = runEn(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: npm run team:backup -- create/);

  const snap = join(dir, "en-snap.db");
  const restored = join(dir, "en-restored.db");
  const created = runEn(["create", dbPath, snap]);
  assert.equal(created.status, 0);
  assert.match(created.stdout, /Created and verified the team database backup\./);

  const verified = runEn(["verify", snap]);
  assert.equal(verified.status, 0);
  assert.match(verified.stdout, /Verified the team database backup\./);

  const restoredOut = runEn(["restore", snap, restored]);
  assert.equal(restoredOut.status, 0);
  assert.match(restoredOut.stdout, /Restored the new team database and revoked 0 existing AI connections\./);

  const other = join(dir, "other.db");
  const sqlite = new DatabaseSync(other);
  sqlite.exec("CREATE TABLE example (id INTEGER)");
  sqlite.close();
  const bad = runEn(["verify", other]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Not a Linker team database\./);
});
