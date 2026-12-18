import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { openStore } from "../src/store.js";
import { hashPassword } from "../src/team-auth.js";
import { readConnectionSecret, createTeamMcp } from "../src/team-mcp.js";
import { githubTarget, publicGithub } from "../src/github-links.js";
import { startWeb } from "../src/web.js";
import { tempDbPath, postJson } from "./helpers.js";

const password = "synthetic-ai-test-only";
const passwordHash = hashPassword(password);
let seq = 0;
const requestKey = () => `qa-${++seq}`;
const resource = (path = "src/a", kind = "file", repo_id = "app") => ({ repo_id, kind, path });
const task = (extra = {}) => ({ request_key: requestKey(), title: "합성 작업", resources: [resource()], ...extra });
const denied = (fn, status) => assert.throws(fn, (error) => error.status === status);

async function fixture(t) {
  const { dbPath, cleanup } = tempDbPath();
  let time = "2026-12-01T00:00:00.000Z";
  const store = openStore(dbPath, () => time, { mode: "team" });
  const db = new DatabaseSync(dbPath);
  let server;
  t.after(async () => {
    if (server) { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
    db.close(); store.close(); cleanup();
  });
  const hash = await passwordHash;
  const alice = store.createAccount({ username: "alice", passwordHash: hash });
  const bob = store.createAccount({ username: "bob", passwordHash: hash });
  store.initializeOwner(alice.username);
  const other = store.createChannel("other");
  store.setChannelMembership(other.id, bob.id, true);
  const human = (action, args = {}, accountId = alice.id, projectId = 1) => store.projectRequest({ accountId }, projectId, action, args);
  const doc = human("save_document", { request_key: requestKey(), title: "共有 <img src=x>", body: "共有の本文\n二行" });
  const hidden = human("save_document", { request_key: requestKey(), title: "HIDDEN_DOCUMENT", body: "HIDDEN_BODY" });
  const foreign = human("save_document", { request_key: requestKey(), title: "FOREIGN_DOCUMENT", body: "FOREIGN_BODY" }, bob.id, other.id);
  const proposal = human("propose_change", { request_key: requestKey(), kind: "decision", title: "明示決定", body: "決定本文" });
  human("resolve_proposal", { request_key: requestKey(), id: proposal.id, expected_revision: 1, status: "approved", reason: "합성 검토" });
  const decision = human("get_project_context").decisions[0];
  const issue = (accountId) => human("issue_connection", { request_key: requestKey(), label: "qa", document_ids: [doc.id], decision_ids: [decision.id], expires_at: "2026-12-02T00:00:00.000Z" }, accountId);
  const a = issue(alice.id); const b = issue(bob.id);
  const ai = (action, args = {}, connection = a, projectId = 1) => store.projectRequest({ bearer: connection.token }, projectId, action, args);
  return { store, db, dbPath, alice, bob, other, human, ai, a, b, doc, hidden, foreign, decision,
    setNow: (value) => { time = value; },
    expire: () => { time = "2026-12-03T00:00:00.000Z"; },
    async web(options = {}) {
      server ??= await startWeb({ store, port: 0, ...options });
      return `http://127.0.0.1:${server.address().port}`;
    },
  };
}

test("context・ID・新文書は明示許可のみ、会話・全体ボードを除外する", async (t) => {
  const f = await fixture(t);
  f.store.sendTeamMessage({ accountId: f.alice.id, text: "PRIVATE_CHAT", requestKey: "chat" });
  f.store.proposeDecision({ title: "GLOBAL_BOARD", decision: "GLOBAL_BODY" }, { createdBy: "alice", source: "web" });
  const context = f.ai("get_project_context");
  assert.deepEqual(context.documents.map((r) => r.id), [f.doc.id]);
  assert.deepEqual(context.decisions.map((r) => r.id), [f.decision.id]);
  assert.equal(/HIDDEN_|PRIVATE_CHAT|GLOBAL_|FOREIGN_/.test(JSON.stringify(context)), false);
  for (const n of [f.hidden.id, f.foreign.id, 99999]) denied(() => f.ai("get_context_document", { id: n }), 404);
  const added = f.human("save_document", { request_key: requestKey(), title: "NEW_PRIVATE", body: "NEW_BODY" });
  denied(() => f.ai("get_context_document", { id: added.id }), 404);
  denied(() => f.ai("get_project_context", {}, f.a, f.other.id), 403);
  denied(() => f.ai("get_project_context", { search: "HIDDEN" }), 400);
  denied(() => f.ai("list_audit"), 403);
  const dump = JSON.stringify(f.human("list_audit"));
  assert.equal(/HIDDEN_|共有|token|token_hash|PRIVATE_CHAT|GLOBAL_/.test(dump), false);
  assert.ok(!dump.includes(f.a.token));
  assert.ok(f.db.prepare("SELECT outcome FROM project_audit WHERE outcome='denied:404'").all().length >= 4);
});

test("연결 확인은 1MiB 초과 프로젝트에서도 인증한 범위의 요약만 반환한다", async (t) => {
  const f = await fixture(t);
  const document_ids = Array.from({ length: 100 }, (_, i) => f.human("save_document", {
    request_key: requestKey(), title: `문서 ${i}`, body: "한".repeat(4000),
  }).id);
  const c = f.human("issue_connection", { request_key: requestKey(), label: "large", document_ids,
    decision_ids: [f.decision.id, f.decision.id], expires_at: "2026-12-02T00:00:00.000Z" });
  assert.ok(Buffer.byteLength(JSON.stringify(f.ai("get_project_context", {}, c))) > 1024 * 1024);
  const base = await f.web();
  const url = `${base}/api/projects/1/connection-summary`;
  const headers = { Authorization: `Bearer ${c.token}` };
  const response = await fetch(url, { headers });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    project: { id: 1, name: "general" },
    access: { account_id: f.alice.id, connection_id: c.id },
    documentCount: 100, decisionCount: 1,
  });
  const audit = f.db.prepare("SELECT * FROM project_audit ORDER BY id DESC LIMIT 1").get();
  assert.equal(audit.action, "get_connection_summary");
  assert.equal(audit.returned_refs, "[]");
  const login = await postJson(`${base}/api/login`, { username: "alice", password });
  const Cookie = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetch(url, { headers: { Cookie } })).status, 403);
  assert.equal((await fetch(`${base}/api/projects/${f.other.id}/connection-summary`, { headers })).status, 403);
  f.human("revoke_connection", { request_key: requestKey(), id: c.id, expected_revision: 1 });
  assert.equal((await fetch(url, { headers })).status, 403);
});

test("발급 응답 유실은 같은 연결과 비밀 없는 영수증만 재전송한다", async (t) => {
  const f = await fixture(t);
  const args = { request_key: requestKey(), label: "lost-response", document_ids: [f.doc.id], decision_ids: [], expires_at: "2026-12-02T00:00:00.000Z" };
  const first = f.human("issue_connection", args);
  const receipt = f.human("issue_connection", args);
  assert.equal(receipt.id, first.id);
  assert.equal(receipt.token, null);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM ai_connections").get().n, 3);
  assert.ok(!f.db.prepare("SELECT result FROM project_requests WHERE request_key=?").get(args.request_key).result.includes(first.token));
  denied(() => f.human("issue_connection", { ...args, label: "changed" }), 409);
  f.human("revoke_connection", { request_key: requestKey(), id: first.id, expected_revision: first.revision });
  denied(() => f.human("issue_connection", args), 403);
  denied(() => f.ai("get_project_context", {}, first), 403);
  const replacement = f.human("issue_connection", { ...args, request_key: requestKey() });
  assert.notEqual(replacement.id, first.id);
  assert.notEqual(replacement.token, first.token);
  assert.ok(f.ai("get_project_context", {}, replacement).documents.length);
});

test("발급 재시도도 만료와 소속 철회·재가입을 다시 검사한다", async (t) => {
  const f = await fixture(t);
  const args = { request_key: requestKey(), label: "expiry", document_ids: [], decision_ids: [], expires_at: "2026-12-02T00:00:00.000Z" };
  f.human("issue_connection", args);
  f.store.setChannelMembership(1, f.alice.id, false);
  denied(() => f.human("issue_connection", args), 403);
  f.store.setChannelMembership(1, f.alice.id, true);
  denied(() => f.human("issue_connection", args), 403);
  const next = { ...args, request_key: requestKey() };
  f.human("issue_connection", next);
  f.expire();
  denied(() => f.human("issue_connection", next), 403);
});

test("AIは自分の接続作業だけ変更し、本人・revision・担当はサーバーが決める", async (t) => {
  const f = await fixture(t);
  denied(() => f.ai("create_task", task({ resources: [] })), 400);
  denied(() => f.human("create_task", task({ resources: [] })), 400);
  const created = f.ai("create_task", task());
  assert.equal(created.task.owner_account_id, f.alice.id);
  assert.equal(created.task.creator_connection_id, f.a.id);
  assert.equal(created.task.updated_by, f.alice.id);
  assert.equal(created.task.revision, 1);
  denied(() => f.ai("create_task", task({ owner_account_id: f.bob.id })), 403);
  denied(() => f.ai("create_task", task({ updated_by: f.bob.id })), 400);
  denied(() => f.ai("update_task", task({ id: created.task.id, expected_revision: 1 }), f.b), 403);
  denied(() => f.ai("append_task_entry", { request_key: requestKey(), id: created.task.id, expected_revision: 1, kind: "handoff", body: "no" }, f.b), 403);
  const humanTask = f.human("create_task", task());
  denied(() => f.ai("update_task", task({ id: humanTask.task.id, expected_revision: 1 })), 403);
  const updated = f.ai("update_task", task({ id: created.task.id, expected_revision: 1, status: "active" }));
  assert.equal(updated.task.revision, 2);
  const entry = f.ai("append_task_entry", { request_key: requestKey(), id: created.task.id, expected_revision: 2, kind: "handoff", body: "<script>literal</script>\nline" });
  assert.equal(entry.task_revision, 3);
  assert.equal(f.ai("list_tasks").tasks[0].entries[0].body, "<script>literal</script>\nline");
  f.human("update_task", task({ id: created.task.id, expected_revision: 3, owner_account_id: f.bob.id }));
  denied(() => f.ai("update_task", task({ id: created.task.id, expected_revision: 4 })), 403);
});

test("작업을 수정할 때 생략한 필드는 보존하고 명시한 빈 값은 반영한다", async (t) => {
  const f = await fixture(t);
  const fields = { description: "진행 중", links: ["https://example.test/pr/5"], status: "active" };
  const { task: created } = f.ai("create_task", task(fields));
  const edit = task({ id: created.id, expected_revision: 1, title: "새 제목" });
  const { task: updated } = f.ai("update_task", edit);
  assert.equal(updated.title, edit.title);
  for (const [field, value] of Object.entries(fields)) assert.deepEqual(updated[field], value);
  assert.deepEqual(f.ai("update_task", edit).task, updated);
  denied(() => f.ai("update_task", { ...edit, links: [] }), 409);
  const reset = { description: "", links: [], status: "planned" };
  const resetEdit = task({ id: created.id, expected_revision: 2 });
  const { task: cleared } = f.ai("update_task", { ...resetEdit, ...reset });
  for (const [field, value] of Object.entries(reset)) assert.deepEqual(cleared[field], value);
  denied(() => f.ai("update_task", resetEdit), 409);
});

test("구버전에서 기본값을 넣어 저장한 작업 수정 영수증도 같은 키로 재조회한다", async (t) => {
  const f = await fixture(t);
  const { task: created } = f.ai("create_task", task());
  const edit = task({ id: created.id, expected_revision: 1 });
  const result = f.ai("update_task", edit);
  const oldPayload = {
    a: { description: "", expected_revision: 1, id: created.id, links: [], request_key: edit.request_key,
      resources: [{ kind: "file", path: "src/a", repo_id: "app" }], status: "planned", title: edit.title },
    action: "update_task", projectId: 1,
  };
  const oldHash = createHash("sha256").update(JSON.stringify(oldPayload)).digest("hex");
  f.db.prepare("UPDATE project_requests SET fingerprint=? WHERE request_key=?").run(oldHash, edit.request_key);
  assert.deepEqual(f.ai("update_task", edit), result);
  denied(() => f.ai("update_task", { ...edit, status: "done" }), 409);
});

test("人だけが目標・文書・決定を変更し、提案承認は同じtransaction", async (t) => {
  const f = await fixture(t);
  const goal = f.human("save_goal", { request_key: requestKey(), expected_revision: 0, body: "目標" });
  for (const [action, args] of [["save_goal", { expected_revision: 1, body: "bad" }],
    ["save_document", { id: f.doc.id, expected_revision: 1, title: "bad", body: "bad" }],
    ["resolve_proposal", { id: 1, expected_revision: 1, status: "approved", reason: "합성 검토" }]]) {
    denied(() => f.ai(action, { request_key: requestKey(), ...args }), 403);
  }
  denied(() => f.ai("propose_change", { request_key: requestKey(), kind: "document", target_id: f.hidden.id, expected_revision: 1, title: "bad", body: "bad" }), 404);
  const proposal = f.ai("propose_change", { request_key: requestKey(), kind: "goal", expected_revision: goal.revision, title: "目標更新", body: "新目標" });
  assert.equal(f.ai("get_project_context").goal.body, "目標");
  f.human("resolve_proposal", { request_key: requestKey(), id: proposal.id, expected_revision: 1, status: "approved", reason: "합성 검토" });
  assert.equal(f.ai("get_project_context").goal.body, "新目標");
  const replacement = f.ai("propose_change", { request_key: requestKey(), kind: "decision", target_id: f.decision.id, expected_revision: 1, title: "新決定", body: "変更" });
  f.db.exec("CREATE TRIGGER fail_project_audit BEFORE INSERT ON project_audit BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
  const approve = { request_key: requestKey(), id: replacement.id, expected_revision: 1, status: "approved", reason: "합성 검토" };
  assert.throws(() => f.human("resolve_proposal", approve), /synthetic audit failure/);
  assert.equal(f.db.prepare("SELECT status FROM project_decisions WHERE id=?").get(f.decision.id).status, "approved");
  assert.equal(f.db.prepare("SELECT status FROM project_proposals WHERE id=?").get(replacement.id).status, "pending");
  f.db.exec("DROP TRIGGER fail_project_audit");
  f.human("resolve_proposal", approve);
  const decisions = f.human("get_project_context").decisions;
  assert.equal(decisions[0].status, "superseded");
  assert.equal(decisions[1].replaces_id, decisions[0].id);
  denied(() => f.ai("get_decision", { id: decisions[1].id }), 404);
});

test("同じキーは元の結果、本文違い・revision違いは409、再送も現在権限を確認", async (t) => {
  const f = await fixture(t); const args = task();
  const first = f.ai("create_task", args);
  assert.deepEqual(f.ai("create_task", args), JSON.parse(JSON.stringify(first)));
  denied(() => f.ai("create_task", { ...args, title: "different" }), 409);
  const edit = task({ id: first.task.id, expected_revision: 1 });
  f.ai("update_task", edit);
  assert.equal(f.ai("update_task", edit).task.revision, 2);
  denied(() => f.ai("update_task", { ...edit, request_key: requestKey() }), 409);
  f.human("update_task", task({ id: first.task.id, expected_revision: 2, owner_account_id: f.bob.id }));
  denied(() => f.ai("update_task", edit), 403);
  f.human("revoke_connection", { request_key: requestKey(), id: f.a.id, expected_revision: 1 });
  denied(() => f.ai("create_task", args), 403);
});

test("チャネル撤回・再加入とチーム撤回・再加入は旧接続を復活させない", async (t) => {
  const f = await fixture(t);
  f.store.setChannelMembership(1, f.alice.id, false);
  f.store.setChannelMembership(1, f.alice.id, true);
  denied(() => f.ai("get_project_context"), 403);
  f.store.setMembership("bob", false); f.store.setMembership("bob", true);
  denied(() => f.ai("get_project_context", {}, f.b), 403);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM ai_connections WHERE revoked_at IS NOT NULL").get().n, 2);
});

test("기존 팀 DB를 다시 열면 소속 철회로 실제 폐기된 연결만 한 번씩 감사한다", async (t) => {
  const f = await fixture(t);
  const old = f.human("issue_connection", { request_key: requestKey(), label: "old",
    document_ids: [], decision_ids: [], expires_at: "2026-12-02T00:00:00.000Z" });
  f.human("revoke_connection", { request_key: requestKey(), id: old.id, expected_revision: 1 });
  f.db.exec(`
    DROP TRIGGER revoke_team_connections_v2;
    DROP TRIGGER revoke_channel_connections_v2;
    CREATE TRIGGER revoke_team_connections AFTER UPDATE OF is_member ON team_accounts
      BEGIN SELECT RAISE(ABORT, 'legacy team trigger'); END;
    CREATE TRIGGER revoke_channel_connections AFTER DELETE ON channel_members
      BEGIN SELECT RAISE(ABORT, 'legacy channel trigger'); END;
  `);
  const migrated = openStore(f.dbPath, undefined, { mode: "team" });
  try {
    for (let i = 0; i < 2; i++) {
      migrated.setChannelMembership(1, f.alice.id, false);
      migrated.setChannelMembership(1, f.alice.id, true);
      migrated.setMembership("bob", false);
      migrated.setMembership("bob", true);
    }
    migrated.setChannelMembership(1, f.bob.id, false);
  } finally { migrated.close(); }
  const events = f.db.prepare(`SELECT a.connection_id,a.created_at,c.revoked_at,c.revision
    FROM project_audit a JOIN ai_connections c ON c.id=a.connection_id
    WHERE a.action='membership_revoke' ORDER BY a.id`).all();
  assert.deepEqual(events.map((e) => e.connection_id), [f.a.id, f.b.id]);
  for (const event of events) {
    assert.equal(event.created_at, event.revoked_at);
    assert.equal(event.revision, 2);
  }
});

test("期限切れは照会と再送を拒否する", async (t) => {
  const f = await fixture(t); const args = task(); f.ai("create_task", args);
  f.expire();
  denied(() => f.ai("get_project_context"), 403);
  denied(() => f.ai("create_task", args), 403);
});

test("만료 초·소수 표기는 정규화하고 정확한 경계와 HTTP 재전송을 거부한다", async (t) => {
  const f = await fixture(t); const base = await f.web();
  for (const expires_at of ["2026-12-01T01:00:01Z", "2026-12-01T01:00:01.0Z", "2026-12-01T01:00:01.1Z", "2026-12-01T01:00:01.100Z"]) {
    f.setNow("2026-12-01T01:00:00.999Z");
    const args = { request_key: requestKey(), label: "expiry-boundary", document_ids: [], decision_ids: [], expires_at };
    const c = f.human("issue_connection", args), canonical = new Date(expires_at).toISOString();
    assert.equal(c.expires_at, canonical);
    assert.equal(f.db.prepare("SELECT expires_at FROM ai_connections WHERE id=?").get(c.id).expires_at, canonical);
    // Simulate a pre-fix row and receipt without migrating any real database.
    f.db.prepare("UPDATE ai_connections SET expires_at=? WHERE id=?").run(expires_at, c.id);
    const write = task(); f.ai("create_task", write, c);
    assert.equal(f.human("issue_connection", args).token, null);
    if (expires_at !== canonical) denied(() => f.human("issue_connection", { ...args, expires_at: canonical }), 409);
    f.setNow(new Date(Date.parse(expires_at) - 1).toISOString());
    assert.equal((await fetch(`${base}/api/projects/1/context`, { headers: { Authorization: `Bearer ${c.token}` } })).status, 200);
    for (const now of [canonical, "2026-12-01T01:00:01.500Z"]) {
      f.setNow(now);
      denied(() => f.ai("get_project_context", {}, c), 403);
      denied(() => f.ai("create_task", write, c), 403);
      denied(() => f.human("issue_connection", args), 403);
      denied(() => f.human("issue_connection", { ...args, request_key: requestKey() }), 400);
      assert.equal((await fetch(`${base}/api/projects/1/context`, { headers: { Authorization: `Bearer ${c.token}` } })).status, 403);
      assert.equal((await postJson(`${base}/api/projects/1/tasks`, write, { Authorization: `Bearer ${c.token}` })).status, 403);
    }
  }
});

test("발급은 UTC만 받고 30일 이내만 허용하며 잘못된 시각은 닫힌다", async (t) => {
  const f = await fixture(t);
  const issue = (expires_at) => f.human("issue_connection", { request_key: requestKey(), label: "time-contract", document_ids: [], decision_ids: [], expires_at });
  for (const value of ["2026-12-01T00:00:00Z", "2026-11-30T23:59:59.9Z", "2026-12-31T00:00:00.001Z",
    "2026-02-30T00:00:00Z", "2026-12-01T25:00:00Z", "2026-12-02T00:00:00.Z", "2026-12-02", "garbage",
    "2026-12-02T00:00:00", "2026-12-02T09:00:00+09:00", "2026-12-01T19:00:00-05:00"]) denied(() => issue(value), 400);
  assert.equal(issue("2026-12-31T00:00:00Z").expires_at, "2026-12-31T00:00:00.000Z");
  assert.equal(issue("2026-12-02T00:00:00.123456Z").expires_at, "2026-12-02T00:00:00.123Z");
  f.setNow("invalid-clock");
  denied(() => issue("2026-12-02T00:00:00Z"), 400);
  denied(() => f.ai("get_project_context"), 403);
});

test("기존 DB 오프셋은 같은 시간값으로 검사하고 잘못된 값은 인증·발급 재시도에서 거부한다", async (t) => {
  const f = await fixture(t); const base = await f.web();
  const args = { request_key: requestKey(), label: "legacy-offset", document_ids: [], decision_ids: [], expires_at: "2026-12-01T01:00:01Z" };
  const c = f.human("issue_connection", args);
  for (const value of ["2026-12-01T10:00:01+09:00", "2026-11-30T20:00:01.0-05:00"]) {
    f.db.prepare("UPDATE ai_connections SET expires_at=? WHERE id=?").run(value, c.id);
    f.setNow("2026-12-01T01:00:00.999Z");
    assert.equal(f.human("issue_connection", args).id, c.id);
    assert.equal((await fetch(`${base}/api/projects/1/context`, { headers: { Authorization: `Bearer ${c.token}` } })).status, 200);
    for (const now of ["2026-12-01T01:00:01Z", "2026-12-01T01:00:01.500Z"]) {
      f.setNow(now);
      denied(() => f.ai("get_project_context", {}, c), 403);
      denied(() => f.human("issue_connection", args), 403);
    }
  }
  f.setNow("2026-12-01T00:00:00.000Z");
  for (const value of ["garbage", "2026-02-30T01:00:01Z", "2026-12-02", "2026-12-02T00:00:00", "2026-12-02T00:00:00+25:00"]) {
    f.db.prepare("UPDATE ai_connections SET expires_at=? WHERE id=?").run(value, c.id);
    denied(() => f.ai("get_project_context", {}, c), 403);
    denied(() => f.human("issue_connection", args), 403);
    assert.equal((await fetch(`${base}/api/projects/1/context`, { headers: { Authorization: `Bearer ${c.token}` } })).status, 403);
  }
});

test("資源境界・終了状態・別repo・他プロジェクトの情報を区別", async (t) => {
  const f = await fixture(t);
  const a = f.ai("create_task", task({ resources: [resource("src/a", "dir")] }));
  assert.equal(f.ai("check_scope_overlap", { resources: [resource("src/ab")] }).tasks.length, 0);
  assert.equal(f.ai("check_scope_overlap", { resources: [resource("src/a/file.js")] }).tasks.length, 1);
  assert.equal(f.ai("check_scope_overlap", { resources: [resource("src/a", "file", "other")] }).tasks.length, 0);
  const b = f.ai("create_task", task({ resources: [resource("src/a/file.js")] }), f.b);
  assert.equal(b.overlaps.tasks[0].id, a.task.id);
  f.ai("update_task", task({ id: a.task.id, expected_revision: 1, status: "done", resources: [resource("src/a", "dir")] }));
  assert.equal(f.ai("check_scope_overlap", { resources: [resource("src/a/other.js")] }).tasks.length, 0);
  f.human("create_task", task({ title: "FOREIGN_TASK_OWNER", resources: [resource("hidden", "dir")] }), f.bob.id, f.other.id);
  const result = f.ai("check_scope_overlap", { resources: [resource("hidden/file.js")] });
  assert.deepEqual(result, { tasks: [], hidden_overlap: true, warning_only: true });
  assert.equal(/FOREIGN|owner|hidden\/file/.test(JSON.stringify(result)), false);
  for (const path of ["", "/a", "../a", "a/../b", "a//b", "a/", "a/*", "a\\b", ".", "a/./b", "a\u0000b"]) {
    denied(() => f.ai("create_task", task({ resources: [resource(path)] })), 400);
  }
  denied(() => f.ai("create_task", task({ resources: [] })), 400);
  denied(() => f.ai("create_task", task({ links: ["javascript:alert(1)"] })), 400);
});

test("同時HTTP登録の後発は警告を返し、同時revision変更は一件だけ成功", async (t) => {
  const f = await fixture(t); const base = await f.web();
  const headers = { Authorization: `Bearer ${f.a.token}` };
  const [r1, r2] = await Promise.all([postJson(`${base}/api/projects/1/tasks`, task(), headers), postJson(`${base}/api/projects/1/tasks`, task(), headers)]);
  assert.equal(r1.status, 200); assert.equal(r2.status, 200);
  const rows = await Promise.all([r1.json(), r2.json()]);
  assert.deepEqual(rows.map((r) => r.overlaps.tasks.length).sort(), [0, 1]);
  const args = { id: rows[0].task.id, expected_revision: 1 };
  const responses = await Promise.all(["first", "second"].map((title) => {
    const body = task({ ...args, title }); delete body.id;
    return postJson(`${base}/api/projects/1/tasks/${args.id}`, body, headers);
  }));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
});

test("本文受信中の撤回後は照会・書込・再送の応答を出さない", async (t) => {
  const f = await fixture(t); const base = await f.web();
  const body = JSON.stringify(task());
  let req;
  const result = new Promise((resolve, reject) => {
    req = httpRequest(`${base}/api/projects/1/tasks`, { method: "POST", headers: {
      Authorization: `Bearer ${f.a.token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body),
    } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject); req.flushHeaders(); req.write(body.slice(0, 5));
  });
  await new Promise((r) => setImmediate(r));
  f.human("revoke_connection", { request_key: requestKey(), id: f.a.id, expected_revision: 1 });
  req.end(body.slice(5));
  assert.equal(await result, 403);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM project_tasks").get().n, 0);
});

test("Cookie/Bearer分離・Host/Origin・サイズ制限・未知フィルター・監査を維持", async (t) => {
  const f = await fixture(t); const base = await f.web();
  const response = await postJson(`${base}/api/login`, { username: "alice", password });
  const Cookie = response.headers.get("set-cookie").split(";")[0];
  const Authorization = `Bearer ${f.a.token}`;
  for (const path of ["/api/messages", "/api/decisions", "/api/session", "/api/events?after_id=0"]) {
    assert.equal((await fetch(base + path, { headers: { Cookie, Authorization } })).status, 403);
  }
  assert.equal((await fetch(`${base}/api/projects/1/context`, { headers: { Cookie, Authorization: "Bearer invalid" } })).status, 403);
  assert.equal((await fetch(`${base}/api/projects/1/context?search=HIDDEN`, { headers: { Authorization } })).status, 400);
  assert.equal((await postJson(`${base}/api/projects/1/tasks`, task(), { Authorization, Origin: "https://evil.example" })).status, 403);
  const hostStatus = await new Promise((resolve, reject) => {
    const req = httpRequest(`${base}/api/projects/1/context`, { headers: { Authorization, Host: "evil.example" } }, (res) => {
      res.resume(); resolve(res.statusCode);
    }); req.on("error", reject); req.end();
  });
  assert.equal(hostStatus, 403);
  assert.equal((await postJson(`${base}/api/projects/1/tasks`, { data: "x".repeat(17000) }, { Authorization })).status, 413);
  const list = await (await fetch(`${base}/api/projects/1/connections`, { headers: { Cookie } })).json();
  assert.equal(list.connections.length, 1);
  assert.equal(/token|hash/.test(JSON.stringify(list)), false);
  const other = await fetch(`${base}/api/projects/1/connections/${f.b.id}/revoke`, { method: "POST", headers: { Cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ request_key: requestKey(), expected_revision: 1 }) });
  assert.equal(other.status, 404);
});

test("監査保存失敗で作業・request_keyをrollbackし、同じキーを再使用できる", async (t) => {
  const f = await fixture(t); const args = task();
  f.db.exec("CREATE TRIGGER fail_project_audit BEFORE INSERT ON project_audit BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END");
  assert.throws(() => f.ai("create_task", args), /synthetic audit failure/);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM project_tasks").get().n, 0);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM project_requests WHERE request_key=?").get(args.request_key).n, 0);
  f.db.exec("DROP TRIGGER fail_project_audit");
  assert.equal(f.ai("create_task", args).task.revision, 1);
});

test("旧DBの追加移行失敗は以前のメッセージと識別子を保全", (t) => {
  const { dbPath, cleanup } = tempDbPath(); t.after(cleanup);
  const old = openStore(dbPath); old.postMessage({ author: "old", kind: "human", text: "preserved" }); old.close();
  const db = new DatabaseSync(dbPath); t.after(() => db.close());
  db.exec("CREATE TABLE project_tasks(fixture TEXT)");
  assert.throws(() => openStore(dbPath, undefined, { mode: "team" }), /no such column/);
  assert.equal(db.prepare("PRAGMA application_id").get().application_id, 0);
  assert.equal(db.prepare("SELECT text FROM messages").get().text, "preserved");
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='team_accounts'").get(), undefined);
});

test("接続ファイルは0600本人のみ、URL・DB直結を許可しない", async (t) => {
  const f = await fixture(t); const path = `${f.dbPath}.secret`;
  writeFileSync(path, f.a.token, { mode: 0o600 });
  assert.ok((await readConnectionSecret(path)) === f.a.token);
  chmodSync(path, 0o644); await assert.rejects(readConnectionSecret(path), /0600/);
  assert.throws(() => createTeamMcp({ baseUrl: "http://evil.example", projectId: 1, tokenFile: path }));
  const source = readFileSync(new URL("../src/team-mcp.js", import.meta.url), "utf8");
  assert.equal(/openStore|node:sqlite|BOARD_DB|AGENT_NAME/.test(source), false);
  const local = spawnSync(process.execPath, [fileURLToPath(new URL("../src/server.js", import.meta.url))], {
    env: { ...process.env, BOARD_DB: f.dbPath }, encoding: "utf8", timeout: 5000,
  });
  assert.notEqual(local.status, 0); assert.match(local.stderr, /팀 DB/);
});

test("SDKクライアント2個が実stdio→HTTPで照会→作業→重複→引継ぎ→撤回", { timeout: 20000 }, async (t) => {
  const f = await fixture(t); const base = await f.web();
  const clients = [];
  t.after(async () => { for (const c of clients) await c.close(); });
  for (const connection of [f.a, f.b]) {
    const path = `${f.dbPath}.${connection.id}.secret`;
    writeFileSync(path, connection.token, { mode: 0o600 });
    const client = new Client({ name: "synthetic-sdk", version: "1" }); clients.push(client);
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/team-mcp.js", import.meta.url))],
      env: { ...process.env, LINKER_TEAM_URL: base, LINKER_PROJECT_ID: "1", LINKER_TOKEN_FILE: path, AGENT_NAME: "forged" }, stderr: "pipe" }));
  }
  const call = async (client, name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: r.isError === true, data: JSON.parse(r.content[0].text) };
  };
  assert.equal(clients[0].getServerVersion().version, JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version);
  assert.equal((await clients[0].listTools()).tools.length, 14);
  for (const client of clients) {
    const context = await call(client, "get_project_context");
    assert.equal(context.error, false); assert.equal(context.data.documents.length, 1);
    assert.equal((await call(client, "get_context_document", { id: f.hidden.id })).error, true);
  }
  const first = await call(clients[0], "create_task", task({ status: "active", description: "SDK", links: ["https://example.test/1"] }));
  assert.equal(first.error, false);
  assert.equal(first.data.task.owner_account_id, f.alice.id);
  const race = await call(clients[1], "start_work", task());
  assert.equal(race.error, true);
  assert.equal(race.data.code, "SCOPE_CONFLICT");
  assert.equal(race.data.conflicts[0].owner, "alice");
  const second = await call(clients[1], "create_task", task());
  assert.equal(second.error, false); assert.equal(second.data.overlaps.tasks[0].id, first.data.task.id);
  assert.equal((await call(clients[1], "check_scope_overlap", { resources: [resource()] })).data.tasks.length, 2);
  const handed = await call(clients[0], "append_task_entry", { request_key: requestKey(), expected_revision: 1, id: first.data.task.id, kind: "handoff", body: "合成引継ぎ" });
  assert.equal(handed.error, false);
  assert.equal((await call(clients[1], "list_tasks")).data.tasks[0].entries[0].body, "合成引継ぎ");
  const update = await call(clients[0], "update_task", task({ id: first.data.task.id, expected_revision: 2, status: "done" }));
  assert.equal(update.error, false);
  assert.equal(update.data.task.description, "SDK");
  assert.deepEqual(update.data.task.links, ["https://example.test/1"]);
  f.human("set_rule", { id: f.doc.id, request_key: requestKey(), expected_revision: 0, document_revision: 1, enabled: true });
  const sent = await call(clients[0], "request_work", { request_key: requestKey(), title: "SDK review",
    recipient_account_id: f.bob.id, review_task_id: first.data.task.id });
  assert.equal(sent.error, false);
  const received = (await call(clients[1], "list_tasks")).data.work_requests[0];
  assert.equal(received.id, sent.data.request.id);
  const accepted = await call(clients[1], "respond_work_request", { request_key: requestKey(),
    id: received.id, expected_revision: received.revision, decision: "accept" });
  assert.equal(accepted.error, false);
  assert.equal(accepted.data.task.creator_connection_id, f.b.id);
  assert.equal(accepted.data.brief.rules[0].document.body, f.doc.body);
  assert.equal(accepted.data.brief.related_tasks[0].id, first.data.task.id);
  const reviewed = await call(clients[1], "finish_work", { request_key: requestKey(),
    id: accepted.data.task.id, expected_revision: 1, result: "SDK verified", status: "done" });
  assert.equal(reviewed.error, false);
  const receipt = (await call(clients[0], "get_task_brief", { id: first.data.task.id })).data.work_requests[0];
  assert.equal(receipt.task_id, accepted.data.task.id);
  assert.equal(receipt.review.status, "done");
  assert.equal(receipt.review.latest_result.body, "SDK verified");
  const proposal = await call(clients[1], "propose_change", { request_key: requestKey(), kind: "document", target_id: f.doc.id, expected_revision: 1, title: "合成提案", body: "提案内容" });
  assert.equal(proposal.error, false);
  assert.equal((await call(clients[0], "get_decision", { id: f.decision.id })).error, false);
  for (const [connection, account] of [[f.a, f.alice], [f.b, f.bob]]) {
    f.human("revoke_connection", { request_key: requestKey(), expected_revision: 1, id: connection.id }, account.id);
  }
  for (const client of clients) assert.equal((await call(client, "get_project_context")).error, true);
});

test("지정된 다음 연결만 폐기 이후에도 공유 인계에서 자기 후속 작업을 등록한다", async (t) => {
  const f = await fixture(t);
  const { task: original } = f.ai("create_task", task());
  const handoff = { result: "합성 결과", remaining_work: "검토", blocked_points: "", next_account_id: f.bob.id,
    evidence: [{ kind: "document", id: f.doc.id }] };
  const { entry } = f.ai("append_task_entry", { request_key: requestKey(), id: original.id, expected_revision: 1,
    kind: "handoff", body: "공유 인계", handoff, task_status: "done" });
  assert.equal(entry.structured_handoff, true);
  assert.deepEqual(entry.handoff, handoff);
  denied(() => f.ai("create_task", task({ source_handoff_id: entry.id })), 403);
  f.human("revoke_connection", { request_key: requestKey(), id: f.a.id, expected_revision: f.a.revision });
  denied(() => f.ai("list_tasks"), 403);
  const preserved = f.ai("list_tasks", {}, f.b).tasks.find((row) => row.id === original.id);
  assert.equal(preserved.status, "done");
  assert.equal(preserved.owner_account_id, f.alice.id);
  assert.equal(preserved.entries[0].id, entry.id);
  const args = task({ source_handoff_id: entry.id });
  const { task: followup } = f.ai("create_task", args, f.b);
  assert.equal(followup.source_handoff_id, entry.id);
  assert.equal(followup.owner_account_id, f.bob.id);
  assert.equal(followup.creator_connection_id, f.b.id);
  assert.equal(f.ai("create_task", args, f.b).task.id, followup.id);
});


test("결정 담당자는 프로젝트 소속 사람만 지정하고 승인·교체 이력에 남는다", async (t) => {
  const { human, ai, bob, store } = await fixture(t);
  const create = (extra) => ({ kind: "decision", title: "담당 결정", body: "합성", request_key: requestKey(), ...extra });
  const approve = (row) => human("resolve_proposal", { request_key: requestKey(), id: row.id, expected_revision: row.revision, status: "approved", reason: "검토" });
  denied(() => ai("propose_change", create({ assignee_account_id: bob.id })), 403);
  denied(() => human("propose_change", create({ assignee_account_id: 9999 })), 400);
  const proposal = human("propose_change", create({ assignee_account_id: bob.id }));
  approve(proposal);
  const old = human("get_project_context").decisions.find((r) => r.source_proposal_id === proposal.id);
  assert.equal(old.assignee_account_id, bob.id);
  const replacement = human("propose_change", create({ target_id: old.id, expected_revision: old.revision }));
  assert.equal(replacement.assignee_account_id, bob.id);
  approve(replacement);
  const records = human("get_project_context").decisions;
  assert.equal(records.find((r) => r.id === old.id).status, "superseded");
  assert.equal(records.find((r) => r.replaces_id === old.id).assignee_account_id, bob.id);
  const stale = human("propose_change", create({ assignee_account_id: bob.id }));
  store.setChannelMembership(1, bob.id, false);
  denied(() => approve(stale), 409);
});

test("LINKER_LANG=en stdio MCP 프로세스는 영문 도구 14개와 영문 오류 메시지를 반환한다", { timeout: 15000 }, async (t) => {
  const f = await fixture(t);
  const base = await f.web();
  const path = `${f.dbPath}.en-stdio.secret`;
  writeFileSync(path, f.a.token, { mode: 0o600 });
  const client = new Client({ name: "en-stdio-test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../src/team-mcp.js", import.meta.url))],
    env: { ...process.env, LINKER_TEAM_URL: base, LINKER_PROJECT_ID: "1", LINKER_TOKEN_FILE: path, LINKER_LANG: "en" },
    stderr: "pipe",
  }));
  t.after(async () => { await client.close(); });

  const { tools } = await client.listTools();
  assert.equal(tools.length, 14);
  for (const tool of tools) {
    assert.match(tool.description, /Use only information authorized for this connection\./);
    assert.doesNotMatch(tool.description, /[\uAC00-\uD7A3]/);
  }
  const ok = await client.callTool({ name: "get_project_context", arguments: {} });
  assert.notEqual(ok.isError, true);
  assert.equal(JSON.parse(ok.content[0].text).documents.length, 1);

  const deniedDoc = await client.callTool({ name: "get_context_document", arguments: { id: f.hidden.id } });
  assert.equal(deniedDoc.isError, true);
  assert.equal(JSON.parse(deniedDoc.content[0].text).error, "This item is unavailable.");

  const invalid = await client.callTool({
    name: "create_task",
    arguments: { request_key: "bad-path", title: "Bad task", resources: [{ repo_id: "app", kind: "file", path: "/abs/path" }] },
  });
  assert.equal(invalid.isError, true);
  assert.match(invalid.content[0].text, /A relative POSIX path is required\./);
});

test("work lifecycle checks scope ownership, authorized evidence and handoff revisions", async (t) => {
  const f = await fixture(t);
  const { id: humanTask } = f.human("create_task", task({ evidence: [
    { kind: "document", id: f.doc.id }, { kind: "document", id: f.hidden.id }, { kind: "decision", id: f.decision.id },
  ] })).task;
  const brief = f.ai("get_task_brief", { id: humanTask });
  assert.deepEqual(brief.references.map(r => r.body), ["共有の本文\n二行", "決定本文"]);
  assert.doesNotMatch(JSON.stringify(brief), /HIDDEN_/);
  const args = task();
  const start = f.ai("start_work", args);
  const { id, revision: expected_revision } = start.task;
  assert.equal(start.task.status, "active");
  assert.deepEqual(f.ai("start_work", args), start);
  const snapshot = { id, expected_revision, repo_id: "app", paths: ["new.js"], truncated: false };
  denied(() => f.ai("report_git_scope", snapshot, f.b), 403);
  denied(() => f.ai("report_git_scope", { ...snapshot, repo_id: "unrelated" }), 403);
  denied(() => f.ai("report_git_scope", { ...snapshot, paths: ["../path"] }), 400);
  f.ai("report_git_scope", snapshot);
  const finish = { id, expected_revision, request_key: requestKey(), result: "partial", status: "blocked",
    handoff: { remaining_work: "test", blocked_points: "needs review", next_account_id: f.bob.id } };
  denied(() => f.ai("finish_work", finish, f.b), 403);
  const result = f.ai("finish_work", finish);
  assert.deepEqual(f.ai("finish_work", finish), result);
  assert.equal(result.task_revision, 2);
  const after = f.ai("get_task_brief", { id });
  assert.equal(after.task.blocked_reason, "needs review");
  assert.deepEqual(after.task.resources, args.resources);
  assert.equal(after.entries.length, 1);
  denied(() => f.ai("start_work", args), 409);
  denied(() => f.ai("report_git_scope", snapshot), 409);
  denied(() => f.ai("report_git_scope", { ...snapshot, expected_revision: 2 }), 403);
  const next = task({ source_handoff_id: result.entry.id });
  denied(() => f.ai("start_work", next), 403);
  const follow = f.ai("start_work", next, f.b);
  assert.equal(f.ai("get_task_brief", { id: follow.task.id }, f.b).source_handoff.handoff.result, "partial");
});

test("stdio Git changes trigger project events and an overlap without exporting file contents", { timeout: 30000 }, async t => {
  const f = await fixture(t);
  const base = await f.web();
  const root = join(dirname(f.dbPath), "worktree");
  assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
  writeFileSync(join(root, "prior.js"), "pre-existing");
  const path = f.dbPath + ".token";
  writeFileSync(path, f.a.token, { mode: 0o600 });
  const client = new Client({ name: "git-qa", version: "1" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/team-mcp.js", import.meta.url))],
    env: { ...process.env, LINKER_TEAM_URL: base, LINKER_PROJECT_ID: "1", LINKER_TOKEN_FILE: path, LINKER_GIT_ROOT: root, LINKER_REPO_ID: "app" }, stderr: "pipe" }));
  assert.match(client.getInstructions(), /repo_id = app/);
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const login = await postJson(base + "/api/login", { username: "bob", password });
  const headers = { Cookie: login.headers.get("set-cookie").split(";")[0] };
  const url = base + "/api/projects/1";
  const { task_version } = await (await fetch(url + "/tasks", { headers })).json();
  const stream = await fetch(url + "/activity", { headers, signal: AbortSignal.timeout(20000) });
  const reader = stream.body.getReader();
  const event = async () => new TextDecoder().decode((await reader.read()).value);
  try {
    assert.match(await event(), new RegExp("event: tasks\\ndata: " + task_version));
    const args = task();
    const start = await call("start_work", args);
    assert.equal(start.git_tracking, "watching");
    const { id } = start.task;
    const started = await event();
    assert.ok(!started.includes(task_version));
    writeFileSync(join(root, "other.js"), "PRIVATE_TEST_DATA");
    writeFileSync(join(root, ".env"), "PRIVATE_TEST_DATA");
    await call("start_work", args);
    const observed = await event();
    assert.match(observed, /^event: tasks\ndata: [a-f0-9]{64}\n\n$/);
    assert.notEqual(started, observed);
    const brief = await call("get_task_brief", { id });
    assert.deepEqual(brief.task.git_scope.paths, ["other.js"]);
    assert.doesNotMatch(JSON.stringify(brief), /PRIVATE_TEST_DATA/);
    const query = { resources: [resource("other.js")] };
    assert.equal(f.ai("check_scope_overlap", query, f.b).tasks[0].id, id);
    writeFileSync(join(root, "final.js"), "done");
    await call("finish_work", { id, request_key: requestKey(), expected_revision: 1, result: "tested", status: "done" });
    const done = await call("get_task_brief", { id });
    assert.deepEqual(done.task.git_scope.paths, ["final.js", "other.js"]);
    assert.equal(done.task.status, "done");
    assert.equal(f.ai("check_scope_overlap", query, f.b).tasks.length, 0);
  } finally { await reader.cancel(); }
});

test("work requests bind the recipient, check the live prerequisite and create exactly one task", async t => {
  const f = await fixture(t);
  const original = f.ai("start_work", task()).task;
  const before = f.store.taskVersion(1);
  const input = { request_key: requestKey(), recipient_account_id: f.bob.id, title: "Review cart",
    description: "REQUEST_CONTENT", review_task_id: original.id, depends_on_task_id: original.id };
  const { request } = f.ai("request_work", input);
  assert.equal(request.status, "pending");
  assert.deepEqual(request.resources, original.resources);
  assert.notEqual(f.store.taskVersion(1), before);
  assert.equal(f.ai("request_work", input).request.id, request.id);
  assert.equal(f.ai("list_tasks", {}, f.b).tasks.length, 1);
  assert.equal(f.human("list_tasks", {}, f.bob.id, f.other.id).work_requests.length, 0);
  const accept = { request_key: requestKey(), id: request.id, decision: "accept", expected_revision: 1 };
  denied(() => f.human("respond_work_request", accept), 403);
  denied(() => f.ai("respond_work_request", accept), 403);
  denied(() => f.ai("respond_work_request", { ...accept, decision: "cancel" }, f.b), 403);
  denied(() => f.human("respond_work_request", accept, f.bob.id, f.other.id), 404);
  denied(() => f.ai("respond_work_request", accept, f.b), 409);
  f.ai("finish_work", { id: original.id, request_key: requestKey(), expected_revision: 1, status: "done", result: "ok" });
  const pending = f.store.taskVersion(1);
  const result = f.ai("respond_work_request", accept, f.b);
  assert.notEqual(f.store.taskVersion(1), pending);
  assert.equal(result.task.owner_account_id, f.bob.id);
  assert.equal(result.task.creator_connection_id, f.b.id);
  assert.equal(result.task.status, "active");
  assert.equal(result.request.task_id, result.task.id);
  assert.deepEqual(f.ai("respond_work_request", accept, f.b), result);
  denied(() => f.ai("respond_work_request", { ...accept, request_key: requestKey(), expected_revision: 2 }, f.b), 409);
  assert.equal(f.human("list_tasks").tasks.length, 2);
  assert.equal(f.ai("get_task_brief", { id: result.task.id }).work_requests[0].review_task_id, original.id);
  assert.equal(f.ai("get_task_brief", { id: original.id }).task.status, "done");
  const audit = f.human("list_audit").audit;
  assert.ok(audit.some(row => row.action === "request_work" && row.target_id === request.id &&
    row.returned_refs.some(ref => ref.kind === "work_request" && ref.source_id === request.id)));
  assert.doesNotMatch(JSON.stringify(audit), /REQUEST_CONTENT/);
});

test("request validation, sender cancellation, decline and membership loss", async t => {
  const f = await fixture(t);
  const other = f.human("create_task", task(), f.bob.id, f.other.id).task;
  const send = extra => f.human("request_work", task({ recipient_account_id: f.bob.id, ...extra })).request;
  denied(() => send({ recipient_account_id: f.alice.id }), 400);
  denied(() => send({ recipient_account_id: 999 }), 400);
  denied(() => send({ resources: undefined }), 400);
  denied(() => send({ review_task_id: other.id }), 404);
  denied(() => send({ depends_on_task_id: other.id }), 404);
  const response = (row, decision) => ({ request_key: requestKey(), expected_revision: 1, id: row.id, decision, note: "reschedule" });
  const first = send();
  denied(() => f.ai("respond_work_request", response(first, "cancel")), 403);
  const cancel = f.human("respond_work_request", response(first, "cancel"));
  assert.equal(cancel.request.status, "cancelled");
  denied(() => f.ai("respond_work_request", response(first, "accept"), f.b), 409);
  const second = send();
  const decline = f.human("respond_work_request", response(second, "decline"), f.bob.id);
  assert.equal(decline.request.status, "declined");
  assert.equal(decline.request.response_note, "reschedule");
  const third = send();
  f.store.setChannelMembership(1, f.alice.id, false);
  denied(() => f.ai("respond_work_request", response(third, "accept"), f.b), 409);
  assert.equal(f.ai("list_tasks", {}, f.b).tasks.length, 0);
});

test("two simultaneous acceptances cannot double-book a request, even after an audit failure", async t => {
  const f = await fixture(t);
  const base = await f.web();
  const { request } = f.ai("request_work", task({ recipient_account_id: f.bob.id }));
  const body = { request_key: requestKey(), decision: "accept", expected_revision: 1 };
  f.db.exec("CREATE TRIGGER fail_response BEFORE INSERT ON project_audit WHEN NEW.action='respond_work_request' AND NEW.outcome='ok' BEGIN SELECT RAISE(ABORT,'audit failure'); END");
  assert.throws(() => f.ai("respond_work_request", { ...body, id: request.id }, f.b), /audit failure/);
  f.db.exec("DROP TRIGGER fail_response");
  assert.equal(f.ai("list_tasks").work_requests[0].status, "pending");
  assert.equal(f.ai("list_tasks").tasks.length, 0);
  const send = key => postJson(base + "/api/projects/1/work-requests/" + request.id + "/respond",
    { ...body, request_key: key }, { Authorization: "Bearer " + f.b.token });
  const results = await Promise.all([send(body.request_key), send(requestKey())]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal(f.ai("list_tasks").tasks.length, 1);
});

test("팀 규칙은 승인한 버전과 문서 권한을 모두 확인하고 작업 재시도에서도 다시 읽는다", async t => {
  const f = await fixture(t);
  const args = { id: f.doc.id, request_key: requestKey(), enabled: true, expected_revision: 0, document_revision: 1 };
  denied(() => f.ai("set_rule", args), 403);
  denied(() => f.human("set_rule", { ...args, id: f.foreign.id }), 404);
  denied(() => f.human("set_rule", args, f.bob.id), 403);
  const role = f.db.prepare("UPDATE team_accounts SET role=? WHERE id=?");
  role.run("approver", f.bob.id);
  const version = f.store.taskVersion(1);
  const rule = f.human("set_rule", args, f.bob.id);
  assert.notEqual(f.store.taskVersion(1), version);
  assert.deepEqual(f.human("set_rule", args, f.bob.id), rule);
  role.run("member", f.bob.id);
  denied(() => f.human("set_rule", args, f.bob.id), 403);
  f.human("set_rule", { ...args, id: f.hidden.id, request_key: requestKey() });
  assert.deepEqual(f.ai("get_project_context").rules.map(r => r.document_id), [f.doc.id]);
  const start = task();
  const { brief } = f.ai("start_work", start);
  assert.deepEqual(brief.rules.map(r => r.document.body), [f.doc.body]);
  assert.doesNotMatch(JSON.stringify(brief), /HIDDEN_/);
  const receipt = f.db.prepare("SELECT result FROM project_requests WHERE actor=? AND request_key=?").get("ai:" + f.a.id, start.request_key);
  assert.equal(JSON.parse(receipt.result).brief, undefined);
  const audit = f.human("list_audit").audit.find(r => r.action === "start_work");
  assert.ok(audit.returned_refs.some(r => r.kind === "rule" && r.source_id === f.doc.id));
  f.human("save_document", { request_key: requestKey(), id: f.doc.id, expected_revision: 1, title: "edited", body: "new version" }, f.bob.id);
  assert.equal(f.human("get_project_context").rules[0].active, false);
  assert.deepEqual(f.ai("start_work", start).brief.rules, []);
  denied(() => f.human("set_rule", { ...args, expected_revision: 1 }), 409);
  denied(() => f.human("set_rule", { ...args, document_revision: 2 }), 409);
  const renew = { ...args, expected_revision: 1, document_revision: 2 };
  f.human("set_rule", renew);
  assert.equal(f.ai("start_work", start).brief.rules[0].document.body, "new version");
  f.human("restore_document", { id: f.doc.id, request_key: requestKey(), expected_revision: 2, source_revision: 1, reason: "restore" });
  assert.deepEqual(f.ai("get_project_context").rules, []);
  f.human("set_rule", { ...renew, request_key: requestKey(), expected_revision: 2, document_revision: 3, enabled: false });
  assert.equal(f.human("get_project_context").rules[0].enabled, false);
});

test("교체된 결정의 영향은 오래된 인계·후속·리뷰 작업에 남고 미허가 결정 본문은 제외된다", async t => {
  const f = await fixture(t);
  const evidence = [{ kind: "decision", id: f.decision.id }];
  const direct = f.human("create_task", task({ evidence, status: "done" })).task;
  const { id } = f.human("create_task", task()).task;
  const { entry } = f.human("append_task_entry", { id, request_key: requestKey(), expected_revision: 1, kind: "handoff", body: "next",
    handoff: { result: "old", remaining_work: "next", blocked_points: "", next_account_id: f.bob.id, evidence } });
  for (let i = 2; i <= 7; i++) f.human("append_task_entry", { id, request_key: requestKey(), expected_revision: i, kind: "result", body: "new" });
  const follow = f.ai("start_work", task({ source_handoff_id: entry.id }), f.b);
  assert.equal(follow.brief.references[0].id, f.decision.id);
  assert.equal(follow.brief.related_tasks[0].latest_result.body, "new");
  const { request } = f.human("request_work", task({ recipient_account_id: f.bob.id, review_task_id: direct.id, depends_on_task_id: direct.id }));
  f.human("create_task", task());
  const proposal = f.human("propose_change", { request_key: requestKey(), kind: "decision", target_id: f.decision.id,
    expected_revision: 1, title: "PRIVATE_TITLE", body: "PRIVATE_REPLACEMENT" });
  f.human("resolve_proposal", { id: proposal.id, request_key: requestKey(), expected_revision: 1, status: "approved", reason: "PRIVATE_REASON" });
  const accepted = f.ai("respond_work_request", { id: request.id, expected_revision: 1, decision: "accept", request_key: requestKey() }, f.b);
  assert.equal(accepted.brief.related_tasks.length, 1);
  assert.equal(accepted.brief.decision_changes[0].replacement.permitted, false);
  assert.doesNotMatch(JSON.stringify(accepted), /PRIVATE_/);
  const brief = f.ai("get_task_brief", { id });
  assert.equal(brief.entries.length, 5);
  assert.equal(brief.decision_changes[0].decision_id, f.decision.id);
  const latest = f.human("get_task_brief", { id }).decision_changes[0].replacement;
  assert.equal(latest.body, "PRIVATE_REPLACEMENT");
  const expected = [direct.id, id, follow.task.id, accepted.task.id];
  assert.deepEqual(f.human("get_decision", { id: latest.id }).affected_tasks.map(row => row.id), expected);
  assert.deepEqual(f.ai("get_decision", { id: f.decision.id }).affected_tasks.map(row => row.id), expected);
  assert.deepEqual(f.ai("list_tasks").tasks.filter(row => row.decision_ids.includes(f.decision.id)).map(row => row.id), expected);
  denied(() => f.ai("get_decision", { id: latest.id }), 404);
});

test("GitHub 조회는 정확한 공개 주소와 응답만 허용한다", async () => {
  const url = "https://github.com/org/repo/issues/12";
  const target = githubTarget(url + "/");
  assert.equal(target.url, url);
  for (const bad of [url + "?token=a", url + "#issue", url.replace("github.com", "github.com.evil"),
    url.replace("org/repo", "org/.."), url.replace("github", "user@github"), url.replace("https:", "http:")]) {
    assert.equal(githubTarget(bad), null);
  }
  const data = { number: 12, title: "Example", state: "open", html_url: url, body: "SECRET" };
  const lookup = fields => publicGithub(target, async () => Response.json({ ...data, ...fields }));
  assert.deepEqual(await lookup({}), { title: "Example", state: "open" });
  for (const bad of [{ number: 13 }, { pull_request: {} }, { html_url: url + "0" }, { state: "invalid" }, { body: "x".repeat(1024 * 1024) }]) {
    await assert.rejects(lookup(bad));
  }
  await assert.rejects(publicGithub(target, async () => Response.redirect(url)));
});

test("GitHub 상태는 사람의 명시적 요청만 저장하고 변경·로그아웃 중 도착한 응답을 버린다", async t => {
  const f = await fixture(t);
  const url = "https://github.com/shop/app/pull/42";
  const { id } = f.human("create_task", task({ links: [url, url + "/"] })).task;
  const calls = [];
  let during;
  const base = await f.web({ githubFetch: async (endpoint, options) => {
    calls.push({ endpoint, options });
    await during?.();
    return Response.json({ number: 42, html_url: url, title: "Shipped", merged: true, state: "closed", body: "PRIVATE" });
  } });
  const Cookie = (await postJson(base + "/api/login", { username: "alice", password })).headers.get("set-cookie").split(";")[0];
  const lookup = (fields = {}, headers = {}) => postJson(base + "/api/projects/1/tasks/" + id + "/github",
    { url, expected_revision: 1, snapshot_revision: 0, ...fields }, { Cookie, ...headers });
  assert.equal(f.ai("list_tasks").tasks[0].github.length, 1);
  assert.equal(f.ai("get_task_brief", { id }).github[0].snapshot, null);
  assert.equal((await lookup({}, { Authorization: "Bearer " + f.a.token })).status, 403);
  assert.equal((await lookup({ url: url + "1" })).status, 400);
  assert.equal((await lookup({ expected_revision: 0 })).status, 409);
  assert.equal(calls.length, 0);
  const snapshot = await (await lookup()).json();
  assert.equal(snapshot.state, "merged");
  assert.equal(calls[0].endpoint, "https://api.github.com/repos/shop/app/pulls/42");
  assert.equal(calls[0].options.redirect, "error");
  assert.doesNotMatch(JSON.stringify(calls[0].options.headers), /authorization|cookie/i);
  assert.deepEqual(f.ai("get_task_brief", { id }).github[0].snapshot, snapshot);
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE/);
  assert.equal((await lookup()).status, 409);
  assert.equal(calls.length, 1);
  during = () => f.human("update_task", task({ id, expected_revision: 1, links: [] }));
  assert.equal((await lookup({ snapshot_revision: 1 })).status, 409);
  assert.deepEqual(f.ai("list_tasks").tasks[0].github, []);
  f.human("append_task_entry", { id, request_key: requestKey(), expected_revision: 2, kind: "result", links: [url], body: "link" });
  during = () => postJson(base + "/api/logout", {}, { Cookie });
  assert.equal((await lookup({ expected_revision: 3, snapshot_revision: 1 })).status, 401);
  assert.equal(f.ai("list_tasks").tasks[0].github[0].snapshot.revision, 1);
});

test("원작업에서 리뷰별 상태와 최신 결과를 구분하고 다른 요청이나 제안은 섞지 않는다", async t => {
  const f = await fixture(t);
  const { task: original } = f.ai("start_work", task());
  const read = () => f.ai("get_task_brief", { id: original.id }).work_requests;
  const accept = () => {
    const { request } = f.ai("request_work", task({ recipient_account_id: f.bob.id, review_task_id: original.id }));
    assert.equal(read().at(-1).review, undefined);
    return f.ai("respond_work_request", { request_key: requestKey(), id: request.id, decision: "accept", expected_revision: 1 }, f.b).task;
  };
  const first = accept();
  const second = accept();
  assert.equal(read()[0].review.latest_result, null);
  assert.equal(f.ai("get_task_brief", { id: first.id }, f.b).work_requests[0].review, undefined);
  const write = (kind, body, expected_revision) => f.ai("append_task_entry", {
    request_key: requestKey(), id: first.id, expected_revision, kind, body }, f.b);
  write("result", "first pass", 1);
  write("proposal", "unrelated", 2);
  assert.equal(read()[0].review.latest_result.body, "first pass");
  const { entry } = f.ai("finish_work", { request_key: requestKey(), id: first.id, expected_revision: 3,
    status: "done", result: "reviewed", handoff: { next_account_id: f.alice.id, remaining_work: "ship", blocked_points: "" } }, f.b);
  const [done, pending] = read();
  assert.equal(done.review.latest_result.handoff.result, "reviewed");
  assert.equal(done.review.status, "done");
  assert.equal(pending.review.id, second.id);
  assert.equal(pending.review.status, "active");
  assert.equal(pending.review.latest_result, null);
  const refs = f.human("list_audit").audit.find(r => r.action === "get_task_brief").returned_refs;
  assert.ok(refs.some(ref => ref.kind === "task_entry" && ref.source_id === entry.id));
});

function scopeConflict(run) {
  let data;
  assert.throws(run, error=>{
    data=error.conflict;
    return error.status===409 && data?.code==="SCOPE_CONFLICT";
  });
  assert.match(data.confirm_overlap,/^[a-f0-9]{64}$/);
  return data;
}

test("concurrent overlapping starts reserve one active scope and require a fresh confirmation",async t=>{
  const f=await fixture(t),base=await f.web();
  const attempts=[f.a,f.b].map((connection,index)=>({
    headers:{Authorization:"Bearer "+connection.token,"X-Linker-Lang":"en"},
    args:task({title:"owner "+index,resources:[resource(index?"src/app.js":"src",index?"file":"dir")]})
  }));
  const send=({headers,args},extra={})=>postJson(base+"/api/projects/1/tasks/start",{...args,...extra},headers);
  const responses=await Promise.all(attempts.map(a=>send(a)));
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const i=responses.findIndex(r=>r.status===409),retry=attempts[i];
  const {task:started}=await responses[1-i].json();
  const blocked=await responses[i].json();
  assert.equal(blocked.code,"SCOPE_CONFLICT");
  assert.equal(blocked.conflicts[0].id,started.id);
  assert.equal(blocked.conflicts[0].owner,i?"alice":"bob");
  assert.equal(blocked.conflicts[0].matches[0].source,"declared");
  assert.equal(f.human("list_tasks").tasks.length,1);
  const changed=await send(retry,{title:"different",confirm_overlap:blocked.confirm_overlap});
  assert.equal(changed.status,409);
  const confirmed=await send(retry,{confirm_overlap:blocked.confirm_overlap});
  assert.equal(confirmed.status,200);
  const accepted=await confirmed.json();
  assert.equal((await (await send(retry)).json()).task.id,accepted.task.id);
  assert.equal(f.human("list_tasks").tasks.length,2);
});

test("Git changes invalidate prior confirmations without exposing unrelated paths or other projects",async t=>{
  const f=await fixture(t);
  const a=f.ai("start_work",task()).task;
  const report=paths=>f.ai("report_git_scope",{id:a.id,expected_revision:1,repo_id:"app",paths,truncated:false});
  report(["lib/a.js","private.txt"]);
  f.human("create_task",task({title:"HIDDEN",status:"active",resources:[resource("lib","dir")]}),f.bob.id,f.other.id);
  const args=task({resources:[resource("lib","dir")]});
  const send=extra=>f.ai("start_work",{...args,...extra},f.b);
  const first=scopeConflict(()=>send());
  assert.equal(first.conflicts[0].matches[0].source,"git");
  assert.doesNotMatch(JSON.stringify(first),/private.txt|HIDDEN/);
  report(["lib/b.js"]);
  const changed=scopeConflict(()=>send({confirm_overlap:first.confirm_overlap}));
  assert.notEqual(changed.confirm_overlap,first.confirm_overlap);
  report([]);
  assert.equal(send().overlaps.hidden_overlap,true);
});

test("planned work is advisory; activation, widening and request acceptance check before writing",async t=>{
  const f=await fixture(t);
  const scheduled=f.ai("create_task",task(),f.b).task;
  const a=f.ai("start_work",task()).task;
  const activate=task({id:scheduled.id,status:"active",expected_revision:1});
  scopeConflict(()=>f.ai("update_task",activate,f.b));
  assert.equal(f.ai("get_task_brief",{id:scheduled.id}).task.status,"planned");
  const b=f.ai("start_work",task({resources:[resource("src/b")]}),f.b).task;
  scopeConflict(()=>f.ai("update_task",task({id:b.id,expected_revision:1}),f.b));
  const request=f.ai("request_work",task({recipient_account_id:f.bob.id})).request;
  const accept={id:request.id,expected_revision:1,request_key:requestKey(),decision:"accept"};
  const conflict=scopeConflict(()=>f.ai("respond_work_request",accept,f.b));
  assert.equal(f.human("list_tasks").work_requests[0].status,"pending");
  assert.equal(conflict.conflicts[0].id,a.id);
  assert.equal(f.ai("respond_work_request",{...accept,confirm_overlap:conflict.confirm_overlap},f.b).request.status,"accepted");
});

test("공통 기억은 현재 승인 버전과 연결 범위만 전달하고 재시도 때 다시 조립한다", async t => {
  const f = await fixture(t);
  const pin = { request_key: requestKey(), id: f.doc.id, enabled: true, expected_revision: 0, document_revision: 1 };
  denied(() => f.ai("set_memory", pin), 403);
  denied(() => f.human("set_memory", pin, f.bob.id), 403);
  denied(() => f.human("set_memory", { ...pin, id: f.foreign.id }), 404);
  const version = f.store.taskVersion(1);
  f.human("set_memory", pin);
  assert.notEqual(f.store.taskVersion(1), version);
  f.human("set_memory", { ...pin, id: f.hidden.id, request_key: requestKey() });
  const start = task();
  const read = () => f.ai("start_work", start, f.b).brief.project_memory;
  assert.deepEqual(read().notes.map(n => n.document.body), [f.doc.body]);
  assert.deepEqual(read().decisions.map(d => d.id), [f.decision.id]);
  assert.doesNotMatch(JSON.stringify(read()), /HIDDEN_/);
  const restricted = f.human("issue_connection", { request_key: requestKey(), label: "none", document_ids: [], decision_ids: [], expires_at: "2026-12-02T00:00:00.000Z" });
  assert.deepEqual(f.ai("get_project_context", {}, restricted).project_memory, { notes: [], decisions: [] });
  f.human("save_document", { id: f.doc.id, request_key: requestKey(), expected_revision: 1, title: "edited", body: "edited" });
  assert.equal(f.human("get_project_context").project_memory.notes[0].pin.active, false);
  assert.deepEqual(read().notes, []);
  denied(() => f.human("set_memory", { ...pin, request_key: requestKey(), expected_revision: 1 }), 409);
  const renewed = { ...pin, request_key: requestKey(), expected_revision: 1, document_revision: 2 };
  f.human("set_memory", renewed);
  assert.equal(read().notes[0].document.body, "edited");
  f.human("set_memory", { ...renewed, request_key: requestKey(), expected_revision: 2, enabled: false });
  assert.deepEqual(read().notes, []);
});

test("임시 감지는 작업 생성 없이 타인에게만 경고하고 만료 및 폐기를 반영한다", async t => {
  const f = await fixture(t);
  const observation = { session: "648fe981-8766-4c95-9b94-1a1546c5dd51", repo_id: "app", paths: ["src/a", "docs/b"], truncated: false };
  const check = () => f.ai("check_scope_overlap", { resources: [resource("src", "dir")] }, f.b);
  denied(() => f.human("report_detection", observation), 403);
  for (const path of [".env", "keys/token.txt", "/tmp/file", "../x"]) {
    denied(() => f.ai("report_detection", { ...observation, paths: [path] }), 400);
  }
  const before = f.store.taskVersion(1);
  f.ai("report_detection", observation);
  const after = f.store.taskVersion(1);
  assert.notEqual(after, before);
  assert.deepEqual(f.human("list_tasks").tasks, []);
  assert.deepEqual(f.human("list_tasks", {}, f.bob.id, f.other.id).detections, []);
  assert.deepEqual(check().detected[0].paths, ["src/a"]);
  assert.equal(f.ai("check_scope_overlap", { resources: [resource()] }).detected, undefined);
  f.setNow("2026-12-01T00:00:30.000Z");
  f.ai("report_detection", observation);
  assert.equal(f.store.taskVersion(1), after);
  f.setNow("2026-12-01T00:02:01.000Z");
  assert.equal(f.store.taskVersion(1), before);
  assert.equal(check().detected, undefined);
  f.ai("report_detection", observation);
  const start = task();
  assert.ok(f.ai("start_work", start, f.b).brief.overlaps.detected);
  f.human("revoke_connection", { request_key: requestKey(), id: f.a.id, expected_revision: 1 });
  assert.equal(f.ai("start_work", start, f.b).brief.overlaps.detected, undefined);
  assert.deepEqual(f.human("list_tasks").detections, []);
});

test("자동 감지는 실제 stdio 연결 이후 Git 변경만 보고하고 복구하면 지운다", { timeout: 30000 }, async t => {
  const f = await fixture(t);
  const base = await f.web();
  const root = join(dirname(f.dbPath), "auto");
  assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
  writeFileSync(join(root, "old.js"), "prior");
  const path = f.dbPath + ".token";
  writeFileSync(path, f.a.token, { mode: 0o600 });
  const client = new Client({ name: "auto-qa", version: "1" });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/team-mcp.js", import.meta.url))],
    env: { ...process.env, LINKER_TEAM_URL: base, LINKER_PROJECT_ID: "1", LINKER_TOKEN_FILE: path, LINKER_GIT_ROOT: root,
      LINKER_REPO_ID: "app", LINKER_AUTO_DETECT: "1" }, stderr: "pipe" }));
  const context = await client.callTool({ name: "get_project_context", arguments: {} });
  assert.ok(!context.isError);
  const observed = () => f.ai("list_tasks", {}, f.b).detections.flatMap(d => d.paths);
  assert.deepEqual(observed(), []);
  writeFileSync(join(root, ".env"), "private");
  writeFileSync(join(root, "new file.js"), "private");
  const waitFor = async count => {
    for (let i = 0; i < 48 && observed().length !== count; i++) await new Promise(resolve => setTimeout(resolve, 250));
  };
  await waitFor(1);
  assert.deepEqual(observed(), ["new file.js"]);
  const { unlinkSync } = await import("node:fs");
  unlinkSync(join(root, "new file.js"));
  await waitFor(0);
  assert.deepEqual(observed(), []);
});

test("자동 감지는 명시적 추적 후 기준을 새로 잡고 토큰 교체 시 중단한다", async t => {
  const { autoDetect } = await import("../src/auto-detect.js");
  let token = "first", tracking = false, time = 0;
  const files = ["old.js"], reports = [];
  const watcher = autoDetect({ repoId: "app", readToken: async () => token, tracking: () => tracking,
    now: () => time, scan: async () => files, interval: 60000,
    report: async row => { reports.push(row.paths); return { isError: false }; } });
  t.after(watcher.stop);
  await watcher.ready;
  files.push("new.js");
  await watcher.refresh();
  await watcher.refresh();
  time = 30001;
  await watcher.refresh();
  tracking = true;
  await watcher.syncTracking();
  files.push("explicit.js");
  await watcher.refresh();
  tracking = false;
  await watcher.refresh();
  files.push("after.js");
  await watcher.refresh();
  token = "second";
  files.push("secret.js", "next.js");
  await watcher.refresh();
  assert.deepEqual(reports, [["new.js"], ["new.js"], [], ["after.js"]]);
});
