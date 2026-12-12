import { getLang, t } from "./i18n.js";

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
    headers: { "X-Linker-Lang": getLang(), "X-Linker-Account": String(owner), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (owner !== account || epoch !== generation) throw new Error(t("draft.accountChanged"));
  if (!response.ok) {
    const error = new Error(result.error || t("draft.saveError"));
    error.status = response.status;
    if (!result.error) error.translationKey = "draft.saveError";
    throw error;
  }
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
    const key = state.errorKey ?? (state.dirty ? "draft.saving" : Object.keys(state.payload.fields).length ? "draft.saved" : "draft.hint");
    const mode = state.error || state.errorKey || state.conflict ? "error" : state.dirty ? "saving" : Object.keys(state.payload.fields).length ? "saved" : "idle";
    if (binding.status.dataset) binding.status.dataset.draftState = mode;
    if (binding.details?.dataset) binding.details.dataset.draftState = mode;
    binding.status.textContent = state.error && !state.errorKey ? state.error : t(key);
    const fields = JSON.stringify(state.payload.fields, null, 2);
    binding.comparison.textContent = binding.replace
      ? t("draft.remoteComparison", { remote: JSON.stringify(binding.remoteFields, null, 2), fields })
      : t("draft.comparison", {
          base: binding.base ?? t("draft.new"), latest: JSON.stringify(binding.latest, null, 2),
          revision: state.payload.base_revision ?? t("draft.new"), fields,
        });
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
        state.pending = null; state.error = ""; state.errorKey = undefined;
      } catch (error) {
        if (state.epoch !== generation) return false;
        state.error = error.message; state.errorKey = error.translationKey;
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
  refreshLanguage() {
    for (const state of states.values()) {
      notify(state);
      for (const binding of state.bindings) {
        for (const key of ["compare", "adopt", "remote", "retry", "discard", "replace"]) {
          if (binding[key]) binding[key].textContent = t(`draft.${key}`);
        }
        for (const option of binding.draftOptions) option.textContent = t("draft.option", { value: option.value });
      }
    }
  },
  bind(form, project, target, base) {
    if (account === undefined || !target) return null;
    form.privateDraft?.cleanup();
    const state = stateFor(project, target);
    const latest = fieldsOf(form);
    const draftOptions = [];
    if (Object.keys(state.payload.fields).length) {
      for (const control of form.elements) if (control.name && Object.hasOwn(state.payload.fields, control.name)) {
        const value = state.payload.fields[control.name];
        if (control.tagName === "SELECT" && ![...control.options].some((o) => o.value === value)) {
          const option = node("option", t("draft.option", { value }));
          option.value = value; control.append(option); draftOptions.push(option);
        }
        control.value = value;
      }
    } else state.payload.base_revision = base ?? null;
    const status = node("p"); status.setAttribute("role", "status");
    const comparison = node("pre");
    const adopt = node("button", t("draft.adopt")); adopt.type = "button";
    const remote = node("button", t("draft.remote")); remote.type = "button";
    const retry = node("button", t("draft.retry")); retry.type = "button";
    const discard = node("button", t("draft.discard")); discard.type = "button";
    const compare = node("summary", t("draft.compare"));
    const details = node("details"); details.append(compare, comparison, adopt, remote, retry);
    details.append(discard);
    const binding = { form, status, details, comparison, latest, base, compare, adopt, remote, retry, discard, state, draftOptions };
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
      if (!same(snapshot, fieldsOf(form))) { status.textContent = t("draft.inputChanged"); return; }
      if (!window.confirm(t("draft.confirmDiscard"))) return;
      clearTimeout(state.timer); state.pending = null; state.conflict = false; state.dirty = false;
      state.payload = { fields: {}, base_revision: base ?? null, submission_key: null };
      binding.replace?.remove(); binding.replace = undefined;
      for (const control of form.elements) if (control.name) control.value = latest[control.name] ?? "";
      state.errorKey = "draft.discarded"; state.error = t(state.errorKey); notify(state);
    });
    remote.addEventListener("click", async () => {
      const epoch = generation;
      try {
        const result = await call(project, target);
        if (epoch !== generation || !form.isConnected) return;
        const row = result.drafts[0];
        binding.replace?.remove();
        binding.remoteFields = row?.payload.fields ?? {};
        const replace = node("button", t("draft.replace")); replace.type = "button";
        replace.addEventListener("click", () => {
          if (epoch !== generation || !form.isConnected) return;
          state.revision = row?.revision ?? 0; state.pending = null; state.conflict = false;
          state.dirty = true; replace.remove(); binding.replace = undefined; persist(state);
        });
        binding.replace = replace;
        details.append(replace); details.open = true; notify(state);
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
    if (!(await persist(state))) throw new Error(state.error || t("draft.saveFirst"));
    return state.payload.submission_key;
  },
  async clear(form, submissionKey) {
    const state = form.privateDraft?.state;
    if (!state || state.epoch !== generation || state.payload.submission_key !== submissionKey) return;
    state.payload = { fields: {}, base_revision: null, submission_key: null }; state.dirty = true;
    if (!(await persist(state))) throw new Error(t("draft.clearError", { message: state.errorKey ? t(state.errorKey) : state.error }));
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
