import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createI18n, detectBrowserLang, normalizeLang } from "../public/i18n.js";

// Exercise the real form handlers without a browser install or live credentials.
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.attrs = {}; this.dataset = {}; this.value = ""; this.text = ""; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.text = ""; this.children = nodes; }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return this.text + this.children.map((n) => n.textContent).join(""); }
  set innerHTML(_) { throw new Error("HTML rendering is forbidden"); }
  setAttribute(key, value) { this.attrs[key] = value; }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(event, fn) { this.listeners[event] = fn; }
  querySelector(selector) {
    if (selector !== "[data-read-latest]") throw new Error(`Unsupported selector: ${selector}`);
    return walk(this).find((node) => node.dataset.readLatest !== undefined);
  }
  get lastChild() { return this.children.at(-1); }
  get childNodes() { return this.children; }
  get elements() { return walk(this).filter((n) => ["input", "textarea", "select", "button"].includes(n.tag)); }
}
const walk = (node) => [node, ...node.children.flatMap(walk)];
async function screen(post, {
  connections = [],
  open = true,
  now = Date.parse("2026-12-01T00:00:00Z"),
  decisions = [],
  proposals = [],
  members = [],
  tasks = [],
  goal = null,
  lang = "ko",
  connectionGuide = {},
} = {}) {
  const i18n = createI18n(lang);
  const nodes = new Map();
  const get = (id) => { if (!nodes.has(id)) nodes.set(id, new Node("div")); return nodes.get(id); };
  const document = { createElement: (tag) => new Node(tag), createTextNode: (text) => Object.assign(new Node("text"), { text }), getElementById: get };
  get("work-connections").open = open;
  let key = 0;
  let timerKey = 0;
  const timers = new Map();
  const context = { document, URL, location: new URL("http://localhost:3456"), t: i18n.t, getLang: i18n.getLang, setLang: i18n.setLang, Date: class extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }, setTimeout: (fn, delay) => { const id = ++timerKey; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout: (id) => timers.delete(id), crypto: { randomUUID: () => `ui-${++key}` }, channelId: 1, viewVersion: 1, accountId: 1,
    $: get, postJson: post, sessionEpoch: 1, projectLoadVersion: 0, name: "alice",
    drafts: { flush: async () => true, load: async () => {}, bind() {}, targets: () => [], prepare: async () => null, clear: async () => {} },
    request: async (url) => url.endsWith("/context")
      ? {
          project: { id: 1, name: "general" },
          connection_guide: connectionGuide,
          members,
          goal,
          documents: [{ id: 1, title: "<img src=x>", body: "<script>literal</script>\nline", revision: 1 }],
          decisions,
          proposals,
        }
      : url.endsWith("/tasks") ? { tasks } : url.endsWith("/connections") ? { connections } : { audit: [] },
    FormData: class {
      constructor(form) { this.pairs = form.elements.filter((n) => n.name && !n.disabled && (n.type !== "checkbox" || n.checked)).map((n) => [n.name, n.value]); }
      get(name) { return this.pairs.find(([key]) => key === name)?.[1] ?? null; }
      getAll(name) { return this.pairs.filter(([key]) => key === name).map(([, value]) => value); }
      [Symbol.iterator]() { return this.pairs[Symbol.iterator](); }
    },
  };
  const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  runInNewContext(source.slice(source.indexOf("function el("), source.indexOf("function readName("))
    + source.slice(source.indexOf("let connectionTimer;"), source.indexOf('$("project-refresh")')), context);
  await context.loadProject();
  const forms = (part) => walk(get(`project-${part}`)).filter((n) => n.tag === "form");
  return { context, get, forms, timers, advance: (ms) => {
    now += ms;
    for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); }
  } };
}
const submit = (form) => {
  const review = form.elements.find((node) => node.type === "checkbox" && node.required && !node.name);
  if (review && !review.disabled) review.checked = true;
  return form.listeners.submit({ preventDefault() {} });
};

test("UI 발급 응답 유실은 같은 키로 확인하고 폐기 후 새 발급을 준비한다", async () => {
  const calls = [];
  const ui = await screen(async (url, body) => {
    calls.push({ url, body });
    if (calls.length === 1) throw new Error("response lost");
    return { id: 9, revision: 1, token: null };
  });
  const form = ui.forms("connections")[0];
  form.elements.find((n) => n.name === "label").value = "qa";
  await submit(form); await submit(form);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.request_key, calls[1].body.request_key);
  assert.equal(calls[0].body, calls[1].body);
  assert.match(ui.get("project-connections").textContent, /다시 표시할 수 없습니다/);
  assert.equal(walk(ui.get("project-connections")).some((n) => n.readOnly), false);
  const revoke = walk(ui.get("project-connections")).find((n) => n.tag === "button" && n.textContent === "이 연결 폐기 후 새 발급 준비");
  await revoke.listeners.click();
  assert.equal(calls[2].url, "/api/projects/1/connections/9/revoke");
  assert.equal(calls.length, 3); // Reload prepares a form; it never issues a replacement.
  await submit(ui.forms("connections")[0]);
  assert.equal(calls.length, 4);
  assert.notEqual(calls[3].body.request_key, calls[0].body.request_key);
});

test("UI 첫 발급의 확정 거부는 초안과 체크를 남기고 입력·키를 복구한다", async (t) => {
  for (const status of [400, 403]) await t.test(String(status), async () => {
    const calls = [];
    const ui = await screen(async (url, body) => {
      calls.push(body);
      if (calls.length === 1) throw Object.assign(new Error("발급 거부"), { status });
      return { id: 10, revision: 1, token: "synthetic-ui-secret" };
    });
    const form = ui.forms("connections")[0];
    const label = form.elements.find((n) => n.name === "label");
    const expires = form.elements.find((n) => n.name === "expires");
    const check = form.elements.find((n) => n.name === "document");
    label.value = "남길 초안"; expires.value = "2026-11-30T00:00"; check.checked = true;
    await submit(form);
    assert.ok(form.elements.every((n) => !n.disabled));
    assert.equal(label.value, "남길 초안");
    assert.equal(expires.value, "2026-11-30T00:00");
    assert.equal(check.checked, true);
    assert.equal(calls.length, 1);
    expires.value = "2026-12-02T00:00";
    await submit(form);
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0].request_key, calls[1].request_key);
    assert.notEqual(calls[0].expires_at, calls[1].expires_at);
    assert.equal(calls[1].label, "남길 초안");
    assert.deepEqual(Array.from(calls[1].document_ids), [1]);
    assert.ok(walk(ui.get("project-connections")).some((n) => n.readOnly));
  });
});

test("UI 불명 결과와 키 충돌 후 거부도 같은 요청을 유지한다", async (t) => {
  for (const status of [undefined, 500, 502, 409]) await t.test(String(status), async () => {
    const calls = [];
    const ui = await screen(async (url, body) => {
      calls.push(body);
      throw Object.assign(new Error("불명 또는 재확인 거부"), { status: calls.length === 1 ? status : 403 });
    });
    const form = ui.forms("connections")[0];
    form.elements.find((n) => n.name === "label").value = "남길 초안";
    await submit(form); await submit(form); await submit(form);
    assert.equal(calls.length, 3);
    assert.equal(calls[0], calls[1]); assert.equal(calls[1], calls[2]);
    assert.ok(form.elements.filter((n) => n.name).every((n) => n.disabled));
    assert.equal(form.elements.find((n) => n.tag === "button").disabled, false);
    assert.match(form.textContent, /같은 발급 요청 다시 확인/);
    assert.equal(walk(ui.get("project-connections")).some((n) => n.readOnly), false);
  });
});

test("UI 잘못된 로컬 날짜는 전송 없이 초안 입력을 복구한다", async () => {
  let calls = 0;
  const ui = await screen(async () => { calls++; });
  const form = ui.forms("connections")[0];
  form.elements.find((n) => n.name === "expires").value = "";
  await submit(form);
  assert.equal(calls, 0);
  assert.ok(form.elements.every((n) => !n.disabled));
});

const connection = (extra = {}) => ({ id: 1, label: "qa", expires_at: "2026-12-01T00:00:01.000Z", revoked_at: null,
  document_ids: [], decision_ids: [], revision: 1, ...extra });
const statusOf = (ui, id = 1) => walk(ui.get("project-connections")).find((n) => n.className === "card shared-text" && n.textContent.startsWith(`#${id} `)).children[1].textContent;

test("UI 열린 화면에서 미래→현재 동일→과거 만료, 초안과 비밀 유지", async () => {
  const ui = await screen(async () => ({ id: 9, revision: 1, token: "synthetic-ui-secret" }), { connections: [connection()] });
  const form = ui.forms("connections")[0];
  form.elements.find((n) => n.name === "label").value = "초안";
  await submit(form);
  const secret = walk(ui.get("project-connections")).find((n) => n.readOnly);
  assert.equal(statusOf(ui), "사용 중");
  ui.advance(999); assert.equal(statusOf(ui), "사용 중");
  ui.advance(1); assert.equal(statusOf(ui), "만료됨");
  ui.advance(1000); assert.equal(statusOf(ui), "만료됨");
  assert.equal(ui.forms("connections")[0], form);
  assert.equal(form.elements.find((n) => n.name === "label").value, "초안");
  assert.equal(secret.value, "synthetic-ui-secret");
  assert.equal(ui.timers.size, 0);
});

test("UI 폐기 우선, 유효한 오프셋과 잘못된 서버 날짜 구분", async () => {
  const rows = [connection({ revoked_at: "2026-11-30T00:00:00Z" }),
    connection({ id: 2, expires_at: "2026-12-01T09:00:01+09:00" }),
    ...[null, "", "bad", "2026-02-30T00:00:00Z", "2026-12-02", "2026-12-02T00:00:00", "2026-12-02T24:00:00Z"].map((expires_at, i) => connection({ id: i + 3, expires_at })),
    connection({ id: 10, expires_at: "bad", revoked_at: "2026-11-30T00:00:00Z" })];
  const ui = await screen(async () => {}, { connections: rows });
  assert.equal(statusOf(ui), "폐기됨");
  assert.equal(statusOf(ui, 2), "사용 중");
  for (let id = 3; id <= 9; id++) assert.equal(statusOf(ui, id), "만료 시각 확인 필요");
  assert.equal(statusOf(ui, 10), "폐기됨");
  ui.advance(1000);
  assert.equal(statusOf(ui), "폐기됨");
  assert.equal(statusOf(ui, 2), "만료됨");
});

test("UI 재렌더·화면 종료는 만료 타이머를 정리한다", async () => {
  const ui = await screen(async () => {}, { connections: [connection()] });
  const oldTimer = [...ui.timers.values()][0];
  const oldCard = walk(ui.get("project-connections")).find((n) => n.className === "card shared-text");
  await ui.context.loadProject();
  assert.equal(ui.timers.size, 1);
  assert.notEqual([...ui.timers.values()][0], oldTimer);
  ui.advance(1000);
  assert.match(oldCard.textContent, /사용 중/);
  assert.equal(statusOf(ui), "만료됨");
  ui.advance(-1000);
  await ui.context.loadProject();
  assert.equal(ui.timers.size, 1);
  ui.context.clearProject();
  assert.equal(ui.timers.size, 0);
  await ui.context.loadProject();
  ui.context.channelId = 2;
  ui.advance(1000);
  assert.equal(ui.timers.size, 0);
  assert.equal(statusOf(ui), "사용 중");
});

test("UI 패널 닫기·열기는 타이머 하나와 초안·발급 재시도를 유지한다", async () => {
  const calls = [];
  const ui = await screen(async (url, body) => {
    calls.push(body);
    throw new Error("response lost");
  }, { connections: [connection()] });
  const panel = ui.get("work-connections");
  const form = ui.forms("connections")[0];
  const label = form.elements.find((n) => n.name === "label");
  label.value = "남길 초안";
  const body = ui.forms("context").find((n) => n.attrs["aria-label"] === "공유 문서 #1 저장").elements.find((n) => n.name === "body");
  body.value = "본문 초안 <img>\n그대로";
  const title = ui.forms("tasks")[0].elements.find((n) => n.name === "title");
  title.value = "작업 초안";
  await submit(form);
  for (let i = 0; i < 3; i++) {
    panel.open = false; panel.ontoggle();
    assert.equal(ui.timers.size, 0);
    panel.open = true; panel.ontoggle(); panel.ontoggle();
    assert.equal(ui.timers.size, 1);
  }
  panel.open = false; panel.ontoggle();
  ui.advance(1000);
  assert.equal(ui.timers.size, 0);
  assert.equal(statusOf(ui), "사용 중");
  panel.open = true; panel.ontoggle();
  assert.equal(statusOf(ui), "만료됨");
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.forms("connections")[0], form);
  assert.equal(label.value, "남길 초안");
  assert.equal(body.value, "본문 초안 <img>\n그대로");
  assert.equal(title.value, "작업 초안");
  await submit(form);
  assert.equal(calls.length, 2);
  assert.equal(calls[0], calls[1]);
});

test("UI 닫힌 패널 로드·재렌더·채널 전환·로그아웃은 타이머를 남기지 않는다", async () => {
  const ui = await screen(async () => {}, { connections: [connection()], open: false });
  const panel = ui.get("work-connections");
  assert.equal(ui.timers.size, 0);
  await ui.context.loadProject();
  assert.equal(ui.timers.size, 0);
  panel.open = true; panel.ontoggle();
  assert.equal(statusOf(ui), "사용 중");
  assert.equal(ui.timers.size, 1);
  await ui.context.loadProject();
  panel.ontoggle();
  assert.equal(ui.timers.size, 1);
  panel.open = false; panel.ontoggle();
  await ui.context.loadProject();
  assert.equal(ui.timers.size, 0);
  panel.open = true; panel.ontoggle();
  // Both channel switching and showLogin use clearProject before showing another view.
  for (const endView of [() => { ui.context.channelId = 2; }, () => { ui.get("workspace").hidden = true; ui.context.viewVersion++; }]) {
    assert.equal(ui.timers.size, 1);
    const queuedToggle = panel.ontoggle;
    endView(); ui.context.clearProject();
    assert.equal(ui.timers.size, 0);
    assert.equal(panel.ontoggle, null);
    queuedToggle();
    assert.equal(ui.timers.size, 0);
    ui.get("workspace").hidden = false;
    await ui.context.loadProject();
  }
});

test("UI token:null은 이미 표시한 원문을 지우지 않는다", async () => {
  let calls = 0;
  const ui = await screen(async () => ({ id: 9, revision: 1, token: ++calls === 1 ? "synthetic-ui-secret" : null }));
  const form = ui.forms("connections")[0];
  await submit(form);
  const secret = walk(ui.get("project-connections")).find((n) => n.readOnly);
  assert.equal(secret.value, "synthetic-ui-secret");
  form.elements.find((n) => n.tag === "button").disabled = false;
  await submit(form);
  assert.equal(secret.value, "synthetic-ui-secret");
  assert.ok(walk(ui.get("project-connections")).includes(secret));
});

test("UI 409는 입력 초안을 보존하고 HTML 본문을 그대로 둔다", async () => {
  const ui = await screen(async () => { throw Object.assign(new Error("conflict"), { status: 409 }); });
  const form = ui.forms("context").find((n) => n.attrs["aria-label"] === "공유 문서 #1 저장");
  const body = form.elements.find((n) => n.name === "body");
  assert.equal(body.value, "<script>literal</script>\nline");
  body.value = "내 초안 <img src=x>";
  await submit(form);
  assert.equal(body.value, "내 초안 <img src=x>");
  assert.equal(body.disabled, false);
  assert.match(form.textContent, /초안은 그대로/);
  assert.equal(ui.context.linkNode("javascript:alert(1)").tag, "span");
  assert.equal(ui.context.linkNode("https://example.com/evidence").tag, "a");
});


test("결정 필터는 담당·상태·키워드를 함께 적용하고 최신 승인부터 표시한다", async () => {
  const base = { revision: 1, replacement_chain: [], approved_at: "2026-12-01", status: "approved", body: "API 경계" };
  const ui = await screen(async () => {}, { members: [{ id: 4, username: "bob" }], decisions: [
    { ...base, id: 1, title: "API 초안", status: "superseded", assignee_account_id: 4 },
    { ...base, id: 2, title: "API 결정", approved_at: "2026-12-02", assignee_account_id: 4 },
    { ...base, id: 3, title: "다른 결정", body: "화면", assignee_account_id: null },
  ] });
  const nodes = walk(ui.get("project-decisions"));
  const cards = nodes.filter((n) => n.id?.startsWith("project-decision-"));
  assert.equal(cards[0].id, "project-decision-2");
  for (const [name, value, event] of [["decision-status", "approved", "change"], ["decision-owner", "4", "change"], ["decision-keyword", "api 경계", "input"]]) {
    const control = nodes.find((n) => n.name === name); control.value = value; control.listeners[event]();
  }
  assert.deepEqual(cards.filter((card) => !card.hidden).map((card) => card.id), ["project-decision-2"]);
});

test("작업 상태 칩은 일치하는 카드만 표시하고 선택 상태와 빈 안내를 갱신한다", async () => {
  const tasks = ["active", "blocked", "planned", "done", "cancelled"].map((status, index) => ({
    id: index + 1, title: `작업 ${index + 1}`, status, owner_account_id: 1, resources: [], entries: [],
  }));
  const ui = await screen(async () => {}, { tasks });
  const nodes = walk(ui.get("project-tasks"));
  const chips = nodes.filter((n) => n.tag === "button" && n.dataset.status);
  const chip = (status) => chips.find((n) => n.dataset.status === status);
  const cards = nodes.filter((n) => n.tag === "details" && n.id?.startsWith("project-task-"));
  const visible = () => cards.filter((card) => !card.hidden).map((card) => card.id);
  assert.equal(ui.forms("tasks")[0].attrs["aria-label"], "작업 등록");
  assert.ok(ui.forms("tasks")[0].elements.some((n) => n.name === "title"));
  assert.ok(!nodes.find((n) => n.id === "task-create-disclosure").open);
  assert.equal(chip("all").textContent, "전체 5");
  assert.equal(visible().length, tasks.length);
  const empty = nodes.find((n) => n.className === "empty view-empty");
  for (const [status, ids] of [["blocked", ["project-task-2"]], ["active", ["project-task-1"]], ["all", cards.map((c) => c.id)]]) {
    chip(status).listeners.click();
    assert.deepEqual(visible(), ids);
    assert.equal(empty.hidden, true);
    for (const button of chips) {
      assert.equal(button.attrs["aria-pressed"], String(button.dataset.status === status));
      assert.equal(button.dataset.active, button.attrs["aria-pressed"]);
    }
  }
  const sparse = await screen(async () => {}, { tasks: [tasks[0]] });
  const sparseNodes = walk(sparse.get("project-tasks"));
  sparseNodes.find((n) => n.dataset.status === "blocked").listeners.click();
  const notice = sparseNodes.find((n) => n.className === "empty view-empty");
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /이 상태의 작업이 없습니다/);
});


test("팀 현황은 팀원별 작업 상태와 공유 결과를, 내 목록은 내 작업과 아직 이어지지 않은 인계만 표시한다", async () => {
  const resources = [{ repo_id: "linker", kind: "dir", path: "public" }];
  const original = { id: 10, title: "완료한 화면", status: "done", owner_account_id: 2, resources,
    entries: [
      { id: 7, kind: "handoff", links: [], handoff: { next_account_id: 1, result: "화면 구현 완료", remaining_work: "모바일 확인", evidence: [] } },
      { id: 8, kind: "handoff", links: [], handoff: { next_account_id: 2, result: "다른 사람 인계", evidence: [] }, updated_at: "2026-12-01" },
      { id: 9, kind: "handoff", links: [], handoff: { next_account_id: 1, result: "작업을 이은 인계", evidence: [] }, updated_at: "2026-12-02" },
    ] };
  const task = (id, title, owner_account_id, status, extra) => ({ id, title, owner_account_id, status, resources, entries: [], ...extra });
  const ui = await screen(async () => {}, { tasks: [original, task(11, "검수 정리", 1, "planned", { source_handoff_id: 9 }),
    task(12, "배송 작업", 2, "active"), task(13, "내 막힌 작업", 1, "blocked", { blocked_reason: "응답 대기" }),
    task(14, "취소한 작업", 1, "cancelled")], goal: { body: "테스트 준비", revision: 1 },
    decisions: [{ id: 1, title: "현재 결정", status: "approved", replacement_chain: [] },
      { id: 2, title: "교체됨", status: "superseded", replacement_chain: [] }],
    members: [{ id: 1, username: "alice" }, { id: 2, username: "bob" }, { id: 3, username: "carol" }] });
  assert.match(ui.get("project-goal").textContent, /테스트 준비/);
  assert.match(ui.get("project-current-decisions").textContent, /현재 결정/);
  assert.doesNotMatch(ui.get("project-current-decisions").textContent, /교체됨/);
  const team = ui.get("project-team-status");
  const [alice, bob, carol] = walk(team).filter((node) => node.className === "member-row");
  assert.match(alice.textContent, /alice \(나\).*막힘 1건.*예정 1건.*내 막힌 작업/);
  assert.match(bob.textContent, /bob.*진행 1건.*완료 1건.*배송 작업.*작업을 이은 인계.*인계받은 사람: alice/);
  assert.ok(walk(bob).some((node) => node.href === "#project-task-12" && node.textContent === "배송 작업"));
  assert.match(carol.textContent, /carol.*등록된 담당 작업 없음/);
  assert.doesNotMatch(carol.textContent, /맡은 작업|최근 결과/);
  assert.doesNotMatch(team.textContent, / 0건|취소한 작업|linker · public/);
  const next = ui.get("project-incoming");
  assert.equal(ui.get("project-next-count").textContent, "3건");
  assert.match(next.textContent, /내 막힌 작업.*응답 대기.*받은 인계.*모바일 확인.*검수 정리/);
  assert.doesNotMatch(next.textContent, /다른 사람 인계|작업을 이은 인계|배송 작업|후속 작업 시작/);
  assert.ok(walk(next).some((n) => n.href === "#handoff-7" && n.textContent === "모바일 확인"));
  assert.match(next.textContent, /모바일 확인.*보낸 사람: bob.*원본 작업: 완료한 화면/);
});

test("팀 인계 현황은 등록 대기와 후속 작업 상태를 구분하고 양쪽 상세를 연결한다", async () => {
  const members = [{ id: 1, username: "alice" }, { id: 2, username: "bob" }, { id: 3, username: "carol" }];
  const task = (id, title, status, extra = {}) => ({ id, title, status, owner_account_id: 1, resources: [], entries: [], ...extra });
  const handoff = (id, next, remaining_work) => ({ id, kind: "handoff", links: [], updated_by: 3,
    handoff: { next_account_id: next, result: "결과", remaining_work, evidence: [] } });
  const original = task(1, "원본 작업", "done", { owner_account_id: 2,
    entries: [handoff(7, 1, "키보드 확인"), handoff(8, 2, "문구 확인"), handoff(9, 1, "재검수"),
      { id: 10, kind: "handoff", links: [], body: "구형 자유문장 인계" }] });
  const ui = await screen(async () => { assert.fail("인계 조회는 저장하지 않는다"); }, { members, tasks: [original,
    task(2, "접근성 검수", "active", { source_handoff_id: 7 }),
    task(3, "브라우저 검수", "done", { source_handoff_id: 7 }),
    task(4, "중단된 검수", "cancelled", { source_handoff_id: 9 }),
    task(5, "독립 작업", "planned")] });
  assert.match(ui.get("project-handoff-count").textContent, /3건.*후속 등록 대기 2건/);
  const list = ui.get("project-handoffs").children[0];
  assert.equal(list.children.length, 3);
  const row = (id) => list.children.find((node) => node.children[0].href === `#handoff-${id}`);
  assert.match(row(7).textContent, /보낸 사람: carol · 다음 담당: alice/);
  assert.match(row(7).textContent, /접근성 검수alice · 진행/);
  assert.match(row(7).textContent, /브라우저 검수alice · 완료/);
  assert.doesNotMatch(row(7).textContent, /후속 등록 대기|독립 작업/);
  assert.match(row(8).textContent, /다음 담당: bob.*후속 등록 대기/);
  assert.match(row(9).textContent, /후속 등록 대기.*중단된 검수alice · 취소/);
  const detail = (id) => walk(ui.get("project-tasks")).find((node) => node.id === id);
  assert.ok(walk(detail("handoff-7")).some((node) => node.href === "#project-task-2"));
  assert.ok(walk(detail("project-task-2")).some((node) => node.href === "#handoff-7"));
  const queue = walk(ui.get("project-incoming"));
  assert.ok(queue.some((node) => node.href === "#handoff-9"));
  assert.ok(!queue.some((node) => ["#handoff-7", "#handoff-8"].includes(node.href)));
});

test("구조화 인계가 없으면 팀 인계 현황에 빈 상태를 안내한다", async () => {
  const ui = await screen(async () => {});
  assert.equal(ui.get("project-handoff-count").textContent, "");
  assert.match(ui.get("project-handoffs").textContent, /아직 공유한 인계가 없어요/);
});

test("대시보드 KPI와 탐색 배지는 진행·막힘·등록 대기 인계·미결 제안만 집계한다", async () => {
  const handoff = (id) => ({ id, kind: "handoff", links: [], handoff: { next_account_id: 1, result: "결과", evidence: [] } });
  const task = (id, status, extra = {}) => ({ id, title: `작업 ${id}`, status, owner_account_id: 1, resources: [], entries: [], ...extra });
  const ui = await screen(async () => {}, {
    tasks: [task(1, "done", { entries: [handoff(7), handoff(8), handoff(9)] }),
      task(2, "active", { source_handoff_id: 7 }), task(3, "active"), task(4, "blocked"),
      task(5, "cancelled", { source_handoff_id: 9 }), task(6, "planned")],
    proposals: [{ id: 1, status: "pending" }, { id: 2, status: "approved" }, { id: 3, status: "pending" }],
  });
  for (const [id, count] of Object.entries({
    "kpi-active": "2", "kpi-blocked": "1", "kpi-handoffs": "2", "kpi-proposals": "2",
    "nav-badge-handoffs": "2", "nav-badge-tasks": "3", "nav-badge-decisions": "2",
  })) assert.equal(ui.get(id).textContent, count, id);
  const empty = await screen(async () => {});
  for (const key of ["blocked", "handoffs", "proposals"]) {
    assert.equal(ui.get(`kpi-btn-${key}`).dataset.alert, "true");
    assert.equal(empty.get(`kpi-btn-${key}`).dataset.alert, "false");
  }
  for (const key of ["handoffs", "tasks", "decisions"]) {
    assert.equal(ui.get(`nav-badge-${key}`).dataset.zero, "false");
    assert.equal(empty.get(`nav-badge-${key}`).dataset.zero, "true");
  }
});

test("대시보드 화면은 탐색 위치를 갱신하고 닫힌 AI 연결은 명시적 설정 전환에서만 연다", async () => {
  const ui = await screen(async () => {}, { connections: [connection()], open: false });
  const connections = ui.get("work-connections");
  const views = [["overview", "handoffs"], ["handoffs", "handoffs"], ["tasks", "tasks"], ["settings", "settings"]];
  assert.equal(connections.open, false);
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.get("project-panel").dataset.activeView, "overview");
  for (const [view, details] of views) {
    ui.context.setDashboardView(view);
    assert.equal(ui.get("project-panel").dataset.activeView, view);
    assert.equal(ui.get(`work-${details}`).open, true);
    for (const [key] of views) assert.equal(ui.get(`nav-${key}`).attrs["aria-current"], key === view ? "page" : undefined);
    assert.equal(connections.open, view === "settings");
    assert.equal(ui.timers.size, view === "settings" ? 1 : 0);
  }
  connections.open = false;
  await ui.context.loadProject();
  assert.equal(connections.open, false);
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.get("project-panel").dataset.activeView, "settings");
});

test("English project copy covers connections, task filters, the dashboard, and draft conflicts", async () => {
  const tasks = ["active", "done", "planned", "done", "cancelled"].map((status, index) => ({
    id: index + 1, title: "Task " + (index + 1), status, owner_account_id: index % 2 + 1, resources: [], entries: [],
  }));
  tasks[1].entries.push({
    id: 7, kind: "handoff", links: [], body: "Handoff",
    handoff: { next_account_id: 1, result: "Implementation finished", remaining_work: "Check keyboard navigation", evidence: [] },
  });
  const ui = await screen(async () => { throw Object.assign(new Error("Revision conflict."), { status: 409 }); }, {
    lang: "en", tasks, goal: { body: "Ship the dashboard", revision: 1 },
    members: [{ id: 1, username: "alice" }, { id: 2, username: "bob" }, { id: 3, username: "carol" }],
    connections: [connection(), connection({ id: 2, expires_at: "2026-11-30T00:00:00.000Z" }),
      connection({ id: 3, revoked_at: "2026-11-30T00:00:00.000Z" }), connection({ id: 4, expires_at: "invalid" })],
    connectionGuide: {
      platform: "darwin", node_path: "/example/node", adapter_path: "/example/adapter.js",
      token_directory_example: "/example/secrets", token_file_example: "/example/secrets/token",
      codex_config_example: "/example/config.toml", claude_config_example: "/example/.mcp.json",
    },
    decisions: [
      { id: 1, title: "Choose storage", body: "Use SQLite.", status: "approved", revision: 1, replacement_chain: [], assignee_account_id: 1 },
      { id: 2, title: "Older storage", body: "Use JSON.", status: "superseded", revision: 1, replacement_chain: [] },
    ],
    proposals: [{ id: 3, kind: "decision", title: "Test storage", body: "Verify recovery.", status: "pending" }],
  });
  assert.deepEqual([1, 2, 3, 4].map((id) => statusOf(ui, id)), ["Active", "Expired", "Revoked", "Check expiration"]);
  const connectionText = ui.get("project-connections").textContent;
  assert.match(connectionText, /Connect Codex or Claude.*Codex · Add to TOML config.*Claude · Add to MCP JSON/s);
  assert.match(connectionText, /Review before issuing.*Always shared: Tasks and handoffs · 5 tasks/s);

  const taskNodes = walk(ui.get("project-tasks"));
  assert.equal(taskNodes.find((node) => node.dataset.status === "all").textContent, "All 5");
  taskNodes.find((node) => node.dataset.status === "blocked").listeners.click();
  assert.equal(taskNodes.find((node) => node.className === "empty view-empty").textContent, "No tasks match this status.");
  assert.match(ui.get("project-team-status").textContent, /alice \(you\).*carol.*No assigned tasks/);
  assert.match(ui.get("project-incoming").textContent, /Incoming handoff.*Check keyboard navigation.*From: bob/);
  assert.match(ui.get("project-handoffs").textContent, /From: bob · Next assignee: alice.*Waiting for follow-up/);

  const decisionArea = ui.get("project-decisions");
  assert.match(decisionArea.textContent, /Search decisions.*Status.*Assignee.*2 of 2 decisions/);
  assert.match(walk(decisionArea).find((node) => node.id === "project-decision-1").textContent, /Approved.*Choose storage/);
  assert.match(walk(decisionArea).find((node) => node.id === "project-decision-2").textContent, /Superseded.*Older storage/);
  const keyword = walk(decisionArea).find((node) => node.name === "decision-keyword");
  keyword.value = "SQLITE";
  keyword.listeners.input();
  assert.equal(walk(decisionArea).find((node) => node.id === "project-decision-1").hidden, false);
  assert.equal(walk(decisionArea).find((node) => node.id === "project-decision-2").hidden, true);

  const goalForm = ui.forms("context")[0];
  const input = goalForm.elements.find((node) => node.name === "body");
  input.value = "Unsaved goal";
  await submit(goalForm);
  assert.equal(input.value, "Unsaved goal");
  assert.match(goalForm.textContent, /Your draft was preserved/);
  const allCopy = ["dashboard-view-title", "project-team-status", "project-incoming", "project-handoffs",
    "project-tasks", "project-decisions", "project-context", "project-current-decisions", "project-goal", "project-connections"]
    .map((id) => ui.get(id)).flatMap(walk).flatMap((node) => [node.text, node.value, ...Object.values(node.attrs)]).join("\n");
  assert.doesNotMatch(allCopy, /[\uAC00-\uD7A3]/);
});

test("Project rendering follows runtime language changes in both directions", async () => {
  const ui = await screen(async () => {}, { connections: [connection()] });
  assert.equal(statusOf(ui), "사용 중");
  assert.match(ui.get("project-tasks").textContent, /아직 등록한 작업이 없습니다/);

  ui.context.setLang("en", { persist: false });
  await ui.context.loadProject();
  assert.equal(statusOf(ui), "Active");
  assert.match(ui.get("project-tasks").textContent, /No tasks yet/);

  ui.context.setLang("ko", { persist: false });
  await ui.context.loadProject();
  assert.equal(statusOf(ui), "사용 중");
  assert.match(ui.get("project-tasks").textContent, /아직 등록한 작업이 없습니다/);
});

test("A language switch translates protected connection controls without replacing the secret", async () => {
  const ui = await screen(async () => ({ id: 9, revision: 1, token: "synthetic-ui-secret" }));
  const form = ui.forms("connections")[0];
  await submit(form);
  const panel = ui.get("project-connections");
  const secret = walk(panel).find((node) => node.readOnly);
  ui.context.setLang("en", { persist: false });
  ui.context.refreshLocalizedText(panel);
  await ui.context.loadProject({ preserveConnections: true });
  assert.equal(walk(panel).find((node) => node.readOnly), secret);
  assert.equal(secret.value, "synthetic-ui-secret");
  assert.match(panel.textContent, /Connection secret.*Close secret and reload connections/);
  assert.doesNotMatch(panel.textContent, /[\uAC00-\uD7A3]/);
});

test("Browser language uses saved preference, then supported languages in order", () => {
  const emptyStorage = { getItem: () => null };
  assert.equal(normalizeLang(null), "ko");
  assert.equal(normalizeLang(123, "en"), "en");
  assert.equal(detectBrowserLang({ language: "en-US" }, emptyStorage), "en");
  assert.equal(detectBrowserLang({ language: "ko-KR" }, emptyStorage), "ko");
  assert.equal(detectBrowserLang({ languages: ["ja-JP", "ko-KR", "en-US"], language: "en-US" }, emptyStorage), "ko");
  assert.equal(detectBrowserLang({ languages: ["fr-FR", "en-GB", "ko-KR"], language: "ko-KR" }, emptyStorage), "en");
  assert.equal(detectBrowserLang({ languages: ["fr-FR"], language: "fr-FR" }, emptyStorage), "en");
  assert.equal(detectBrowserLang({ language: "en-US" }, { getItem: (key) => key === "linker-lang" ? "ko" : null }), "ko");
  assert.equal(detectBrowserLang({ language: "ko-KR" }, { getItem: () => "en" }), "en");
  assert.equal(detectBrowserLang({ language: "ko-KR" }, { getItem() { throw new Error("Disabled"); } }), "ko");
  assert.equal(detectBrowserLang(null, emptyStorage), "ko");
  const mockDoc = { documentElement: { lang: "ko" }, title: "", cookie: "", querySelectorAll: () => [], getElementById: () => null };
  const en = createI18n("en-GB");
  en.applyStaticTranslations(mockDoc);
  assert.equal(mockDoc.documentElement.lang, "en");
  assert.equal(mockDoc.title, "Linker");
  assert.equal(mockDoc.cookie, "linker_lang=en; Path=/; Max-Age=31536000; SameSite=Lax");
  assert.equal(en.t("common.itemCount", { count: 1 }), "1 item");
  assert.equal(en.t("common.itemCount", { count: 2 }), "2 items");
});
