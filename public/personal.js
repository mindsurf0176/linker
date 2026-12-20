import { createInbox } from "./inbox.js";
import { orcaPanel } from "./orca.js";
import { folderPanel } from "./folders.js";
import { $, el, shortDate } from "./dom.js";
import { t } from "./i18n.js";
import { taskState } from "./overview.js";

const views = {
  home: "M3 10 12 3l9 7v10H3z M9 20v-7h6v7",
  inbox: "M3 13l3-9h12l3 9v7H3z M3 13h5l2 3h4l2-3h5",
  agents: "M12 3v4 M4 7h16v12H4z M9 12v2 M15 12v2 M2 11v4 M22 11v4",
  review: "M3 7h17l-4-4 M21 17H4l4 4",
};
const CLIENT_STATUS_KEYS = {
  same: "mcp.clientSame",
  absent: "mcp.clientAbsent",
  drifted: "mcp.clientDrifted",
  disabled: "mcp.clientDisabled",
  conflict: "mcp.clientConflict",
  missing_cli: "mcp.clientMissing",
  unknown: "mcp.clientUnknown",
};
const TOKEN_STATUS_KEYS = {
  missing: "mcp.tokenMissing",
  invalid: "mcp.tokenInvalid",
  rejected: "mcp.tokenRejected",
  unreachable: "mcp.tokenUnreachable",
};

function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS(svg.namespaceURI, "path");
  shape.setAttribute("d", path);
  svg.append(shape);
  return svg;
}
function button(cls, action, ...children) {
  const node = el("button", { className: cls }, children);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}
const label = (text, className) => el("span", { text, className });
const folder = () => icon("M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z");
const newest = (a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id;

function mcpTone(status) {
  if (!status) return "status-planned";
  if (status.overall === "connected" && !status.scopeOutdated) return "status-done";
  if (status.overall === "conflict" || status.overall === "missing_node") return "status-blocked";
  if (status.overall === "needs_repair" || status.scopeOutdated) return "status-pending";
  return "status-planned";
}

function mcpText(status) {
  if (!status) return "";
  if (status.overall === "connected" && status.scopeOutdated) return t("mcp.sync");
  return t("mcp." + status.overall);
}

function clientPill(client) {
  const key = CLIENT_STATUS_KEYS[client.status] || "mcp.clientUnknown";
  const pill = el("span", { className: "mcp-client-pill", text: `${client.name} · ${t(key)}` });
  if (client.status === "same") pill.dataset.ok = "true";
  else if (["drifted", "disabled", "conflict"].includes(client.status)) pill.dataset.bad = "true";
  else if (client.status === "missing_cli") pill.dataset.muted = "true";
  return pill;
}

function uniqueProjectName(baseName, existingChannels) {
  const taken = new Set(existingChannels.map((c) => c.name));
  const base = String(baseName || "Project").slice(0, 40) || "Project";
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n++) {
    const suffix = `-${n}`;
    const candidate = base.slice(0, 40 - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
  return base;
}

export function personalWorkspace({ accountId, request, postJson, flush, open, leave, focus, channels, updateChannels }) {
  const root = $("workspace");
  const nav = $("dashboard-nav");
  const panel = $("personal-panel");
  const side = $("personal-side");
  const dialog = $("personal-dialog");
  const handoffTitle = $("work-handoffs-summary").querySelector("[data-i18n]");
  handoffTitle.dataset.i18n = "personal.handoffsTitle";
  const events = new AbortController();
  const listen = (node, event, cb) => node.addEventListener(event, cb, { signal: events.signal });
  let view = "home", current, generation = 0, discoveryRun = 0, pendingProject;
  const inbox = createInbox({ accountId, enter, view: () => view, error, orca: () => orca });
  const orca = orcaPanel({ listen, onStatus: inbox.status, channels, current: () => current, view: () => view });
  const offTray = window.linkerFolders?.watchTray?.((action) => {
    if (document.querySelector("dialog[open]")) return;
    if (action.view === "reply") return orca?.revise(action.jump, action.title);
    if (action.view === "project") return enter(channels().find((p) => p.id === action.id));
    if (Object.hasOwn(views, action.view)) navigate(action.view);
  });
  const folders = folderPanel({ listen, request, orca, onFolders: inbox.folders, changed: () => orca?.refresh(true), channels, current: () => current, view: () => view, enter, error });
  root.dataset.personal = "true";
  $("shared-column").prepend(nav);
  side.hidden = false;

  function layout() {
    const global = view !== "project";
    folders?.layout();
    orca?.refresh();
    handoffTitle.textContent = t("personal.handoffsTitle");
    root.dataset.hub = String(global);
    panel.hidden = !global;
    nav.hidden = global;
    $("personal-title").textContent = t("personal." + (global ? view : "home"));
    $("personal-create-shortcut").hidden = view !== "home";
    $("personal-nav").replaceChildren(...Object.entries(views).map(([key, path]) => {
      const item = button("personal-link", () => navigate(key), icon(path), label(t("personal." + key)));
      if (key === "inbox") item.append(inbox.badge);
      if (key === view) item.setAttribute("aria-current", "page");
      return item;
    }));
    $("personal-projects").replaceChildren(...channels().map((project) => {
      const item = button("personal-link", () => enter(project), folder(), label(project.name));
      item.title = project.name;
      if (!global && current === project.id) item.setAttribute("aria-current", "page");
      return item;
    }));
    side.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function resetScroll() {
    $("shared-column").scrollTop = 0;
    $("shared-column").scrollIntoView({ block: "start" });
  }
  function error(message) {
    $("personal-error").textContent = message;
  }
  async function enter(project, tab = "overview", target) {
    if (!project || events.signal.aborted) return;
    const token = ++generation;
    error("");
    try {
      const loaded = await open(project.id, tab);
      if (token !== generation) return;
      if (!loaded) return error($("project-status").textContent || t("personal.failed"));
      current = project.id;
      view = "project";
      layout();
      resetScroll();
      if (target && !focus(target)) error(t("personal.failed"));
    } catch (e) { if (token === generation) error(e.message); }
  }
  async function navigate(next) {
    if (!await flush()) return error(t("draft.flushBlocked"));
    if (events.signal.aborted) return;
    leave();
    view = next;
    const url = new URL(location.href);
    url.searchParams.delete("project");
    history.replaceState(null, "", url);
    resetScroll();
    await refresh();
  }
  function section(title, rows, empty) {
    return el("section", { className: "personal-section" }, [
      el("h3", { text: title }),
      ...(rows.length ? rows : [el("p", { className: "personal-empty", text: empty })]),
    ]);
  }
  function row(project, title, trailing, action, subtitle = project.name) {
    return button("personal-row", action,
      el("span", { className: "personal-copy" }, [label(title), label(subtitle, "meta")]),
      trailing, icon("m9 6 6 6-6 6"));
  }

  async function addDiscovered(item, btn, mcpById) {
    if (!window.linkerFolders?.bind || btn.disabled) return;
    btn.disabled = true;
    btn.textContent = t("discovery.adding");
    error("");
    try {
      let project = channels().find((c) => c.name.toLowerCase() === item.name.toLowerCase() && !mcpById.get(c.id)?.folderLinked);
      if (!project) {
        project = await postJson("/api/team/channels", {
          name: uniqueProjectName(item.name, channels()),
          request_key: crypto.randomUUID(),
        });
        if (events.signal.aborted) return;
        updateChannels([...channels(), project]);
      }
      const bound = await window.linkerFolders.bind(project.id, item.ticket);
      if (!bound?.ok) throw new Error();
      folders?.refresh();
      orca?.refresh(true);
      await enter(project);
    } catch {
      btn.disabled = false;
      btn.textContent = t("discovery.add");
      error(t("discovery.failed"));
    }
  }

  async function loadDiscovered(container, mcpById) {
    const api = window.linkerFolders;
    if (!api?.discoverProjects) return;
    const run = ++discoveryRun;
    const list = container.querySelector(".discovery-list");
    const refreshBtn = container.querySelector(".discovery-refresh");
    if (refreshBtn) refreshBtn.disabled = true;
    list.replaceChildren(el("p", { className: "meta", text: t("project.loading") }));
    try {
      const items = await api.discoverProjects();
      if (run !== discoveryRun || !container.isConnected || view !== "home") return;
      if (!Array.isArray(items) || !items.length) {
        list.replaceChildren(el("p", { className: "personal-empty", text: t("discovery.empty") }));
        return;
      }
      list.replaceChildren(...items.map((item) => {
        const meta = [
          item.parentHint,
          item.branch,
          item.dirtyCount > 0 ? t("discovery.dirty", { count: item.dirtyCount }) : t("discovery.clean"),
          item.hasWorklog ? "WORKLOG.md" : "",
          item.fromOrca ? t("discovery.orca") : "",
        ].filter(Boolean).join(" · ");
        const addBtn = el("button", { className: "send", text: t("discovery.add") });
        addBtn.type = "button";
        addBtn.addEventListener("click", () => addDiscovered(item, addBtn, mcpById));
        return el("div", { className: "discovery-row" }, [
          el("div", { className: "personal-copy" }, [el("span", { text: item.name }), el("span", { className: "meta", text: meta })]),
          addBtn,
        ]);
      }));
    } catch {
      if (run === discoveryRun && container.isConnected) {
        list.replaceChildren(el("p", { className: "personal-empty", text: t("discovery.empty") }));
      }
    } finally {
      if (refreshBtn && container.isConnected) refreshBtn.disabled = false;
    }
  }

  function render(data, { tools = [], mcp = null } = {}) {
    if (view === "home" || view === "inbox") inbox.projects(data);
    if (view === "inbox") {
      $("personal-list").replaceChildren(inbox.panel);
      folders?.refresh();
      return;
    }
    const mcpById = new Map((mcp?.projects || []).map((item) => [item.projectId, item]));
    const tasks = data.flatMap(({ project, tasks }) => tasks.map((task) => ({ ...task, project }))).sort(newest);
    const mine = tasks.filter((task) => task.owner_account_id === accountId && ["active", "planned", "blocked"].includes(task.status));
    const records = tasks.flatMap((task) => task.entries.map((entry) => ({ ...entry, task }))).sort(newest);
    const taskRow = (task) => row(task.project, task.title, taskState(task.status),
      () => enter(task.project, "tasks", "project-task-" + task.id),
      [task.project.name, task.blocked_reason].filter(Boolean).join(" · "));
    const sections = [];

    if (view === "home") {
      if (window.linkerFolders?.aiTools) {
        const installed = tools.filter((item) => item.installed);
        const strip = el("div", { className: "env-strip" }, [
          el("strong", { text: t("tools.detected") }),
          ...(installed.length
            ? installed.map((item) => el("span", { className: "tool-badge", text: item.name }))
            : [el("span", { className: "meta", text: t("tools.noneDetected") })]),
          button("", () => navigate("agents"), el("span", { text: t("tools.manageMcp") })),
        ]);
        sections.push(strip);
      }

      const rows = data.map(({ project, tasks, failed }) => {
        const count = tasks.filter((task) => ["active", "planned", "blocked"].includes(task.status)).length;
        const last = [...tasks].sort(newest)[0];
        const copy = el("span", { className: "personal-copy" }, [
          label(project.name),
          label(failed ? t("personal.failed") : last?.title || t("personal.noTasks"), "meta"),
        ]);
        if (folders) {
          const line = label("", "folder-line");
          line.id = "folder-line-" + project.id;
          copy.append(line);
        }
        const status = mcpById.get(project.id);
        const trailing = status
          ? el("span", { className: `status-tag ${mcpTone(status)}`, text: mcpText(status) })
          : label(failed ? "—" : t("personal.count", { count }), "meta");
        return button("personal-row project-row", () => enter(project), folder(), copy, trailing, icon("m9 6 6 6-6 6"));
      });
      sections.push(section(t("personal.projects"), rows, t("personal.add")));

      if (window.linkerFolders?.discoverProjects) {
        const rescan = el("button", { className: "discovery-refresh", text: t("discovery.refresh") });
        rescan.type = "button";
        const discSection = el("section", { className: "personal-section" }, [
          el("div", { className: "folder-heading" }, [el("h3", { text: t("discovery.heading") }), rescan]),
          el("p", { className: "meta", text: t("discovery.hint") }),
          el("div", { className: "discovery-list" }),
        ]);
        discSection.id = "discovery-section";
        rescan.addEventListener("click", () => loadDiscovered(discSection, mcpById));
        sections.push(discSection);
        loadDiscovered(discSection, mcpById);
      }

      if (mine.length) {
        const sorted = [...mine].sort((a, b) => Number(a.status === "planned") - Number(b.status === "planned"));
        sections.push(section(t("personal.resume"), sorted.slice(0, 5).map(taskRow), t("personal.none")));
      }
    } else if (view === "agents") {
      if (window.linkerFolders?.aiTools) {
        const grid = el("div", { className: "tool-grid" }, tools.map((tool) => {
          const badge = el("span", {
            className: "tool-badge",
            text: t(tool.installed ? (tool.mcpSupported ? "tools.mcpReady" : "tools.installed") : "tools.notInstalled"),
          });
          if (!tool.installed) badge.dataset.muted = "true";
          const pill = el("div", { className: "tool-pill" }, [el("strong", { text: tool.name }), badge]);
          pill.dataset.installed = String(tool.installed);
          return pill;
        }));
        sections.push(el("section", { className: "personal-section" }, [
          el("h3", { text: t("tools.detected") }),
          el("p", { className: "meta", text: t("tools.detectedHint") }),
          grid,
        ]));
      }

      const mcpFeedback = el("p", { className: "meta" });
      mcpFeedback.setAttribute("role", "status");
      const cards = data.map(({ project, connections, failed }) => {
        const status = mcpById.get(project.id);
        const active = connections.filter((c) => !c.revoked_at && Date.parse(c.expires_at) > Date.now());
        if (!status) {
          return row(project, project.name, label(t("personal.manage"), "personal-more"),
            () => enter(project, "settings"), failed ? t("personal.failed") : active.map((c) => c.label).join(", ") || t("personal.unlinked"));
        }
        const actions = [];
        if ((status.repairable || status.scopeOutdated) && window.linkerFolders?.mcpConnect) {
          const btnLabel = status.scopeOutdated ? t("mcp.sync")
            : status.overall === "needs_repair" ? t("mcp.repair") : t("mcp.connect");
          const actionBtn = el("button", { className: "send", text: btnLabel });
          actionBtn.type = "button";
          actionBtn.addEventListener("click", async () => {
            actionBtn.disabled = true;
            actionBtn.textContent = t("mcp.connecting");
            mcpFeedback.textContent = "";
            const res = await window.linkerFolders.mcpConnect(project.id, { syncScope: Boolean(status.scopeOutdated) }).catch(() => null);
            if (!actionBtn.isConnected) return;
            if (!res?.ok) {
              error(res?.error || t("mcp.failed"));
              actionBtn.disabled = false;
              actionBtn.textContent = btnLabel;
              return;
            }
            mcpFeedback.textContent = t(res.action === "repaired" ? "mcp.doneRepaired" : res.action === "already_connected" ? "mcp.doneAlready" : "mcp.doneConnected");
            await refresh();
          });
          actions.push(actionBtn);
        }
        actions.push(button("", () => enter(project, "settings"), el("span", { text: t("personal.manage") })));
        const orderedClients = [...status.clients].sort((a, b) => Number(!a.installed) - Number(!b.installed));
        return el("article", { className: "mcp-card" }, [
          el("div", { className: "mcp-head" }, [
            el("h3", { text: project.name }),
            el("span", { className: `status-tag ${mcpTone(status)}`, text: mcpText(status) }),
          ]),
          el("div", { className: "mcp-client-list" }, orderedClients.map(clientPill)),
          el("p", {
            className: "meta",
            text: !status.nodeReady ? t("mcp.nodeMissing")
              : status.token.status === "valid" ? t("mcp.tokenValid", { id: status.token.connectionId, docs: status.token.documentCount, decs: status.token.decisionCount })
                : t(TOKEN_STATUS_KEYS[status.token.status] || "mcp.tokenUnreachable"),
          }),
          ...(status.scopeOutdated ? [el("p", { className: "meta", text: t("mcp.scopeOutdated") })] : []),
          ...(status.overall === "conflict" ? [el("p", { className: "meta", text: t("mcp.conflictHelp") })] : []),
          el("div", { className: "actions" }, actions),
        ]);
      });
      sections.push(section(t("mcp.title"), [mcpFeedback, ...cards], t("personal.add")));
    } else {
      const rows = records.filter((entry) => entry.handoff || entry.kind === "handoff" || entry.kind === "proposal").map((entry) =>
        row(entry.task.project, entry.handoff?.result || entry.body || entry.task.title, shortDate(entry.updated_at),
          () => enter(entry.task.project, "tasks", "handoff-" + entry.id), entry.task.project.name + " · " + entry.task.title));
      const proposals = data.flatMap(({ project, proposals }) => proposals.filter((item) => item.status === "pending").map((item) =>
        row(project, item.title || project.name, label(t("proposal.pending"), "meta"), () => enter(project, "decisions"))));
      if (proposals.length) sections.push(section(t("proposal.pendingList"), proposals));
      sections.push(section(t("personal.handoffs"), rows, t("personal.noRecords")));
      sections.push(section(t("personal.updated"), tasks.map(taskRow), t("personal.noTasks")));
      if (folders) {
        const history = el("section", { className: "personal-section" });
        history.id = "folder-history";
        history.hidden = true;
        sections.unshift(history);
      }
    }

    $("personal-list").replaceChildren(...sections);
    folders?.refresh();
  }

  async function refresh() {
    const token = ++generation;
    layout();
    error("");
    $("personal-list").replaceChildren(el("p", { className: "meta", text: t("project.loading") }));
    const mode = view;
    const extraPromise = Promise.all([
      ["home", "agents"].includes(mode) && window.linkerFolders?.aiTools ? window.linkerFolders.aiTools().catch(() => []) : [],
      ["home", "agents"].includes(mode) && window.linkerFolders?.mcpStatus ? window.linkerFolders.mcpStatus("all").catch(() => null) : null,
    ]);
    const data = [];
    for (let i = 0; i < channels().length; i += 4) {
      const chunk = await Promise.all(channels().slice(i, i + 4).map(async (project) => {
        const base = "/api/projects/" + project.id + "/";
        try {
          const result = await request(base + (mode === "agents" ? "connections" : "tasks"));
          const context = ["home", "inbox", "review"].includes(mode)
            ? await request(base + "context").catch(() => ({ failed: true })) : {};
          return { project, failed: context.failed, requests: result.work_requests || [], tasks: result.tasks || [], connections: result.connections || [], proposals: context.proposals || [] };
        } catch { return { project, tasks: [], connections: [], proposals: [], failed: true }; }
      }));
      if (token !== generation) return;
      data.push(...chunk);
    }
    const [tools, mcp] = await extraPromise;
    if (token !== generation) return;
    if (data.some((p) => p.failed)) error(t("personal.partial"));
    render(data, { tools, mcp });
  }

  listen($("personal-refresh"), "click", refresh);
  function addProject() {
    $("new-project-error").textContent = "";
    dialog.showModal();
  }
  listen($("personal-add"), "click", addProject);
  listen($("personal-create-shortcut"), "click", addProject);
  listen($("personal-cancel"), "click", () => dialog.close());
  listen($("personal-new"), "submit", async (e) => {
    e.preventDefault();
    const input = $("new-project-name");
    const name = input.value.trim();
    if (!name) return input.focus();
    const submit = $("personal-create");
    submit.disabled = true;
    if (pendingProject?.name !== name) pendingProject = { name, request_key: crypto.randomUUID() };
    try {
      const project = await postJson("/api/team/channels", pendingProject);
      if (events.signal.aborted) return;
      pendingProject = undefined;
      updateChannels([...channels(), project]);
      let failed = false;
      try { await folders?.bind(project.id); } catch { failed = true; }
      input.value = "";
      dialog.close();
      layout();
      await enter(project);
      if (failed) error(t("folders.retry"));
    } catch (err) { $("new-project-error").textContent = err.message; }
    finally { submit.disabled = false; }
  });

  return {
    async start(requested) {
      updateChannels((await request("/api/channels")).channels);
      layout();
      const selected = channels().find((p) => String(p.id) === requested);
      if (selected) await enter(selected);
      else await refresh();
    },
    translate() { if (view === "project") layout(); else refresh(); },
    global: () => view !== "project",
    destroy() {
      ++generation;
      ++discoveryRun;
      events.abort();
      offTray?.();
      folders?.destroy();
      inbox.destroy();
      orca?.destroy();
      delete root.dataset.personal;
      delete root.dataset.hub;
      panel.hidden = side.hidden = true;
      handoffTitle.dataset.i18n = "team.handoffs";
      handoffTitle.textContent = t("team.handoffs");
      nav.hidden = false;
      $("app-sidebar").append(nav);
      dialog.close();
      $("personal-list").replaceChildren();
    },
  };
}
