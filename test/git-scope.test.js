import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { gitReporter } from "../src/git-reporter.js";
import { changedPaths } from "../src/git-scope.js";

function fixture(t) {
  const root = mkdtempSync(join(process.env.LINKER_TEST_TMPDIR || tmpdir(), "linker git-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", `core.hooksPath=${devNull}`, ...args], { cwd: root, stdio: "pipe", timeout: 5000 });
  const write = (path, content = "synthetic content") => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  git("init", "--quiet");
  return { root, git, write };
}

test("git scope reports staged, unstaged, deleted, moved and untracked names, never file contents", async t => {
  const { root, git, write } = fixture(t);
  write("before.md");
  write("edited.md");
  write("removed.md");
  write(".gitignore", "ignored/\n");
  git("add", ".");
  git("commit", "--no-gpg-sign", "-m", "fixture");
  assert.deepEqual(await changedPaths(root), []);
  git("mv", "before.md", "after.md");
  git("rm", "removed.md");
  write("edited.md", "staged content");
  write("new.md");
  git("add", "edited.md", "new.md");
  write("edited.md", "unstaged synthetic content");
  write("folder/ name with spaces.md");
  write("folder/文档.md");
  write("ignored/file.js");
  assert.deepEqual(await changedPaths(root), [
    "after.md", "before.md", "edited.md", "folder/ name with spaces.md", "folder/文档.md", "new.md", "removed.md",
  ]);
});

test("git scope omits sensitive and unsupported names even if staged", async t => {
  const { root, git, write } = fixture(t);
  for (const path of ["safe.js", ".env", "dir/.ENV.production", "prod.env", "api.token", "team.db-wal",
    "database.sqlite3", "signing.pem", ".aws/settings", "auth/credentials.json", "client.key", "id_ed25519",
    "secrets/data", ".npmrc", "unusable[1].js", ".envrc", "bundle.p12"]) write(path);
  if (process.platform !== "win32") write("newline\n.js");
  git("add", "-f", ".");
  assert.deepEqual(await changedPaths(root), ["safe.js"]);
});

test("git scope rejects subfolders and invalid roots with no path details", async t => {
  const { root, write } = fixture(t);
  write("folder/child.js");
  for (const path of [".", null, join(root, "missing"), join(root, "folder"), join(root, ".git")]) {
    await assert.rejects(changedPaths(path), error => error.message === "GIT_SCOPE_UNAVAILABLE" && !error.cause);
  }
});

test("git scope ignores inherited repository overrides and disables local clean filters", async t => {
  const { root, git, write } = fixture(t);
  write(".gitattributes", "*.md filter=synthetic\n");
  write("file.md");
  git("add", ".");
  git("commit", "--no-gpg-sign", "-m", "fixture");
  git("config", "filter.synthetic.clean", "false");
  git("config", "filter.synthetic.required", "true");
  write("file.md", "changed");
  const old = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = join(root, "not-a-repository");
    assert.deepEqual(await changedPaths(root), ["file.md"]);
  } finally {
    if (old === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = old;
  }
});

test("Git reporter caps observations, clears reverted paths and stops after a rejected report", async t => {
  const reports = [];
  let paths = ["prior"];
  const git = gitReporter({ root: "/unused", repoId: "shop", scan: async () => paths, interval: 60000,
    report: async snapshot => { reports.push(snapshot); return { isError: reports.length === 2 }; } });
  t.after(git.stop);
  const args = { resources: [{ repo_id: "shop" }] };
  const baseline = await git.before("start_work", args);
  git.after("start_work", args, { task: { id: 1, revision: 1 } }, "synthetic", baseline);
  const refresh = () => git.before("finish_work", { id: 1 });
  paths = [...paths, ...Array.from({ length: 101 }, (_, i) => "file-" + i)];
  await refresh();
  assert.equal(reports[0].paths.length, 100);
  assert.equal(reports[0].truncated, true);
  assert.ok(!reports[0].paths.includes("prior"));
  await refresh();
  assert.equal(reports.length, 1);
  paths = [];
  await refresh();
  assert.deepEqual(reports[1].paths, []);
  paths = ["later"];
  await refresh();
  assert.equal(reports.length, 2);
});

test("accepting new work stops Git reporting for the previous task", async t => {
  let scans = 0;
  const git = gitReporter({ root: "/unused", repoId: "app", scan: async () => { scans++; return []; },
    report: async () => ({ isError: false }), interval: 60000 });
  t.after(git.stop);
  git.after("start_work", {}, { task: { id: 1, revision: 1 } }, "token", new Set());
  git.after("respond_work_request", { decision: "decline" }, { request: { id: 1 } });
  await git.before("finish_work", { id: 1 });
  assert.equal(scans, 1);
  assert.equal(git.after("respond_work_request", { decision: "accept" }, { task: { id: 2 } }), "inactive");
  await git.before("finish_work", { id: 1 });
  assert.equal(scans, 1);
});
