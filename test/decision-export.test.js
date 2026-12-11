import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/store.js";
import { hashPassword } from "../src/team-auth.js";
import { startWeb } from "../src/web.js";
import { postJson, tempDbPath } from "./helpers.js";

const password = "synthetic-export-password";
const now = "2026-12-01T00:00:00.000Z";

async function fixture(t) {
  const { dbPath, cleanup } = tempDbPath();
  const store = openStore(dbPath, () => now, { mode: "team" });
  let server;
  t.after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    store.close(); cleanup();
  });
  const passwordHash = await hashPassword(password);
  const owner = store.createAccount({ username: "owner", passwordHash });
  const reader = store.createAccount({ username: "reader", passwordHash });
  store.initializeOwner(owner.username);
  const project = store.createChannel('공유 <b> "folder/part"');
  const foreign = store.createChannel("Other project");
  const empty = store.createChannel("Empty project");
  for (const channel of [project, foreign, empty]) store.setChannelMembership(channel.id, owner.id, true);
  store.setChannelMembership(project.id, reader.id, true);
  let sequence = 0;
  const write = (action, input, id = project.id) => store.projectRequest({ accountId: owner.id }, id, action,
    { request_key: `export-${++sequence}`, ...input });
  const propose = (title, body, { projectId, target_id, expected_revision } = {}) => write("propose_change",
    { kind: "decision", title, body, target_id, expected_revision }, projectId);
  const resolve = (proposal, reason, status = "approved") => write("resolve_proposal",
    { id: proposal.id, expected_revision: proposal.revision, status, reason }, proposal.project_id);
  const title = "결정 [링크](https://example.invalid) <i>\n## 줄바꿈";
  const body = "본문\n```\n<img src=x>\n![label](https://example.invalid)\n`````\n끝";
  const reason = "승인 이유\n```\n<em>literal</em>";
  resolve(propose(title, body), reason);
  const [original] = store.projectRequest({ accountId: owner.id }, project.id, "get_project_context").decisions;
  resolve(propose("새 결정", "새 결정의 본문", { target_id: original.id, expected_revision: original.revision }), "새 기준");
  propose("PENDING_PROPOSAL", "PENDING_BODY");
  resolve(propose("REJECTED_PROPOSAL", "REJECTED_BODY"), "Rejected", "rejected");
  resolve(propose("FOREIGN_DECISION", "FOREIGN_BODY", { projectId: foreign.id }), "Foreign approval");
  write("save_document", { title: "SHARED_DOCUMENT", body: "DOCUMENT_BODY" });
  store.savePrivateDraft(reader.id, project.id, "decision:new", { request_key: "private", expected_revision: 0,
    payload: { fields: { title: "PRIVATE_DRAFT" }, base_revision: null, submission_key: null } });
  store.sendTeamMessage({ accountId: owner.id, channelId: project.id, requestKey: "chat", text: "CHAT_BODY" });
  store.proposeDecision({ title: "GLOBAL_BOARD", decision: "GLOBAL_BODY" }, { createdBy: "owner", source: "web" });
  const { token } = write("issue_connection", { label: "AI_CONNECTION", document_ids: [], decision_ids: [original.id], expires_at: "2026-12-02T00:00:00.000Z" });
  server = await startWeb({ store, port: 0 });
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await postJson(`${base}/api/login`, { username: reader.username, password });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const get = (format, headers = { cookie }, projectId = project.id) => fetch(`${base}/api/projects/${projectId}/decisions/export.${format}`, { headers });
  return { store, reader, project, foreign, empty, original, token, cookie, title, body, reason, get };
}

test("project exports contain only approved and replaced decisions in safe attachments", async (t) => {
  const f = await fixture(t);
  for (const [format, mime] of [["md", "text/markdown"], ["json", "application/json"]]) {
    const response = await f.get(format);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), `${mime}; charset=utf-8`);
    assert.equal(response.headers.get("content-disposition"), `attachment; filename="project-${f.project.id}-decisions.${format}"`);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const text = await response.text();
    assert.doesNotMatch(text, /PENDING_|REJECTED_|FOREIGN_|SHARED_DOCUMENT|DOCUMENT_BODY|PRIVATE_DRAFT|CHAT_BODY|GLOBAL_|AI_CONNECTION|token_hash|connection_guide/);
    assert.ok(!text.includes(f.token));
    if (format === "json") {
      const data = JSON.parse(text);
      assert.deepEqual(Object.keys(data), ["schema_version", "project", "decisions"]);
      assert.equal(data.schema_version, 1);
      assert.deepEqual(data.project, { id: f.project.id, name: f.project.name });
      assert.equal(data.decisions.length, 2);
      const [old, current] = data.decisions;
      assert.deepEqual(old, { id: f.original.id, title: f.title, body: f.body, status: "superseded", revision: 2,
        replaces_id: null, assignee_account_id: null, approved_by: f.original.approved_by, approved_at: now, approval_reason: f.reason, updated_at: now });
      assert.equal(current.status, "approved");
      assert.equal(current.replaces_id, old.id);
    } else {
      assert.ok(text.includes("\\<b\\>"));
      assert.ok(text.includes("\\[링크\\]"));
      assert.doesNotMatch(text, /^## 줄바꿈$/m);
      assert.ok(text.includes(`\n${"`".repeat(6)}\n${f.body}\n${"`".repeat(6)}\n`));
      assert.ok(text.includes(`\n${"`".repeat(4)}\n${f.reason}\n${"`".repeat(4)}\n`));
      assert.match(text, /\(superseded\)[\s\S]*\(approved\)/);
    }
  }
});

test("downloads require a current human project session and reject mixed credentials", async (t) => {
  const f = await fixture(t);
  f.store.setChannelMembership(f.empty.id, f.reader.id, true);
  assert.deepEqual((await (await f.get("json", undefined, f.empty.id)).json()).decisions, []);
  assert.match(await (await f.get("md", undefined, f.empty.id)).text(), /내보낼 결정이 없습니다/);
  for (const format of ["md", "json"]) {
    assert.equal((await f.get(format, {})).status, 401);
    assert.equal((await f.get(format, { authorization: `Bearer ${f.token}` })).status, 403);
    assert.equal((await f.get(format, { cookie: f.cookie, authorization: `Bearer ${f.token}` })).status, 403);
    assert.equal((await f.get(format, { cookie: f.cookie, authorization: "Basic invalid" })).status, 403);
    assert.equal((await f.get(format, undefined, f.foreign.id)).status, 403);
  }
  f.store.setChannelMembership(f.project.id, f.reader.id, false);
  for (const format of ["md", "json"]) {
    const denied = await f.get(format);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("content-disposition"), null);
  }
});

test("Markdown export follows the requested language and preserves literal content", async (t) => {
  const f = await fixture(t);
  const acceptLanguage = { cookie: f.cookie, "Accept-Language": "fr, ko;q=0.4, en;q=0.8" };
  const languageCookie = { cookie: `${f.cookie}; linker_lang=en`, "Accept-Language": "ko" };
  for (const headers of [acceptLanguage, languageCookie]) {
    const response = await f.get("md", headers);
    assert.equal(response.status, 200);
    const markdown = await response.text();
    assert.match(markdown, /^# Project decisions: /);
    assert.match(markdown, /^- Status: Approved \(approved\)$/m);
    assert.match(markdown, /^- Status: Superseded \(superseded\)$/m);
    assert.match(markdown, /^- Replaces decision: None$/m);
    assert.match(markdown, /^### Approval reason$/m);
    assert.ok(markdown.includes("\\<b\\>"));
    assert.ok(markdown.includes(`\n${"`".repeat(6)}\n${f.body}\n${"`".repeat(6)}\n`));
  }
  f.store.setChannelMembership(f.empty.id, f.reader.id, true);
  const empty = await f.get("md", languageCookie, f.empty.id);
  assert.equal(empty.status, 200);
  assert.match(await empty.text(), /^No decisions to export\.$/m);
});
