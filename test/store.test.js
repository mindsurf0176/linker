import { test } from "node:test";
import assert from "node:assert/strict";
import { openStore, LimitError } from "../src/store.js";
import { proposalSchema, messageSchema } from "../src/limits.js";
import { tempDbPath } from "./helpers.js";

// SQL처럼 보이는 입력. 바인딩이 이것을 데이터로만 다루는지 본다.
const SQL_LOOKING = ["'; ", "DR", "OP TAB", "LE decisions;--"].join("");

const withStore = (fn, clock) => async () => {
  const { dbPath, cleanup } = tempDbPath();
  const store = openStore(dbPath, clock);
  try {
    await fn(store);
  } finally {
    store.close();
    cleanup();
  }
};

test("제안은 항상 pending으로 저장된다", withStore((store) => {
  const d = store.proposeDecision({ title: "t", decision: "d" }, { createdBy: "bot", source: "mcp" });
  assert.equal(d.status, "pending");
  assert.equal(d.created_by, "bot");
  assert.equal(store.getDecision(d.id).title, "t");
  assert.equal(store.getDecision(999), null);
}));

test("목록은 최신순이고 상태, 담당자로 거른다", withStore((store) => {
  const a = store.proposeDecision({ title: "a", decision: "x", owner: "kim" }, { createdBy: "u", source: "web" });
  const b = store.proposeDecision({ title: "b", decision: "y" }, { createdBy: "u", source: "web" });
  store.resolveDecision(a.id, "approved");
  assert.deepEqual(store.listDecisions().map((d) => d.id), [b.id, a.id]);
  assert.deepEqual(store.listDecisions({ status: "approved" }).map((d) => d.id), [a.id]);
  assert.deepEqual(store.listDecisions({ status: "approved", owner: "kim" }).map((d) => d.id), [a.id]);
  assert.deepEqual(store.listDecisions({ owner: "lee" }), []);
}));

test("이미 처리된 결정은 다시 바꿀 수 없다", withStore((store) => {
  const d = store.proposeDecision({ title: "a", decision: "x" }, { createdBy: "u", source: "web" });
  assert.equal(store.resolveDecision(d.id, "rejected").status, "rejected");
  assert.equal(store.resolveDecision(d.id, "approved"), null);
  assert.throws(() => store.resolveDecision(d.id, "pending"));
}));

test("검색은 제목 일치를 먼저 보여주고, SQL 문자는 데이터로 다룬다", withStore((store) => {
  store.proposeDecision({ title: "other", decision: "uses DynamoDB" }, { createdBy: "u", source: "web" });
  const t = store.proposeDecision({ title: "DynamoDB 선택", decision: "z" }, { createdBy: "u", source: "web" });
  assert.equal(store.searchDecisions("dynamodb")[0].id, t.id);
  assert.deepEqual(store.searchDecisions(SQL_LOOKING), []);
  const stored = store.proposeDecision({ title: SQL_LOOKING, decision: "z" }, { createdBy: "u", source: "web" });
  assert.equal(store.getDecision(stored.id).title, SQL_LOOKING);
  assert.equal(store.listDecisions().length, 3);
}));

test("메시지는 after_id 이후만, 없으면 최근 limit개를 오래된 순으로 준다", withStore((store) => {
  for (const text of ["1", "2", "3"]) store.postMessage({ author: "a", kind: "human", text });
  assert.deepEqual(store.readMessages({ limit: 2 }).map((m) => m.text), ["2", "3"]);
  assert.deepEqual(store.readMessages({ afterId: 1 }).map((m) => m.text), ["2", "3"]);
}));

test("MCP 제안은 AGENT_NAME당 하루 20건까지, 날짜가 바뀌면 다시 가능", async () => {
  let now = "2026-01-01T10:00:00.000Z";
  await withStore((store) => {
    const propose = (by) => store.proposeDecision({ title: "t", decision: "d" }, { createdBy: by, source: "mcp" });
    for (let i = 0; i < 20; i++) propose("bot");
    assert.throws(() => propose("bot"), LimitError);
    assert.ok(propose("other"));
    now = "2026-01-02T00:00:01.000Z";
    assert.ok(propose("bot"));
  }, () => now)();
});

test("입력 한도: 제목 200자, 메시지 2000자", () => {
  assert.ok(proposalSchema.safeParse({ title: "a".repeat(200), decision: "d" }).success);
  assert.ok(!proposalSchema.safeParse({ title: "a".repeat(201), decision: "d" }).success);
  assert.ok(messageSchema.safeParse({ text: "a".repeat(2000) }).success);
  assert.ok(!messageSchema.safeParse({ text: "a".repeat(2001) }).success);
  assert.ok(!messageSchema.safeParse({ text: "   " }).success);
});
