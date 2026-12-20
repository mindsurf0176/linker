import { t } from "./i18n.js";
import { $, el, avatarNode, shortDate, STATUS_KEYS, statusLabel } from "./dom.js";

const OPEN_STATUSES = ["blocked", "active", "planned"];
const newestFirst = (a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")) || b.id - a.id;

export function taskState(status) {
  return el("span", { className: `status-tag status-${status}`, text: statusLabel(status) });
}

export function gitReport(task, tasks, compact = false) {
  const report = task.git_scope;
  if (!report) return [];
  const nodes = [el("p", { className: "meta" }, [
    document.createTextNode(t("task.gitScope", { count: report.paths.length })), shortDate(report.reported_at),
    ...(report.truncated ? [document.createTextNode(" · " + t("task.partial"))] : []),
  ])];
  if (!compact && report.paths.length) nodes.push(el("ul", { className: "resource-chips" },
    report.paths.map(path => el("li", {}, [el("code", { text: report.repo_id + " · " + path })]))));
  if (task.status === "active") {
    for (const path of report.paths) {
      const matches = tasks.filter(other => other.id !== task.id && OPEN_STATUSES.includes(other.status) &&
        (other.resources.some(r => r.repo_id === report.repo_id && (r.path === path || (r.kind === "dir" && path.startsWith(r.path + "/"))))
          || (other.status === "active" && other.git_scope?.repo_id === report.repo_id && other.git_scope.paths.includes(path))));
      if (!matches.length) continue;
      nodes.push(el("p", { className: "meta task-blocked", text: t("task.sharedPath", {
        path, tasks: matches.map(other => `#${other.id} ${other.title}`).join(", "),
      }) }));
      if (compact) break;
    }
  }
  return nodes;
}

function renderTeamStatus(context, tasks, assigneeName, accountId, boardLink) {
  const groups = new Map(context.members.map(({ id }) => [id, []]));
  for (const task of tasks) {
    if (!STATUS_KEYS.includes(task.status)) continue;
    if (!groups.has(task.owner_account_id)) groups.set(task.owner_account_id, []);
    groups.get(task.owner_account_id).push(task);
  }
  const members = [...groups].map(([id, assigned]) => {
    const counts = STATUS_KEYS.flatMap((status) => {
      const count = assigned.filter((task) => task.status === status).length;
      return count ? [t("team.statusCount", { label: statusLabel(status), count })] : [];
    });
    const work = OPEN_STATUSES.flatMap((status) => assigned.filter((task) => task.status === status).sort(newestFirst));
    const shared = assigned.flatMap((task) => task.entries.filter((entry) => entry.handoff || (entry.kind === "result" && entry.body))
      .map((entry) => ({ task, entry }))).sort((a, b) => newestFirst(a.entry, b.entry))[0];
    const completed = assigned.filter((task) => task.status === "done").sort(newestFirst)[0];
    const recent = shared ? [boardLink(`handoff-${shared.entry.id}`, shared.task.title), el("p", { className: "shared-text",
        text: shared.entry.handoff ? shared.entry.handoff.result : shared.entry.body }),
      ...(shared.entry.handoff ? [el("p", { className: "meta", text: t("team.handoffRecipient", { name: assigneeName(shared.entry.handoff.next_account_id) }) })] : [])]
      : completed ? [boardLink(`project-task-${completed.id}`, completed.title), el("p", { className: "meta", text: t("team.noResult") })] : [];
    const name = assigneeName(id);
    const initial = avatarNode(name, "member-initial");
    return el("li", { className: "member-row" }, [
      el("div", { className: counts.length ? "member-profile" : "member-profile member-idle" }, [initial, el("div", {}, [
        el("h4", { className: "member-name", text: id === accountId ? t("team.you", { name }) : name }),
        el("p", { className: "member-summary", text: counts.join(" · ") || t("team.noWork") }),
      ])]),
      ...(work.length ? [el("div", { className: "member-work" }, [el("h5", { text: t("team.assigned") }),
        el("ul", {}, work.map((task) => el("li", {}, [
          el("div", { className: "work-line" }, [taskState(task.status), boardLink(`project-task-${task.id}`, task.title)]),
          ...gitReport(task, tasks, true),
          ...(task.blocked_reason ? [el("p", { className: "shared-text", text: t("handoff.blockedLabel", { reason: task.blocked_reason }) })] : []),
        ]))),
      ])] : []),
      ...(recent.length ? [el("details", { className: "member-recent" }, [el("summary", { text: t("team.recent") }), ...recent])] : []),
    ]);
  });
  $("project-team-status").replaceChildren(members.length ? el("ul", { className: "team-list" }, members)
    : el("p", { className: "empty", text: t("team.noMembers") }));
}

export function indexFollowups(tasks) {
  const byHandoff = new Map();
  for (const task of tasks) {
    if (task.source_handoff_id == null) continue;
    if (!byHandoff.has(task.source_handoff_id)) byHandoff.set(task.source_handoff_id, []);
    byHandoff.get(task.source_handoff_id).push(task);
  }
  for (const followups of byHandoff.values()) followups.sort(newestFirst);
  return byHandoff;
}

const hasLiveFollowup = (followups) => Boolean(followups?.some((task) => task.status !== "cancelled"));

export function handoffFollowups(followups, assigneeName, boardLink) {
  return followups.length ? el("ul", { className: "handoff-followups" }, followups.map((task) => {
    const link = boardLink(`project-task-${task.id}`, task.title);
    return el("li", {}, [
      link,
      el("p", { className: "meta", text: `${assigneeName(task.owner_account_id)} · ${statusLabel(task.status)}` }),
    ]);
  })) : el("p", { className: "meta", text: t("handoff.noFollowup") });
}

function renderTeamHandoffs(handoffs, followupsByHandoff, assigneeName, boardLink, waiting) {
  $("project-handoff-count").textContent = handoffs.length ? ` · ${t("common.itemCount", { count: handoffs.length })}${waiting ? t("handoff.waitingCount", { count: waiting }) : ""}` : "";
  $("waiting-count").textContent = t("common.itemCount", { count: waiting });
  const rows = handoffs.map(({ task, entry }) => {
    const followups = followupsByHandoff.get(entry.id) ?? [];
    const sender = assigneeName(entry.updated_by ?? task.owner_account_id);
    const receiver = assigneeName(entry.handoff.next_account_id);
    const isWaiting = !hasLiveFollowup(followups);
    const row = el("li", {}, [
      boardLink(`handoff-${entry.id}`, task.title),
      el("p", { className: "meta" }, [
        document.createTextNode(t("handoff.participants", { sender, receiver })),
        ...(entry.updated_at ? [document.createTextNode(" · "), shortDate(entry.updated_at)] : []),
      ]),
      ...(entry.handoff.remaining_work ? [el("p", { className: "shared-text", text: t("handoff.remainingLabel", { work: entry.handoff.remaining_work }) })] : []),
      !isWaiting ? el("p", { text: t("handoff.followup") })
        : el("span", { className: "status-tag status-pending", text: t("handoff.waiting") }),
      ...(followups.length ? [handoffFollowups(followups, assigneeName, boardLink)] : []),
    ]);
    row.dataset.waiting = String(isWaiting);
    return row;
  });
  $("project-handoffs").replaceChildren(rows.length ? el("ul", { className: "overview-list" }, rows)
    : el("p", { className: "empty", text: t("handoff.empty") }));
}

function renderMyNext(requestUI, tasks, handoffs, followupsByHandoff, assigneeName, accountId, boardLink) {
  const workRows = (statuses) => statuses.flatMap((status) => tasks.filter((task) => task.owner_account_id === accountId && task.status === status).sort(newestFirst)
    .map((task) => el("li", { className: "next-task" }, [taskState(task.status), boardLink(`project-task-${task.id}`, task.title),
      ...(task.blocked_reason ? [el("p", { className: "shared-text", text: task.blocked_reason })] : []),
    ])));
  const incoming = handoffs.filter(({ entry }) => entry.handoff.next_account_id === accountId
    && !hasLiveFollowup(followupsByHandoff.get(entry.id))).map(({ task, entry }) => el("li", { className: "next-handoff" }, [
      el("span", { className: "status-tag status-handoff", text: t("handoff.incoming") }),
      boardLink(`handoff-${entry.id}`, entry.handoff.remaining_work?.trim() || task.title),
      el("p", { className: "meta", text: t("handoff.sender", { name: assigneeName(entry.updated_by ?? task.owner_account_id) }) }),
      ...(entry.handoff.remaining_work?.trim()
        ? [el("p", { className: "meta shared-text", text: t("handoff.original", { title: task.title }) })]
        : [el("p", { className: "shared-text", text: t("handoff.result", { result: entry.handoff.result }) })]),
      ...(entry.handoff.blocked_points ? [el("p", { className: "shared-text", text: t("handoff.blockedLabel", { reason: entry.handoff.blocked_points }) })] : []),
      boardLink(`handoff-followup-${entry.id}`, t("handoff.prepare")),
    ]));
  const next = [...workRows(["blocked"]), ...requestUI.incoming, ...incoming, ...workRows(["active", "planned"])];
  $("project-next-count").textContent = t("common.itemCount", { count: next.length });
  $("project-incoming").replaceChildren(next.length ? el("ul", { className: "next-list" }, next)
    : el("p", { className: "empty", text: t("handoff.noNext") }));
  if (requestUI.recent.length) $("project-incoming").append(
    el("div", { className: "dashboard-heading" }, [el("h4", { text: t("request.sent") })]),
    el("ul", { className: "next-list" }, requestUI.recent));

}

function quickstartDismissed(projectId) {
  try {
    return globalThis.localStorage?.getItem(`linker-qs-dismissed-${projectId}`) === "1";
  } catch {
    return false;
  }
}

function dismissQuickstart(projectId) {
  try {
    globalThis.localStorage?.setItem(`linker-qs-dismissed-${projectId}`, "1");
  } catch {}
}

function renderQuickstart({ context, tasks, connections, role, personal, openView }) {
  const card = $("project-quickstart");
  if (!card) return;
  const projectId = context.project?.id ?? 1;
  if (personal || quickstartDismissed(projectId)) {
    card.hidden = true;
    card.replaceChildren();
    return;
  }
  const hasActiveConn = connections.some((c) => !c.revoked_at && Date.parse(c.expires_at) > Date.now());
  const steps = [
    { key: "ai", done: hasActiveConn, label: t("quickstart.stepAi"), action: t("quickstart.stepAiAction"), onClick: () => openView?.("settings") },
    ...(role === "owner" ? [{ key: "invite", done: (context.members?.length ?? 0) >= 2, label: t("quickstart.stepInvite"), action: t("quickstart.stepInviteAction"), onClick: () => openView?.("team") }] : []),
    { key: "work", done: tasks.length > 0 || Boolean(context.goal?.body), label: t("quickstart.stepWork"), action: t("quickstart.stepWorkAction"), onClick: () => {
      const btn = $("overview-create");
      if (typeof btn?.click === "function") btn.click();
      else openView?.("tasks");
    } },
  ];
  if (steps.every((step) => step.done)) {
    card.hidden = true;
    card.replaceChildren();
    return;
  }
  const title = el("h3", { text: t("quickstart.title") });
  title.id = "quickstart-title";
  const dismiss = el("button", { text: t("quickstart.dismiss") });
  dismiss.type = "button";
  dismiss.dataset.quickstartDismiss = "true";
  dismiss.addEventListener("click", () => {
    dismissQuickstart(projectId);
    card.hidden = true;
    card.replaceChildren();
  });
  const list = el("ul", { className: "quickstart-list" }, steps.map((step) => {
    const item = el("li", { className: "quickstart-step" });
    item.dataset.step = step.key;
    item.dataset.done = String(step.done);
    const labelNode = el("span", { className: "quickstart-step-label", text: step.label });
    if (step.done) {
      item.append(labelNode, el("span", { className: "quickstart-step-done", text: t("quickstart.done") }));
    } else {
      const actionBtn = el("button", { className: "send", text: step.action });
      actionBtn.type = "button";
      actionBtn.dataset.quickstartAction = step.key;
      actionBtn.addEventListener("click", step.onClick);
      item.append(labelNode, actionBtn);
    }
    return item;
  }));
  card.hidden = false;
  card.replaceChildren(
    el("div", { className: "quickstart-head" }, [
      el("div", {}, [title, el("p", { className: "meta", text: t("quickstart.subtitle") })]),
      dismiss,
    ]),
    list,
  );
}

export function renderOverview({ context, sortedDecisions, tasks, connections = [], role = "member", personal = false, requestUI, followupsByHandoff, assigneeName, accountId, boardLink, openView }) {
  renderQuickstart({ context, tasks, connections, role, personal, openView });
  const handoffs = tasks.flatMap((task) => task.entries.filter((entry) => entry.handoff)
    .map((entry) => ({ task, entry }))).sort((a, b) => newestFirst(a.entry, b.entry));
  const activeCount = tasks.filter((task) => task.status === "active").length;
  const blockedCount = tasks.filter((task) => task.status === "blocked").length;
  const waitingHandoffs = handoffs.filter(({ entry }) => !hasLiveFollowup(followupsByHandoff.get(entry.id))).length;
  const pendingProposals = (context.proposals ?? []).filter((proposal) => proposal.status === "pending").length;
  renderDashboardCounts(activeCount, blockedCount, waitingHandoffs, pendingProposals);
  const goal = context.goal?.body;
  $("project-goal").replaceChildren(el("p", { className: "shared-text", text: goal ? goal : t("goal.empty") }),
    boardLink("work-context", t("goal.view")));
  const approved = sortedDecisions.filter((row) => row.status === "approved");
  const candidatesCount = context.memory_candidates?.length ?? 0;
  $("project-current-decisions").replaceChildren(approved.length ? el("ul", { className: "overview-list" }, approved.map((row) => el("li", {}, [
    boardLink(`project-decision-${row.id}`, row.title), el("p", { className: "meta", text: t("decision.assigneeLabel", { name: assigneeName(row.assignee_account_id) }) }),
  ]))) : el("p", { className: "empty", text: t("decision.noApproved") }),
  boardLink("work-decisions", t("decision.history")),
  ...(candidatesCount > 0 ? [boardLink("work-context", t("memory.candidatesCount", { count: candidatesCount }))] : []));
  renderTeamStatus(context, tasks, assigneeName, accountId, boardLink);
  renderMyNext(requestUI, tasks, handoffs, followupsByHandoff, assigneeName, accountId, boardLink);
  renderTeamHandoffs(handoffs, followupsByHandoff, assigneeName, boardLink, waitingHandoffs);
}

export function renderDashboardCounts(active, blocked, handoffs, proposals) {
  for (const [key, count] of Object.entries({ active, blocked, handoffs, proposals })) {
    $(`kpi-${key}`).textContent = String(count);
    if (key !== "active") $(`kpi-btn-${key}`).dataset.alert = String(count > 0);
  }
  for (const [key, count] of Object.entries({ handoffs, tasks: active + blocked, decisions: proposals })) {
    const badge = $(`nav-badge-${key}`);
    badge.textContent = String(count);
    badge.dataset.zero = String(count === 0);
  }
}
