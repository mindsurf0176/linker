import { el } from "./dom.js";
import { t, getLang } from "./i18n.js";
import { templatePicker } from "./templates.js";
import { remoteButton } from "./remote.js";

const tr=(ko,en)=>getLang()==="ko"?ko:en;
const messages={
  approval:["승인 대기","Approval needed"],running:["대기열을 일시정지한 뒤 추가하세요.","Pause the queue before adding tasks."],
  invalid:["프로젝트, 에이전트, 작업 내용과 상대 경로를 확인하세요.","Check the project, agent, instructions and relative paths."],
  full:["최대 60개입니다. 완료된 작업을 정리하세요.","Clear finished tasks to stay within 60 jobs."],
  overlap:["같은 단계의 수정 범위가 겹칩니다. 서로 다른 경로를 지정하거나 단계로 나누세요.","Overlapping edits. Specify separate paths or use separate stages."],
  changed:["프로젝트 연결이나 에이전트를 다시 확인하세요.","Check the project folder and agent."],
  offline:["Orca에서 세션을 확인할 수 없습니다.","Session not available in Orca."],
  uncertain:["실행 여부를 Orca에서 먼저 확인하세요.","Check Orca before attempting another run."],
  review:["결과 확인","Needs review"],
  storage:["대기열을 저장하지 못했습니다.","Could not save the queue."],
  handoff:["인계 대상과 바로 앞 단계는 같은 프로젝트여야 합니다. 인계에 필요한 단계를 삭제하거나 건너뛸 수 없습니다.","Handoffs require a preceding stage in the same project. Keep the source stage."],
  paused:["일시정지","Paused"],
  pending:["대기","Queued"],launching:["시작 중","Starting"],working:["작업 중","Working"],
  blocked:["진행 막힘","Blocked"],waiting:["응답 필요","Needs input"],failed:["중단","Stopped"],
  done:["완료","Done"],skipped:["건너뜀","Skipped"]
};
const label=key=>messages[key]?tr(...messages[key]):t("personal.failed");
function btn(text,onclick,className) {
  const b=el("button",{className,text});
  b.type="button";
  b.onclick=onclick;
  return b;
}
function note(text) {return el("p",{className:"meta",text});}
function field(name,input) {return el("label",{},[el("span",{text:name}),input]);}

export function operations({api,channels,view}) {
  const panel=el("div",{className:"ops"});
  const toolbar=el("div",{className:"ops-actions"});
  const feedback=note("");
  feedback.setAttribute("role","status");
  const list=el("div");
  panel.append(toolbar,feedback,list);
  const dialog=el("dialog",{className:"orca-composer queue-editor"});
  dialog.setAttribute("aria-labelledby","queue-heading");
  document.body.append(dialog);
  const templates=templatePicker({api,channels,run,label});
  let revision=0, previous, busy=false, modalVersion=0, disposed=false;
  dialog.onclose=()=>{if (!dialog.open) {modalVersion++;dialog.replaceChildren();}};
  async function edit() {
    if (dialog.open) return;
    const token=++modalVersion;
    const heading=el("h3",{text:tr("새 단계","New stage")});
    heading.id="queue-heading";
    const status=note(t("launch.loading"));
    status.setAttribute("role","status");
    const cancel=btn(t("reply.cancel"),()=>dialog.close());
    dialog.replaceChildren(heading,status,cancel);
    dialog.showModal();
    let options;
    try {options=await api.queue({action:"options"});} catch {}
    if (!dialog.open || token!==modalVersion) return;
    if (!options?.agents?.length) {
      status.textContent=t("launch."+(typeof options?.error==="string"?options.error:"offline"));
      return;
    }
    const rows=el("div",{className:"queue-rows"});
    const fields=[];
    const trust=note(tr("직접 연결한 CLI는 이 Mac의 로그인과 프로젝트 설정을 사용합니다. 시작 전에 실행을 확인합니다.",
      "Direct CLIs use your Mac sign-in and project settings. Confirm before starting."));
    trust.hidden=true;
    const names=new Map(channels().map(p=>[p.id,p.name]));
    const add=btn(tr("＋ 병렬 작업","＋ Parallel task"),()=>append());
    const submit=btn(tr("대기열에 추가","Add to queue"),async()=>{
      const jobs=fields.map(({project,agent,brief,paths,handoff})=>({
        project:Number(project.value),agent:agent.value,brief:brief.value,
        paths:paths.value.split(",").map(p=>p.trim()).filter(Boolean),handoff:handoff.checked
      }));
      submit.disabled=true;
      const result=await run("add",{jobs});
      submit.disabled=false;
      if (token!==modalVersion) return;
      if (result?.jobs && !result.error) dialog.close();
      else status.textContent=label(result?.error);
    },"send");
    function update() {
      trust.hidden=!fields.some(f=>f.agent.value.startsWith("cli:"));
      add.disabled=fields.length>=4;
      submit.disabled=fields.some(f=>!f.project.value || !f.agent.value || !f.brief.value.trim());
      fields.forEach(({remove})=>{remove.hidden=fields.length===1;});
    }
    function append() {
      const project=el("select"),agent=el("select"),brief=el("textarea"),paths=el("input"),handoff=el("input");
      for (const p of options.projects) project.add(new Option(names.get(p.id) || p.folder,p.id));
      if (fields.length) project.value=fields[0].project.value;
      agent.add(new Option(t("launch.chooseAgent"),""));
      for (const a of options.agents) agent.add(new Option(a.name,a.id));
      brief.maxLength=2400;
      brief.rows=3;
      paths.placeholder=tr("예: src/ui, test/ui.js","e.g. src/ui, test/ui.js");
      paths.maxLength=600;
      handoff.type="checkbox";
      const box=el("div",{className:"orca-fields queue-row"});
      const remove=btn(tr("삭제","Remove"),()=>{
        fields.splice(fields.findIndex(f=>f.remove===remove),1);
        box.remove();
        update();
      });
      fields.push({project,agent,brief,paths,handoff,remove});
      box.append(el("div",{className:"orca-selectors"},[field(t("launch.project"),project),field(t("launch.agent"),agent)]),
        field(t("launch.brief"),brief),field(tr("수정 경로 · 비우면 프로젝트 전체","Edit paths · blank for entire project"),paths),
        el("div",{className:"ops-actions"},[el("label",{className:"queue-share"},[handoff,
          el("span",{text:tr("직전 단계 결과 일부를 이 에이전트에게 전달","Share previous stage excerpts with this agent")})]),remove]));
      box.oninput=update;
      rows.append(box);
      update();
      agent.focus();
    }
    status.textContent="";
    dialog.replaceChildren(heading,note(tr("같은 단계의 작업은 동시에 실행됩니다. 수정 경로는 지시문에 포함되며 실제 파일 접근을 제한하지 않습니다.",
      "Tasks in this stage run together. Edit paths are instructions, not access controls.")),rows,trust,status,
      el("div",{className:"orca-footer"},[add,cancel,submit]));
    append();
  }
  function render(data) {
    const {running,jobs}=data;
    const names=new Map(channels().map(p=>[p.id,p.name]));
    const key=JSON.stringify([getLang(),running,jobs,[...names]]);
    if (previous===key) return;
    previous=key;
    const finished=jobs.filter(j=>["done","skipped"].includes(j.state)).length;
    const toggle=btn(running?tr("일시정지","Pause"):tr("시작","Start"),()=>run(running?"pause":"start"),running?"":"send");
    toggle.disabled=!running && finished===jobs.length;
    const add=btn(tr("＋ 단계 추가","＋ Add stage"),edit);
    const library=btn(tr("템플릿","Templates"),templates.show);
    add.disabled=library.disabled=running;
    toolbar.replaceChildren(add,library,toggle);
    if (finished) toolbar.append(btn(tr("완료 정리","Clear finished"),()=>run("clear")));
    if (api.remote) toolbar.append(remoteButton());
    const nodes=[note(tr("단계별로 실행하며 성공 표시가 없거나 답변이 필요하면 멈춥니다. 일시정지해도 실행 중인 Orca 작업은 계속됩니다.",
      "Stages run in order. Missing success or a required reply pauses the queue. Pausing leaves running Orca sessions active."))];
    if (!jobs.length) nodes.push(el("p",{className:"personal-empty",text:tr("첫 단계를 추가한 뒤 시작을 눌러 주세요.","Add your first stage, then press Start.")}));
    let n=0;
    for (const group of new Set(jobs.map(j=>j.group))) {
      const batch=jobs.filter(j=>j.group===group);
      n++;
      const stage=el("section",{className:"personal-section"},[el("h3",{text:tr(n+"단계","Stage "+n)+
        (batch.length>1?tr(" · "+batch.length+"개 병렬"," · "+batch.length+" in parallel"):"")})]);
      for (const j of batch) {
        const meta=[names.get(j.project) || "#"+j.project,j.agent,...j.paths,j.handoff && tr("인계 포함","Handoff"),j.approval && tr("시작 전 승인","Approval required"),j.error && label(j.error)].filter(Boolean).join(" · ");
        const row=el("div",{className:"queue-item"},[
          el("span",{className:"orca-state",text:label(j.state)}),
          el("div",{className:"queue-copy"},[el("strong",{text:j.brief}),note(meta)])]);
        row.dataset.state=j.state;
        if (j.jump) row.append(btn(j.agent.startsWith("cli:")?tr("결과 보기","View result"):tr("Orca 열기","Open Orca"),async()=>{
          try { if ((await api.openOrca(j.jump))?.ok) return; } catch {}
          feedback.textContent=t("orca.failed");
        }));
        if (j.state==="approval") row.append(btn(tr("승인","Approve"),()=>{
          if (confirm(tr("이 단계를 승인할까요? 시작을 누르면 실행됩니다.","Approve this step? Press Start afterward to run it."))) run("approve",{id:j.id});
        },"send"));
        if (["pending","approval"].includes(j.state)) row.append(btn(tr("삭제","Remove"),()=>run("remove",{id:j.id})));
        if (j.state==="review") row.append(btn(tr("완료 확인","Confirm done"),()=>run("confirm",{id:j.id})));
        if (["failed","review"].includes(j.state) || j.error==="offline") row.append(btn(tr("건너뛰기","Skip"),()=>{
          if (confirm(tr("Orca 세션은 중단되지 않습니다. 이 작업을 건너뛸까요?","Skip this job? An existing Orca session will keep running."))) run("skip",{id:j.id});
        }));
        stage.append(row);
      }
      nodes.push(stage);
    }
    list.replaceChildren(...nodes);
  }
  async function run(action,params={}) {
    if (disposed || (busy && action!=="pause")) return;
    const token=++revision;
    if (action!=="list") {
      busy=true;
      feedback.textContent="";
      if (action==="start") {
        feedback.textContent=t("launch.starting");
        toolbar.replaceChildren(btn(tr("일시정지","Pause"),()=>run("pause")));
      }
    }
    let data;
    try {data=await api.queue({action,...params});} catch {}
    if (token!==revision || disposed) return;
    busy=false;
    if (action!=="list") {previous=undefined;feedback.textContent="";}
    if (data?.jobs) render(data);
    if (!data?.jobs || data.error) feedback.textContent=label(data?.error);
    return data;
  }
  const timer=setInterval(()=>{if (view()==="queue" && !document.hidden && !busy) run("list");},3000);
  return {panel,show:()=>run("list"),destroy(){disposed=true;clearInterval(timer);templates.destroy();dialog.remove();}};
}
