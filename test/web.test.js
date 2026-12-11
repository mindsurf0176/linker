import { test } from "node:test";
import assert from "node:assert/strict";
import { startTestWeb, tempDbPath, postJson } from "./helpers.js";

async function withWeb(fn) {
  const { dbPath, cleanup } = tempDbPath();
  const web = await startTestWeb(dbPath);
  try {
    await fn(web);
  } finally {
    await web.stop();
    cleanup();
  }
}

const seed = (store) => store.proposeDecision({ title: "T", decision: "D" }, { createdBy: "bot", source: "mcp" });

test("승인하면 상태가 바뀌고 이름이 남는 메시지가 생긴다", () =>
  withWeb(async ({ base, store }) => {
    const d = seed(store);
    const res = await postJson(`${base}/api/decisions/${d.id}/status`, { status: "approved", name: "민서" });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, "approved");
    const { decisions } = await (await fetch(`${base}/api/decisions`)).json();
    assert.equal(decisions[0].status, "approved");
    assert.match(store.readMessages()[0].text, /승인/);
    const again = await postJson(`${base}/api/decisions/${d.id}/status`, { status: "rejected", name: "민서" });
    assert.equal(again.status, 409);
  }));

test("잘못된 상태 값과 이름 없는 요청은 400", () =>
  withWeb(async ({ base, store }) => {
    const d = seed(store);
    assert.equal((await postJson(`${base}/api/decisions/${d.id}/status`, { status: "pending", name: "a" })).status, 400);
    assert.equal((await postJson(`${base}/api/decisions/${d.id}/status`, { status: "approved" })).status, 400);
    assert.equal(store.getDecision(d.id).status, "pending");
  }));

test("잘못된 Origin은 403, 로컬 Origin은 통과", () =>
  withWeb(async ({ base, store }) => {
    const d = seed(store);
    const body = { author: "a", text: "hi" };
    assert.equal((await postJson(`${base}/api/messages`, body, { Origin: "https://evil.example" })).status, 403);
    assert.equal((await postJson(`${base}/api/messages`, body, { Origin: "http://127.0.0.1.evil.com" })).status, 403);
    assert.equal((await postJson(`${base}/api/messages`, body, { Origin: "null" })).status, 403);
    const forged = await postJson(`${base}/api/decisions/${d.id}/status`, { status: "approved", name: "x" }, { Origin: "https://evil.example" });
    assert.equal(forged.status, 403);
    assert.equal(store.getDecision(d.id).status, "pending");
    assert.equal((await postJson(`${base}/api/messages`, body, { Origin: "http://localhost:4177" })).status, 201);
    assert.equal((await postJson(`${base}/api/messages`, body, { Origin: base })).status, 201);
  }));

test("JSON이 아닌 Content-Type은 415, 긴 메시지는 400", () =>
  withWeb(async ({ base }) => {
    const res = await fetch(`${base}/api/messages`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" });
    assert.equal(res.status, 415);
    assert.equal((await postJson(`${base}/api/messages`, { author: "a", text: "x".repeat(2001) })).status, 400);
  }));

test("SSE로 새 메시지를 받는다(웹이 아닌 경로로 넣은 것도)", () =>
  withWeb(async ({ base, store }) => {
    const abort = new AbortController();
    const res = await fetch(`${base}/api/events`, { signal: abort.signal });
    assert.equal(res.headers.get("content-type"), "text/event-stream");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    await postJson(`${base}/api/messages`, { author: "민서", text: "안녕" });
    store.postMessage({ author: "bot", kind: "ai", text: "AI 메시지" });
    let seen = "";
    while (!(seen.includes("안녕") && seen.includes("AI 메시지"))) {
      const { value, done } = await reader.read();
      assert.ok(!done, "스트림이 먼저 끝났다");
      seen += decoder.decode(value);
    }
    assert.match(seen, /event: message/);
    abort.abort();
  }));

test("화면 파일에 innerHTML이 없고 정적 파일만 제공한다", () =>
  withWeb(async ({ base }) => {
    const html = await (await fetch(base)).text();
    const js = await (await fetch(`${base}/app.js`)).text();
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html + js));
    assert.match(html, /white-space:\s*pre-wrap/);
    assert.equal((await fetch(`${base}/src/store.js`)).status, 404);
  }));
