import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createI18n, detectBrowserLang, normalizeLang } from "../public/i18n.js";

// Load browser modules in the same VM as the DOM and fake clock. Electron tests use native ESM.
const uiModules = ["dom","knowledge","work-requests","overview","connection-guide","connections"].map((name) =>
  readFileSync(new URL(`../public/${name}.js`, import.meta.url), "utf8").replace(/^import .*;$/gm, "").replace(/^export /gm, "")
).join("\n");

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
  requests = [],
  goal = null,
  lang = "ko",
  connectionGuide = {},
  role,
  memoryCandidates,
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
          ...(role ? { role } : {}),
          ...(memoryCandidates ? { memory_candidates: memoryCandidates } : {}),
        }
      : url.endsWith("/tasks") ? { tasks, work_requests: requests } : url.endsWith("/connections") ? { connections } : { audit: [] },
    FormData: class {
      constructor(form) { this.pairs = form.elements.filter((n) => n.name && !n.disabled && (n.type !== "checkbox" || n.checked)).map((n) => [n.name, n.value]); }
      get(name) { return this.pairs.find(([key]) => key === name)?.[1] ?? null; }
      getAll(name) { return this.pairs.filter(([key]) => key === name).map(([, value]) => value); }
      [Symbol.iterator]() { return this.pairs[Symbol.iterator](); }
    },
  };
  const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  runInNewContext(uiModules + source.slice(source.indexOf("let activeView ="), source.indexOf('$("project-refresh")')), context);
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
  assert.deepEqual(queue.filter(node => node.href?.startsWith("#handoff-followup-")).map(node => node.href), ["#handoff-followup-9"]);
  assert.equal(ui.get("waiting-count").textContent, "2건");
  assert.equal(row(7).dataset.waiting, "false");
  assert.equal(row(8).dataset.waiting, "true");
  assert.equal(row(9).dataset.waiting, "true");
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
  assert.match(connectionText, /Manual AI tool setup.*Codex · Add to TOML config.*Claude · Add to MCP JSON.*Cursor · Add to mcp\.json.*Gemini CLI · Add to settings.*OpenCode · Add to config/s);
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

class WorkspaceNode {
  constructor(tag = "div") {
    this.tag = tag.toUpperCase();
    this.tagName = this.tag;
    this.children = [];
    this.listeners = new Map();
    this.attrs = {};
    this.dataset = {};
    this._value = "";
    this.text = "";
    this.hidden = false;
    this.disabled = false;
    this.readOnly = false;
    this.required = false;
    this.checked = false;
    this.open = false;
    this.id = "";
    this.style = {};
    this.parentNode = null;
    this._classes = new Set();
    const classes = this._classes;
    this.classList = {
      add: (...names) => names.forEach((n) => n && classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (name) => classes.has(name),
      toggle: (name, force) => {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        if (next) classes.add(name); else classes.delete(name);
        return next;
      },
    };
  }
  set className(value) {
    this._classes.clear();
    String(value ?? "").split(/\s+/).filter(Boolean).forEach((name) => this._classes.add(name));
  }
  get className() { return [...this._classes].join(" "); }
  get isConnected() { return true; }
  get parentElement() { return this.parentNode; }
  get firstElementChild() { return this.children.find((c) => c.tag !== "TEXT"); }
  get lastChild() { return this.children.at(-1); }
  get childNodes() { return this.children; }
  get elements() { return walk(this).filter((n) => ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(n.tag)); }
  get options() { return this.children.filter((n) => n.tag === "OPTION"); }
  set value(v) { this._value = v == null ? "" : String(v); }
  get value() { return this._value; }
  set innerHTML(_) { throw new Error("HTML rendering is forbidden"); }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return this.text + this.children.map((n) => n.textContent).join(""); }
  _attach(nodes) {
    for (const n of nodes) {
      if (n.parentNode && n.parentNode !== this) n.parentNode.children = n.parentNode.children.filter((c) => c !== n);
      n.parentNode = this;
    }
  }
  append(...nodes) { this._attach(nodes); this.children.push(...nodes); }
  prepend(...nodes) { this._attach(nodes); this.children.unshift(...nodes); }
  replaceChildren(...nodes) {
    this.text = "";
    for (const c of this.children) c.parentNode = null;
    this._attach(nodes);
    this.children = [...nodes];
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event).push(fn);
  }
  removeEventListener(event, fn) {
    const list = this.listeners.get(event);
    if (list) this.listeners.set(event, list.filter((entry) => entry !== fn));
  }
  async dispatch(event, payload = {}) {
    const ev = { type: event, target: this, currentTarget: this, preventDefault() {}, ...payload };
    for (const fn of [...(this.listeners.get(event) ?? [])]) await fn(ev);
  }
  click() { return this.dispatch("click"); }
  focus() { if (this._doc) this._doc.activeElement = this; }
  scrollIntoView() {}
  querySelector(selector) {
    return walk(this).slice(1).find((node) => matchSelector(node, selector)) ?? null;
  }
  querySelectorAll(selector) {
    return walk(this).slice(1).filter((node) => matchSelector(node, selector));
  }
}

function matchSelector(node, selector) {
  if (selector === "[data-read-latest]") return node.dataset.readLatest !== undefined;
  if (selector === ".chat-empty") return node.classList.contains("chat-empty");
  if (selector === "button.send") return node.tag === "BUTTON" && node.classList.contains("send");
  const msgMatch = selector.match(/^\[data-message-id="([^"]+)"\]$/);
  if (msgMatch) return String(node.dataset.messageId) === msgMatch[1];
  const draftMatch = selector.match(/^\[data-draft-target="([^"]+)"\]$/);
  if (draftMatch) return String(node.dataset.draftTarget) === draftMatch[1];
  if (selector === "button" || selector === "input") return node.tag === selector.toUpperCase();
  if (selector.startsWith("[") && selector.endsWith("]")) return node.attrs[selector.slice(1, -1)] !== undefined;
  return false;
}

async function workspaceScreen({
  lang = "ko",
  wide = true,
  savedChatOpen = null,
  channels = [
    { id: 1, name: "general" },
    { id: 2, name: "checkout-ui" },
    { id: 3, name: "api-edge" },
  ],
  messagesByChannel = {
    1: [{ id: 10, channel_id: 1, thread_id: null, author: "alice", kind: "human", text: "general msg", created_at: "2026-12-01T00:00:00Z" }],
    2: [{ id: 20, channel_id: 2, thread_id: null, author: "bob", kind: "human", text: "checkout handoff topic", created_at: "2026-12-01T01:00:00Z" }],
    3: [],
  },
  members = [{ id: 1, username: "alice" }, { id: 2, username: "bob" }],
  role = "owner",
} = {}) {
  const i18n = createI18n(lang);
  const storage = new Map(savedChatOpen === null ? [] : [["linker-chat-open", savedChatOpen]]);
  const nodes = new Map();
  const doc = { activeElement: null, documentElement: { lang }, title: "" };
  const makeNode = (tag, id = "") => {
    const node = new WorkspaceNode(tag);
    node.id = id;
    node._doc = doc;
    return node;
  };
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, makeNode("div", id));
    return nodes.get(id);
  };
  doc.createElement = (tag) => makeNode(tag);
  doc.createTextNode = (text) => { const n = makeNode("text"); n.text = String(text); return n; };
  doc.getElementById = get;
  doc.querySelectorAll = (selector) => [...new Set([...nodes.values()].flatMap(walk))].filter((n) => matchSelector(n, selector));

  // Tag structural controls expected by app.js
  for (const [id, tag] of [
    ["channel", "select"], ["input", "textarea"], ["message-search-query", "input"], ["username", "input"], ["password", "input"],
    ["form", "form"], ["login-form", "form"], ["message-search", "form"],
    ["toggle-chat", "button"], ["chat-close", "button"], ["chat-search-toggle", "button"],
    ["chat-sync-project", "button"], ["chat-open-board", "button"],
    ["lang-ko", "button"], ["lang-en", "button"], ["logout", "button"],
    ["older-messages", "button"], ["search-more", "button"], ["thread-back", "button"], ["latest-messages", "button"],
    ["channels-refresh", "button"], ["open-chat", "button"], ["return-board", "button"],
    ["project-refresh", "button"], ["team-refresh", "button"],
  ]) get(id).tag = get(id).tagName = tag.toUpperCase();
  const sendBtn = makeNode("button");
  sendBtn.className = "send";
  sendBtn.type = "submit";
  get("form").append(get("input"), sendBtn);
  const searchBtn = makeNode("button");
  get("message-search").append(get("message-search-query"), searchBtn);
  const loginBtn = makeNode("button");
  get("login-form").append(get("username"), get("password"), loginBtn);
  get("toggle-chat").append(Object.assign(makeNode("span"), { attrs: { "data-i18n": "chat.toggle" } }));
  get("chat-channel-context").append(get("chat-channel-context-text"), get("chat-sync-project"), get("chat-open-board"));
  get("chat-title").attrs["data-i18n"] = "chat.teamTitle";
  get("chat-search-toggle").attrs["data-i18n-aria"] = "chat.search";
  get("chat-close").attrs["data-i18n-aria"] = "chat.hide";
  get("chat-channel-bar").attrs["data-i18n-aria"] = "chat.channels";
  get("chat-sync-project").attrs["data-i18n"] = "chat.syncToProject";
  get("chat-open-board").attrs["data-i18n"] = "chat.openChannelBoard";

  const mediaListeners = [];
  const media = {
    matches: wide,
    addEventListener(type, fn) { if (type === "change") mediaListeners.push(fn); },
  };
  let nextMsgId = 100;
  let uuidSeq = 0;
  const eventSources = [];
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.closed = false;
      this.listeners = new Map();
      eventSources.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    close() { this.closed = true; }
    emit(type, payload = {}) {
      for (const fn of this.listeners.get(type) ?? []) fn(payload);
    }
  }

  let flushOk = true;
  const draftStates = new Map();
  const draftState = (project, target) => {
    const key = `${project}:${target}`;
    if (!draftStates.has(key)) draftStates.set(key, { project, target, payload: { fields: {}, base_revision: null, submission_key: null } });
    return draftStates.get(key);
  };
  const draftOps = { load: [], bind: [], prepare: [], clear: [] };
  const drafts = {
    reset() { draftStates.clear(); },
    async load(project) { draftOps.load.push(project); },
    refreshLanguage() {},
    bind(form, project, target) {
      draftOps.bind.push([project, target]);
      const binding = { state: draftState(project, target), cleanup() {} };
      form.privateDraft = binding;
      return binding;
    },
    async prepare(form) {
      const state = form.privateDraft?.state;
      draftOps.prepare.push(state ? [state.project, state.target] : null);
      if (state) state.payload.submission_key = `sub-${++uuidSeq}`;
      return state?.payload.submission_key ?? `sub-${++uuidSeq}`;
    },
    async clear(form) {
      const state = form.privateDraft?.state;
      draftOps.clear.push(state ? [state.project, state.target] : null);
    },
    async flush() { return flushOk; },
    targets() { return []; },
  };

  const apiCalls = { projects: new Map(), postedMessages: [], messageReads: [] };
  const locationObj = { href: "http://127.0.0.1:4177/?project=1" };
  const fetchMock = async (path, options = {}) => {
    const method = options.method ?? "GET";
    const json = (status, data) => ({
      ok: status >= 200 && status < 300, status,
      headers: { get: () => null },
      json: async () => data,
    });
    if (path === "/api/session") return json(200, { team: true, username: "alice", account_id: 1, role });
    if (path === "/api/channels") return json(200, { channels });
    if (path === "/api/decisions") return json(200, { decisions: [] });
    if (path === "/api/team") return json(200, { accounts: [], channels, memberships: [], audit: [] });
    const projMatch = path.match(/^\/api\/projects\/(\d+)\/(context|tasks|connections|audit)$/);
    if (projMatch) {
      const pid = Number(projMatch[1]);
      if (projMatch[2] === "context") {
        apiCalls.projects.set(pid, (apiCalls.projects.get(pid) ?? 0) + 1);
        const ch = channels.find((c) => c.id === pid) ?? { id: pid, name: `proj-${pid}` };
        return json(200, { project: ch, role, connection_guide: {}, members, goal: { body: `Goal ${ch.name}`, revision: 1 }, documents: [], decisions: [], proposals: [] });
      }
      if (projMatch[2] === "tasks") return json(200, { tasks: [] });
      if (projMatch[2] === "connections") return json(200, { connections: [] });
      return json(200, { audit: [] });
    }
    if (path.startsWith("/api/messages?") && method === "GET") {
      const url = new URL(path, "http://127.0.0.1");
      const cid = Number(url.searchParams.get("channel_id"));
      const tid = url.searchParams.has("thread_id") ? Number(url.searchParams.get("thread_id")) : null;
      apiCalls.messageReads.push({ channelId: cid, threadId: tid });
      const rows = (messagesByChannel[cid] ?? []).filter((m) => m.thread_id === tid);
      return json(200, { messages: rows });
    }
    if (path === "/api/messages" && method === "POST") {
      const body = JSON.parse(options.body);
      apiCalls.postedMessages.push(body);
      const created = { id: ++nextMsgId, channel_id: body.channelId, thread_id: body.threadId ?? null, author: "alice", kind: "human", text: body.text, created_at: "2026-12-01T02:00:00Z" };
      (messagesByChannel[body.channelId] ??= []).push(created);
      return json(201, created);
    }
    if (path.startsWith("/api/messages/search")) return json(200, { messages: [], next_before_id: null });
    const msgId = path.match(/^\/api\/messages\/(\d+)$/);
    if (msgId) {
      const targetId = Number(msgId[1]);
      const msg = Object.values(messagesByChannel).flat().find((m) => m.id === targetId);
      return msg ? json(200, { message: msg, parent: msg }) : json(404, { error: "Not found" });
    }
    return json(404, { error: `Unhandled path ${path}` });
  };

  const windowObj = { matchMedia: () => media };
  const context = {
    document: doc, window: windowObj, globalThis: { innerWidth: wide ? 1280 : 390 },
    URL, location: locationObj,
    history: { replaceState: (_s, _t, url) => { locationObj.href = String(url); } },
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)) },
    fetch: fetchMock, EventSource: MockEventSource, FormData: class { constructor() {} },
    crypto: { randomUUID: () => `uuid-${++uuidSeq}` },
    setTimeout, clearTimeout,
    drafts, t: i18n.t, getLang: i18n.getLang, setLang: i18n.setLang, onLangChange: i18n.onLangChange,
    applyStaticTranslations: () => i18n.applyStaticTranslations(doc),
  };
  const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const script = source.slice(source.indexOf("function boardColumns("), source.lastIndexOf("applyStaticTranslations();"));
  runInNewContext(uiModules + script, context);
  context.applyStaticTranslations();
  await context.start();
  return {
    context, get, doc, storage, eventSources, draftOps, apiCalls, locationObj, i18n,
    setFlushOk(ok) { flushOk = ok; },
    async setWide(next) {
      media.matches = next;
      context.globalThis.innerWidth = next ? 1280 : 390;
      for (const fn of mediaListeners) await fn({ matches: next });
    },
  };
}

test("넓은 화면 기본 진입은 대시보드와 우측 팀 채팅을 함께 열고 채널 칩과 토글 상태를 동기화한다", async () => {
  const ui = await workspaceScreen({ wide: true });
  assert.equal(ui.get("workspace").dataset.chatOpen, "true");
  assert.equal(ui.get("shared-column").hidden, false);
  assert.equal(ui.get("chat").hidden, false);
  assert.equal(ui.get("toggle-chat").hidden, false);
  assert.equal(ui.get("toggle-chat").attrs["aria-pressed"], "true");
  assert.equal(ui.get("chat-channel-badge").textContent, "#general");
  assert.equal(ui.get("chat-channel-context").hidden, true);
  assert.equal(ui.get("message-search").hidden, true);
  assert.equal(ui.get("chat-search-toggle").attrs["aria-expanded"], "false");
  const chips = ui.get("chat-channel-tabs").children;
  assert.deepEqual(chips.map((c) => c.dataset.channelId), ["1", "2", "3"]);
  assert.equal(chips[0].attrs["aria-pressed"], "true");
  assert.equal(chips[1].attrs["aria-pressed"], "false");
  assert.match(ui.get("log").textContent, /general msg/);
  assert.equal(ui.eventSources.at(-1).url, "/api/events?channel_id=1&after_id=10");
  assert.deepEqual([ui.get("form").privateDraft.state.project, ui.get("form").privateDraft.state.target], [1, "chat:root"]);

  await ui.get("chat-search-toggle").click();
  assert.equal(ui.get("message-search").hidden, false);
  assert.equal(ui.get("chat-search-toggle").attrs["aria-expanded"], "true");
});

test("채팅 패널 닫기와 다시 열기는 초안을 보호하고 prefers-storage를 갱신한다", async () => {
  const ui = await workspaceScreen({ wide: true });
  assert.equal(ui.eventSources.length, 1);
  assert.equal(ui.eventSources[0].closed, false);

  ui.setFlushOk(false);
  await ui.get("chat-close").click();
  assert.equal(ui.get("chat").hidden, false);
  assert.equal(ui.eventSources[0].closed, false);
  assert.match(ui.get("chat-status").textContent, /보관이 막혔습니다/);

  ui.setFlushOk(true);
  await ui.get("chat-close").click();
  assert.equal(ui.get("chat").hidden, true);
  assert.equal(ui.get("shared-column").hidden, false);
  assert.equal(ui.get("workspace").dataset.chatOpen, "false");
  assert.equal(ui.get("toggle-chat").attrs["aria-pressed"], "false");
  assert.equal(ui.storage.get("linker-chat-open"), "false");
  assert.equal(ui.eventSources[0].closed, true);

  await ui.get("toggle-chat").click();
  assert.equal(ui.get("chat").hidden, false);
  assert.equal(ui.get("workspace").dataset.chatOpen, "true");
  assert.equal(ui.storage.get("linker-chat-open"), "true");
  assert.equal(ui.eventSources.length, 2);
});

test("채팅 채널 칩으로 다른 채널 채팅만 독립 전환하고 컨텍스트·재동기화·보드 전환을 수행한다", async () => {
  const ui = await workspaceScreen({ wide: true });
  assert.equal(ui.apiCalls.projects.get(1), 1);
  assert.equal(ui.apiCalls.projects.get(2) ?? 0, 0);

  await ui.get("chat-channel-tabs").children[1].click();
  assert.equal(ui.apiCalls.projects.get(1), 1);
  assert.equal(ui.apiCalls.projects.get(2) ?? 0, 0);
  assert.equal(ui.get("project-title").textContent, "general");
  assert.equal(ui.get("chat-channel-badge").textContent, "#checkout-ui");
  assert.equal(ui.get("chat-channel-context").hidden, false);
  assert.match(ui.get("chat-channel-context-text").textContent, /대시보드: general · 채팅: #checkout-ui/);
  assert.match(ui.get("log").textContent, /checkout handoff topic/);
  assert.equal(ui.eventSources.at(-1).url, "/api/events?channel_id=2&after_id=20");
  assert.deepEqual([ui.get("form").privateDraft.state.project, ui.get("form").privateDraft.state.target], [2, "chat:root"]);

  ui.get("input").value = "check channel 2 post";
  await ui.get("form").dispatch("submit");
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(ui.apiCalls.postedMessages.length, 1);
  assert.deepEqual(ui.apiCalls.postedMessages.at(-1), {
    text: "check channel 2 post", channelId: 2, threadId: null, requestKey: ui.apiCalls.postedMessages.at(-1).requestKey,
  });

  // Switching dashboard project to #3 keeps pinned chat on #2 when chatFollowsProject is false.
  ui.get("channel").value = "3";
  await ui.get("channel").dispatch("change");
  assert.equal(ui.get("project-title").textContent, "api-edge");
  assert.equal(ui.get("chat-channel-badge").textContent, "#checkout-ui");
  assert.match(ui.get("chat-channel-context-text").textContent, /대시보드: api-edge · 채팅: #checkout-ui/);

  // Re-sync chat back to dashboard project (#3, empty message log).
  await ui.get("chat-sync-project").click();
  assert.equal(ui.get("chat-channel-badge").textContent, "#api-edge");
  assert.equal(ui.get("chat-channel-context").hidden, true);
  assert.match(ui.get("log").textContent, /아직 메시지가 없습니다/);

  // Switch chat back to #2, then promote #2 onto the Dashboard board.
  await ui.get("chat-channel-tabs").children[1].click();
  const sseBeforeBoard = ui.eventSources.at(-1);
  await ui.get("chat-open-board").click();
  assert.equal(ui.get("project-title").textContent, "checkout-ui");
  assert.match(ui.locationObj.href, /\?project=2$/);
  assert.equal(ui.get("chat-channel-context").hidden, true);
  assert.equal(sseBeforeBoard.closed, false);
});

test("다른 채널 메시지에서 작업을 준비하면 대시보드를 해당 프로젝트로 전환하고 분할 채팅을 유지한다", async () => {
  const ui = await workspaceScreen({ wide: true });
  await ui.get("chat-channel-tabs").children[1].click();
  const msg2Node = ui.get("log").children[0];
  const makeTaskBtn = walk(msg2Node).find((n) => n.tag === "BUTTON" && n.textContent === "작업으로 남기기");
  await makeTaskBtn.click();
  assert.equal(ui.get("project-title").textContent, "checkout-ui");
  assert.equal(ui.get("project-panel").dataset.activeView, "tasks");
  assert.equal(ui.get("chat").hidden, false);
  assert.equal(ui.get("workspace").dataset.chatOpen, "true");
  const composeForm = ui.get("project-compose").querySelector('[data-draft-target="task-from:20"]');
  assert.ok(composeForm);
  assert.equal(composeForm.elements.find((n) => n.name === "origin_channel_id").value, "2");
});

test("좁은 화면에서는 단일 화면 전환과 뷰포트 리사이즈를 처리한다", async () => {
  const ui = await workspaceScreen({ wide: false });
  assert.equal(ui.get("shared-column").hidden, false);
  assert.equal(ui.get("chat").hidden, true);
  assert.equal(ui.get("workspace").dataset.chatOpen, "false");

  await ui.get("toggle-chat").click();
  assert.equal(ui.get("shared-column").hidden, true);
  assert.equal(ui.get("chat").hidden, false);
  assert.equal(ui.get("toggle-chat").attrs["aria-pressed"], "true");

  await ui.get("nav-tasks").click();
  assert.equal(ui.get("shared-column").hidden, false);
  assert.equal(ui.get("chat").hidden, true);
  assert.equal(ui.get("project-panel").dataset.activeView, "tasks");

  await ui.setWide(true);
  assert.equal(ui.get("shared-column").hidden, false);
  assert.equal(ui.get("chat").hidden, false);
  await ui.setWide(false);
  assert.equal(ui.get("shared-column").hidden, false);
  assert.equal(ui.get("chat").hidden, true);
  assert.equal(ui.storage.get("linker-chat-open"), undefined);
});

test("English split chat copy renders without Hangul", async () => {
  const ui = await workspaceScreen({ lang: "en", wide: true });
  await ui.get("chat-channel-tabs").children[2].click();
  const sample = [
    ui.get("toggle-chat").textContent,
    ui.get("toggle-chat").attrs["aria-label"] ?? "",
    ui.get("chat-title").textContent,
    ui.get("chat-search-toggle").textContent,
    ui.get("chat-close").attrs["aria-label"] ?? "",
    ui.get("chat-channel-bar").attrs["aria-label"] ?? "",
    ui.get("chat-channel-context").textContent,
    ui.get("log").textContent,
  ].join("\n");
  assert.match(sample, /Team chat/);
  assert.match(sample, /Dashboard: general · Chat: #api-edge/);
  assert.match(sample, /No messages yet\./);
  assert.doesNotMatch(sample, /[\uAC00-\uD7A3]/);
});

test("같은 이름의 아바타는 팀 현황과 채팅에서 동일한 이니셜과 색을 쓴다", async () => {
  const ui = await screen(async () => {}, { members: [{ id: 1, username: "demo-sender" }] });
  const member = walk(ui.get("project-team-status")).find(node => node.className === "member-initial");
  const chat = ui.context.avatarNode("demo-sender", "msg-avatar");
  assert.equal(member.textContent, "ds");
  assert.equal(chat.textContent, member.textContent);
  assert.equal(chat.dataset.tone, member.dataset.tone);
  assert.equal(ui.context.avatarNode("demo-receiver", "msg-avatar").textContent, "dr");
});

test("메시지 아바타·계정 툴팁과 Escape 검색 닫기 동작이 유지된다", async () => {
  const ui = await workspaceScreen({ wide: true });
  assert.equal(ui.get("account").title, "alice으로 참여 중");
  const avatar = walk(ui.get("log")).find((node) => node.classList?.contains("msg-avatar"));
  assert.equal(avatar?.textContent, "a");
  assert.equal(avatar?.attrs["aria-hidden"], "true");

  await ui.get("chat-search-toggle").click();
  assert.equal(ui.get("message-search").hidden, false);
  assert.equal(ui.get("chat-search-toggle").attrs["aria-expanded"], "true");

  await ui.get("chat").dispatch("keydown", { key: "Escape", isComposing: false });
  assert.equal(ui.get("message-search").hidden, true);
  assert.equal(ui.get("chat-search-toggle").attrs["aria-expanded"], "false");
  assert.equal(ui.doc.activeElement, ui.get("chat-search-toggle"));
});

test("drafts.js는 빈 입력에서 idle 상태 속성을 표시하고 입력·저장 시 saving과 saved로 전환한다", async () => {
  const i18n = createI18n("ko");
  const doc = {
    createElement: (tag) => new WorkspaceNode(tag),
    createTextNode: (text) => Object.assign(new WorkspaceNode("text"), { text: String(text) }),
  };
  let rev = 0;
  let flushSave;
  const form = new WorkspaceNode("form");
  const input = new WorkspaceNode("textarea");
  input.name = "text";
  form.append(input);
  const context = {
    document: doc,
    window: { addEventListener() {}, confirm: () => true },
    t: i18n.t,
    getLang: i18n.getLang,
    crypto: { randomUUID: () => "draft-key-1" },
    structuredClone,
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout() {},
    queueMicrotask: (fn) => fn(),
    fetch: async () => new Promise((resolve) => {
      flushSave = () => resolve({ ok: true, status: 200, json: async () => ({ revision: ++rev }) });
    }),
  };
  const source = readFileSync(new URL("../public/drafts.js", import.meta.url), "utf8");
  const script = source
    .slice(source.indexOf("let account;"))
    .replace("export const drafts =", "var drafts =");
  runInNewContext(script, context);

  context.drafts.reset(1);
  const binding = context.drafts.bind(form, 1, "chat:root");
  assert.equal(binding.status.dataset.draftState, "idle");
  assert.equal(binding.details.dataset.draftState, "idle");

  input.value = "작성 시작";
  await form.dispatch("input");
  assert.equal(binding.status.dataset.draftState, "saving");
  assert.equal(binding.details.dataset.draftState, "saving");

  flushSave();
  await context.drafts.flush();
  assert.equal(binding.status.dataset.draftState, "saved");
  assert.equal(binding.details.dataset.draftState, "saved");
});

test("연결 발급 폼 기간 프리셋·일괄 선택, 발급 후 2단계 빠른 연결 카드, 공유 HTTPS 가이드를 검증한다", async () => {
  const copied = [];
  const ui = await screen(async () => ({ id: 9, revision: 1, token: "a".repeat(64) }), {
    lang: "ko",
    decisions: [{ id: 10, title: "승인 결정", body: "내용", status: "approved", revision: 1, replacement_chain: [] }],
    connectionGuide: { shared_origin: "https://team.example.test:8443", server_key: "0011223344556677" },
  });
  ui.context.navigator = { clipboard: { writeText: async (txt) => { copied.push(txt); } } };

  const form = ui.forms("connections")[0];
  const preset = form.elements.find((n) => n.tag === "select" && n.dataset.expiryPreset === "true");
  const expires = form.elements.find((n) => n.name === "expires");
  const selectAll = form.elements.find((n) => n.tag === "input" && n.dataset.selectAll === "true");
  const docCheck = form.elements.find((n) => n.name === "document");
  const decCheck = form.elements.find((n) => n.name === "decision");
  assert.ok(preset && expires && selectAll && docCheck && decCheck);
  assert.equal(preset.value, "1d");
  const exp1d = Date.parse(expires.value);

  preset.value = "7d";
  form.listeners.input({ target: preset });
  const exp7d = Date.parse(expires.value);
  assert.ok(exp7d - exp1d >= 5 * 86400000);

  preset.value = "30d";
  form.listeners.input({ target: preset });
  const exp30d = Date.parse(expires.value);
  assert.ok(exp30d - exp7d >= 20 * 86400000);

  form.listeners.input({ target: expires });
  assert.equal(preset.value, "custom");

  // Select all toggles documents & decisions without inserting extra FormData keys
  selectAll.checked = true;
  form.listeners.input({ target: selectAll });
  assert.equal(docCheck.checked, true);
  assert.equal(decCheck.checked, true);
  const fd = new ui.context.FormData(form);
  assert.deepEqual(fd.getAll("document"), [1]);
  assert.deepEqual(fd.getAll("decision"), [10]);
  docCheck.checked = false;
  form.listeners.input({ target: docCheck });
  assert.equal(selectAll.checked, false);
  assert.equal(selectAll.indeterminate, true);
  selectAll.checked = true;
  form.listeners.input({ target: selectAll });
  assert.equal(selectAll.indeterminate, false);
  assert.equal(docCheck.checked, true);

  // Shared HTTPS guide contains Remote HTTP MCP (all 5 clients) + stdio fallback commands
  const guideText = ui.get("project-connections").textContent;
  assert.match(guideText, /npm run team:connect -- --url https:\/\/team\.example\.test:8443 --project 1 --client all --transport http/);
  assert.match(guideText, /npm run team:connect -- --url https:\/\/team\.example\.test:8443 --project 1 --client both/);
  assert.match(guideText, /npm run team:connect -- verify --url https:\/\/team\.example\.test:8443 --project 1/);
  assert.match(guideText, /https:\/\/team\.example\.test:8443\/mcp\/projects\/1/);
  assert.match(guideText, /codex mcp add linker-project-1-0011223344556677 --url https:\/\/team\.example\.test:8443\/mcp\/projects\/1 --bearer-token-env-var /);
  assert.match(guideText, /claude mcp add --transport http --scope local linker-project-1-0011223344556677 https:\/\/team\.example\.test:8443\/mcp\/projects\/1/);
  assert.match(guideText, /gemini mcp add --scope user --transport http -H "Authorization: Bearer <YOUR_TOKEN>"/);
  assert.match(guideText, /"type": "remote"/);
  assert.match(guideText, /codex mcp add linker-project-1-0011223344556677 /);
  assert.match(guideText, /claude mcp add --transport stdio --scope local linker-project-1-0011223344556677 /);
  assert.match(guideText, /linker\/0011223344556677\/project-1\.token/);

  await submit(form);
  const panel = ui.get("project-connections");
  const secret = walk(panel).find((n) => n.readOnly);
  assert.equal(secret.value, "a".repeat(64));

  const copyTokenBtn = walk(panel).find((n) => n.tag === "button" && n.textContent === "토큰 복사");
  const copyCmdBtn = walk(panel).find((n) => n.tag === "button" && n.textContent === "명령 복사" && walk(panel).some((p) => p.children.includes(n)));
  const codexTab = walk(panel).find((n) => n.tag === "button" && n.dataset.clientOption === "codex");
  const claudeTab = walk(panel).find((n) => n.tag === "button" && n.dataset.clientOption === "claude");
  const cursorTab = walk(panel).find((n) => n.tag === "button" && n.dataset.clientOption === "cursor");
  const geminiTab = walk(panel).find((n) => n.tag === "button" && n.dataset.clientOption === "gemini");
  const opencodeTab = walk(panel).find((n) => n.tag === "button" && n.dataset.clientOption === "opencode");
  const allTab = walk(panel).find((n) => n.tag === "button" && n.dataset.clientOption === "all");
  assert.ok(copyTokenBtn && copyCmdBtn && codexTab && claudeTab && cursorTab && geminiTab && opencodeTab && allTab);

  const httpTab = walk(panel).find((n) => n.tag === "button" && n.dataset.transportOption === "http");
  const stdioTab = walk(panel).find((n) => n.tag === "button" && n.dataset.transportOption === "stdio");
  assert.ok(httpTab && stdioTab);
  assert.equal(httpTab.attrs["aria-pressed"], "true");
  assert.equal(stdioTab.attrs["aria-pressed"], "false");

  // Switch client selector and copy command (verify token is NEVER present in command, defaults to --transport http)
  for (const [tab, flag] of [[claudeTab, "claude"], [cursorTab, "cursor"], [geminiTab, "gemini"], [opencodeTab, "opencode"], [allTab, "all"]]) {
    await tab.listeners.click();
    assert.equal(tab.attrs["aria-pressed"], "true");
    const quickPre = walk(panel).find((n) => n.tag === "pre" && n.textContent.includes(`--client ${flag} --transport http`));
    assert.ok(quickPre, `quick CLI command must update to --client ${flag} --transport http`);
    assert.equal(quickPre.textContent.includes(secret.value), false);
  }
  await stdioTab.listeners.click();
  assert.equal(stdioTab.attrs["aria-pressed"], "true");
  assert.equal(httpTab.attrs["aria-pressed"], "false");
  assert.ok(walk(panel).find((n) => n.tag === "pre" && n.textContent.endsWith("--client all")));
  await httpTab.listeners.click();
  assert.equal(codexTab.attrs["aria-pressed"], "false");

  await copyTokenBtn.listeners.click();
  assert.equal(copied.at(-1), secret.value);

  // Quick setup card translates cleanly to English without Hangul or wiping secret
  ui.context.setLang("en", { persist: false });
  ui.context.refreshLocalizedText(panel);
  assert.equal(secret.value, "a".repeat(64));
  const enCard = walk(panel).find((n) => n.className === "secret-card");
  assert.ok(enCard);
  const enCardText = walk(enCard).flatMap((n) => [n.text, n.value, ...Object.values(n.attrs)]).join("\n");
  assert.doesNotMatch(enCardText, /[\uAC00-\uD7A3]/);
  assert.match(enCardText, /2-Step Quick Setup \(Recommended\)/);
});

test("데스크톱 명령과 수동 설정은 앱 포트 대신 런타임 파일을 사용한다", async () => {
  for (const [platform, runtime, escaped] of [
    ["darwin", "/Home A/O'Brien/runtime.json", "'/Home A/O'\"'\"'Brien/runtime.json'"],
    ["win32", "C:\\Home A\\O'Brien\\runtime.json", "'C:\\Home A\\O''Brien\\runtime.json'"],
  ]) {
    const ui = await screen(async () => ({ token: "temporary" }), {
      connectionGuide: { runtime_file: runtime, platform, server_key: "1122334455667788",
        node_path: "node", adapter_path: "team-mcp.js", token_directory_example: "dir", token_file_example: "dir/example.token" },
    });
    await submit(ui.forms("connections")[0]);
    const panel = ui.get("project-connections");
    const commands = walk(panel).filter(n => n.tag === "pre" && n.textContent.startsWith("npm run"));
    assert.equal(commands.length, 2);
    for (const command of commands) assert.equal(command.textContent,
      `npm run team:connect -- --runtime-file ${escaped} --project 1 --client both`);
    assert.match(panel.textContent, /mcp_servers\.linker-project-1-1122334455667788/);
    assert.match(panel.textContent, /LINKER_RUNTIME_FILE/);
    assert.doesNotMatch(panel.textContent, /--url|LINKER_TEAM_URL|127\.0\.0\.1/);
  }
});

test("work requests show a live prerequisite, recipient-only actions and links to review results", async () => {
  const members = [{ id: 1, username: "alice" }, { id: 2, username: "bob" }];
  const resources = [{ repo_id: "shop", kind: "file", path: "src/cart.js" }];
  const tasks = [{ id: 10, title: "Cart", owner_account_id: 2, status: "active", entries: [], resources }];
  const request = { id: 22, revision: 1, title: "<Review>", requester_account_id: 2, recipient_account_id: 1,
    status: "pending", review_task_id: 10, depends_on_task_id: 10, updated_at: "2026-12-13", resources };
  const ui = await screen(async () => {}, { members, tasks, requests: [request] });
  assert.match(ui.get("project-incoming").textContent, /선행 작업 대기.*리뷰 요청.*<Review>/);
  const buttons = () => walk(ui.get("project-tasks")).find(node => node.id === "work-request-22").elements
    .filter(node => node.type === "submit").map(button => button.textContent);
  assert.deepEqual(buttons(), ["거절"]);
  tasks[0].status = "done";
  await ui.context.loadProject();
  assert.deepEqual(buttons(), ["수락하고 시작", "거절"]);
  const sent = await screen(async () => {}, { members, tasks, requests: [{ ...request, recipient_account_id: 2, requester_account_id: 1 }], lang: "en" });
  assert.match(sent.get("project-incoming").textContent, /Recent requests sent/);
  const sentRow = walk(sent.get("project-tasks")).find(node => node.id === "work-request-22");
  assert.deepEqual(sentRow.elements.filter(node => node.type === "submit").map(node => node.textContent), ["Cancel request"]);
  request.status = "accepted";
  request.task_id = 11;
  tasks.push({ ...tasks[0], id: 11, owner_account_id: 1, title: "Review result" });
  await ui.context.loadProject();
  const original = walk(ui.get("project-tasks")).find(node => node.id === "project-task-10");
  assert.ok(walk(original).some(node => node.href === "#project-task-11"));
  assert.doesNotMatch(ui.get("project-incoming").textContent, /<Review>/);
});

test("board times use the viewer's timezone and keep the original machine-readable timestamp", async () => {
  const ui = await screen(async () => {});
  const value = "2026-12-13T23:34:00.000-04:00";
  const local = new Date(value);
  const pad = n => String(n).padStart(2, "0");
  const node = ui.context.shortDate(value);
  assert.equal(node.textContent, pad(local.getMonth() + 1) + "/" + pad(local.getDate()) + " " + pad(local.getHours()) + ":" + pad(local.getMinutes()));
  assert.equal(node.attrs.datetime, value);
  assert.equal(ui.context.shortDate("2026-12-12 12:20:00").textContent, "12/12 12:20");
});

test("memory candidates render in KO/EN without Hangul leaks and trigger scan and resolve actions", async () => {
  const calls = [];
  const candidates = [
    { id: 5, category: "architecture", source: "manifest:package.json", title: "SQLite WAL", body: "Single-file database", revision: 1 },
  ];
  for (const lang of ["ko", "en"]) {
    calls.length = 0;
    const ui = await screen(async (url, body) => {
      calls.push([url, body]);
      return { added: 0, candidates: [] };
    }, { lang, role: "owner", memoryCandidates: candidates });
    const ctx = ui.get("project-context");
    const text = walk(ctx).flatMap((n) => [n.text, n.value, ...Object.values(n.attrs)]).join("\n");
    assert.match(text, /SQLite WAL/);
    if (lang === "en") assert.doesNotMatch(text, /[\uAC00-\uD7A3]/);

    const buttons = walk(ctx).filter((n) => n.tag === "button");
    const scanBtn = buttons.find((b) => /기억 후보 생성|Scan memory candidates/.test(b.textContent));
    const approveBtn = buttons.find((b) => /공통 기억으로 승인|Approve & pin/.test(b.textContent));
    assert.ok(scanBtn && approveBtn);

    await scanBtn.listeners.click();
    assert.equal(calls[0][0], "/api/projects/1/memory-candidates/scan");
    assert.equal(calls[0][1].lang, lang);

    await approveBtn.listeners.click();
    assert.equal(calls[1][0], "/api/projects/1/memory-candidates/5/resolve");
    assert.equal(calls[1][1].decision, "approve");
    assert.equal(calls[1][1].expected_revision, 1);
  }
});

test("secretCard zero-clone direct remote snippets switch cleanly across 5 clients and hide on stdio without leaking token", async () => {
  const token = "f0e1d2c3".repeat(8);
  const ui = await screen(async () => ({ id: 12, revision: 1, token }), {
    lang: "en",
    connectionGuide: { shared_origin: "https://hub.example.test", server_key: "aabbccddeeff0011" },
  });
  await submit(ui.forms("connections")[0]);
  const panel = ui.get("project-connections");
  const directWrap = walk(panel).find((n) => n.className === "direct-connect-wrap");
  assert.ok(directWrap);
  assert.equal(directWrap.hidden, false);

  const directPre = () => walk(directWrap).find((n) => n.tag === "pre");
  const tab = (k) => walk(panel).find((n) => n.tag === "button" && n.dataset.clientOption === k);

  assert.equal(directPre().textContent, "https://hub.example.test/mcp/projects/1");
  await tab("codex").listeners.click();
  assert.match(directPre().textContent, /codex mcp add linker-project-1-aabbccddeeff0011 --url https:\/\/hub\.example\.test\/mcp\/projects\/1 --bearer-token-env-var/);
  await tab("claude").listeners.click();
  assert.match(directPre().textContent, /claude mcp add --transport http --scope local linker-project-1-aabbccddeeff0011 https:\/\/hub\.example\.test\/mcp\/projects\/1/);
  await tab("cursor").listeners.click();
  assert.match(directPre().textContent, /"mcpServers"/);
  await tab("gemini").listeners.click();
  assert.match(directPre().textContent, /gemini mcp add --scope user --transport http -H "Authorization: Bearer <YOUR_TOKEN>"/);
  await tab("opencode").listeners.click();
  assert.match(directPre().textContent, /"type": "remote"/);

  // Token must never appear in direct snippet or CLI command
  assert.equal(walk(directWrap).map((n) => n.textContent).join("\n").includes(token), false);
  assert.doesNotMatch(walk(directWrap).map((n) => n.textContent).join("\n"), /[\uAC00-\uD7A3]/);

  // Switching to stdio hides direct HTTP snippet
  const stdioTab = walk(panel).find((n) => n.tag === "button" && n.dataset.transportOption === "stdio");
  await stdioTab.listeners.click();
  assert.equal(directWrap.hidden, true);
});

test("team quick-start card renders pending steps for new owner, navigates, dismisses, and hides when complete or personal", async () => {
  const fresh = await screen(async () => {}, { lang: "en", role: "owner", members: [{ id: 1, username: "lead" }], tasks: [], connections: [] });
  const qs = fresh.get("project-quickstart");
  assert.equal(qs.hidden, false);
  const qsText = walk(qs).flatMap((n) => [n.text, n.value, ...Object.values(n.attrs)]).join("\n");
  assert.match(qsText, /Team quick start.*Issue an AI connection token.*Create a teammate invite link.*Add the first goal or task/s);
  assert.doesNotMatch(qsText, /[\uAC00-\uD7A3]/);

  // Clicking AI step switches view to settings; dismiss hides card
  const aiBtn = walk(qs).find((n) => n.dataset.quickstartAction === "ai");
  assert.ok(aiBtn);
  aiBtn.listeners.click();
  assert.equal(fresh.get("project-panel").dataset.activeView, "settings");
  const dismissBtn = walk(qs).find((n) => n.dataset.quickstartDismiss === "true");
  dismissBtn.listeners.click();
  assert.equal(qs.hidden, true);

  // Complete state hides quick-start automatically
  const done = await screen(async () => {}, {
    lang: "ko",
    role: "owner",
    members: [{ id: 1, username: "lead" }, { id: 2, username: "dev" }],
    tasks: [{ id: 1, title: "T", status: "active", owner_account_id: 1, resources: [], entries: [] }],
    connections: [connection()],
  });
  assert.equal(done.get("project-quickstart").hidden, true);
});
