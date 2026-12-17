import { reviewDialog } from "./review.js";
import { el, shortDate } from "./dom.js";
import { t } from "./i18n.js";

const groups = ["waiting","blocked","review","done","git","read"];

export function inboxItems(projects, agents, folders, accountId) {
  const items = [];
  const byId = new Map(projects.map(({project})=>[project.id,project]));
  for (const a of agents) {
    const project = byId.get(a.project);
    if (!project || !["waiting","blocked","done"].includes(a.state)) continue;
    items.push({group:a.state==="done" && a.read ? "read" : a.state, project,
      title:a.title || a.agent || "Orca", detail:[a.agent,a.error && t("tools.failure")].filter(Boolean).join(" · "), date:a.updatedAt, agent:a});
  }
  for (const {project,tasks,requests=[],proposals} of projects) {
    const linked = new Set(tasks.filter(task=>task.status!=="cancelled").map(task=>task.source_handoff_id));
    for (const task of tasks) {
      if (task.status==="blocked") items.push({group:"blocked",project,title:task.title,
        detail:task.blocked_reason,date:task.updated_at,target:"project-task-"+task.id});
      for (const entry of task.entries) {
        if (entry.handoff?.next_account_id===accountId && !linked.has(entry.id)) {
          items.push({group:"review",project,title:entry.handoff.result || task.title,
            kind:"handoff.incoming",date:entry.updated_at,target:"handoff-"+entry.id});
        }
      }
    }
    for (const r of requests) {
      if (r.recipient_account_id===accountId && r.status==="pending") {
        items.push({group:"review",project,title:r.title,kind:r.review_task_id?"request.review":"request.work",
          date:r.updated_at,target:"work-request-"+r.id});
      }
    }
    for (const p of proposals) {
      if (p.status==="pending") items.push({group:"review",project,title:p.title || project.name,
        kind:"proposal.pending",date:p.updated_at,tab:"decisions",target:"project-proposal-"+p.id});
    }
  }
  for (const {project,data} of folders) {
    const git=data.git;
    if (byId.has(project.id) && git?.state==="ready" && git.count>0) {
      items.push({group:"git",project,title:project.name,detail:git.branch || git.sha,count:git.count,tab:"overview"});
    }
  }
  return items.sort((a,b)=>groups.indexOf(a.group)-groups.indexOf(b.group) ||
    (b.date || "").localeCompare(a.date || ""));
}

export function createInbox({accountId,enter,view,error,orca,channels}) {
  const panel=el("div",{className:"inbox"});
  const badge=el("span",{className:"inbox-badge"});
  badge.hidden=true;
  const filter=el("select"), project=el("select");
  const feedback=el("p",{className:"orca-message"});
  feedback.setAttribute("role","status");
  const list=el("div");
  panel.append(el("div",{className:"inbox-tools"},[filter,project]),feedback,list);
  let projects=[], folders=[], status={agents:[]}, previous;
  const pending=new Set();
  const review=reviewDialog(orca);
  filter.onchange=project.onchange=()=>paint(true);

  function row(item) {
    const a=item.agent;
    const title=el("span",{text:item.title});
    title.title=item.title;
    const detail=[!item.count && item.project.name,item.kind && t(item.kind),item.detail,
      item.date && shortDate(item.date).textContent].filter(Boolean).join(" · ");
    const main=el(a && !a.jump && !a.receipt?"div":"button",{className:"personal-row orca-row"},[
      el("span",{className:"personal-copy"},[title,el("span",{className:"meta",text:detail})]),
      el("span",{className:"meta",text:item.count?t("folders.changes",{count:item.count}):a?(a.receipt?t("review.view"):a.jump?"↗":""):"›"})
    ]);
    if (a?.jump) {
      main.setAttribute("aria-label",t("orca.open",{title:item.title})+" · "+detail);
      main.onclick=()=>orca().jumpTo(main,a.jump,feedback);
    } else if (!a) main.onclick=()=>enter(item.project,item.tab || "tasks",item.target);
    const wrap=el("div",{className:"orca-actions"},[main]);
    if (a?.state==="done" && a.receipt) {
      const mark=el("button",{className:"orca-reply",text:t(a.read?"inbox.restore":"inbox.mark")});
      mark.disabled=pending.has(a.receipt);
      mark.onclick=async()=>{
        if (pending.has(a.receipt)) return;
        pending.add(a.receipt);
        mark.disabled=true;
        try {
          const result=await window.linkerFolders.markTurn(a.receipt,!a.read);
          if (!result?.ok) throw new Error();
          for (const current of status.agents) if (current.receipt===a.receipt) current.read=!a.read;
          feedback.textContent="";
          return true;
        } catch { error(t("inbox.failed")); }
        finally { pending.delete(a.receipt); paint(true); }
      };
      main.onclick=()=>review.show(item,mark.onclick);
      main.setAttribute("aria-label",t("review.view")+" · "+item.title+" · "+detail);
      wrap.append(mark);
    } else if (item.group==="git") {
      const inspect=el("button",{className:"orca-reply",text:t("review.view")});
      inspect.onclick=()=>review.show(item);
      wrap.append(inspect);
    } else if (a?.jump && a.canReply) wrap.append(orca().reply(a.jump,item.title));
    return wrap;
  }

  function paint(force=false) {
    const items=inboxItems(projects,status.agents,folders,accountId);
    const count=items.filter(i=>i.group!=="read").length;
    badge.hidden=!count;
    badge.textContent=String(count);
    if (view()!=="inbox") return;
    const warnings=[];
    if (status.offline) warnings.push(t("orca."+status.offline));
    if (status.truncated) warnings.push(t("orca.partial"));
    if (folders.some(f=>f.data.unavailable)) warnings.push(t("folders.missing"));
    const key=JSON.stringify([document.documentElement.lang,items,warnings,projects.map(p=>p.project)]);
    if (!force && key===previous) return;
    previous=key;
    const selected=project.value;
    project.setAttribute("aria-label",t("personal.projects"));
    project.replaceChildren(new Option(t("inbox.projects"),""),...projects.map(p=>new Option(p.project.name,p.project.id)));
    if (projects.some(p=>String(p.project.id)===selected)) project.value=selected;
    const scoped=items.filter(i=>!project.value || String(i.project.id)===project.value);
    const mode=filter.value || "all";
    filter.setAttribute("aria-label",t("inbox.type"));
    filter.replaceChildren(...["all",...groups].map(g=>{
      const n=scoped.filter(i=>g==="all"?i.group!=="read":i.group===g).length;
      return new Option(t("inbox."+g)+"  ("+n+")",g);
    }));
    filter.value=mode;
    const sections=[];
    for (const group of groups) {
      if (mode==="all"?group==="read":mode!==group) continue;
      const part=scoped.filter(i=>i.group===group);
      if (!part.length) continue;
      const heading=el("h3",{text:t("inbox."+group)},[el("span",{text:String(part.length)})]);
      const section=el("section",{className:"personal-section"},[heading,...part.map(row)]);
      section.dataset.state=group;
      sections.push(section);
    }
    if (!sections.length) sections.push(el("p",{className:"personal-empty",text:t("inbox.empty")}));
    list.replaceChildren(...warnings.map(text=>el("p",{className:"meta",text})),...sections);
  }
  async function showDirect(id) {
    const response=await window.linkerFolders.agents().catch(()=>null);
    const a=response?.agents?.find(agent=>agent.direct===id && agent.receipt);
    const project=channels().find(p=>p.id===a?.project);
    if (!project || !a) return error(t("review.changed"));
    review.show({title:a.title,agent:a,project},async()=>{
      const result=await window.linkerFolders.markTurn(a.receipt,!a.read).catch(()=>null);
      if (result?.ok) {
        for (const item of status.agents) if (item.receipt===id) item.read=!a.read;
        paint(true);
      }
      return result?.ok;
    });
  }
  return {badge,panel,showDirect,destroy:review.destroy,projects(data){projects=data;paint();},
    status(data){status=data;paint();},folders(data){folders=data;paint();}};
}
