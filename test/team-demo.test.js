import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openStore } from "../src/store.js";
import { startDemo } from "../src/team-demo.js";
import { postJson, tempDbPath } from "./helpers.js";

const api = "/api/projects/1";

async function login(origin, { username, password }) {
  const response = await postJson(`${origin}/api/login`, { username, password }, { Origin: origin });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { username });
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const read = (path) => fetch(`${origin}${path}`, { headers: { Cookie: cookie } });
  return { read, cookie };
}

async function json(response) {
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body;
}

test("체험 보드: 두 계정으로 로그인하고 인계에서 별도 후속 작업을 등록한다", { timeout: 15000 }, async (t) => {
  const demo = await startDemo();
  t.after(() => demo.stop());
  const url = new URL(demo.url);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.search, "?project=1");
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /팀원별 현황/);
  assert.match(html, /내가 볼 다음 일/);
  assert.equal((await fetch(`${url.origin}${api}/context`)).status, 401);
  const sender = await login(url.origin, demo.accounts.sender);
  const receiver = await login(url.origin, demo.accounts.receiver);
  const session = await json(await receiver.read("/api/session"));
  assert.equal(session.account_id, demo.accounts.receiver.id);
  const context = await json(await receiver.read(`${api}/context`));
  assert.match(context.goal.body, /주문 번호와 배송 안내/);
  const decision = context.decisions.find((row) => row.status === "approved");
  assert.equal(decision?.title, "주문 번호를 완료 화면 상단에 표시");
  const listTasks = async (client) => (await json(await client.read(`${api}/tasks`))).tasks;
  const tasks = await listTasks(receiver);
  assert.ok(tasks.some((task) => task.status === "active"));
  const original = tasks.find((task) => task.status === "done");
  assert.equal(original.owner_account_id, demo.accounts.sender.id);
  const [entry] = original.entries;
  assert.equal(entry.kind, "handoff");
  assert.equal(entry.handoff.next_account_id, session.account_id);
  assert.deepEqual(entry.handoff.evidence, [{ kind: "decision", id: decision.id }]);
  assert.ok(!tasks.some((row) => row.source_handoff_id === entry.id));
  const { task } = await json(await postJson(`${url.origin}${api}/tasks`, {
    request_key: "demo-test-followup",
    title: "모바일 주문 완료 화면 검수",
    resources: original.resources.map(({ repo_id, kind, path }) => ({ repo_id, kind, path })),
    source_handoff_id: entry.id,
  }, { Origin: url.origin, Cookie: receiver.cookie }));
  const after = await listTasks(sender);
  assert.deepEqual(after.find((row) => row.id === original.id), original);
  assert.deepEqual(after.filter((row) => row.source_handoff_id === entry.id).map((row) => [row.id, row.owner_account_id]),
    [[task.id, session.account_id]]);
  const { channels } = await json(await receiver.read("/api/channels"));
  assert.deepEqual(channels.map((c) => c.name), ["general", "결제-화면"]);
  const ch1Msgs = (await json(await receiver.read("/api/messages?channel_id=1"))).messages;
  const ch2Msgs = (await json(await receiver.read("/api/messages?channel_id=2"))).messages;
  assert.equal(ch1Msgs.length, 2);
  assert.equal(ch2Msgs.length, 2);
  const stop = demo.stop();
  assert.equal(demo.stop(), stop);
  await stop;
});

test("English demo seeds the goal, approved decision, tasks, and handoff", { timeout: 15000 }, async (t) => {
  const demo = await startDemo({ lang: "en" });
  t.after(() => demo.stop());
  const receiver = await login(new URL(demo.url).origin, demo.accounts.receiver);
  const { goal, decisions: [decision] } = await json(await receiver.read(`${api}/context`));
  assert.match(goal.body, /order ID and shipping information/);
  assert.equal(decision.status, "approved");
  assert.match(decision.title, /Show the order ID/);
  assert.match(decision.approval_reason, /contacting support/);
  const { tasks } = await json(await receiver.read(`${api}/tasks`));
  assert.equal(tasks.find(({ status }) => status === "active").title, "Update shipping notice copy");
  const done = tasks.find(({ status }) => status === "done");
  assert.equal(done.title, "Display order ID on order confirmation screen");
  const [entry] = done.entries;
  assert.equal(entry.kind, "handoff");
  assert.match(entry.handoff.result, /order ID and a copy button/);
  assert.match(entry.handoff.remaining_work, /narrow mobile screens/);
  assert.equal(entry.handoff.next_account_id, demo.accounts.receiver.id);
  assert.deepEqual(entry.handoff.evidence, [{ kind: "decision", id: decision.id }]);
  const { channels } = await json(await receiver.read("/api/channels"));
  assert.deepEqual(channels.map((c) => c.name), ["general", "checkout-ui"]);
  const ch2Context = await json(await receiver.read("/api/projects/2/context"));
  const ch1Msgs = (await json(await receiver.read("/api/messages?channel_id=1"))).messages;
  const ch2Msgs = (await json(await receiver.read("/api/messages?channel_id=2"))).messages;
  assert.equal(ch1Msgs.length, 2);
  assert.equal(ch2Msgs.length, 2);
  const enCopy = [ch2Context.project.name, ch2Context.goal.body, ...ch1Msgs.map((m) => m.text), ...ch2Msgs.map((m) => m.text)].join("\n");
  assert.doesNotMatch(enCopy, /[\uAC00-\uD7A3]/);
});

async function runDemoCli(dbPath, { signal = "SIGTERM", args = [], envLang = "ko" } = {}, check) {
  const dir = dirname(dbPath);
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/team-demo.js", import.meta.url)), ...args], {
    cwd: dir,
    env: { ...process.env, TEAM_DB: dbPath, BOARD_DB: join(dir, "legacy.db"), PORT: "invalid", LINKER_LANG: envLang,
      LINKER_BIND: "0.0.0.0", LINKER_SHARED_ORIGIN: "https://invalid.example", LINKER_TLS_CERT: "missing.pem", TMPDIR: dir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = once(child, "close");
  let output = "";
  child.stdout.setEncoding("utf8");
  const started = new Promise((resolve) => child.stdout.on("data", (chunk) => {
    output += chunk;
    if (output.includes("Ctrl+C")) resolve();
  }));
  try {
    await Promise.race([started, exited.then(() => { throw new Error("Demo exited before printing its address."); })]);
    const address = output.match(/http:\/\/127\.0\.0\.1:\d+\/\?project=1/)?.[0];
    assert.ok(address, "로컬 프로젝트 주소가 있어야 해요");
    const password = output.match(/demo-receiver \/ ([\w-]{24})/)?.[1];
    assert.ok(password, "터미널에 체험 계정을 표시해야 해요");
    await check({ output, address, password });
    assert.ok(child.kill(signal));
    assert.deepEqual(await exited, [0, null]);
    return password;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
  }
}

test("체험 CLI는 팀 DB와 공유 설정을 무시하고 종료하면 데이터를 남기지 않는다", {
  timeout: 15000, skip: process.platform === "win32",
}, async () => {
  const { dbPath, cleanup } = tempDbPath();
  const dir = dirname(dbPath);
  openStore(dbPath, undefined, { mode: "team" }).close();
  const filesBefore = readdirSync(dir);
  const dbBefore = readFileSync(dbPath);
  async function run(signal) {
    return runDemoCli(dbPath, { signal }, async ({ address, password }) => {
      const origin = new URL(address).origin;
      const receiver = await login(origin, { username: "demo-receiver", password });
      const { goal } = await json(await receiver.read(`${api}/context`));
      assert.match(goal.body, /배송 안내/);
      await json(await postJson(`${origin}${api}/goal`, { request_key: "local-edit", body: "종료 후 사라질 목표", expected_revision: goal.revision },
        { Origin: origin, Cookie: receiver.cookie }));
    });
  }
  try {
    const first = await run("SIGTERM");
    const second = await run("SIGINT");
    assert.ok(first !== second, "실행할 때마다 비밀번호가 달라야 해요");
    assert.deepEqual(readdirSync(dir), filesBefore);
    assert.deepEqual(readFileSync(dbPath), dbBefore);
  } finally {
    cleanup();
  }
});

test("English demo CLI prints sign-in instructions and leaves no files on SIGTERM", {
  timeout: 15000, skip: process.platform === "win32",
}, async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  for (const options of [{ args: ["--lang", "en"] }, { args: ["--lang=en"] }, { envLang: "en" }]) {
    await runDemoCli(dbPath, options, async ({ output, address, password }) => {
      assert.match(output, /^Linker local demo: /);
      assert.match(output, /^Receiver: demo-receiver \/ [\w-]{24}$/m);
      assert.match(output, /^Sender: demo-sender \/ [\w-]{24}$/m);
      const receiver = await login(new URL(address).origin, { username: "demo-receiver", password });
      const { goal } = await json(await receiver.read(`${api}/context`));
      assert.match(goal.body, /order ID and shipping information/);
    });
    assert.deepEqual(readdirSync(dirname(dbPath)), []);
  }
});
