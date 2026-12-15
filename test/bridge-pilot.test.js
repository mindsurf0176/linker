import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runPilot } from "../src/bridge/pilot.js";

function fixture(t) {
  const root = mkdtempSync(join(process.env.LINKER_TEST_TMPDIR || tmpdir(), "pilot-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:Example/Private.git");
  const calls = [];
  const data = { partial: false, handoff: { author_verified: true, result: "never-store-this", from: "private-user" } };
  let time = Date.UTC(2026, 10, 1);
  const context = {
    root, home: root, now: () => time++,
    connect: () => ({
      invoke: async (name, args) => { calls.push([name, args]); return data; },
      close: async () => calls.push("closed"),
    }),
  };
  async function run(command, expected = 0) {
    const lines = [];
    const log = s => lines.push(s);
    const code = await runPilot(command.split(" "), "en", { ...context, log, error: log });
    assert.equal(code, expected, command + " " + lines.join("\n"));
    return lines.join("\n");
  }
  const record = (n, code) => run("record pr " + n + " --copies 0 --secrets 0 --readable yes --complete yes", code);
  return { git, root, data, run, calls, record, status: async () => JSON.parse(await run("status --json")),
    days: n => { time += n * 86400000; } };
}

test("pilot records only local metrics about verified read-only pulls and keeps repositories separate", async t => {
  const { root, git, data, record, status, calls, run } = fixture(t);
  assert.equal((await status()).observations, 0);
  assert.equal(readdirSync(root).includes(".local"), false);
  data.handoff.author_verified = false;
  await record(123, 1);
  assert.equal((await status()).observations, 0);
  data.handoff.author_verified = true;
  await record(123);
  assert.deepEqual(calls, Array(2).fill([["handoff_pull", { repo: "example/private",
    target: { kind: "pull", number: 123 }, claim: false, announce: false }], "closed"]).flat());
  const base = join(root, ".local", "share", "linker", "pilot");
  const dir = join(base, readdirSync(base)[0]);
  const file = join(dir, readdirSync(dir)[0]);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o077, 0);
  assert.doesNotMatch(file.slice(base.length) + readFileSync(file, "utf8") + JSON.stringify(await status()),
    /private|example|never-store-this/i);
  git("remote", "set-url", "origin", "https://github.com/example/other");
  assert.equal((await status()).observations, 0);
  git("remote", "set-url", "origin", "https://github.com/example/private");
  writeFileSync(file, "corrupted-observation");
  assert.doesNotMatch(await run("status", 1), /corrupted-observation/);
  git("remote", "set-url", "origin", "https://user:private-value@github.com/example/other");
  assert.doesNotMatch(await run("status", 1), /private-value/);
});

test("pilot keeps failures visible and counts repeated edits once, even across the two week window", async t => {
  const { data, record, run, status, days } = fixture(t);
  await run("setup 181");
  for (const key of Object.keys((await status()).manual_checks)) await run("check " + key + " pass");
  for (let n = 1; n <= 5; n++) await record(n);
  await run("record issue 6 --copies 1 --secrets 1 --readable no --complete no");
  assert.match(await run("status"), /secrets=1/);
  const retry = () => run("record issue 6 --copies 0 --secrets 0 --readable yes --complete yes");
  data.partial = true;
  await retry();
  assert.equal((await status()).passed_targets, 5);
  await run("setup 180");
  assert.equal((await status()).checklist_complete, false);
  days(14);
  assert.equal((await status()).elapsed_days, 0);
  await retry();
  assert.equal((await status()).checklist_complete, false);
  data.partial = false;
  await retry();
  const current = await status();
  assert.equal(current.unique_targets, 6);
  assert.equal(current.observations, 9);
  assert.equal(current.elapsed_days, 14);
  assert.equal(current.checklist_complete, true);
  await run("check team fail");
  assert.equal((await status()).checklist_complete, false);
  await run("check team pass");
  await run("setup 181");
  assert.equal((await status()).checklist_complete, false);
});

test("pilot rejects incomplete and arbitrary input without leaking it or accessing GitHub", async t => {
  const { run, calls, status } = fixture(t);
  for (const command of ["record pr 12", "check unknown pass", "setup -1", "setup 3.5", "setup 0",
    "status --json --extra", "record pr 12 --copies 0 --readable yes --complete yes --secrets 0 --secrets 1",
    "record pr 12 --copies 0 --secrets 0 --readable yes --complete yes --private hidden-value"]) {
    assert.doesNotMatch(await run(command, 2), /hidden-value/);
  }
  assert.deepEqual(calls, []);
  assert.equal((await status()).observations, 0);
});
