import { $, el } from "./dom.js";
import { t } from "./i18n.js";

export function launchComposer({api,channels,current,view,more,refresh}) {
  const dialog=el("dialog",{className:"orca-composer orca-launch"});
  dialog.setAttribute("aria-labelledby","orca-launch-heading");
  document.body.append(dialog);
  const buttons=["personal-refresh","project-refresh"].map(id=>{
    const button=el("button",{className:"orca-start"});
    button.type="button";
    button.onclick=()=>show();
    $(id).before(button);
    return button;
  });
  function layout() {
    buttons[0].hidden=!["home","tasks","agents"].includes(view());
    for (const button of buttons) button.textContent=t("launch.action");
  }
  let generation=0, busy=false;
  dialog.oncancel=e=>{ if (busy) e.preventDefault(); };
  dialog.onclose=()=>{ if (!dialog.open) { generation++; dialog.replaceChildren(); } };
  async function show(review) {
    if (dialog.open) return;
    const token=++generation;
    const heading=el("h3",{text:t("launch.title")});
    heading.id="orca-launch-heading";
    const status=el("p",{className:"meta",text:t("launch.loading")});
    status.setAttribute("role","status");
    const close=el("button",{text:t("reply.cancel")});
    close.onclick=()=>dialog.close();
    const start=el("button",{text:t("launch.start"),className:"send"});
    start.hidden=true;
    const fields=el("div",{className:"orca-fields"});
    const footer=el("div",{className:"orca-footer"},[close,start]);
    dialog.replaceChildren(heading,fields,status,footer);
    dialog.showModal();
    let options;
    try { options=await api.launchOrca(); } catch {}
    if (!dialog.open || generation!==token) return;
    if (!options?.ticket) {
      status.textContent=t("launch."+(typeof options?.error==="string"?options.error:"offline"));
      return;
    }
    const project=el("select"), agent=el("select"), brief=el("textarea");
    const names=new Map(channels().map(p=>[p.id,p.name]));
    for (const p of options.projects) {
      const name=names.get(p.id);
      project.add(new Option(name===p.folder ? name : name+" · "+p.folder,p.id));
    }
    const quick=["home","tasks"].includes(view()) ? $("personal-task") : null;
    const original=quick?.value || "";
    const desired=review?.project ?? (view()==="project"?current():Number($("personal-project").value));
    if (options.projects.some(p=>p.id===desired)) project.value=String(desired);
    else if (view()==="project" || original || options.projects.length>1) {
      project.prepend(new Option(t("launch.choose"),""));
      project.value="";
    }
    for (const a of options.agents) agent.add(new Option(a.name,a.id));
    const preferred=options.agents.find(a=>a.preferred) || options.agents.find(a=>a.id==="codex");
    if (preferred) agent.value=preferred.id;
    else { agent.prepend(new Option(t("launch.chooseAgent"),"")); agent.value=""; }
    if (review && !review.tool) {
      heading.textContent=t(review.resume?"launch.title":"review.independent");
      if (!agent.querySelector('option[value=""]')) agent.prepend(new Option(t("launch.chooseAgent"),""));
      agent.value="";
    }
    if (review?.tool) agent.value=review.tool;
    brief.value=review?.brief || original;
    brief.maxLength=4000;
    brief.placeholder=t("launch.placeholder");
    const field=(name,control)=>el("label",{},[el("span",{text:t("launch."+name)}),control]);
    fields.append(el("div",{className:"orca-selectors"},[field("project",project),field("agent",agent)]),field("brief",brief));
    const update=()=>{
      status.textContent=t(agent.value.startsWith("cli:")?"tools.hint":"launch.hint");
      start.disabled=busy || !project.value || !agent.value || !brief.value.trim();};
    project.onchange=agent.onchange=brief.oninput=update;
    status.textContent=t("launch.hint");
    start.hidden=false;
    update();
    (project.value?brief:project).focus();
    start.onclick=async()=>{
      if (busy || start.disabled || start.hidden) return;
      busy=close.disabled=start.disabled=project.disabled=agent.disabled=brief.disabled=true;
      status.textContent=t("launch.starting");
      let result;
      try {
        result=await api.launchOrca({ticket:options.ticket,project:Number(project.value),agent:agent.value,brief:brief.value});
      } catch {}
      busy=close.disabled=false;
      if (token!==generation) return;
      if (result?.error==="cancelled") {
        brief.disabled=project.disabled=agent.disabled=false;
        update();
        status.textContent=t("launch.cancelled");
        close.focus();
        return;
      }
      if (!result?.ok) {
        status.textContent=t("launch."+(typeof result?.error==="string"?result.error:"uncertain"));
        brief.disabled=false;
        brief.readOnly=true;
        start.hidden=true;
        close.focus();
        return;
      }
      if (original && quick.value===original && brief.value===original) quick.value="";
      fields.replaceChildren();
      heading.textContent=t(result.direct?"tools.accepted":"launch.accepted");
      status.textContent=project.selectedOptions[0].text+" · "+agent.selectedOptions[0].text;
      start.textContent=t("launch.view");
      start.disabled=false;
      start.onclick=()=>{dialog.close();more();};
      start.focus();
      refresh();
    };
  }
  return {layout,show,destroy(){
    generation++;
    dialog.remove();
    for(const button of buttons) button.remove();
  }};
}
