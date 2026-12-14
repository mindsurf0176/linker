import { test } from "node:test";
import assert from "node:assert/strict";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createLocal } from "../src/bridge/local.js";

const repo = "example/Shop";
const target = { kind: "pull", number: 7 };
const resources = [{ kind: "file", path: "src/checkout.js" }];

function fixture(t) {
  const dir = mkdtempSync(join(process.env.LINKER_TEST_TMPDIR || tmpdir(), "bridge-"));
  const root = join(dir, "test repo");
  const state = join(dir, "state");
  mkdirSync(root);
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgSign=false", "-c", "core.hooksPath=" + devNull, ...args],
  { cwd: root, stdio: "pipe", encoding: "utf8", timeout: 5000 }).trim();
  git("init", "-q", "-b", "main");
  const clients = [];
  let time = 1_800_000_000_000;
  const client = options => {
    const instance = createLocal({ root, dir: state, now: () => time, ...options });
    clients.push(instance);
    return instance;
  };
  t.after(async () => {
    await Promise.all(clients.map(c => c.close()));
    rmSync(dir, { recursive: true, force: true });
  });
  const write = (path, value = "not-shared") => writeFileSync(join(root, path), value);
  const commit = () => { git("add", "-f", "."); git("commit", "-qm", "not-shared"); };
  return { state, root, git, write, commit, client, tick: ms => { time += ms; } };
}

test("baseline captures committed and uncommitted paths, excluding prior dirty files and secrets", async t => {
  const { client, write, commit, git } = fixture(t);
  const local = client();
  write("a.js");
  commit();
  write("prior.js");
  const base = await local.snapshot();
  assert.equal(base.branch, "main");
  assert.equal(base.head_sha, git("rev-parse", "HEAD"));
  assert.deepEqual(base.dirty, ["prior.js"]);
  write("a.js", "edit");
  write("변경.js");
  write(".env");
  commit();
  write("a.js");
  write(" next.js");
  write("api.token");
  commit();
  write("unstaged.js");
  const result = await local.changes(base);
  assert.deepEqual(result, { paths: [" next.js", "a.js", "unstaged.js", "변경.js"], commit_count: 2, partial: false, truncated: false });
  const remote = await local.changes({ head_sha: base.head_sha, dirty: [] });
  assert.deepEqual(remote.paths, [" next.js", "a.js", "prior.js", "변경.js"]);
  assert.doesNotMatch(JSON.stringify(result), /not-shared|prior|token|env/);
  assert.equal((await local.changes(null)).partial, true);
  assert.equal((await local.changes({ head_sha: "--bad", dirty: [] })).partial, true);
  assert.equal((await local.changes({ head_sha: "4".repeat(40), dirty: [] })).partial, true);
});

test("branch changes and history rewrites fail closed, first commit and the path cap are handled", async t => {
  const { client, git, write, commit } = fixture(t);
  const local = client();
  const unborn = await local.snapshot();
  assert.equal(unborn.head_sha, null);
  for (let i = 0; i < 101; i++) write("file" + i);
  commit();
  const result = await local.changes(unborn);
  assert.equal(result.paths.length, 100);
  assert.equal(result.truncated, true);
  assert.equal(result.commit_count, 1);
  const base = await local.snapshot();
  git("switch", "-qc", "side");
  write("foreign.js");
  commit();
  assert.equal((await local.changes(base)).partial, true);
  const side = await local.snapshot();
  git("commit", "--amend", "-qm", "rewrite");
  assert.deepEqual((await local.changes(side)).paths, []);
  assert.equal((await local.changes(side)).partial, true);
  git("switch", "-q", "--detach", "main");
  const detached = await local.snapshot();
  assert.equal(detached.branch, null);
  git("switch", "-q", "--detach", "side");
  assert.equal((await local.changes(detached)).partial, true);
});

test("origin matching only accepts a single GitHub remote agreeing with the target", async t => {
  const { client, git } = fixture(t);
  const local = client();
  assert.equal(await local.matchesOrigin(repo), false);
  git("remote", "add", "origin", "https://github.com/example/shop.git");
  for (const url of ["https://github.com/Example/Shop.git", "git@github.com:example/Shop", "ssh://git@github.com/example/shop.git"]) {
    git("remote", "set-url", "origin", url);
    assert.equal(await local.matchesOrigin(repo), true);
    assert.equal(await local.matchesOrigin("example/different"), false);
  }
  git("remote", "set-url", "--add", "origin", "https://github.com/example/shop");
  assert.equal(await local.matchesOrigin(repo), false);
  git("remote", "remove", "origin");
  git("remote", "add", "origin", "https://user@github.com/example/shop");
  assert.equal(await local.matchesOrigin(repo), false);
  git("remote", "set-url", "origin", "https://github.com.invalid/example/shop");
  assert.equal(await local.matchesOrigin(repo), false);
});

test("parallel adapter claims isolate targets, worktrees, owners and dirty baselines", async t => {
  const { client, root, state, write, tick } = fixture(t);
  const a = client({ sessionId: "one" });
  const b = client({ sessionId: "one", root: join(root, "second-worktree") });
  const observer = client();
  const other = { kind: "issue", number: 2 };
  assert.deepEqual(await observer.others(repo), []);
  write("old.txt");
  const base = await a.snapshot();
  await Promise.all([
    a.claim(repo, target, resources, base, "a"),
    a.claim(repo, other, [], null, "c"),
    b.claim(repo.toLowerCase(), target, resources, null, "b"),
  ]);
  const claims = await observer.others(repo);
  assert.deepEqual(claims.map(c => c.request_key).sort(), ["a", "b", "c"]);
  assert.doesNotMatch(JSON.stringify(claims), /old.txt|baseline|test repo/);
  assert.deepEqual(await observer.others("other/repo"), []);
  assert.deepEqual((await a.others(repo)).map(c => c.request_key), ["b"]);
  for (const name of readdirSync(state)) {
    assert.match(name, /\.json$/);
    assert.ok(!readFileSync(join(state, name), "utf8").includes(root));
    if (process.platform !== "win32") assert.equal(statSync(join(state, name)).mode & 0o777, 0o600);
  }
  tick(1000);
  write("new.txt");
  const updated = await a.claim(repo, target, resources, await a.snapshot());
  assert.deepEqual(updated.baseline, base);
  assert.equal(updated.request_key, "a");
  assert.equal((await a.current(repo, target)).started_at, updated.started_at);
  await a.release(repo, target);
  assert.equal(await a.current(repo, target), null);
  assert.equal((await b.current(repo, target)).request_key, "b");
  assert.equal((await observer.others(repo)).length, 2);
  await b.close();
  tick(119000);
  assert.deepEqual(await observer.others(repo), []);
  assert.equal(await a.current(repo, other), null);
});

test("heartbeat extends an active claim and an in-flight refresh cannot undo release", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { client, tick } = fixture(t);
  const adapter = client();
  const observer = client();
  await adapter.claim(repo, target, resources, null, "key");
  for (let i = 0; i < 4; i++) {
    tick(40000);
    t.mock.timers.tick(40000);
    assert.ok(await adapter.current(repo, target));
  }
  assert.equal((await observer.others(repo)).length, 1);
  t.mock.timers.tick(40000);
  await adapter.release(repo, target);
  t.mock.timers.tick(40000);
  assert.deepEqual(await observer.others(repo), []);
});

test("invalid resources and symlinked state are rejected without exposing file paths", async t => {
  const { client, state, root } = fixture(t);
  const local = client();
  await assert.rejects(local.claim(repo, target, [{ kind: "file", path: ".env" }], null), { code: "LOCAL_STATE_UNAVAILABLE" });
  if (process.platform !== "win32") {
    const link = join(root, "link");
    symlinkSync(state, link);
    await assert.rejects(client({ dir: link }).claim(repo, target, [], null), { message: "LOCAL_STATE_UNAVAILABLE" });
  }
});
