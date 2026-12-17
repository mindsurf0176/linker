import { el } from "./dom.js";
import { t, getLang } from "./i18n.js";

const tr=(ko,en)=>getLang()==="ko"?ko:en;
const note=text=>el("p",{className:"meta",text});
const field=(text,control)=>el("label",{},[el("span",{text}),control]);
function button(text,onclick,className) {
  const node=el("button",{text,className});
  node.type="button";
  node.onclick=onclick;
  return node;
}
const blank=()=>({brief:"",approval:false});

export function templatePicker({api,channels,run,label}) {
  const dialog=el("dialog",{className:"orca-composer template-picker"});
  dialog.setAttribute("aria-labelledby","template-heading");
  document.body.append(dialog);
  let session=0;
  dialog.onclose=()=>{if (!dialog.open) { session++;dialog.replaceChildren(); }};
  async function show() {
    if (dialog.open) return;
    const token=++session;
    const active=()=>dialog.open && token===session;
    const heading=el("h3",{text:tr("작업 템플릿","Task templates")});
    heading.id="template-heading";
    const status=note(t("project.loading"));
    status.setAttribute("role","status");
    const close=button(t("reply.cancel"),()=>dialog.close());
    const header=el("div",{className:"template-actions"},[heading,close]);
    dialog.replaceChildren(header,status);
    dialog.showModal();
    const command=async input=>{
      let result;
      try {result=await api.templates({...input,lang:getLang()});} catch {}
      if (!active()) return;
      if (!result || result.error) {
        status.textContent=result?.error==="full"?tr("템플릿을 40개까지 저장할 수 있습니다.","Save up to 40 templates."):
          result?.error==="invalid"?tr("템플릿 이름과 단계, JSON 형식을 확인하세요.","Check the name, steps and JSON format."):label("storage");
        return;
      }
      return result;
    };
    const data=await command({action:"list"});
    if (!data?.templates) return;
    let library=data.templates;
    const picker=el("select"),project=el("select"),agent=el("select");
    const task=el("textarea"),handoff=el("input");
    handoff.type="checkbox";
    task.maxLength=600;
    task.placeholder=tr("예: 로그인 후 이전 페이지로 돌아가지 않는 문제","e.g. Login does not return to the previous page");
    const steps=el("ol",{className:"template-steps"});
    const actions=el("div",{className:"template-actions"});
    const info=note(t("launch.loading"));
    const submit=button(tr("대기열에 추가","Add to queue"),async()=>{
      const template=selected().template;
      submit.disabled=true;
      const result=await run("template",{template,task:task.value,project:Number(project.value),
        agent:agent.value,handoff:handoff.checked});
      if (!active()) return;
      if (result?.jobs && !result.error) dialog.close();
      else {status.textContent=label(result?.error);update();}
    },"send");
    const selected=()=>library.find(row=>row.id===picker.value);
    const trust=note(tr("직접 연결한 CLI는 이 Mac의 로그인과 프로젝트 설정을 사용합니다. 시작 전에 실행을 확인합니다.",
      "Direct CLIs use your Mac sign-in and project settings. Confirm before starting."));
    const update=()=>{trust.hidden=!agent.value.startsWith("cli:");submit.disabled=!project.value || !agent.value || !task.value.trim();};
    project.onchange=agent.onchange=task.oninput=update;
    const selection=el("div",{className:"orca-selectors"},[
      field(t("launch.project"),project),field(t("launch.agent"),agent)
    ]);
    const share=el("label",{className:"template-check"},[handoff,el("span",{
      text:tr("각 단계에 직전 결과 일부 전달","Share an excerpt of the previous result at each step")
    })]);
    const body=el("div",{className:"template-body"},[
      field(tr("템플릿","Template"),picker),actions,steps,selection,info,trust,
      field(tr("모든 단계에 적용할 작업","Task for all steps"),task),share
    ]);
    const footer=el("div",{className:"template-actions"},[
      note(tr("추가 후 시작을 눌러야 실행됩니다.","Press Start in the queue to run.")),submit
    ]);
    function download() {
      const blob=new Blob([JSON.stringify(selected().template,null,2)+"\n"],{type:"application/json"});
      const link=el("a");
      link.href=URL.createObjectURL(blob);
      link.download="linker-template.json";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }
    const file=el("input");
    file.type="file";
    file.accept=".json,application/json";
    file.onchange=async()=>{
      const source=file.files[0];
      file.value="";
      if (!source) return;
      if (source.size>131072) {
        status.textContent=tr("128KB 이하 JSON 파일을 선택하세요.","Choose a JSON file up to 128 KB.");
        return;
      }
      try {
        const result=await command({action:"parse",json:await source.text()});
        if (result?.template) edit(result.template);
      } catch { status.textContent=tr("파일을 읽지 못했습니다.","Could not read the file."); }
    };
    function preview() {
      const {template,builtin,id}=selected();
      status.textContent="";
      share.hidden=template.steps.length<2;
      if (share.hidden) handoff.checked=false;
      steps.replaceChildren(...template.steps.map(({brief,approval})=>{
        const item=el("li",{text:brief});
        if (approval) item.append(el("b",{text:tr("시작 전 승인","Approval required")}));
        return item;
      }));
      actions.replaceChildren(
        button(tr("새 템플릿","New"),()=>edit({version:1,name:"",steps:[blank()]})),
        button(builtin?tr("복사 후 편집","Customize"):tr("편집","Edit"),()=>edit(template,builtin?undefined:id)),
        button(tr("JSON 가져오기","Import JSON"),()=>file.click()),
        button(tr("JSON 내보내기","Export JSON"),download)
      );
      if (!builtin) actions.append(button(tr("삭제","Delete"),async()=>{
        if (!confirm(tr("이 템플릿을 삭제할까요?","Delete this template?"))) return;
        const result=await command({action:"delete",id});
        if (result?.templates) {library=result.templates;display();}
      }));
      update();
    }
    picker.onchange=preview;
    function display(id) {
      picker.replaceChildren(...library.map(r=>new Option((r.builtin?"":tr("내 템플릿 · ","Custom · "))+r.template.name,r.id)));
      if (id) picker.value=id;
      dialog.replaceChildren(header,body,status,footer);
      preview();
    }
    function edit(template,id) {
      status.textContent="";
      const original=picker.value;
      const name=el("input");
      name.value=template.name;
      name.maxLength=80;
      const rows=el("div",{className:"template-edit"});
      const editor=el("div",{className:"template-body"},[
        field(tr("템플릿 이름","Template name"),name),
        note(tr("각 단계의 지시문을 검토하세요. 공유할 내용에는 비밀번호나 토큰을 넣지 마세요.",
          "Review all instructions. Leave passwords and tokens out of shared templates.")),rows
      ]);
      const fields=[];
      const save=button(tr("저장","Save"),async()=>{
        save.disabled=true;
        const result=await command({action:"save",id,template:{version:1,name:name.value,
          steps:fields.map(f=>({brief:f.input.value,approval:f.check.checked}))}});
        if (result?.templates) {library=result.templates;display(result.selected);}
        else validate();
      },"send");
      const add=button(tr("＋ 단계 추가","＋ Add step"),()=>append(blank(),true));
      function validate() {
        save.disabled=!name.value.trim() || fields.some(f=>!f.input.value.trim());
        add.disabled=fields.length>=12;
        fields.forEach((f,i)=>{
          f.remove.hidden=fields.length===1;
          f.caption.textContent=tr((i+1)+"단계","Step "+(i+1));
        });
      }
      function append(step,focus) {
        const input=el("textarea"),check=el("input"),caption=el("span");
        input.value=step.brief;
        input.maxLength=1600;
        check.type="checkbox";
        check.checked=step.approval;
        const remove=button(tr("단계 삭제","Remove step"),()=>{
          fields.splice(fields.findIndex(f=>f.input===input),1);
          row.remove();
          validate();
        });
        const row=el("div",{},[el("label",{},[caption,input]),el("div",{className:"template-actions"},[
          el("label",{className:"template-check"},[check,el("span",{text:tr("시작 전 승인","Require approval before start")})]),
          remove
        ])]);
        rows.append(row);
        fields.push({input,check,remove,caption});
        validate();
        if (focus) input.focus();
      }
      editor.oninput=validate;
      template.steps.forEach(step=>append(step));
      dialog.replaceChildren(header,editor,status,el("div",{className:"template-actions"},[
        add,button(tr("취소","Cancel"),()=>display(original)),save
      ]));
      name.focus();
    }
    display();
    let options;
    try {options=await api.queue({action:"options"});} catch {}
    if (!active()) return;
    if (!options?.agents?.length || !options.projects?.length) {
      info.textContent=options?.error==="unlinked"?t("launch.unlinked"):tr("사용 가능한 에이전트가 없습니다.","No agents available.");
      return;
    }
    const names=new Map(channels().map(p=>[p.id,p.name]));
    for (const p of options.projects) project.add(new Option(names.get(p.id) || p.folder,p.id));
    agent.add(new Option(t("launch.chooseAgent"),""));
    for (const a of options.agents) agent.add(new Option(a.name,a.id));
    info.hidden=true;
    update();
  }
  return {show,destroy(){session++;dialog.remove();}};
}
