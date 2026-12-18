import { el, shortDate, statusLabel } from "./dom.js";
import { t } from "./i18n.js";

export function knowledgeViews({ context, tasks, projectForm, boardLink, linkNode, postJson, project, current }) {
  const memory = context.project_memory ?? { notes: [], decisions: [] };
  const pins = new Map(memory.notes.map(({ pin }) => [pin.document_id, pin]));
  function memorySummary() {
    const notes = context.documents.filter(doc => pins.get(doc.id)?.enabled);
    if (!notes.length && !memory.decisions.length) return [];
    return [el("div", { className: "knowledge-section memory-summary" }, [
      el("h3", { text: t("memory.heading") }),
      el("p", { className: "meta", text: t("memory.help") }),
      ...notes.map(doc => {
        const pin = pins.get(doc.id);
        const by = context.members.find(m => m.id === pin.updated_by)?.username ?? "#" + pin.updated_by;
        return el("div", { className: "work-line" }, [
          el("span", { className: "status-tag " + (pin.active ? "status-active" : "status-pending"),
            text: t(pin.active ? "memory.note" : "memory.stale") }),
          boardLink("project-document-" + doc.id, doc.title),
          el("span", { className: "meta", text: "r" + pin.document_revision + " · " + t("memory.by") + " " + by }),
        ]);
      }),
      ...memory.decisions.map(d => el("div", { className: "work-line" }, [
        el("span", { className: "status-tag", text: t("kind.decision") }),
        boardLink("project-decision-" + d.id, d.title),
      ])),
    ])];
  }
  const rules = new Map((context.rules ?? []).map(rule => [rule.document_id, rule]));
  const decisions = new Map(context.decisions.map(decision => [decision.id, decision]));
  const affected = new Map();
  const changes = new Map();
  for (const task of tasks) {
    const outdated = [];
    for (const id of task.decision_ids ?? []) {
      const decision = decisions.get(id);
      if (!decision) continue;
      if (!affected.has(id)) affected.set(id, []);
      affected.get(id).push(task);
      if (decision.status === "superseded") outdated.push(decision);
    }
    if (outdated.length) changes.set(task.id, outdated);
  }
  function ruleBadge(doc) {
    const rule = rules.get(doc.id);
    return rule?.enabled ? [el("span", { className: "status-tag " + (rule.active ? "status-active" : "status-pending"),
      text: t(rule.active ? "rule.current" : "rule.stale") })] : [];
  }
  function ruleControls(doc) {
    if (!["owner", "approver"].includes(context.role)) return [];
    const rule = rules.get(doc.id);
    const pin = pins.get(doc.id);
    const remember = enabled => projectForm(t(!enabled ? "memory.remove" : pin?.enabled ? "memory.renew" : "memory.pin"),
      [], "documents/" + doc.id + "/memory", () => ({ enabled, document_revision: doc.revision }), pin?.revision ?? 0, null);
    const toggle = enabled => projectForm(t(!enabled ? "rule.remove" : rule?.enabled ? "rule.renew" : "rule.add"),
      [], "documents/" + doc.id + "/rule", () => ({ enabled, document_revision: doc.revision }), rule?.revision ?? 0, null);
    return [el("div", { className: "rule-controls" }, [
      el("p", { className: "meta", text: t("memory.explain") }),
      ...(!pin?.active ? [remember(true)] : []), ...(pin?.enabled ? [remember(false)] : []),
      el("p", { className: "meta", text: t("rule.explain") }),
      ...(!rule?.active ? [toggle(true)] : []), ...(rule?.enabled ? [toggle(false)] : []),
    ])];
  }
  function ruleSummary() {
    const marked = context.documents.filter(doc => rules.get(doc.id)?.enabled);
    if (!marked.length) return [];
    return [el("div", { className: "knowledge-section" }, [
      el("h3", { text: t("rule.heading") }),
      ...marked.map(doc => el("div", { className: "work-line" }, [
        ...ruleBadge(doc), boardLink("project-document-" + doc.id, doc.title),
      ])),
    ])];
  }
  const taskLink = task => boardLink("project-task-" + task.id, "#" + task.id + " " + task.title);
  function impact(decision) {
    const references = new Map();
    for (const item of decision.replacement_chain ?? [{ id: decision.id }]) {
      if (item.permitted === false) continue;
      for (const task of affected.get(item.id) ?? []) references.set(task.id, task);
    }
    return references.size ? [el("div", { className: "knowledge-section" }, [
      el("strong", { text: t("impact.tasks", { count: references.size }) }),
      ...[...references.values()].map(task => el("div", { className: "work-line" }, [
        taskLink(task), el("span", { className: "meta", text: statusLabel(task.status) }),
        ...(changes.get(task.id)?.some(d => d.replacement_chain?.some(r => r.id === decision.id))
          ? [el("span", { className: "meta decision-warning", text: t("impact.label") })] : []),
      ])),
    ])] : [];
  }
  function alerts(task) {
    return (changes.get(task.id) ?? []).map(old => {
      const latest = decisions.get(old.replacement_chain?.at(-1)?.id);
      return el("div", { className: "knowledge-alert" }, [
        el("div", { className: "meta decision-warning", text: t("impact.changed") }),
        boardLink("project-decision-" + old.id, old.title),
        ...(latest ? [document.createTextNode(" → "), boardLink("project-decision-" + latest.id, latest.title)] : []),
      ]);
    });
  }
  function overview() {
    const open = tasks.filter(task => changes.has(task.id) && !["done", "cancelled"].includes(task.status));
    return open.length ? [el("div", { className: "knowledge-section" }, [
      el("h3", { text: t("impact.review", { count: open.length }) }),
      ...open.map(task => el("div", { className: "work-line" }, [taskLink(task)])),
    ])] : [];
  }
  function github(task) {
    if (!task.github?.length) return [];
    const rows = task.github.map(item => {
      let snapshot = item.snapshot;
      const link = linkNode(item.url);
      link.textContent = (item.kind === "pull" ? "PR" : t("github.issue")) + " · " + item.slug;
      const status = el("div", { className: "github-status" });
      status.setAttribute("role", "status");
      const refresh = el("button");
      refresh.type = "button";
      const error = el("p", { className: "form-error" });
      error.setAttribute("role", "alert");
      function render() {
        refresh.textContent = t(snapshot ? "github.refresh" : "github.check");
        refresh.setAttribute("aria-label", refresh.textContent + " · " + item.slug);
        if (!snapshot) return;
        status.replaceChildren(el("span", { className: "status-tag status-" + (snapshot.state === "open" ? "active" : "done"),
          text: t("github." + snapshot.state) }),
          el("span", { text: snapshot.title }), el("span", { className: "meta" }, [
            document.createTextNode(t("github.checked") + " "), shortDate(snapshot.updated_at),
          ]));
      }
      render();
      refresh.addEventListener("click", async () => {
        if (!current() || refresh.disabled) return;
        refresh.disabled = true;
        refresh.textContent = t("github.loading");
        error.textContent = "";
        try {
          snapshot = await postJson("/api/projects/" + project + "/tasks/" + task.id + "/github",
            { url: item.url, expected_revision: task.revision, snapshot_revision: snapshot?.revision ?? 0 });
        } catch (e) { error.textContent = e.message; }
        finally { refresh.disabled = false; render(); }
      });
      return el("li", {}, [el("div", { className: "work-line" }, [link, refresh]), status, error]);
    });
    return [el("section", { className: "knowledge-section" }, [
      el("h4", { text: "GitHub" }), el("p", { className: "meta", text: t("github.notice") }),
      el("ul", { className: "overview-list" }, rows),
    ])];
  }
  return { memorySummary, ruleBadge, ruleControls, ruleSummary, impact, changes, alerts, overview, github };
}
