import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "../src/team-auth.js";
import { openStore } from "../src/store.js";
import { startWeb } from "../src/web.js";
import { postJson, tempDbPath } from "./helpers.js";

const password = "team-chat-fixture-password";
const passwordHash = hashPassword(password);
const teamMode = { mode: "team" };

async function fixture(t) {
  const store = openStore(":memory:", undefined, teamMode);
  let now = 0;
  let server;
  t.after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    store.close();
  });
  const hash = await passwordHash;
  const alice = store.createAccount({ username: "alice", passwordHash: hash });
  const bob = store.createAccount({ username: "bob", passwordHash: hash });
  store.createAccount({ username: "guest", passwordHash: hash, member: false });
  server = await startWeb({ port: 0, store, sessionNow: () => now });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path, cookie, headers = {}, signal) => fetch(base + path, {
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers },
    signal,
  });
  const post = (path, body, cookie) => postJson(base + path, body, cookie ? { Cookie: cookie } : {});
  const login = async (username) => {
    const response = await post("/api/login", { username, password });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie").split(";")[0];
  };
  async function events(cookie, cursor = 0, reconnect = false, scope = {}) {
    const headers = reconnect ? { "Last-Event-ID": String(cursor) } : {};
    const after = reconnect ? 0 : cursor;
    const query = new URLSearchParams({ after_id: after });
    if (scope.channelId !== undefined) query.set("channel_id", scope.channelId);
    if (scope.threadId !== undefined) query.set("thread_id", scope.threadId);
    const response = await get(`/api/events?${query}`, cookie, headers, AbortSignal.timeout(8000));
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/event-stream/);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    t.after(() => reader.cancel().catch(() => {}));
    let buffer = "";
    const next = async () => {
      while (true) {
        const boundary = buffer.indexOf("\n\n");
        if (boundary < 0) {
          const { value, done } = await reader.read();
          if (done) return null;
          buffer += value;
          continue;
        }
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const lines = frame.split("\n");
        if (!lines.includes("event: message")) continue;
        const message = JSON.parse(lines.find((line) => line.startsWith("data: ")).slice(6));
        const expectedId = scope.channelId === undefined ? message.id : `${scope.channelId}:${scope.threadId ?? 0}:${message.id}`;
        assert.ok(lines.includes(`id: ${expectedId}`));
        return message;
      }
    };
    next.close = () => reader.cancel();
    return next;
  }
  return { store, base, alice, bob, get, post, login, events, expire: () => { now += 8 * 60 * 60 * 1000; } };
}

test("두 로그인 세션이 양방향으로 대화하고 같은 전송 키는 한 번만 저장된다", { timeout: 10000 }, async (t) => {
  const { store, post, login, events } = await fixture(t);
  const alice = await login("alice");
  const bob = await login("bob");
  assert.notEqual(alice, bob);
  const aliceNext = await events(alice);
  const bobNext = await events(bob);
  const first = { author: "bob", text: "안녕", requestKey: "alice-1" };
  const [sent, retry] = await Promise.all([
    post("/api/messages", first, alice),
    post("/api/messages", first, alice),
  ]);
  assert.deepEqual([sent.status, retry.status].sort(), [200, 201]);
  const firstMessage = await sent.json();
  assert.deepEqual(await retry.json(), firstMessage);
  assert.equal(firstMessage.author, "alice");
  assert.deepEqual(await bobNext(), firstMessage);
  assert.deepEqual(await aliceNext(), firstMessage);
  const reply = await post("/api/messages", { text: "반가워", requestKey: "alice-1" }, bob);
  assert.equal(reply.status, 201);
  const replyMessage = await reply.json();
  assert.equal(replyMessage.author, "bob");
  assert.deepEqual(await aliceNext(), replyMessage);
  assert.deepEqual(await bobNext(), replyMessage);
  assert.deepEqual(store.readMessages().map(({ id }) => id), [firstMessage.id, replyMessage.id]);
});

test("비회원의 요청을 막고 로그아웃, 만료, 소속 해제로 열린 연결을 닫는다", { timeout: 10000 }, async (t) => {
  const { store, get, post, login, events, expire } = await fixture(t);
  assert.equal((await get("/api/messages")).status, 401);
  assert.equal((await post("/api/login", { username: "guest", password })).status, 403);
  const alice = await login("alice");
  const bob = await login("bob");
  const aliceNext = await events(alice);
  const bobNext = await events(bob);
  assert.equal((await post("/api/logout", {}, alice)).status, 200);
  assert.equal(await aliceNext(), null);
  assert.equal((await get("/api/events", alice)).status, 401);

  assert.equal(store.setMembership("bob", false), true);
  assert.equal((await get("/api/messages", bob)).status, 403);
  assert.equal((await post("/api/messages", { text: "차단", requestKey: "blocked-1" }, bob)).status, 403);
  assert.equal((await get("/api/events", bob)).status, 403);
  const renewed = await login("alice");
  assert.equal((await post("/api/messages", { text: "소속 해제 뒤", requestKey: "after-removal" }, renewed)).status, 201);
  assert.equal(await bobNext(), null);

  const expiredNext = await events(renewed, store.readMessages().at(-1).id);
  expire();
  assert.equal(await expiredNext(), null);
  assert.equal((await get("/api/messages", renewed)).status, 401);
});

test("재접속은 201건과 복구 도중 도착한 메시지를 순서대로 전달한다", { timeout: 10000 }, async (t) => {
  const { store, bob, login, events } = await fixture(t);
  const cookie = await login("alice");
  function write(index) {
    return store.sendTeamMessage({ accountId: bob.id, text: `메시지 ${index}`, requestKey: `replay-${index}` }).message.id;
  }
  const cursor = write(0);
  const expected = Array.from({ length: 201 }, (_, index) => write(index + 1));
  const readMessages = store.readChannelMessages;
  store.readChannelMessages = (options) => {
    const rows = readMessages(options);
    if (options?.afterId === cursor && expected.length === 201) expected.push(write(202));
    return rows;
  };
  const next = await events(cookie, cursor, true);
  const ids = [];
  for (let index = 0; index < 202; index++) {
    const message = await next();
    assert.ok(message, "복구 중 연결이 닫혔다");
    ids.push(message.id);
  }
  assert.equal(expected.length, 202);
  assert.deepEqual(ids, expected);
});

test("기존 SQLite 메시지와 결정 링크를 보존하고 stdio에서 팀 DB를 거부한다", (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const legacy = openStore(dbPath, () => "2026-01-02T03:04:05.000Z");
  let before;
  try {
    const decision = legacy.proposeDecision({ title: "제목", decision: "결정" }, { createdBy: "bot", source: "mcp" });
    legacy.postMessage({ author: "bot", kind: "ai", text: "첫 줄\n둘째 줄", decisionId: decision.id });
    legacy.postMessage({ author: "사람", kind: "human", text: "확인" });
    before = legacy.readMessages();
  } finally {
    legacy.close();
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const team = openStore(dbPath, undefined, teamMode);
    try {
      assert.deepEqual(team.readMessages().map(({ account_id, channel_id, thread_id, ...message }) => {
        assert.equal(account_id, null);
        assert.equal(channel_id, 1);
        assert.equal(thread_id, null);
        return message;
      }), before);
      assert.ok(team.getDecision(before[0].decision_id));
    } finally {
      team.close();
    }
  }
  const serverPath = fileURLToPath(new URL("../src/server.js", import.meta.url));
  const stdio = spawnSync(process.execPath, [serverPath], {
    env: { ...process.env, BOARD_DB: dbPath }, encoding: "utf8", timeout: 5000,
  });
  assert.ifError(stdio.error);
  assert.equal(stdio.status, 1);
  assert.match(stdio.stderr, /로컬 MCP 저장소에서 팀 DB를 열 수 없습니다/);
});

test("채널별 두 계정 대화와 비소속 목록·조회·쓰기·SSE 차단", { timeout: 10000 }, async (t) => {
  const { store, alice, bob, get, post, login, events } = await fixture(t);
  const room = store.createChannel("private");
  store.setChannelMembership(room.id, alice.id, true);
  store.setChannelMembership(room.id, bob.id, true);
  store.createAccount({ username: "charlie", passwordHash: await passwordHash });
  const a = await login("alice"), b = await login("bob"), c = await login("charlie");
  assert.deepEqual((await (await get("/api/channels", c)).json()).channels.map((room) => room.id), [1]);
  assert.deepEqual((await (await get("/api/channels", a)).json()).channels.map((room) => room.id), [1, room.id]);
  for (const path of ["messages", "threads", "events"]) {
    assert.equal((await get(`/api/${path}?channel_id=${room.id}`, c)).status, 403);
    assert.equal((await get(`/api/${path}?channel_id=${room.id}`)).status, 401);
  }
  assert.equal((await post("/api/messages", { channelId: room.id, text: "차단", requestKey: "denied" }, c)).status, 403);
  const an = await events(a, 0, false, { channelId: room.id });
  const bn = await events(b, 0, false, { channelId: room.id });
  for (const [cookie, author, key] of [[a, "alice", "a"], [b, "bob", "b"]]) {
    const response = await post("/api/messages", { channelId: room.id, text: `<img>\n${key}`, requestKey: key, author: "forged" }, cookie);
    assert.equal(response.status, 201);
    const message = await response.json();
    assert.equal(message.author, author);
    assert.deepEqual(await an(), message);
    assert.deepEqual(await bn(), message);
  }
  assert.equal((await (await get("/api/messages", c)).json()).messages.length, 0);
  assert.equal((await (await get(`/api/threads?channel_id=${room.id}`, a)).json()).threads.length, 2);
});

test("스레드 부모·필터·키 충돌을 검사하고 답글을 분리한다", async (t) => {
  const { store, alice, bob, get, post, login } = await fixture(t);
  const room = store.createChannel("other");
  store.setChannelMembership(room.id, alice.id, true);
  const a = await login("alice"), b = await login("bob");
  const send = async (body, cookie = a) => post("/api/messages", { text: "본문", requestKey: "root", ...body }, cookie);
  const root = await (await send({})).json();
  const replyBody = { channelId: 1, threadId: root.id, text: "답글", requestKey: "reply" };
  const first = await send(replyBody, b);
  assert.equal(first.status, 201);
  const reply = await first.json();
  const retry = await send(replyBody, b);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), reply);
  assert.equal((await send({ ...replyBody, text: "다른 본문" }, b)).status, 409);
  assert.equal((await send({ ...replyBody, threadId: null }, b)).status, 409);
  assert.equal((await send({ channelId: room.id })).status, 409);
  for (const body of [
    { channelId: room.id, threadId: root.id },
    { threadId: reply.id }, { threadId: 99999 },
  ]) assert.equal((await send({ ...body, requestKey: "bad-parent" })).status, 404);
  assert.equal((await send({ channelId: room.id, threadId: root.id }, b)).status, 403);
  for (const body of [{ parentId: root.id }, { thread_id: root.id }, { channelId: "1" }, { extra: true }]) {
    assert.equal((await send(body)).status, 400);
  }
  for (const query of ["channelId=1", "threadId=1", "thread_id=0", "channel_id=0", "channel_id=1&channel_id=2", "unknown=x"]) {
    assert.equal((await get(`/api/messages?${query}`, a)).status, 400);
    assert.equal((await get(`/api/events?${query}`, a)).status, 400);
  }
  const roots = await (await get("/api/messages?channel_id=1", a)).json();
  const replies = await (await get(`/api/messages?channel_id=1&thread_id=${root.id}`, a)).json();
  assert.deepEqual(roots.messages.map((m) => m.id), [root.id]);
  assert.deepEqual(replies.messages.map((m) => m.id), [reply.id]);
  const threads = await (await get("/api/threads?channel_id=1", a)).json();
  assert.equal(threads.threads[0].reply_count, 1);
});

test("채널 소속만 철회해도 열린 루트·스레드 스트림을 닫는다", { timeout: 10000 }, async (t) => {
  const { store, alice, bob, get, post, login, events } = await fixture(t);
  const room = store.createChannel("revoked");
  for (const account of [alice, bob]) store.setChannelMembership(room.id, account.id, true);
  const root = store.sendTeamMessage({ accountId: alice.id, channelId: room.id, text: "부모", requestKey: "parent" }).message;
  const cookie = await login("bob");
  const rootNext = await events(cookie, root.id, false, { channelId: room.id });
  const replyNext = await events(cookie, 0, false, { channelId: room.id, threadId: root.id });
  store.setChannelMembership(room.id, bob.id, false);
  store.sendTeamMessage({ accountId: alice.id, channelId: room.id, threadId: root.id, text: "비공개", requestKey: "secret-reply" });
  assert.equal(await rootNext(), null);
  assert.equal(await replyNext(), null);
  assert.equal((await get(`/api/messages?channel_id=${room.id}&thread_id=${root.id}`, cookie)).status, 403);
  assert.equal((await post("/api/messages", { channelId: room.id, threadId: root.id, text: "거부", requestKey: "denied" }, cookie)).status, 403);
  assert.equal((await get("/api/messages?channel_id=1", cookie)).status, 200);
});

test("커서는 채널·스레드에 묶이고 다른 범위에서 거부된다", async (t) => {
  const { store, alice, get, login } = await fixture(t);
  const room = store.createChannel("cursor");
  store.setChannelMembership(room.id, alice.id, true);
  const root = store.sendTeamMessage({ accountId: alice.id, text: "부모", requestKey: "cursor-root" }).message;
  const reply = store.sendTeamMessage({ accountId: alice.id, threadId: root.id, text: "답", requestKey: "cursor-reply" }).message;
  const cookie = await login("alice");
  for (const [query, cursor] of [
    [`channel_id=${room.id}`, root.id], ["channel_id=1", reply.id],
    ["channel_id=1", `${room.id}:0:0`],
    [`channel_id=1&thread_id=${root.id}`, `1:0:0`],
    ["channel_id=1", "999999"],
  ]) {
    assert.equal((await get(`/api/messages?${query}&after_id=${cursor}`, cookie)).status, 400);
    assert.equal((await get(`/api/events?${query}&after_id=0`, cookie, { "Last-Event-ID": String(cursor) })).status, 400);
  }
  assert.equal((await get(`/api/events?channel_id=1&thread_id=${root.id}&after_id=0`, cookie, { "Last-Event-ID": `1:${root.id}:${reply.id}` }, AbortSignal.timeout(1000))).status, 200);
});

test("범위별 100건 초과 재접속과 삽입 경쟁에도 누락·중복이 없다", { timeout: 15000 }, async (t) => {
  const { store, alice, login, events } = await fixture(t);
  const room = store.createChannel("replay");
  store.setChannelMembership(room.id, alice.id, true);
  const root = store.sendTeamMessage({ accountId: alice.id, channelId: room.id, text: "부모", requestKey: "replay-parent" }).message;
  const cookie = await login("alice");
  for (const threadId of [null, root.id]) {
    const scope = { channelId: room.id, ...(threadId === null ? {} : { threadId }) };
    const write = (n) => store.sendTeamMessage({ accountId: alice.id, channelId: room.id, threadId, text: `항목 ${n}`, requestKey: `scope-${threadId}-${n}` }).message.id;
    const cursor = threadId === null ? root.id : 0;
    const expected = [];
    for (let n = 0; n < 230; n++) {
      store.sendTeamMessage({ accountId: alice.id, text: "다른 채널", requestKey: `noise-${threadId}-${n}` });
      expected.push(write(n));
    }
    const original = store.readChannelMessages;
    let inserted = false;
    store.readChannelMessages = (options) => {
      const rows = original(options);
      if (!inserted && options.afterId === cursor && options.channelId === room.id) {
        inserted = true;
        expected.push(write(230));
      }
      return rows;
    };
    const next = await events(cookie, cursor, false, scope);
    const ids = [];
    for (let n = 0; n < 120; n++) ids.push((await next()).id);
    await next.close();
    const resumed = await events(cookie, `${room.id}:${threadId ?? 0}:${ids.at(-1)}`, true, scope);
    while (ids.length < expected.length) ids.push((await resumed()).id);
    assert.equal(inserted, true);
    assert.equal(new Set(ids).size, 231);
    assert.deepEqual(ids, expected);
    store.readChannelMessages = original;
  }
});

test("HEAD 스키마와 기존 단일 팀 DB를 기본 채널로 원자적 이전한다", async (t) => {
  const head = spawnSync("git", ["show", "HEAD:src/store.js"], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" });
  assert.equal(head.status, 0);
  const schema = head.stdout.match(/const SCHEMA = `([\s\S]*?)`;/)[1];
  for (const oldTeam of [false, true]) {
    const { dbPath, cleanup } = tempDbPath();
    t.after(cleanup);
    const db = new DatabaseSync(dbPath);
    db.exec(schema);
    db.exec(`INSERT INTO decisions VALUES (31, '제목', '결정', '이유', '담당', 'pending', 'bot', '2025-01-01', 'mcp');
      INSERT INTO messages VALUES (77, 'old', 'human', '첫 줄\n둘째 줄', 31, '2025-01-02');`);
    if (oldTeam) {
      db.exec(`CREATE TABLE team_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, is_member INTEGER NOT NULL CHECK (is_member IN (0,1)));
        ALTER TABLE messages ADD COLUMN account_id INTEGER REFERENCES team_accounts(id);
        ALTER TABLE messages ADD COLUMN request_key TEXT;
        CREATE UNIQUE INDEX team_message_request ON messages (account_id, request_key);
        PRAGMA application_id = 1280199508;`);
      db.prepare("INSERT INTO team_accounts VALUES (8, 'old-member', ?, 1), (9, 'removed', ?, 0)").run(await passwordHash, await passwordHash);
      db.prepare("UPDATE messages SET account_id = 8, request_key = 'preserved-key'").run();
    }
    const beforeMessages = db.prepare("SELECT * FROM messages").all();
    const beforeDecisions = db.prepare("SELECT * FROM decisions").all();
    db.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const team = openStore(dbPath, undefined, teamMode);
      assert.deepEqual(team.listDecisions(), beforeDecisions.map((row) => ({ ...row })));
      assert.deepEqual(team.readChannelMessages().map(({ channel_id, thread_id, ...row }) => {
        assert.equal(channel_id, 1);
        assert.equal(thread_id, null);
        return row;
      }), beforeMessages.map(({ request_key, ...row }) => ({ account_id: null, ...row })));
      if (oldTeam) {
        assert.deepEqual(team.listChannels(8).map((c) => c.id), [1]);
        assert.deepEqual(team.listChannels(9), []);
      }
      team.close();
    }
    const migrated = new DatabaseSync(dbPath);
    assert.deepEqual(migrated.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(migrated.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'messages'").get().seq, 77);
    migrated.close();
    const team = openStore(dbPath, undefined, teamMode);
    if (oldTeam) assert.equal(team.sendTeamMessage({ accountId: 8, text: "첫 줄\n둘째 줄", requestKey: "preserved-key" }).created, false);
    const account = team.createAccount({ username: "next", passwordHash: await passwordHash });
    // SQLite AUTOINCREMENT may skip a number after ON CONFLICT DO NOTHING.
    assert.equal(team.sendTeamMessage({ accountId: account.id, text: "다음", requestKey: "next" }).message.id, oldTeam ? 79 : 78);
    assert.equal(team.proposeDecision({ title: "다음", decision: "값" }, { createdBy: "next", source: "web" }).id, 32);
    team.close();
  }
});

test("이전 도중 스키마 충돌이 나면 메시지·계정 열·식별자를 되돌린다", (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const legacy = openStore(dbPath);
  legacy.postMessage({ author: "fixture", kind: "human", text: "보존" });
  legacy.close();
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE channels (fixture TEXT)");
  assert.throws(() => openStore(dbPath, undefined, teamMode), /already exists/);
  assert.equal(db.prepare("PRAGMA application_id").get().application_id, 0);
  assert.deepEqual(db.prepare("PRAGMA table_info(messages)").all().map((c) => c.name), ["id", "author", "kind", "text", "decision_id", "created_at"]);
  assert.equal(db.prepare("SELECT text FROM messages").get().text, "보존");
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'team_accounts'").get(), undefined);
  db.close();
});

test("새 LOCAL_DB_ID는 강제 변환하지 않고 감사 실패는 승인을 되돌린다", async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const local = openStore(dbPath, undefined, { mode: "local" });
  local.postMessage({ author: "local", kind: "human", text: "보존" });
  local.close();
  assert.throws(() => openStore(dbPath, undefined, teamMode), /팀 DB가 필요/);
  const reopened = openStore(dbPath, undefined, { mode: "local" });
  assert.equal(reopened.readMessages()[0].text, "보존");
  reopened.close();
  const second = tempDbPath();
  t.after(second.cleanup);
  const team = openStore(second.dbPath, undefined, teamMode);
  t.after(() => team.close());
  const account = team.createAccount({ username: "audit", passwordHash: await passwordHash });
  team.initializeOwner(account.username);
  const decision = team.proposeDecision({ title: "원자성", decision: "승인" }, { createdBy: "audit", source: "web" });
  const db = new DatabaseSync(second.dbPath);
  db.exec("CREATE TRIGGER reject_audit BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'fixture audit failure'); END");
  assert.throws(() => team.resolveTeamDecision(decision.id, "approved", account.id), /fixture audit failure/);
  assert.equal(team.getDecision(decision.id).status, "pending");
  assert.equal(team.readMessages().length, 0);
  db.exec("DROP TRIGGER reject_audit");
  team.resolveTeamDecision(decision.id, "approved", account.id);
  assert.equal(team.readChannelMessages()[0].decision_id, decision.id);
  team.setChannelMembership(1, account.id, false);
  const another = team.proposeDecision({ title: "권한", decision: "거부" }, { createdBy: "audit", source: "web" });
  assert.equal(team.resolveTeamDecision(another.id, "approved", account.id), undefined);
  assert.equal(team.getDecision(another.id).status, "pending");
  db.close();
});

test("계정과 채널 CLI는 합성 DB에서 생성·부여·철회를 지원한다", (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const cliPath = fileURLToPath(new URL("../src/team-account.js", import.meta.url));
  const run = (args, input) => spawnSync(process.execPath, [cliPath, ...args], {
    env: { ...process.env, TEAM_DB: dbPath }, input, encoding: "utf8", timeout: 5000,
  });
  assert.equal(run(["cli-alice"], password).status, 0);
  assert.equal(run(["channel-create", "cli-room", "--owner", "cli-alice"]).status, 1);
  assert.equal(run(["owner-init", "cli-alice"]).status, 0);
  const created = run(["channel-create", "cli-room", "--owner", "cli-alice"]);
  assert.equal(created.status, 0);
  const channel = JSON.parse(created.stdout);
  assert.equal(run(["channel-add", String(channel.id), "cli-alice", "--owner", "cli-alice"]).status, 0);
  let team = openStore(dbPath, undefined, teamMode);
  const account = team.findAccount("cli-alice");
  assert.deepEqual(team.listChannels(account.id).map((c) => c.id), [1, channel.id]);
  team.close();
  assert.equal(run(["channel-remove", String(channel.id), "cli-alice", "--owner", "cli-alice"]).status, 0);
  assert.equal(run(["channel-add", String(channel.id), "missing", "--owner", "cli-alice"]).status, 1);
  team = openStore(dbPath, undefined, teamMode);
  assert.deepEqual(team.listChannels(account.id).map((c) => c.id), [1]);
  team.close();
});

test("팀 모드 레거시 결정 승인과 계정 CLI는 요청 언어에 따라 영문/한국어를 출력한다", async (t) => {
  const f = await fixture(t);
  f.store.initializeOwner("alice");
  const dEn = f.store.proposeDecision({ title: "EN Legacy", decision: "Use EN" }, { createdBy: "alice", source: "web" });
  const dKo = f.store.proposeDecision({ title: "KO Legacy", decision: "Use KO" }, { createdBy: "alice", source: "web" });
  const cookie = await f.login("alice");

  const enRes = await postJson(`${f.base}/api/decisions/${dEn.id}/status`, { status: "approved" }, { Cookie: cookie, "X-Linker-Lang": "en" });
  assert.equal(enRes.status, 200);
  const koRes = await postJson(`${f.base}/api/decisions/${dKo.id}/status`, { status: "rejected" }, { Cookie: cookie });
  assert.equal(koRes.status, 200);
  const texts = f.store.readChannelMessages().map((row) => row.text);
  assert.ok(texts.includes(`Approved decision #${dEn.id}.`));
  assert.ok(texts.includes(`결정 #${dKo.id}을(를) 반려했다.`));

  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const cliPath = fileURLToPath(new URL("../src/team-account.js", import.meta.url));
  const runEn = (args, input) => spawnSync(process.execPath, [cliPath, ...args], {
    env: { ...process.env, TEAM_DB: dbPath, LINKER_LANG: "en" }, input, encoding: "utf8", timeout: 5000,
  });
  const reg = runEn(["en-alice"], password);
  assert.equal(reg.status, 0);
  assert.match(reg.stdout, /Registered channel account\./);
  assert.equal(runEn(["owner-init", "en-alice"]).status, 0);
  const add = runEn(["channel-add", "1", "en-alice", "--owner", "en-alice"]);
  assert.equal(add.status, 0);
  assert.match(add.stdout, /Updated channel membership\./);
  const dup = runEn(["en-alice"], password);
  assert.equal(dup.status, 1);
  assert.match(dup.stderr, /Account already exists\./);
});
