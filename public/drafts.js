// Only explicitly bound content forms use this store. Login and connection forms never do.
let account;
let generation = 0;
const states = new Map();
const node = (tag, text) => {
  const value = document.createElement(tag);
  if (text !== undefined) value.textContent = text;
  return value;
};
const fieldsOf = (form) => Object.fromEntries([...form.elements].filter((e) => e.name).map((e) => [e.name, e.value]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function call(project, target, body) {
  const owner = account; const epoch = generation;
  const response = await fetch(`/api/drafts/${project}${target ? `/${target}` : ""}`, {
    method: body ? "POST" : "GET", keepalive: Boolean(body),
    headers: { "X-Linker-Account": String(owner), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (owner !== account || epoch !== generation) throw new Error("계정이 바뀌어 초안 응답을 버렸습니다.");
  if (!response.ok) { const error = new Error(result.error || "초안을 저장하지 못했습니다."); error.status = response.status; throw error; }
  return result;
}

function stateFor(project, target) {
  const key = `${project}:${target}`;
  if (!states.has(key)) states.set(key, { project, target, epoch: generation, revision: 0,
    payload: { fields: {}, base_revision: null, submission_key: null }, dirty: false, pending: null,
    queue: Promise.resolve(true), bindings: new Set() });
  return states.get(key);
}

function notify(state) {
  for (const binding of state.bindings) {
    if (!binding.form.isConnected) { state.bindings.delete(binding); continue; }
    binding.status.textContent = state.error || (state.dirty ? "내 비공유 초안 저장 중" : Object.keys(state.payload.fields).length ? "내 비공유 초안 보관됨" : "입력하면 내 비공유 초안으로 보관합니다.");
    binding.comparison.textContent = `현재 서버 값 · r${binding.base ?? "신규"}\n${JSON.stringify(binding.latest, null, 2)}\n\n내 초안 · r${state.payload.base_revision ?? "신규"}\n${JSON.stringify(state.payload.fields, null, 2)}`;
    binding.adopt.hidden = binding.base === undefined || state.payload.base_revision === binding.base;
    binding.remote.hidden = !state.conflict;
  }
}

function persist(state) {
  clearTimeout(state.timer);
  state.queue = state.queue.then(async () => {
    if (state.epoch !== generation || account === undefined || state.conflict) return !state.dirty;
    while (state.dirty) {
      const pending = state.pending ?? { request_key: crypto.randomUUID(), expected_revision: state.revision,
        payload: structuredClone(state.payload) };
      state.pending = pending;
      try {
        const result = await call(state.project, state.target, pending);
        if (state.epoch !== generation) return false;
        state.revision = result.revision;
        state.dirty = !same(state.payload, pending.payload);
        state.pending = null; state.error = "";
      } catch (error) {
        if (state.epoch !== generation) return false;
        state.error = error.message;
        state.conflict = error.status === 409;
        // Unknown outcomes retain the exact request and key for the next explicit retry.
        if (error.status && error.status < 500) state.pending = null;
        notify(state); return false;
      }
    }
    notify(state); return true;
  });
  return state.queue;
}

function schedule(state) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => { persist(state); }, 250);
  notify(state);
}

export const drafts = {
  reset(nextAccount) {
    generation++; account = nextAccount;
    for (const state of states.values()) clearTimeout(state.timer);
    states.clear();
  },
  async load(project) {
    if (account === undefined) return;
    const epoch = generation;
    const { drafts: rows } = await call(project);
    if (epoch !== generation) return;
    for (const row of rows) {
      const state = stateFor(project, row.target);
      if (!state.dirty && !state.pending && row.revision >= state.revision) {
        state.revision = row.revision; state.payload = row.payload;
      }
    }
  },
  bind(form, project, target, base) {
    if (account === undefined || !target) return null;
    form.privateDraft?.cleanup();
    const state = stateFor(project, target);
    const latest = fieldsOf(form);
    if (Object.keys(state.payload.fields).length) {
      for (const control of form.elements) if (control.name && Object.hasOwn(state.payload.fields, control.name)) {
        const value = state.payload.fields[control.name];
        if (control.tagName === "SELECT" && ![...control.options].some((o) => o.value === value)) {
          const option = node("option", `${value} · 초안 값`); option.value = value; control.append(option);
        }
        control.value = value;
      }
    } else state.payload.base_revision = base ?? null;
    const status = node("p"); status.setAttribute("role", "status");
    const comparison = node("pre");
    const adopt = node("button", "최신 버전 기준으로 저장 준비"); adopt.type = "button";
    const remote = node("button", "다른 창 초안과 비교"); remote.type = "button";
    const retry = node("button", "내 초안 저장 다시 시도"); retry.type = "button";
    const discard = node("button", "저장 못한 입력 버리기"); discard.type = "button";
    const details = node("details"); details.append(node("summary", "최신본과 내 초안 비교"), comparison, adopt, remote, retry);
    details.append(discard);
    const binding = { form, status, comparison, latest, base, adopt, remote, state };
    form.append(status, details); state.bindings.add(binding);
    adopt.addEventListener("click", () => {
      state.payload.base_revision = base; state.payload.submission_key = null; state.dirty = true; schedule(state);
    });
    retry.addEventListener("click", () => { persist(state); });
    discard.addEventListener("click", async () => {
      const epoch = generation; const snapshot = fieldsOf(form);
      clearTimeout(state.timer);
      await state.queue;
      if (epoch !== generation || !form.isConnected) return;
      if (!same(snapshot, fieldsOf(form))) { status.textContent = "입력이 바뀌었습니다. 버릴 내용을 다시 확인해 주세요."; return; }
      if (!window.confirm("저장하지 못한 입력을 버립니다. 서버에 보관된 마지막 초안은 남습니다.")) return;
      clearTimeout(state.timer); state.pending = null; state.conflict = false; state.dirty = false;
      state.payload = { fields: {}, base_revision: base ?? null, submission_key: null };
      for (const control of form.elements) if (control.name) control.value = latest[control.name] ?? "";
      state.error = "이 화면의 입력을 버렸습니다. 서버 초안은 다음에 다시 읽습니다."; notify(state);
    });
    remote.addEventListener("click", async () => {
      const epoch = generation;
      try {
        const result = await call(project, target);
        if (epoch !== generation || !form.isConnected) return;
        const row = result.drafts[0];
        comparison.textContent = `서버에 보관된 내 초안\n${JSON.stringify(row?.payload.fields ?? {}, null, 2)}\n\n현재 입력\n${JSON.stringify(state.payload.fields, null, 2)}`;
        const replace = node("button", "현재 입력으로 내 서버 초안 교체"); replace.type = "button";
        replace.addEventListener("click", () => {
          if (epoch !== generation || !form.isConnected) return;
          state.revision = row?.revision ?? 0; state.pending = null; state.conflict = false;
          state.dirty = true; replace.remove(); persist(state);
        });
        details.append(replace); details.open = true;
      } catch (error) { if (epoch === generation) status.textContent = error.message; }
    });
    const changed = () => {
      if (state.epoch !== generation) return;
      state.payload.fields = fieldsOf(form); state.payload.submission_key = null; state.dirty = true; schedule(state);
    };
    form.addEventListener("input", changed); form.addEventListener("change", changed);
    binding.cleanup = () => { form.removeEventListener("input", changed); form.removeEventListener("change", changed); state.bindings.delete(binding); };
    form.privateDraft = binding;
    queueMicrotask(() => notify(state));
    return binding;
  },
  async prepare(form) {
    const binding = form.privateDraft;
    if (!binding) return null;
    const state = binding.state;
    const fields = fieldsOf(form);
    if (!same(fields, state.payload.fields)) { state.payload.fields = fields; state.payload.submission_key = null; }
    state.payload.submission_key ??= crypto.randomUUID(); state.dirty = true;
    if (!(await persist(state))) throw new Error(state.error || "초안을 먼저 보관해 주세요.");
    return state.payload.submission_key;
  },
  async clear(form, submissionKey) {
    const state = form.privateDraft?.state;
    if (!state || state.epoch !== generation || state.payload.submission_key !== submissionKey) return;
    state.payload = { fields: {}, base_revision: null, submission_key: null }; state.dirty = true;
    if (!(await persist(state))) throw new Error(`공유 저장은 끝났지만 초안 정리는 남았습니다. ${state.error}`);
  },
  async flush() {
    let ok = true;
    for (const state of states.values()) if (state.dirty || state.pending) ok = (await persist(state)) && ok;
    return ok;
  },
  targets(project) {
    return [...states.values()].filter((state) => state.project === project && Object.keys(state.payload.fields).length).map((state) => state.target);
  },
};

window.addEventListener("beforeunload", (event) => {
  if ([...states.values()].some((state) => state.dirty || state.pending)) {
    drafts.flush(); event.preventDefault(); event.returnValue = "";
  }
});
