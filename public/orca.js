import { launchComposer } from "./orca-launch.js";
import { replyComposer } from "./orca-reply.js";
import { $, el, shortDate } from "./dom.js";
import { t } from "./i18n.js";

export function orcaPanel({listen,showDirect,channels,current,view,more,onStatus}) {
  const api = window.linkerFolders;
  if (!api?.agents) return;
  const launcher=launchComposer({api,channels,current,view,more,refresh});
  const active = new Map();
  const composer = replyComposer(api,channels,jump=>active.get(jump)?.());
  const panel = el("section",{className:"personal-section"});
  panel.id = "orca-panel";
  panel.hidden = true;
  const heading = el("h3");
  const clock = el("span",{className:"meta"});
  const list = el("div");
  const link = el("button",{className:"personal-more"});
  link.type = "button";
  listen(link,"click",more);
  const message = el("p",{className:"orca-message"});
  message.setAttribute("role","status");
  panel.append(el("div",{className:"folder-heading"},[heading,clock,link]),message,list);
  let revision = 0, previous;

  let opening = false;
  async function jumpTo(row,jump,feedback=message) {
    if (opening) return;
    opening = true;
    row.setAttribute("aria-busy","true");
    feedback.textContent = t("orca.opening");
    let opened = false;
    try { opened = (await api.openOrca(jump))?.ok; } catch {}
    opening = false;
    row.removeAttribute("aria-busy");
    if (feedback.textContent) feedback.textContent = opened ? "" : t("orca.failed");
  }

  function render(data) {
    onStatus(data);
    if (view()==="inbox") return;
    const project = view()==="project";
    const full = view()==="agents";
    const projects = new Map(channels().map(p=>[p.id,p.name]));
    const agents = data.agents.filter(a=>projects.has(a.project) && (!project || a.project===current()));
    const shown = full ? agents : agents.filter(a=>a.state!=="done").slice(0,3);
    panel.hidden = !full && !shown.length;
    if (panel.hidden) return;
    const anchor = $(project ? "folder-panel" : "personal-list");
    if (panel.nextElementSibling!==anchor) anchor.before(panel);
    const time = data.checkedAt ? new Date(data.checkedAt).toTimeString().slice(0,8) : "";
    clock.textContent = time ? t("orca.checked",{time}) : "";
    const key = JSON.stringify([view(),document.documentElement.lang,agents,data.offline,data.truncated,data.projects,[...projects]]);
    if (previous===key) return;
    previous = key;
    heading.textContent = t("orca.title");
    link.hidden = full;
    link.textContent = t("orca.all");
    const rows = shown.map(a=>{
      const title = el("span",{text:a.title || a.agent || "Orca"});
      title.title = title.textContent;
      const detail = [!project && projects.get(a.project),a.title && a.agent,a.updatedAt && shortDate(a.updatedAt).textContent].filter(Boolean).join(" · ");
      const row = el(a.jump || a.direct && a.receipt ? "button" : "div",{className:"personal-row orca-row"},[
        el("span",{className:"personal-copy"},[title,el("span",{className:"meta",text:detail})]),
        el("span",{className:"orca-state",text:t(a.error?"tools.failure":"orca."+a.state)})
      ]);
      if (a.jump) {
        row.type = "button";
        row.title = t("orca.open",{title:title.textContent});
        row.setAttribute("aria-label",row.title+" · "+detail+" · "+t("orca."+a.state));
        const arrow = el("span",{className:"orca-arrow",text:"↗"});
        arrow.setAttribute("aria-hidden","true");
        row.append(arrow);
        row.addEventListener("click",()=>jumpTo(row,a.jump));
      }
      row.dataset.state = a.error?"blocked":a.state;
      if (a.direct && a.receipt) row.onclick=()=>showDirect(a.direct);
      if (a.direct && !a.receipt) {
        const stop=el("button",{className:"tool-stop",text:t("tools.stop")});
        stop.onclick=async()=>{
          if (!confirm(t("tools.stopAsk"))) return;
          stop.disabled=true;
          const result=await api.cancelTool(a.direct).catch(()=>null);
          if (!result?.ok) stop.disabled=false;
          await refresh();
        };
        return el("div",{className:"orca-actions"},[row,stop]);
      }
      if (a.canReply && a.jump) return el("div",{className:"orca-actions"},[
        row,composer.button(a.jump,title.textContent)
      ]);
      return row;
    });
    if (!rows.length) {
      const reason = data.offline || (data.projects.length ? "empty" : "connect");
      rows.push(el("p",{className:"personal-empty",text:t("orca."+reason)}));
    }
    if (data.truncated) rows.push(el("p",{className:"meta",text:t("orca.partial")}));
    list.replaceChildren(...rows);
  }

  async function refresh(clear=false) {
    const token = ++revision;
    if (clear) { panel.hidden = true; message.textContent = ""; }
    if (document.hidden || !["home","inbox","agents","project"].includes(view())) return;
    if (view()==="project" && $("project-panel").dataset.activeView!=="overview") return;
    let data;
    try { data = await api.agents(); } catch {}
    if (token===revision) render(data && !data.error ? data : {agents:[],projects:[],offline:"offline"});
  }
  const tick = ()=>refresh();
  listen(window,"focus",tick);
  listen(document,"visibilitychange",tick);
  listen($("project-refresh"),"click",tick);
  const observer = new MutationObserver(()=>{ if (view()==="project") tick(); });
  observer.observe($("project-panel"),{attributes:true,attributeFilter:["data-active-view"]});
  const notices = el("div",{className:"orca-notices"});
  notices.setAttribute("aria-live","polite");
  document.body.append(notices);
  function showAlert({title,body,jump,canReply}) {
    active.get(jump)?.();
    const button = el("button",{},[el("strong",{text:title}),el("span",{text:body})]);
    const close = el("button",{text:"×"});
    close.setAttribute("aria-label",t("orca.dismiss"));
    const notice = el("div",{},[button,close]);
    function dismiss() {
      clearTimeout(timeout);
      active.delete(jump);
      notice.remove();
    }
    const timeout = setTimeout(dismiss,15000);
    active.set(jump,dismiss);
    if (canReply) close.before(composer.button(jump,body,dismiss));
    close.onclick = dismiss;
    async function open() {
      button.disabled = true;
      try { if ((await api.openOrca(jump))?.ok) return dismiss(); } catch {}
      button.textContent = t("orca.failed");
    }
    button.onclick = open;
    notices.prepend(notice);
    return open;
  }
  const unsubscribe = api.watchOrca(tick,showAlert,data=>showAlert(data)());
  return {jumpTo,revise:composer.compose,independent:launcher.show,reply:composer.button,refresh:()=>{launcher.layout();return refresh(true);},destroy(){
    launcher.destroy();
    ++revision;
    unsubscribe();
    composer.destroy();
    for (const dismiss of active.values()) dismiss();
    notices.remove();
    observer.disconnect();
    panel.remove();
  }};
}
