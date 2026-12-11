import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadDecisions, listDecisions, getDecision, searchDecisions } from "../src/decisions.js";

const dir = fileURLToPath(new URL("./fixtures/decisions", import.meta.url));

test("파일을 읽어 필드를 뽑는다", async () => {
  const all = await loadDecisions(dir);
  assert.equal(all.length, 2);
  const d = getDecision(all, "1");
  assert.equal(d.title, "답변 형식은 예/아니오로 한다");
  assert.equal(d.status, "승인됨");
  assert.equal(d.reason, "사용자가 이해하기 쉽다.");
  assert.match(d.actions, /이도훈/);
});

test("목록은 최신순이고 상태로 거른다", async () => {
  const all = await loadDecisions(dir);
  assert.deepEqual(listDecisions(all).map((d) => d.id), ["0002", "0001"]);
  assert.deepEqual(listDecisions(all, { status: "승인" }).map((d) => d.id), ["0001"]);
});

test("검색은 제목 일치를 먼저 보여준다", async () => {
  const all = await loadDecisions(dir);
  assert.equal(searchDecisions(all, "DynamoDB")[0].id, "0002");
  assert.equal(searchDecisions(all, "없는말").length, 0);
});

test("없는 폴더는 빈 목록이고, 없는 번호는 null이다", async () => {
  assert.deepEqual(await loadDecisions("/nonexistent-dir-xyz"), []);
  assert.equal(getDecision(await loadDecisions(dir), "9"), null);
});
