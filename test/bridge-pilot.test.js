import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  async function run(command, expected = 0, lang = "en") {
    const lines = [];
    const log = s => lines.push(s);
    const code = await runPilot(command.split(" "), lang, { ...context, log, error: log });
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
  assert.doesNotMatch(await run("status"), /NaN|Infinity|100%/);
  await run("setup 181");
  for (const key of Object.keys((await status()).manual_checks)) await run("check " + key + " pass");
  for (let n = 1; n <= 5; n++) await record(n);
  await run("record issue 6 --copies 1 --secrets 1 --readable no --complete no");
  assert.match(await run("status"), /secrets=1/);
  assert.match(await run("status"), /passed 5\/6 \(83%\).*\nGoal: at least 5/);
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
  assert.match(await run("status", 0, "ko"), /통과 6\/6건 \(100%\).*\n목표 .*최소 5건/);
  assert.equal(current.observations, 9);
  assert.equal(current.elapsed_days, 14);
  assert.equal(current.checklist_complete, true);
  await run("check team fail");
  assert.equal((await status()).checklist_complete, false);
  await run("check team pass");
  await run("setup 181");
  assert.equal((await status()).checklist_complete, false);
});

test("deferred reader feedback applies once to the observed handoff without inflating pilot time", async t => {
  const { run, calls, days, status, record } = fixture(t);
  const pending = "record issue 7 --copies 0 --secrets 0 --complete yes --readable pending";
  await run("rate aabbccddeeff yes", 1);
  await record(1);
  assert.match(await run(pending), /Readability pending.*pilot rate [a-f0-9]{12}/);
  const before = await status();
  assert.equal(before.pending_readability, 1);
  assert.equal(before.passed_targets, 1);
  const sample = before.samples.find(s => s.readable === null);
  const rate = "rate " + sample.rating_id;
  days(15);
  await run(rate + " yes");
  await run(rate + " no", 1);
  const after = await status();
  assert.equal(after.observations, 2);
  assert.equal(after.passed_targets, 2);
  assert.equal(after.pending_readability, 0);
  assert.equal(after.elapsed_days, 0);
  assert.equal(after.samples[1].date, sample.date);
  assert.equal(calls.length, 4);
  await run(pending);
  const old = (await status()).samples[1].rating_id;
  await run(pending);
  await run("rate " + old + " yes", 1);
  await run("rate " + (await status()).samples[1].rating_id + " no");
  assert.match(await run("status"), /readable=false/);
  assert.equal((await status()).passed_targets, 1);
});

function journalDir(root) {
  const base = join(root, ".local", "share", "linker", "pilot");
  return join(base, readdirSync(base)[0]);
}

function legacyRecords(dir) {
  return readdirSync(dir).filter(name => name.endsWith(".json")).map(name => {
    const file = join(dir, name);
    const row = JSON.parse(readFileSync(file, "utf8"));
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o077, 0);
    assert.equal(row.type, "record");
    assert.deepEqual(Object.keys(row).sort(), ["at", "complete", "copies", "partial", "readable", "secrets", "target", "type"]);
    assert.equal(typeof row.readable, "boolean");
    return row;
  }).sort((a, b) => a.at - b.at);
}

test("beta 2 sees one conservative record while pending and the same observation after rating", async t => {
  const { root, run, record, status, days } = fixture(t);
  await record(7);
  await run("record pr 7 --copies 0 --secrets 0 --complete yes --readable pending");
  const dir = journalDir(root);
  const pending = legacyRecords(dir);
  assert.deepEqual(pending.map(r => r.readable), [true, false]);
  const before = await status();
  assert.equal(before.passed_targets, 0);
  days(16);
  await run("rate " + before.samples[0].rating_id + " yes");
  assert.deepEqual(legacyRecords(dir), [pending[0], { ...pending[1], readable: true }]);
  const after = await status();
  assert.equal(after.elapsed_days, 0);
  assert.equal(after.observations, 2);
  assert.equal(after.unique_targets, 1);
  assert.equal(after.passed_targets, 1);
});

test("early beta 3 pending and rated JSON migrate once and repair an interrupted projection", async t => {
  const { root, run, status } = fixture(t);
  for (const n of [4, 5]) await run("record issue " + n + " --copies 0 --secrets 0 --complete yes --readable pending");
  const dir = journalDir(root);
  const before = await status();
  const [first, second] = before.samples;
  for (const name of readdirSync(dir).filter(n => n.endsWith(".pending"))) {
    const path = join(dir, name);
    renameSync(path, path.replace(/\.pending$/, ".json"));
  }
  const rating = { type: "rate", at: Date.parse(first.date) + 86400000, rating_id: first.rating_id, readable: true };
  writeFileSync(join(dir, "rate-" + first.rating_id + ".json"), JSON.stringify(rating), { mode: 0o600 });
  const migrated = await status();
  assert.equal(migrated.pending_readability, 1);
  assert.equal(migrated.samples[1].rating_id, second.rating_id);
  assert.deepEqual(legacyRecords(dir).map(r => r.readable), [true, false]);
  for (const name of readdirSync(dir).filter(n => n.endsWith(".json"))) rmSync(join(dir, name));
  assert.deepEqual(await status(), migrated);
  assert.deepEqual(legacyRecords(dir).map(r => r.readable), [true, false]);
  await run("rate " + second.rating_id + " no");
  assert.equal((await status()).pending_readability, 0);
  assert.deepEqual(legacyRecords(dir).map(r => r.readable), [true, false]);
  await run("rate " + second.rating_id + " yes", 1);
  assert.equal((await status()).observations, 2);
});

test("pilot rejects incomplete and arbitrary input without leaking it or accessing GitHub", async t => {
  const { run, calls, status } = fixture(t);
  for (const command of ["record pr 12", "check unknown pass", "setup -1", "setup 3.5", "setup 0",
    "rate hidden-value yes", "rate aabbccddeeff pending", "rate aabbccddeeff yes extra",
    "record pr 12 --copies 0 --secrets 0 --readable yes --complete pending",
    "status --json --extra", "record pr 12 --copies 0 --readable yes --complete yes --secrets 0 --secrets 1",
    "record pr 12 --copies 0 --secrets 0 --readable yes --complete yes --private hidden-value"]) {
    assert.doesNotMatch(await run(command, 2), /hidden-value/);
  }
  assert.deepEqual(calls, []);
  assert.equal((await status()).observations, 0);
});
