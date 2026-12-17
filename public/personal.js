import { usagePanel } from "./usage.js";
import { operations } from "./operations.js";
import { createInbox } from "./inbox.js";
import { orcaPanel } from "./orca.js";
import { folderPanel } from "./folders.js";
import { $, el, shortDate } from "./dom.js";
import { t } from "./i18n.js";
import { taskState } from "./overview.js";

const views = {
  home: "M3 10 12 3l9 7v10H3z M9 20v-7h6v7",
  inbox: "M3 13l3-9h12l3 9v7H3z M3 13h5l2 3h4l2-3h5",
  tasks: "M5 3h14v18H5z M8 9l2 2 5-5 M8 16h8",
  queue: "M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1",
  agents: "M12 3v4 M4 7h16v12H4z M9 12v2 M15 12v2 M2 11v4 M22 11v4",
  usage: "M4 3v17h17 M9 16v-5 M14 16V5 M19 16V8",
  review: "M3 7h17l-4-4 M21 17H4l4 4",
  history: "M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v6l3 2",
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
const newest = (a,b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id;

export function personalWorkspace({ accountId, request, postJson, flush, open, leave, focus, channels, updateChannels }) {
  const root = $("workspace");
  const nav = $("dashboard-nav");
  const panel = $("personal-panel");
  const side = $("personal-side");
  const form = $("personal-quick");
  const picker = $("personal-project");
  const dialog = $("personal-dialog");
  const handoffTitle = $("work-handoffs-summary").querySelector("[data-i18n]");
  handoffTitle.dataset.i18n = "personal.handoffsTitle";
  const events = new AbortController();
  const listen = (node, event, cb) => node.addEventListener(event, cb, { signal: events.signal });
  let view = "home", current, generation = 0, pendingTask, pendingProject;
  const inbox = createInbox({accountId,enter,view:()=>view,channels,error,orca:()=>orca});
  const orca = orcaPanel({listen,showDirect:inbox.showDirect,onStatus:inbox.status,channels,current:()=>current,view:()=>view,more:()=>navigate("agents")});
  const ops = window.linkerFolders?.queue ? operations({channels,view:()=>view,api:window.linkerFolders}) : null;
  const usage=window.linkerFolders?.usage ? usagePanel({api:window.linkerFolders,channels,view:()=>view}) : null;
  const offTray = window.linkerFolders?.watchTray?.(action=>{
    if (document.querySelector("dialog[open]")) return;
    if (action.direct) return inbox.showDirect(action.direct);
    if (action.view==="launch") return orca?.independent();
    if (action.view==="reply") return orca?.revise(action.jump,action.title);
    if (action.view==="project") return enter(channels().find(p=>p.id===action.id));
    if (Object.hasOwn(views,action.view)) navigate(action.view);
  });
  const folders = folderPanel({listen,request,orca,onFolders:inbox.folders,changed:()=>orca?.refresh(true),channels,current:()=>current,view:()=>view,enter,error});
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
    form.hidden = !["home", "tasks"].includes(view);
    $("personal-nav").replaceChildren(...Object.entries(views).filter(([key])=>(ops || key!=="queue") && (usage || key!=="usage")).map(([key,path]) => {
      const item = button("personal-link", () => navigate(key), icon(path), label(t("personal." + key)));
      if (key === "inbox") item.append(inbox.badge);
      if (key === view) item.setAttribute("aria-current", "page");
      return item;
    }));
    $("personal-projects").replaceChildren(...channels().map(project => {
      const item = button("personal-link", () => enter(project), folder(), label(project.name));
      item.title = project.name;
      if (!global && current === project.id) item.setAttribute("aria-current", "page");
      return item;
    }));
    side.querySelector('[aria-current]')?.scrollIntoView({block:"nearest",inline:"nearest"});
    const selected = picker.value;
    picker.replaceChildren(...channels().map(project => new Option(project.name, project.id)));
    if (channels().some(p => String(p.id) === selected)) picker.value = selected;
  }
  function resetScroll() {
    $("shared-column").scrollTop = 0;
    $("shared-column").scrollIntoView({block:"start"});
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
      picker.value = current;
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
    return el("section", { className:"personal-section" }, [
      el("h3", { text:title }),
      ...(rows.length ? rows : [el("p",{ className:"personal-empty", text:empty })]),
    ]);
  }
  function row(project, title, trailing, action, subtitle = project.name) {
    return button("personal-row", action,
      el("span", {className:"personal-copy"}, [label(title), label(subtitle, "meta")]),
      trailing, icon("m9 6 6 6-6 6"));
  }
  function render(data) {
    if (view==="home" || view==="inbox") inbox.projects(data);
    if (view==="inbox") {
      $("personal-list").replaceChildren(inbox.panel);
      folders?.refresh();
      return;
    }
    const tasks = data.flatMap(({project,tasks}) => tasks.map(task => ({...task, project}))).sort(newest);
    const mine = tasks.filter(task => task.owner_account_id === accountId && ["active","planned","blocked"].includes(task.status));
    const records = tasks.flatMap(task => task.entries.map(entry => ({...entry, task}))).sort(newest);
    const taskRow = task => row(task.project, task.title, taskState(task.status),
      () => enter(task.project,"tasks","project-task-"+task.id),
      [task.project.name, task.blocked_reason].filter(Boolean).join(" · "));
    const sections = [];
    if (view === "home" || view === "tasks") {
      const sorted = [...mine].sort((a,b) => Number(a.status === "planned") - Number(b.status === "planned"));
      const list = (view === "home" ? sorted.slice(0,5) : sorted).map(taskRow);
      if (view === "home" && mine.length > 5) list.push(button("personal-more", () => navigate("tasks"), label(t("personal.all",{count:mine.length}))));
      sections.push(section(t(view === "home" ? "personal.resume" : "personal.open"),list,t("personal.none")));
      if (view === "tasks") {
        const done = tasks.filter(task => task.owner_account_id === accountId && task.status === "done");
        if (done.length) sections.push(section(t("status.done"), done.map(taskRow)));
      } else {
        const rows = data.map(({project,tasks,failed}) => {
          const count = tasks.filter(task => ["active","planned","blocked"].includes(task.status)).length;
          const last = [...tasks].sort(newest)[0];
          const copy = el("span",{className:"personal-copy"},[label(project.name),label(failed ? t("personal.failed") : last?.title || t("personal.noTasks"),"meta")]);
          if (folders) {
            const line = label("", "folder-line");
            line.id = "folder-line-"+project.id;
            copy.append(line);
          }
          return button("personal-row project-row", () => enter(project), folder(),
            copy,
            label(failed ? "—" : t("personal.count",{count}),"meta"), icon("m9 6 6 6-6 6"));
        });
        sections.push(section(t("personal.projects"),rows,t("personal.add")));
      }
    } else if (view === "agents") {
      if (orca && window.linkerFolders?.tools) {
        const list=el("div",{className:"tool-list"});
        sections.push(section(t("tools.title"),[el("p",{className:"meta",text:t("tools.info")}),list]));
        window.linkerFolders.tools().then(tools=>{
          if (!list.isConnected || !Array.isArray(tools)) return;
          for (const tool of tools) {
            const node=button("",()=>orca.independent({tool:tool.id}),label(tool.name),label(t(tool.installed?"tools.run":"tools.absent"),"meta"));
            node.disabled=!tool.installed;
            list.append(node);
          }
        }).catch(()=>{list.textContent=t("personal.failed");});
      }
      sections.push(section(t("personal.connections"), data.map(({project,connections,failed}) => {
        const active = connections.filter(c => !c.revoked_at && Date.parse(c.expires_at) > Date.now());
        return row(project,project.name,label(t("personal.manage"),"personal-more"),
          () => enter(project,"settings"),failed ? t("personal.failed") : active.map(c=>c.label).join(", ") || t("personal.unlinked"));
      }),t("personal.add")));
    } else {
      const review = view === "review";
      const rows = records.filter(entry => !review || entry.handoff || entry.kind === "handoff" || entry.kind === "proposal").map(entry =>
        row(entry.task.project,entry.handoff?.result || entry.body || entry.task.title,shortDate(entry.updated_at),
          () => enter(entry.task.project,"tasks","handoff-"+entry.id),entry.task.project.name+" · "+entry.task.title));
      if (review) {
        const proposals = data.flatMap(({project,proposals}) => proposals.filter(item=>item.status==="pending").map(item =>
          row(project,item.title || project.name,label(t("proposal.pending"),"meta"),()=>enter(project,"decisions"))));
        if (proposals.length) sections.push(section(t("proposal.pendingList"),proposals));
      }
      sections.push(section(t(review ? "personal.handoffs" : "personal.results"), rows,t("personal.noRecords")));
      if (!review) sections.push(section(t("personal.updated"),tasks.map(taskRow),t("personal.noTasks")));
    }
    if (folders && view==="history") {
      const history = el("section",{className:"personal-section"});
      history.id = "folder-history";
      history.hidden = true;
      sections.unshift(history);
    }
    $("personal-list").replaceChildren(...sections);
    folders?.refresh();
  }
  async function refresh() {
    const token = ++generation;
    layout();
    error("");
    $("personal-list").replaceChildren(el("p",{className:"meta",text:t("project.loading")}));
    const mode = view;
    if (mode==="usage" && usage) {
      $("personal-list").replaceChildren(usage.panel);
      return usage.show();
    }
    if (mode==="queue" && ops) {
      $("personal-list").replaceChildren(ops.panel);
      return ops.show();
    }
    const data = [];
    // Bound concurrent requests for workspaces containing many projects.
    for (let i=0; i<channels().length; i+=4) {
      const chunk = await Promise.all(channels().slice(i,i+4).map(async project => {
        const base = "/api/projects/"+project.id+"/";
        try {
          const result = await request(base+(mode === "agents" ? "connections" : "tasks"));
          const context = ["home","inbox","review"].includes(mode)
            ? await request(base+"context").catch(()=>({failed:true})) : {};
          return {project,failed:context.failed,requests:result.work_requests || [],tasks:result.tasks || [],connections:result.connections || [],proposals:context.proposals || []};
        } catch { return {project,tasks:[],connections:[],proposals:[],failed:true}; }
      }));
      if (token !== generation) return;
      data.push(...chunk);
    }
    if (data.some(p=>p.failed)) error(t("personal.partial"));
    render(data);
  }
  listen($("personal-refresh"), "click", refresh);
  function addProject() {
    $("new-project-error").textContent = "";
    dialog.showModal();
  }
  listen($("personal-add"), "click", addProject);
  listen($("personal-create-shortcut"), "click", addProject);
  listen($("personal-cancel"),"click",()=>dialog.close());
  listen($("personal-new"),"submit",async e=>{
    e.preventDefault();
    const input = $("new-project-name");
    const name = input.value.trim();
    if (!name) return input.focus();
    const submit = $("personal-create");
    submit.disabled = true;
    if (pendingProject?.name !== name) pendingProject = {name,request_key:crypto.randomUUID()};
    try {
      const project = await postJson("/api/team/channels",pendingProject);
      if (events.signal.aborted) return;
      pendingProject = undefined;
      updateChannels([...channels(),project]);
      let failed = false;
      try { await folders?.bind(project.id); } catch { failed = true; }
      input.value="";
      dialog.close();
      layout();
      await enter(project);
      if (failed) error(t("folders.retry"));
    } catch (err) { $("new-project-error").textContent = err.message; }
    finally { submit.disabled=false; }
  });
  listen(form,"submit",async e=>{
    e.preventDefault();
    const input = $("personal-task");
    const title = input.value.trim();
    const id = picker.value;
    if (!title || !id) return input.focus();
    if (pendingTask?.id !== id || pendingTask.title !== title) pendingTask = {id,title,key:crypto.randomUUID()};
    const submit = $("personal-submit");
    submit.disabled=true;
    try {
      await postJson("/api/projects/"+id+"/tasks",{title,resources:[],request_key:pendingTask.key});
      pendingTask=undefined;
      if (events.signal.aborted) return;
      if (input.value.trim() === title) input.value="";
      if (view !== "project") { await refresh(); input.focus(); }
    } catch (err) { error(err.message); }
    finally { submit.disabled=false; }
  });
  return {
    async start(requested) {
      updateChannels((await request("/api/channels")).channels);
      layout();
      const selected=channels().find(p=>String(p.id)===requested);
      if (selected) await enter(selected);
      else await refresh();
    },
    translate() { if (view === "project") layout(); else refresh(); },
    global:()=>view !== "project",
    destroy() {
      ++generation;
      events.abort();
      offTray?.();
      usage?.destroy();
      ops?.destroy();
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
      form.reset();
      $("personal-list").replaceChildren();
    },
  };
}
