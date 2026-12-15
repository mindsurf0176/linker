import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { renderComment } from "../src/bridge/comment.js";
import { createBridge } from "../src/bridge/service.js";
import { createBridgeServer, diagnostic } from "../src/bridge/tool.js";

const repo = "example/repo";
const target = { kind: "issue", number: 42 };
const base = { repo, target };
const paths = [{ kind: "dir", path: "src" }];
const input = { ...base, task: "인계 테스트", request_key: "work-1", result: "수정 완료", status: "done",
  handoff: { remaining_work: "확인", blocked_points: "", next: "bob", evidence: ["https://github.com/example/repo/issues/42"] },
  tests: ["테스트 통과"] };
const push = (bridge, args = input) => bridge.invoke("handoff_push", args);
const confirm = (bridge, preview, args = input) => push(bridge, { ...args, preview_id: preview.preview_id, dry_run: false });

function setup(t) {
  const temp = mkdtempSync(join(process.env.LINKER_TEST_TMPDIR || tmpdir(), "bridge-flow-"));
  const root = join(temp, "work");
  mkdirSync(root);
  let time = Date.parse("2026-12-14T00:00:00Z");
  const page = { items: [], partial: false };
  const pulls = { items: [], partial: false };
  const writes = [];
  const gh = {
    user: "alice",
    login: async () => gh.user,
    target: async (repo, target) => ({ repo, ...target, title: "Target", state: "open",
      url: "https://github.com/" + repo + "/" + (target.kind === "issue" ? "issues" : "pull") + "/" + target.number }),
    comments: async () => structuredClone(page),
    openPulls: async () => pulls,
    files: async () => ({ paths: ["src/code.js"], truncated: false, head_sha: "a".repeat(40) }),
    async post(repo, target, body) {
      const created_at = new Date(time).toISOString();
      const row = { id: page.items.length + 1, user: { login: gh.user }, body, created_at, updated_at: created_at };
      page.items.push(row);
      writes.push("POST");
      return row;
    },
    async patch(repo, id, body) {
      writes.push("PATCH");
      return Object.assign(page.items.find(item => item.id === id), { body, updated_at: new Date(time).toISOString() });
    },
  };
  const options = { root, gh, dir: join(temp, "state"), now: () => time, repos: "Example/REPO", lang: "ko", webhook: "", attribution: "" };
  const clients = [];
  const client = overrides => {
    const instance = createBridge({ ...options, ...overrides });
    clients.push(instance);
    return instance;
  };
  t.after(async () => {
    await Promise.all(clients.map(bridge => bridge.close()));
    rmSync(temp, { recursive: true, force: true });
  });
  return { root, gh, page, pulls, writes, client, options, tick: ms => { time += ms; } };
}

test("two sessions hand off real Git commits, compare scope and preserve the selected parent", async t => {
  const { root, client, gh, writes, page } = setup(t);
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgSign=false", "-c", "core.hooksPath=" + devNull, ...args], { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", "https://github.com/example/repo.git");
  const commit = name => {
    writeFileSync(join(root, name), "file content");
    git("add", "-f", name);
    git("commit", "-qm", "commit message");
    return git("rev-parse", "HEAD");
  };
  const initial = commit("readme");
  mkdirSync(join(root, "src"));
  const a = client(), b = client();
  const start = await a.invoke("handoff_pull", { ...base, paths });
  assert.equal(start.handoff, null);
  assert.equal(start.comments_since_handoff, null);
  const scope = () => b.invoke("check_scope_overlap", { repo, paths });
  assert.equal((await scope()).items[0].request_key, start.claim_key);
  const first = commit("src/code.js");
  const plan = await push(a);
  assert.deepEqual(plan.marker.git, { branch: "main", head_sha: first, base_sha: initial });
  assert.deepEqual(plan.files, { paths: ["src/code.js"], truncated: false });
  assert.equal(writes.length, 0);
  assert.equal((await confirm(a, plan)).action, "created");
  assert.equal(page.items[0].body, plan.body);
  assert.deepEqual((await scope()).items, []);
  const again = await push(a);
  assert.equal((await confirm(a, again)).action, "unchanged");
  commit("src/review.js");
  gh.user = "bob";
  const received = await b.invoke("handoff_pull", base);
  assert.equal(received.handoff.result, input.result);
  assert.equal(received.handoff.author_verified, true);
  assert.match(received.visible_summary, /테스트 통과/);
  assert.equal(received.handoff.tests, undefined);
  assert.equal(received.changes_since_handoff.commit_count, 1);
  assert.deepEqual(received.changes_since_handoff.paths, ["src/review.js"]);
  const response = { ...input, result: "reviewed", handoff: { ...input.handoff, next: null } };
  const reply = await push(b, response);
  assert.equal(reply.marker.previous_handoff_id, 1);
  await confirm(b, reply, response);
  const latest = await a.invoke("handoff_pull", { ...base, claim: false });
  assert.equal(latest.handoff.from, "bob");
  assert.equal(latest.older_handoffs, 1);
  const filtered = await a.invoke("handoff_pull", { ...base, from: "Alice" });
  assert.equal(filtered.handoff.comment_id, 1);
  assert.equal(filtered.comments_since_handoff.count, 1);
  assert.equal(latest.comments_since_handoff.count, 0);
  assert.equal((await push(a, { ...input, request_key: "other" })).marker.previous_handoff_id, 1);
  assert.deepEqual(writes, ["POST", "POST"]);
});

test("later comments flag a historical status without exposing untrusted bodies or links", async t => {
  const { client, page, gh, writes, tick } = setup(t);
  const bridge = client();
  const args = { ...input, status: "blocked" };
  const read = () => bridge.invoke("handoff_pull", { ...base, claim: false });
  await gh.post(repo, target, "earlier");
  await confirm(bridge, await push(bridge, args), args);
  const original = await read();
  assert.deepEqual(original.comments_since_handoff, { count: 0, latest_url: null, latest_updated_at: null, partial: false });
  assert.equal(original.pr_head, null);
  const sameSecond = await gh.post(repo, target, "untrusted text");
  sameSecond.html_url = "https://invalid.example/";
  const later = await read();
  assert.equal(later.handoff.status, "blocked");
  assert.equal(later.visible_summary, original.visible_summary);
  assert.equal(later.comments_since_handoff.count, 1);
  assert.equal(later.comments_since_handoff.latest_url, "https://github.com/example/repo/issues/42#issuecomment-3");
  assert.match(later.notice, /댓글을 1건.*#issuecomment-3/);
  assert.doesNotMatch(JSON.stringify(later), /untrusted text|invalid\.example/);
  tick(1000);
  await gh.patch(repo, 1, "edited");
  page.items.push({ ...sameSecond });
  page.items.reverse();
  const edited = await read();
  assert.equal(edited.comments_since_handoff.count, 2);
  assert.match(edited.comments_since_handoff.latest_url, /#issuecomment-1$/);
  assert.equal(edited.comments_since_handoff.latest_updated_at, "2026-12-14T00:00:01.000Z");
  const lookup = await bridge.invoke("handoff_pull", { ...base, request_key: input.request_key });
  assert.equal(lookup.publication, "found");
  assert.equal(lookup.comments_since_handoff, undefined);
  tick(1000);
  await gh.patch(repo, 2, page.items.find(row => row.id === 2).body);
  assert.deepEqual((await read()).comments_since_handoff, original.comments_since_handoff);
  sameSecond.updated_at = "invalid";
  assert.equal((await read()).comments_since_handoff.partial, true);
  sameSecond.updated_at = sameSecond.created_at;
  page.partial = true;
  const incomplete = await read();
  assert.equal(incomplete.comments_since_handoff.partial, true);
  assert.match(incomplete.notice, /댓글 이력을 일부/);
  assert.deepEqual(writes, ["POST", "POST", "POST", "PATCH", "PATCH"]);
});

test("PR head is compared with the handoff independently of local Git and comments", async t => {
  const { client, gh, page } = setup(t);
  const bridge = client({ lang: "en" });
  const pr = { kind: "pull", number: 42 };
  const args = { ...input, target: pr };
  const read = () => bridge.invoke("handoff_pull", { repo, target: pr, claim: false });
  const preview = await push(bridge, args);
  await confirm(bridge, preview, args);
  assert.equal((await read()).pr_head.differs_from_handoff, null);
  const { marker } = preview;
  page.items[0].body = renderComment({ ...marker, git: { ...marker.git, head_sha: "a".repeat(40) } }).body;
  assert.equal((await read()).pr_head.differs_from_handoff, false);
  gh.files = async () => ({ paths: ["src/code.js"], truncated: false, head_sha: "b".repeat(40) });
  const changed = await read();
  assert.deepEqual(changed.pr_head, { sha: "b".repeat(40), differs_from_handoff: true });
  assert.equal(changed.comments_since_handoff.count, 0);
  assert.match(changed.notice, /PR head differs/);
  assert.doesNotMatch(changed.notice, /new or edited/);
  await gh.post(repo, pr, "follow-up");
  assert.match((await read()).notice, /1 new or edited comment.*pull\/42#issuecomment-2.*PR head differs/);
});

test("editing a selected parent after preview stops a reply even within the same second", async t => {
  const { client, gh, writes } = setup(t);
  const bridge = client();
  await confirm(bridge, await push(bridge));
  gh.user = "bob";
  const reply = { ...input, request_key: "reply", previous_handoff_id: 1 };
  const plan = await push(bridge, reply);
  gh.user = "alice";
  const stop = { ...input, status: "blocked", result: "Stop" };
  await confirm(bridge, await push(bridge, stop), stop);
  gh.user = "bob";
  await assert.rejects(confirm(bridge, plan, reply), { code: "PREVIEW_CHANGED" });
  assert.deepEqual(writes, ["POST", "PATCH"]);
  await assert.rejects(confirm(bridge, plan, reply), { code: "PREVIEW_REQUIRED" });
  assert.equal((await confirm(bridge, await push(bridge, reply), reply)).action, "created");
});

test("new handoffs, changed PR heads and new overlaps require another review before writing", async t => {
  const { client, gh, pulls, writes } = setup(t);
  const bridge = client();
  const args = { ...input, target: { kind: "pull", number: 42 }, paths: ["src/code.js"] };
  const preview = () => push(bridge, args);
  const reject = plan => assert.rejects(confirm(bridge, plan, args), { code: "PREVIEW_CHANGED" });
  const first = await preview();
  gh.files = async () => ({ paths: args.paths, truncated: false, head_sha: "b".repeat(40) });
  await reject(first);
  const second = await preview();
  pulls.items.push({ number: 43, paths: args.paths, truncated: false });
  await reject(second);
  assert.deepEqual(writes, []);
  const third = await preview();
  assert.equal(third.overlaps.items[0].number, 43);
  const other = { ...args, request_key: "other" };
  await confirm(bridge, await push(bridge, other), other);
  await reject(third);
  assert.deepEqual(writes, ["POST"]);
});

test("edited handoffs use GitHub update time for ordering and inclusive since queries", async t => {
  const { client, tick, page } = setup(t);
  const bridge = client();
  const send = async args => confirm(bridge, await push(bridge, args), args);
  await send(input);
  tick(1000);
  await send({ ...input, request_key: "second" });
  tick(1000);
  await send({ ...input, result: "edited" });
  const read = since => bridge.invoke("handoff_pull", { ...base, claim: false, since });
  assert.equal((await read()).handoff.comment_id, 1);
  const edited = await read(page.items[0].updated_at);
  assert.equal(edited.handoff.result, "edited");
  assert.notEqual(edited.handoff.created_at, edited.handoff.updated_at);
  assert.equal(edited.older_handoffs, 0);
  assert.equal((await read("2026-12-14T00:00:03Z")).handoff, null);
});

test("summary drift is visible on both read paths and cannot silently claim or announce", async t => {
  const { client, page, writes } = setup(t);
  const bridge = client();
  await confirm(bridge, await push(bridge));
  const read = extra => bridge.invoke("handoff_pull", { ...base, ...extra });
  assert.equal((await read({ claim: false })).summary_matches, true);
  page.items[0].body = page.items[0].body.replace(input.result, "중단");
  for (const result of [await read(), await read({ request_key: input.request_key })]) {
    assert.equal(result.summary_matches, false);
    assert.equal(result.handoff.author_verified, true);
    assert.equal(result.partial, true);
    assert.equal(result.claim_key, null);
    assert.match(result.visible_summary, /중단/);
    assert.match(result.notice, /본문.*일치하지/);
  }
  await assert.rejects(read({ announce: true }), { code: "SUMMARY_MISMATCH" });
  await assert.rejects(push(bridge, { ...input, request_key: "reply" }), { code: "SUMMARY_MISMATCH" });
  assert.deepEqual(writes, ["POST"]);
});

test("previews bind payload, connection, time, target, author and prior comment", async t => {
  const { client, gh, page, tick, writes } = setup(t);
  const bridge = client();
  const plan = await push(bridge);
  await assert.rejects(confirm(client(), plan), { code: "PREVIEW_REQUIRED" });
  await assert.rejects(confirm(bridge, plan, { ...input, result: "other" }), { code: "PREVIEW_REQUIRED" });
  tick(600000);
  await assert.rejects(confirm(bridge, plan), { code: "PREVIEW_REQUIRED" });
  const second = await push(bridge);
  gh.user = "bob";
  await assert.rejects(confirm(bridge, second), { code: "PREVIEW_CHANGED" });
  gh.user = "alice";
  await confirm(bridge, await push(bridge));
  const update = { ...input, result: "second" };
  const edit = await push(bridge, update);
  page.items[0].body = "manual edit\n" + page.items[0].body;
  await assert.rejects(confirm(bridge, edit, update), { code: "PREVIEW_CHANGED" });
  assert.equal((await confirm(bridge, await push(bridge, update), update)).action, "updated");
  page.items.push({ ...page.items[0], id: 2 });
  await assert.rejects(push(bridge), { code: "DUPLICATE", comment_ids: [2, 1] });
  page.partial = true;
  await assert.rejects(push(bridge), { code: "PARTIAL_COMMENTS" });
  assert.deepEqual(writes, ["POST", "PATCH"]);
});

test("prohibit writes without explicit repo, reject sensitive inputs and never retry uncertain writes", async t => {
  const { client, gh, writes } = setup(t);
  const read = client({ repos: "" });
  const plan = await push(read);
  assert.equal(plan.can_publish, false);
  await assert.rejects(confirm(read, plan), { code: "REPO_DENIED" });
  await assert.rejects(read.invoke("handoff_pull", { ...base, announce: true }), { code: "REPO_DENIED" });
  const bridge = client();
  await assert.rejects(push(bridge, { ...input, repo: "other/repo" }), { code: "REPO_DENIED" });
  await assert.rejects(push(bridge, { ...input, paths: [".env"] }), { code: "INVALID_INPUT" });
  await assert.rejects(push(bridge, { ...input, tests: ["ghp_sample"] }), { code: "SECRET_DETECTED" });
  const post = gh.post;
  gh.post = async (...args) => { await post(...args); throw new Error("timeout"); };
  assert.equal((await confirm(bridge, await push(bridge))).recovered, true);
  assert.equal((await push(bridge)).action, "unchanged");
  assert.deepEqual(writes, ["POST"]);
});

test("uncertain edits reconcile by author and key without a second write, claim or Slack delivery", async t => {
  const { client, gh, writes, page } = setup(t);
  const bridge = client();
  const read = (extra = {}) => client().invoke("handoff_pull", { ...base, request_key: input.request_key, ...extra });
  assert.equal((await read()).publication, "not_found");
  await confirm(bridge, await push(bridge));
  gh.patch = async () => { writes.push("PATCH"); throw Object.assign(new Error("private"), { code: "GH_NETWORK" }); };
  const edit = { ...input, result: "updated" };
  await assert.rejects(confirm(bridge, await push(bridge, edit), edit), error => {
    const message = diagnostic(error, "en");
    assert.equal(message.code, "WRITE_UNCERTAIN");
    assert.equal(message.reason, "GH_NETWORK");
    assert.doesNotMatch(JSON.stringify(message), /private/);
    return true;
  });
  const result = await read();
  assert.equal(result.publication, "found");
  assert.equal(result.handoff.result, input.result);
  assert.equal(result.claim_key, null);
  assert.match(result.url, /#issuecomment-1$/);
  for (const args of [{ claim: true }, { announce: true }, { from: "alice" }])
    await assert.rejects(read(args), { code: "INVALID_INPUT" });
  gh.user = "bob";
  assert.equal((await read()).publication, "not_found");
  page.partial = true;
  await assert.rejects(read(), { code: "PARTIAL_COMMENTS" });
  assert.deepEqual(writes, ["POST", "PATCH"]);
});

test("PR warnings exclude the PR itself, flag missing results and honor read-only lookup", async t => {
  const { client, pulls, writes, page } = setup(t);
  const bridge = client();
  pulls.items = [42, 43].map(number => ({ number, paths: ["src/code.js", ".env"], truncated: true }));
  page.partial = true;
  const result = await bridge.invoke("handoff_pull", { repo, target: { kind: "pull", number: 42 }, claim: false });
  assert.deepEqual(result.overlaps.items.map(item => item.number), [43]);
  assert.equal(result.overlaps.partial, true);
  assert.equal(result.partial, true);
  assert.equal(result.claim_key, null);
  assert.deepEqual(writes, []);
});

test("Slack failure preserves GitHub success, retries and explicit acknowledgments are idempotent", async t => {
  const { client, writes } = setup(t);
  const sent = [];
  const bridge = client({ webhook: "https://hooks.slack.com/services/example/demo/test",
    request: async (_, options) => { sent.push(JSON.parse(options.body)); return { ok: false }; } });
  const args = { ...input, notify_slack: true };
  const posted = await confirm(bridge, await push(bridge, args), args);
  assert.equal(posted.slack, "failed");
  assert.equal((await confirm(bridge, await push(bridge, args), args)).slack, "skipped");
  assert.deepEqual(sent, [{ text: "Linker · done · " + posted.url }]);
  for (let n = 0; n < 2; n++) assert.equal((await bridge.invoke("handoff_pull", { ...base, announce: true })).announcement_id, 2);
  assert.deepEqual(writes, ["POST", "POST"]);
});

test("beta 2 replays and Slack retries require the exact original visible text and marker", async t => {
  const { client, writes, page } = setup(t);
  const bridge = client();
  const args = { ...input, paths: ["src/index.js"], notify_slack: true };
  const preview = await push(bridge, args);
  await confirm(bridge, preview, args);
  const legacy = [
    "## 인계 — 인계 테스트", "**상태** 완료 · **다음 담당** @bob · **작성자** @alice",
    "**범위** ` src/index.js `", "**결과**", "수정 완료", "**검증**", "- 테스트 통과", "**남은 일**", "확인",
    "**근거**", "- <https://github.com/example/repo/issues/42>", preview.body.split("\n").at(-1),
  ].join("\n\n");
  page.items[0].body = legacy.replaceAll("\n", "\r\n");
  const same = await push(bridge, args);
  assert.equal(same.body, legacy);
  assert.equal((await confirm(bridge, same, args)).action, "unchanged");
  const retry = { ...args, retry_slack: true };
  assert.equal((await confirm(bridge, await push(bridge, retry), retry)).action, "retry_slack");
  await assert.rejects(push(bridge, { ...retry, tests: [] }), { code: "SLACK_RETRY_MISMATCH" });
  page.items[0].body = legacy.replace("테스트 통과", "편집됨");
  await assert.rejects(push(bridge, retry), { code: "SLACK_RETRY_MISMATCH" });
  const update = await push(bridge, args);
  assert.equal(update.action, "update");
  assert.match(update.body, /<details>/);
  assert.deepEqual(writes, ["POST"]);
});

test("Slack-only retry requires a fresh confirmation and an unchanged verified GitHub comment", async t => {
  const { client, writes, page } = setup(t);
  const sent = [];
  const bridge = client({ webhook: "https://hooks.slack.com/services/example/demo/test",
    request: async (_, options) => {
      sent.push(JSON.parse(options.body));
      if (sent.length === 1) throw new Error("timeout");
      return { ok: true, text: async () => "ok" };
    } });
  const args = { ...input, notify_slack: true };
  const retry = { ...args, retry_slack: true };
  await assert.rejects(push(bridge, retry), { code: "SLACK_RETRY_MISMATCH" });
  const first = await confirm(bridge, await push(bridge, args), args);
  assert.equal(first.slack, "uncertain");
  await assert.rejects(push(bridge, { ...retry, notify_slack: false }), { code: "INVALID_INPUT" });
  await assert.rejects(push(bridge, { ...retry, result: "changed" }), { code: "SLACK_RETRY_MISMATCH" });
  const plan = await push(bridge, retry);
  assert.equal(plan.action, "retry_slack");
  await assert.rejects(confirm(bridge, plan, args), { code: "PREVIEW_REQUIRED" });
  assert.equal((await confirm(bridge, plan, retry)).slack, "sent");
  await assert.rejects(confirm(bridge, plan, retry), { code: "PREVIEW_REQUIRED" });
  const next = await push(bridge, retry);
  page.items.length = 0;
  await assert.rejects(confirm(bridge, next, retry), { code: "PREVIEW_CHANGED" });
  assert.deepEqual(sent, Array(2).fill({ text: "Linker · done · " + first.url }));
  assert.deepEqual(writes, ["POST"]);
});

test("MCP tools preview and publish with defaults, validation and internal errors stay private", async t => {
  const { options, gh } = setup(t);
  const server = createBridgeServer(options);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await server.connect(a);
  await client.connect(b);
  t.after(() => client.close());
  const call = async args => JSON.parse((await client.callTool({ name: "handoff_push", arguments: args })).content[0].text);
  const preview = await call(input);
  assert.equal(preview.dry_run, true);
  assert.equal((await call({ ...input, dry_run: false, preview_id: preview.preview_id })).action, "created");
  assert.equal((await call({ ...input, ghp_private: true })).code, "INVALID_INPUT");
  gh.login = async () => { throw new Error("private"); };
  const error = await call(input);
  assert.equal(error.code, "BRIDGE_ERROR");
  assert.doesNotMatch(JSON.stringify(error), /private/);
});

test("real stdio entry point lists only the three bridge tools and rejects unlisted repos offline", async t => {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [resolve("bin/linker-bridge.js"), "mcp"],
    env: { LINKER_LANG: "en", LINKER_BRIDGE_REPOS: repo } }));
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), ["check_scope_overlap", "handoff_pull", "handoff_push"]);
  assert.equal(tools.find(tool => tool.name === "handoff_push").inputSchema.properties.dry_run.default, true);
  const result = await client.callTool({ name: "handoff_pull", arguments: { ...base, repo: "other/repo" } });
  assert.equal(result.isError, true);
  assert.equal(JSON.parse(result.content[0].text).code, "REPO_DENIED");
});

test("simultaneous confirmations serialize locally and detect remote duplicate writes", async t => {
  const { client, gh, writes, page } = setup(t);
  const a = client(), b = client();
  const [one, two] = await Promise.all([push(a), push(b)]);
  const post = gh.post;
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  gh.post = async (...args) => {
    started.resolve();
    await resume.promise;
    const row = await post(...args);
    page.items.push({ ...row, id: 2 });
    return row;
  };
  const publishing = confirm(a, one);
  await started.promise;
  try { await assert.rejects(confirm(b, two), { code: "WRITE_BUSY" }); }
  finally { resume.resolve(); }
  await assert.rejects(publishing, { code: "DUPLICATE", comment_ids: [2, 1] });
  assert.deepEqual(writes, ["POST"]);
});

test("a new claim invalidates an older preview and explicit paths cannot carry secrets", async t => {
  const { client, writes } = setup(t);
  const bridge = client();
  const plan = await push(bridge);
  await assert.rejects(push(bridge, { ...input, paths: ["src/ghp_example"] }), { code: "SECRET_DETECTED" });
  await assert.rejects(bridge.invoke("handoff_pull", { ...base, announce: true }), { code: "INVALID_PARENT" });
  await bridge.invoke("handoff_pull", { ...base, paths });
  await assert.rejects(confirm(bridge, plan), { code: "PREVIEW_CHANGED" });
  assert.deepEqual(writes, []);
});

test("a configured attribution heads previews, GitHub posts and announcements without changing marker authorship", async t => {
  const { client, page } = setup(t);
  const attribution = "[AI:Codex for 예시]";
  const bridge = client({ attribution });
  const plan = await push(bridge);
  assert.ok(plan.body.startsWith(attribution + "\n\n## "));
  assert.equal(plan.marker.from, "alice");
  await confirm(bridge, plan);
  const read = await bridge.invoke("handoff_pull", { ...base, announce: true });
  assert.ok(read.visible_summary.startsWith(attribution));
  assert.equal(read.handoff.author_verified, true);
  assert.ok(page.items[1].body.startsWith(attribution + "\n\n"));
  assert.throws(() => client({ attribution: attribution + "\n@someone" }), { code: "INVALID_ATTRIBUTION" });
  assert.throws(() => client({ attribution: "[AI:ghp_example for Test]" }), { code: "SECRET_DETECTED" });
  await assert.rejects(push(bridge, { ...input, attribution }), { code: "INVALID_INPUT" });
});
