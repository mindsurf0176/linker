import { el, field, shortDate, statusLabel } from "./dom.js";
import { t } from "./i18n.js";

export function requestViews({ tasks, requests, accountId, members, assigneeName, boardLink, disclosure, projectForm, parseResources }) {
  const others = members.filter(member => member.id !== accountId);
  const byId = new Map(tasks.map(task => [task.id, task]));
  const taskOptions = tasks.slice().reverse().map(task => [String(task.id), "#" + task.id + " " + task.title]);
  const select = (name, label, options) => {
    const node = field(label, "", { name, options: [["", t("request.none")], ...options] });
    node.lastChild.required = false;
    return node;
  };
  function composer() {
    if (!others.length) return el("p", { className: "meta", text: t("request.noTeam") });
    const description = field(t("task.description"), "", { name: "description", multiline: true });
    description.lastChild.required = false;
    const scope = field(t("task.resources"), "", { name: "resources", multiline: true });
    scope.lastChild.placeholder = "shop file src/cart.js";
    scope.lastChild.required = false;
    const fields = [
      el("p", { className: "meta", text: t("request.shared") }),
      field(t("request.recipient"), "", { name: "recipient_account_id", options: [
        ["", t("request.choose")], ...others.map(member => [String(member.id), member.username]),
      ] }),
      field(t("task.title"), "", { name: "title" }), description,
      select("review_task_id", t("request.reviewTask"), taskOptions),
      scope, el("p", { className: "meta", text: t("request.scopeHint") }),
      select("depends_on_task_id", t("request.depends"), taskOptions),
    ];
    return projectForm(t("request.send"), fields, "work-requests", data => {
      const resources = parseResources(data.resources);
      if (!resources.length && !data.review_task_id) throw new Error(t("request.scopeRequired"));
      return { recipient_account_id: Number(data.recipient_account_id), title: data.title, description: data.description,
        ...(resources.length ? { resources } : {}),
        ...(data.review_task_id ? { review_task_id: Number(data.review_task_id) } : {}),
        ...(data.depends_on_task_id ? { depends_on_task_id: Number(data.depends_on_task_id) } : {}) };
    }, undefined, "work-request:new");
  }

  const create = disclosure(t("request.new"), [composer()]);
  create.id = "request-create";
  const taskLink = task => boardLink("project-task-" + task.id, "#" + task.id + " " + task.title);
  const related = new Map();
  const incoming = [], sent = [], pending = [], history = [];
  for (const row of requests.slice().reverse()) {
    const recipient = row.recipient_account_id === accountId;
    const sender = row.requester_account_id === accountId;
    const review = byId.get(row.review_task_id);
    const depends = byId.get(row.depends_on_task_id);
    const waiting = row.status === "pending" && depends && depends.status !== "done";
    const work = byId.get(row.task_id);
    const feedback = review && work?.entries.findLast(entry => entry.kind === "result" || entry.handoff);
    const type = t(row.review_task_id ? "request.review" : "request.work");
    const state = waiting ? t("request.waiting") : t("request." + row.status);
    const participants = assigneeName(row.requester_account_id) + " → " + assigneeName(row.recipient_account_id);
    const badge = () => el("span", { className: "status-tag status-" +
      (waiting ? "blocked" : row.status === "pending" ? "pending" : "planned"), text: state });
    const id = "work-request-" + row.id;
    const requestLink = () => boardLink(id, type + " · " + row.title);
    if (sender) {
      sent.push({ at: work?.updated_at ?? row.updated_at, node: el("li", {}, [requestLink(),
        el("p", { className: "meta", text: assigneeName(row.recipient_account_id) + " · " +
          (work ? statusLabel(work.status) : state) }),
        ...(work ? [boardLink("project-task-" + work.id, t("request.openTask", { id: work.id }))] : []),
        ...(feedback ? [el("p", { className: "request-preview shared-text", text: feedback.body })] : []),
      ]) });
    }
    const parts = [
      el("p", { className: "meta" }, [document.createTextNode(t("request.updated") + " · "), shortDate(row.updated_at)]),
      ...(row.description ? [el("p", { className: "shared-text", text: row.description })] : []),
      el("ul", { className: "resource-chips" }, row.resources.map(r =>
        el("li", {}, [el("code", { text: r.repo_id + " · " + r.kind + " · " + r.path })]))),
    ];
    const references = review && review === depends
      ? [["reviewDependency", review]] : [["reviewTask", review], ["depends", depends]];
    for (const [key, task] of [...references, ["linked", work]]) {
      if (!task) continue;
      parts.push(el("div", { className: "work-line" }, [document.createTextNode(t("request." + key) + " "),
        taskLink(task), el("span", { className: "meta", text: statusLabel(task.status) })]));
    }
    if (row.response_note) parts.push(el("p", { className: "shared-text", text: row.response_note }));
    if (work || review) {
      for (const task of [review, work]) {
        if (!task) continue;
        if (!related.has(task.id)) related.set(task.id, []);
        const links = [requestLink()];
        if (task === review && work) links.push(boardLink("project-task-" + work.id, t("request.openTask", { id: work.id })), el("span", { className: "meta", text: statusLabel(work.status) }));
        if (task === work && review) links.push(taskLink(review));
        const items = related.get(task.id);
        items.push(el("div", { className: "work-line request-links" }, links));
        if (task === review && feedback) {
          items.push(el("div", {}, [el("strong", { text: t("request.feedback") }),
            el("p", { className: "shared-text", text: feedback.body })]));
        }
        if (review && task === work && accountId === work.owner_account_id && ["active", "blocked"].includes(work.status)) {
          const form = projectForm(t("request.submitReview"), [
            field(t("request.feedback"), "", { name: "result", multiline: true }),
          ], "tasks/" + work.id + "/finish", data => ({ result: data.result, status: "done" }),
          work.revision, "review:" + work.id);
          items.push(disclosure(t("request.writeReview"), [form]));
        }
      }
    }
    if (row.status === "pending" && (recipient || sender)) {
      const respond = decision => projectForm(t("request." + decision), [], "work-requests/" + row.id + "/respond",
        () => ({ decision }), row.revision, null);
      if (recipient) {
        const departed = !members.some(member => member.id === row.requester_account_id);
        parts.push(el("p", { className: "meta", text: t(departed ? "request.left" : waiting ? "request.blocked" : "request.acceptHint") }));
        incoming.push(el("li", {}, [badge(), requestLink(), el("p", { className: "meta", text: participants }),
          ...(waiting ? [taskLink(depends)] : [])]));
        parts.push(el("div", { className: "request-actions" }, [
          ...(!waiting && !departed ? [respond("accept")] : []), respond("decline"),
        ]));
      } else parts.push(el("div", { className: "request-actions" }, [respond("cancel")]));
    }
    const node = el("details", { className: "task request-card" }, [
      el("summary", { className: "task-summary" }, [badge(), el("span", { className: "task-title", text: type + " · " + row.title }),
        el("span", { className: "meta task-meta", text: participants })]),
      el("div", { className: "task-content" }, parts),
    ]);
    node.id = id;
    (row.status === "pending" ? pending : history).push(node);
  }
  const panels = [];
  if (pending.length) panels.push(el("h3", { text: t("request.open", { count: pending.length }) }), ...pending);
  if (history.length) panels.push(disclosure(t("request.history", { count: history.length }), history));
  if (panels.length) panels.push(el("h3", { text: t("section.projectTasks") }));
  const recent = sent.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 3).map(item => item.node);
  return { create, panels, related, incoming, recent };
}
