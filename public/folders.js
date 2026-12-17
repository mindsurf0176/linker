import { $, el } from "./dom.js";
import { t } from "./i18n.js";
import { resumePanel, resumeShortcut } from "./resume.js";

const text = (tag, text, className) => el(tag, {text, className});
function gitLabel(git) {
  if (git.state !== "ready") return t("folders.git." + git.state);
  return [git.repo, git.branch || "HEAD", git.sha, t("folders.changes", {count:git.count})].filter(Boolean).join(" · ");
}

function activity(summary) {
  if (summary.unavailable) return [text("p",t("folders.missing"),"folder-warning")];
  const {git,log} = summary;
  const gitInfo = el("div",{className:"folder-git"},[text("strong",gitLabel(git))]);
  if (git.subject) gitInfo.append(text("span",git.subject,"meta"));
  if (git.paths?.length) {
    gitInfo.append(el("details",{},[
      text("summary",t("folders.paths",{count:git.paths.length})),
      text("pre",git.paths.join("\n")),
    ]));
  }
  const logInfo = el("div",{className:"folder-log"},[text("strong","WORKLOG.md")]);
  if (log.state !== "ready") logInfo.append(text("p",t("folders.log."+log.state),"meta"));
  else for (const entry of log.items) {
    logInfo.append(el("details",{},[text("summary",entry.title),text("p",entry.body)]));
  }
  return [gitInfo, logInfo];
}

// Folder data stays in the personal renderer. Do not put it in task payloads or drafts.
export function folderPanel({listen, changed, onFolders, channels, current, view, enter, error, request, orca}) {
  const api = window.linkerFolders;
  if (!api) return;
  let selection, version = 0, signature, disposed = false, busy = false;
  const panel = $("folder-panel");
  let resume;
  const preview=el("dialog",{className:"orca-composer"});
  preview.setAttribute("aria-labelledby","resume-heading");
  document.body.append(preview);
  preview.onclose=()=>preview.replaceChildren();
  function show(project,summary) {
    if (preview.open) return;
    const card=resumePanel({id:project.id,summary,request,orca,api});
    const name=text("h3",project.name);
    name.id="resume-heading";
    const close=text("button",t("reply.cancel"));
    close.onclick=()=>preview.close();
    const git=gitLabel(summary.git);
    preview.replaceChildren(name,text("p",git,"meta"),card.node,el("div",{className:"orca-footer"},[close]));
    if (summary.log.items?.length) card.node.before(text("p",summary.log.items[0].title,"meta"));
    preview.showModal();
    card.refresh();
  }
  const dialog = $("personal-dialog");
  const name = $("new-project-name");
  $("folder-pick").hidden = false;
  function reset() {
    selection = undefined;
    $("folder-choice").textContent = "";
  }
  async function pick(project) {
    if (busy) return;
    busy = true;
    const creating = project === undefined;
    const message = creating ? $("new-project-error") : $("personal-error");
    message.textContent = "";
    try {
      const picked = await api.pick();
      if (!picked || disposed) return;
      if (picked.error) throw new Error();
      if (picked.existing) {
        const existing = channels().find(p=>p.id===picked.existing);
        if (!existing) throw new Error();
        if (creating) dialog.close();
        await enter(existing);
        return;
      }
      if (creating) {
        if (!name.value.trim() || name.value === selection?.name) name.value = picked.name.slice(0,40);
        selection = picked;
        $("folder-choice").textContent = picked.name;
        name.focus();
        name.select();
      } else {
        if (project !== current() || view() !== "project") return;
        if (!(await api.bind(project,picked.ticket))?.ok) throw new Error();
        changed();
        await refresh();
      }
    } catch { message.textContent = t("folders.failed"); }
    finally { busy=false; }
  }
  function paint(summary) {
    const key = JSON.stringify([document.documentElement.lang,current(),summary]);
    if (key === signature) return resume?.refresh();
    signature = key;
    resume = undefined;
    panel.hidden = false;
    const change = text("button",t(summary ? "folders.change" : "folders.connect"));
    change.type = "button";
    change.addEventListener("click",()=>pick(current()));
    const head = el("div",{className:"folder-heading"},[text("strong",summary?.name || t("folders.local")),change]);
    panel.replaceChildren(head);
    if (!summary) return;
    const unlink = text("button",t("folders.unlink"));
    unlink.type = "button";
    unlink.addEventListener("click",async()=>{
      if (!window.confirm(t("folders.confirm"))) return;
      try {
        if (!(await api.unlink(current())).ok) throw new Error();
        changed();
        await refresh();
      } catch { error(t("folders.failed")); }
    });
    head.append(unlink);
    const content = el("div",{className:"folder-content"},activity(summary));
    if (!summary.unavailable) {
      resume=resumePanel({id:current(),summary,request,orca,api});
      panel.append(resume.node);
      resume.refresh();
    }
    panel.append(content);
  }
  async function refresh() {
    const run = ++version;
    const mode = view();
    const id = current();
    const isCurrent = () => !disposed && run===version && mode===view() && id===current();
    if (mode==="project") {
      try {
        const summary = await api.read(id);
        if (!isCurrent()) return;
        if (summary?.error) throw new Error();
        paint(summary);
      } catch { if (isCurrent()) error(t("folders.failed")); }
      return;
    }
    signature = undefined;
    panel.hidden = true;
    if (mode !== "home" && mode !== "history" && mode !== "inbox") return;
    const history = $("folder-history");
    const items = [];
    const projects = channels();
    for (let i=0; i<projects.length; i+=2) {
      const results = await Promise.all(projects.slice(i,i+2).map(async project => {
        const data = await api.read(project.id).catch(()=>({error:true}));
        return {project,data};
      }));
      if (!isCurrent()) return;
      for (const {project,data} of results) {
        if (mode==="home") {
          const line = $("folder-line-"+project.id);
          if (line) {
            line.textContent = !data || data.error ? "" : data.unavailable ? t("folders.missing") :
              [gitLabel(data.git),data.log.items?.[0]?.title].filter(Boolean).join("  ·  ");
            const available=data && !data.error && !data.unavailable;
            resumeShortcut(line,project,available ? ()=>show(project,data) : null);
          }
        }
        if (!data) continue;
        items.push({project,data});
        if (data.error) { error(t("folders.failed")); continue; }
      }
    }
    if (isCurrent()) onFolders(items);
    if (mode==="history" && history && isCurrent()) {
      const key = JSON.stringify(items);
      if (history.dataset.key === key) return;
      history.dataset.key = key;
      history.hidden = items.length===0;
      history.replaceChildren(text("h3",t("folders.activity")));
      for (const {project,data} of items) {
        const link = text("button",project.name,"personal-more");
        link.type = "button";
        link.addEventListener("click",()=>enter(project));
        history.append(el("div",{className:"folder-history-item"},[link,...activity(data)]));
      }
    }
  }
  listen($("folder-pick").querySelector("button"),"click",()=>pick());
  listen($("folder-import"),"click",()=>{
    $("new-project-error").textContent="";
    dialog.showModal();
    pick();
  });
  listen(dialog,"close",reset);
  listen($("project-refresh"),"click",refresh);
  listen(window,"focus",()=>{ if (!busy) refresh(); });
  const timer = setInterval(()=>{ if (!document.hidden && !busy) refresh(); },60000);
  return {
    refresh,
    layout() {
      $("folder-import").hidden = view()!=="home";
      if (view()==="project") {
        if (panel.dataset.project !== String(current())) {
          panel.hidden = true;
          panel.dataset.project = current();
        }
        refresh();
      }
    },
    async bind(id) {
      if (selection && !(await api.bind(id,selection.ticket))?.ok) throw new Error(t("folders.failed"));
    },
    destroy() {
      disposed=true;
      preview.close();
      preview.remove();
      clearInterval(timer);
      panel.hidden = $("folder-pick").hidden = $("folder-import").hidden = true;
      panel.replaceChildren();
    },
  };
}
