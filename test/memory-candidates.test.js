import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { containsSecret, extractFolderCandidates, extractProjectCandidates } from "../src/memory-candidates.js";
import { openStore } from "../src/store.js";
import { hashPassword } from "../src/team-auth.js";
import { startWeb } from "../src/web.js";

test("containsSecret catches credential patterns without rejecting 40-hex commit SHAs", () => {
  assert.equal(containsSecret("Commit 0123456789abcdef0123456789abcdef01234567 fixed login"), false);
  assert.equal(containsSecret("a".repeat(64)), true);
  assert.equal(containsSecret("ghp_1234567890abcdefghijklmnop"), true);
  assert.equal(containsSecret("sk-abcdef1234567890abcd"), true);
  assert.equal(containsSecret("AKIA1234567890ABCDEF"), true);
  assert.equal(containsSecret("-----BEGIN RSA PRIVATE KEY-----"), true);
  assert.equal(containsSecret("Bearer mysecretbearervalue123"), true);
  assert.equal(containsSecret("password=supersecretpass"), true);
});

test("extractProjectCandidates extracts architecture, fixes, open issues, recurring paths and skips secrets", () => {
  const candidates = extractProjectCandidates({
    lang: "en",
    pinnedDocIds: [1],
    decisions: [{ id: 1, title: "Approved decision", status: "approved" }],
    documents: [
      { id: 1, title: "Pinned architecture", body: "Already pinned" },
      { id: 2, title: "Approved decision", body: "Duplicate title of decision" },
      { id: 3, title: "Coding guideline and rules", body: "Always use parameterized SQL queries." },
      { id: 4, title: "Leaked spec", body: "architecture token ghp_1234567890abcdefghijklmnop" },
    ],
    tasks: [
      { id: 10, title: "Fix login crash", status: "done", resources: [{ repo_id: "app", kind: "file", path: "src/auth.js" }], entries: [{ id: 1, kind: "result", body: "Validated empty token" }] },
      { id: 11, title: "Update login handler", status: "active", resources: [{ repo_id: "app", kind: "file", path: "src/auth.js" }], entries: [] },
      { id: 12, title: "Audit login tests", status: "blocked", blocked_reason: "Need staging DB", resources: [{ repo_id: "app", kind: "file", path: "src/auth.js" }], entries: [] },
      { id: 13, title: "Build payments", status: "done", resources: [], entries: [{ id: 2, kind: "handoff", handoff: { result: "Done", remaining_work: "Verify webhook", blocked_points: "", next_account_id: 2 } }] },
    ],
  });
  const categories = candidates.map((c) => c.category);
  assert.ok(categories.includes("decision_rule"));
  assert.ok(categories.includes("issue_fix"));
  assert.ok(categories.includes("open_issue"));
  assert.ok(categories.includes("recurring"));
  assert.ok(!candidates.some((c) => c.title === "Pinned architecture"));
  assert.ok(!candidates.some((c) => c.title === "Approved decision"));
  assert.ok(!candidates.some((c) => c.title === "Leaked spec"));
  assert.doesNotMatch(JSON.stringify(candidates), /[\uAC00-\uD7A3]/);
});

test("extractFolderCandidates reads package.json, AGENTS.md, WORKLOG.md and Git commits safely", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "linker-mem-folder-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
  assert.equal(spawnSync("git", ["-C", dir, "config", "user.email", "dev@example.com"]).status, 0);
  assert.equal(spawnSync("git", ["-C", dir, "config", "user.name", "Dev"]).status, 0);

  writeFileSync(join(dir, "package.json"), JSON.stringify({
    name: "sample-app",
    type: "module",
    engines: { node: "^24.0.0" },
    scripts: { test: "node --test", build: "tsc" },
    dependencies: { zod: "^4.0.0" },
  }));
  writeFileSync(join(dir, "AGENTS.md"), "# Rules\nAlways run npm test before pushing.\n");
  writeFileSync(join(dir, "CLAUDE.md"), "api_key=secretvalue12345\n");
  writeFileSync(join(dir, "WORKLOG.md"), "## 2026-12-18 · Release\n- **에이전트 판단** — Keep SQLite.\n- **남은 일** — Windows check\n");

  assert.equal(spawnSync("git", ["-C", dir, "add", "package.json", "AGENTS.md"]).status, 0);
  assert.equal(spawnSync("git", ["-C", dir, "commit", "-q", "-m", "fix: prevent race in queue"]).status, 0);

  const candidates = await extractFolderCandidates(dir, { lang: "en" });
  assert.ok(candidates.some((c) => c.category === "architecture" && c.source === "manifest:package.json"));
  assert.ok(candidates.some((c) => c.category === "decision_rule" && c.source === "file:AGENTS.md"));
  assert.ok(candidates.some((c) => c.category === "open_issue" && c.source.startsWith("worklog:")));
  assert.ok(candidates.some((c) => c.category === "issue_fix" && c.source.startsWith("commit:")));
  assert.ok(!candidates.some((c) => c.source === "file:CLAUDE.md"));

  if (process.platform !== "win32") {
    const outside = mkdtempSync(join(tmpdir(), "linker-mem-outside-"));
    t.after(() => rmSync(outside, { recursive: true, force: true }));
    writeFileSync(join(outside, "secret.txt"), "## Bad\n- 남은 일: leak\n");
    rmSync(join(dir, "WORKLOG.md"));
    symlinkSync(join(outside, "secret.txt"), join(dir, "WORKLOG.md"));
    const afterSym = await extractFolderCandidates(dir, { lang: "en" });
    assert.ok(!afterSym.some((c) => c.source.startsWith("worklog:")));
  }
});

test("memory candidates API enforces permissions, idempotency, atomic approval into project_memory and dismiss persistence", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "linker-mem-api-")));
  const store = openStore(join(dir, "team.db"), undefined, { mode: "team" });
  const server = await startWeb({ store, port: 0 });
  t.after(async () => {
    await server.stop();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const alice = store.createAccount({ username: "alice", passwordHash: await hashPassword("alice-password-123") });
  const bob = store.createAccount({ username: "bob", passwordHash: await hashPassword("bob-password-12345") });
  store.initializeOwner("alice");
  store.teamAdminRequest(alice.id, "channel_membership", { request_key: "mem-bob", id: 1, account_id: bob.id, expected_revision: 1, member: true });

  const conn = store.projectRequest({ accountId: alice.id }, 1, "issue_connection", {
    request_key: "conn-1",
    label: "ai",
    document_ids: [],
    decision_ids: [],
    expires_at: new Date(Date.now() + 3600000).toISOString(),
  });
  store.projectRequest({ accountId: alice.id }, 1, "create_task", {
    request_key: "t-1",
    title: "Fix flaky auth check",
    status: "done",
    resources: [{ repo_id: "app", kind: "file", path: "src/auth.js" }],
  });

  // AI cannot see or call memory candidate tools
  const aiCtx = store.projectRequest({ bearer: conn.token }, 1, "get_project_context");
  assert.equal(aiCtx.memory_candidates, undefined);
  assert.throws(() => store.projectRequest({ bearer: conn.token }, 1, "list_memory_candidates"), { status: 403 });
  assert.throws(() => store.projectRequest({ bearer: conn.token }, 1, "scan_memory_candidates", {}), { status: 403 });

  const base = `http://127.0.0.1:${server.address().port}`;
  const loginRes = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "alice", password: "alice-password-123" }),
  });
  const cookie = loginRes.headers.get("set-cookie").split(";")[0];

  const versionBefore = store.taskVersion(1);
  const scanRes = await fetch(`${base}/api/projects/1/memory-candidates/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie, "X-Linker-Lang": "en" },
    body: JSON.stringify({
      local_candidates: [
        { category: "architecture", source: "manifest:package.json", title: "Node 24 + SQLite", body: "Built on node:sqlite." },
      ],
    }),
  });
  assert.equal(scanRes.status, 200);
  const scanData = await scanRes.json();
  assert.equal(scanData.added, 2);
  assert.equal(scanData.candidates.length, 2);
  assert.notEqual(store.taskVersion(1), versionBefore);

  const arch = scanData.candidates.find((c) => c.category === "architecture");
  const fix = scanData.candidates.find((c) => c.category === "issue_fix");

  // Regular member cannot approve
  assert.throws(() => store.projectRequest({ accountId: bob.id }, 1, "resolve_memory_candidate", {
    request_key: "bob-app", id: arch.id, expected_revision: arch.revision, decision: "approve",
  }), { status: 403 });

  // Stale revision rejected with 409
  assert.throws(() => store.projectRequest({ accountId: alice.id }, 1, "resolve_memory_candidate", {
    request_key: "stale", id: arch.id, expected_revision: 0, decision: "approve",
  }), { status: 409 });

  // Approve with edited title/body creates document + active project_memory pin
  const approvePayload = {
    request_key: "app-1",
    id: arch.id,
    expected_revision: arch.revision,
    decision: "approve",
    title: "Runtime stack",
    body: "Node 24 and SQLite WAL",
  };
  const approved = store.projectRequest({ accountId: alice.id }, 1, "resolve_memory_candidate", approvePayload);
  assert.equal(approved.candidate.status, "approved");
  assert.equal(approved.document.title, "Runtime stack");
  assert.equal(approved.pin.active, true);
  // Idempotent replay returns exact saved response
  assert.deepEqual(store.projectRequest({ accountId: alice.id }, 1, "resolve_memory_candidate", approvePayload), approved);

  const mem = store.projectRequest({ accountId: alice.id }, 1, "get_project_context").project_memory;
  assert.equal(mem.notes.some((n) => n.pin.active && n.document.id === approved.document.id && n.document.body === "Node 24 and SQLite WAL"), true);

  // Dismissed candidate stays dismissed across rescans
  const dismissed = store.projectRequest({ accountId: alice.id }, 1, "resolve_memory_candidate", {
    request_key: "dis-1", id: fix.id, expected_revision: fix.revision, decision: "dismiss",
  });
  assert.equal(dismissed.candidate.status, "dismissed");
  const rescan = store.projectRequest({ accountId: alice.id }, 1, "scan_memory_candidates", {
    local_candidates: [{ category: "architecture", source: "manifest:package.json", title: "Node 24 + SQLite", body: "Built on node:sqlite." }],
  });
  assert.equal(rescan.added, 0);
  assert.equal(rescan.candidates.length, 0);
});
