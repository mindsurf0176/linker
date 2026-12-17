import { el } from "./dom.js";
import { getLang } from "./i18n.js";

const tr=(ko,en)=>getLang()==="ko"?ko:en;
const text=(tag,value,className)=>el(tag,{className,text:value});
const note=value=>text("p",value,"meta");
const line=(...nodes)=>el("div",{className:"usage-line"},nodes);
const title=value=>text("h3",value);
const count=n=>n==null?"—":n.toLocaleString();
const usd=n=>n==null?"—":n>0 && n<0.000001?"<$0.000001":n.toLocaleString("en-US",{style:"currency",currency:"USD",maximumFractionDigits:6});
const pad=n=>String(n).padStart(2,"0");
function stamp(time) {
  const d=new Date(time);
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes());
}
const names={"cli:codex":"Codex CLI","cli:claude":"Claude Code","cli:opencode":"OpenCode",
  "cli:copilot":"GitHub Copilot","cli:gemini":"Gemini CLI","cli:kiro":"Kiro CLI","cli:cursor":"Cursor Agent"};
const agentName=a=>Object.hasOwn(names,a)?names[a]:a;
const metrics=()=>({input:tr("입력 (캐시 제외)","Input (uncached)"),output:tr("출력","Output"),
  cacheRead:tr("캐시 읽기","Cache read"),cacheWrite:tr("캐시 쓰기","Cache write")});
const kindName=k=>({reported:tr("보고액","Reported"),estimate:tr("추정","Estimate"),
  unknown:tr("비용 미확인","Unknown cost"),subscription:tr("구독","Subscription")})[k];
function btn(name,onclick,cls) {
  const b=text("button",name,cls);
  b.type="button";b.onclick=onclick;
  return b;
}
function select(name,choices,value) {
  const node=el("select");
  node.setAttribute("aria-label",name);
  for (const [id,label] of choices) node.add(new Option(label,id));
  if (value!=null) node.value=String(value);
  return node;
}
function input(type,value,required=false) {
  const node=el("input");
  node.type=type;
  node.value=value ?? "";
  node.required=required;
  if (type==="number") {node.min="0";node.step="any";}
  return node;
}
const field=(name,node)=>el("label",{},[text("span",name),node]);
const when=(node,fn)=>{node.onchange=()=>fn(node.value);return node;};
const sum=(rows,get)=>{
  let n=null;
  for (const row of rows) {
    const v=get(row);
    if (v!=null) n=(n || 0)+v;
  }
  return n;
};
const tokens=r=>sum(["input","output","cacheRead","cacheWrite"],k=>r.usage[k]);
function duration(r) {
  if (r.startedAt==null) return "—";
  const seconds=Math.round((r.endedAt-r.startedAt)/1000);
  return Math.floor(seconds/60)+":"+pad(seconds%60);
}

export function usagePanel({api,channels,view}) {
  const panel=el("section",{className:"usage"});
  const dialog=el("dialog",{className:"orca-composer usage-dialog"});
  dialog.setAttribute("aria-labelledby","usage-heading");
  document.body.append(dialog);
  let data,owner="",period="",byYear=false,group="agent",limit=20,generation=0,disposed=false;
  const projects=()=>channels().map(p=>[p.id,p.name]);
  const agentIds=()=>[...new Set([...data.records.map(r=>r.agent),...data.rates.map(r=>r.agent),...Object.keys(names)])];

  function editor(mode,record={}) {
    if (dialog.open) return;
    const headings={budget:tr("월 예산","Monthly budget"),rates:tr("요금 설정","Billing settings"),
      manual:tr("사용량 기록","Log usage"),import:tr("JSON 가져오기","Import JSON")};
    const heading=title(headings[mode]);
    heading.id="usage-heading";
    const status=note("");
    status.setAttribute("role","alert");
    const save=text("button",tr("저장","Save"),"send");
    const cancel=btn(tr("닫기","Close"),()=>dialog.close());
    const form=el("form",{className:"usage-form"});
    let prepare;
    if (mode==="budget") {
      const budget=input("number",data.budget,true);
      form.append(field(tr("모든 프로젝트 합계 (USD)","All projects (USD)"),budget),
        note(tr("당월 보고액과 추정액, 월 구독료의 합계가 80%, 100%에 도달하면 알립니다. 0은 알림을 끕니다.",
          "Reported costs, estimates and monthly fees trigger alerts at 80% and 100%. Set 0 to disable.")));
      prepare=()=>({action:"budget",budget:Number(budget.value)});
    } else if (mode==="import") {
      const file=input("file");
      file.accept=".json,application/json";
      file.required=true;
      const sample=[{id:"example-1",project:Number(owner || projects()[0]?.[0] || 1),agent:"cli:codex",title:"Review",
        endedAt:new Date().toISOString(),usage:{model:"example",input:1200,output:160,cacheRead:0,cacheWrite:0,costUsd:0.01}}];
      form.append(field(tr("JSON 배열 · 최대 500건, 1MB","JSON array · up to 500 entries, 1 MB"),file),
        note(tr("같은 프로젝트와 도구에서 동일한 id는 건너뜁니다. 입력 토큰은 캐시를 제외합니다.",
          "Duplicate IDs within a project and tool are skipped. Input excludes cached tokens.")),
        note(projects().map(([id,name])=>id+" · "+name).join(" / ")),text("pre",JSON.stringify(sample,null,2)));
      prepare=async()=>{
        const f=file.files[0];
        if (!f || f.size>1000000) throw new Error();
        return {action:"import",rows:JSON.parse(await f.text())};
      };
    } else {
      const agent=input("text",record.agent || agentIds()[0],true);
      agent.maxLength=64;
      agent.readOnly=!!record.plan;
      const choices=el("datalist");choices.id="usage-tools";
      agent.setAttribute("list",choices.id);
      for (const id of agentIds()) choices.append(new Option(agentName(id),id));
      const model=input("text",record.model);
      model.maxLength=160;
      model.readOnly=!!record.plan;
      const fields=Object.entries(metrics()).map(([k,label])=>{
        const node=input("number",record[k]);
        if (mode==="manual") node.step="1";
        return [k,node,field(label,node)];
      });
      const amounts=()=>Object.fromEntries(fields.filter(([,n])=>n.value!=="").map(([key,n])=>[key,Number(n.value)]));
      const grid=el("div",{className:"usage-grid"},fields.map(f=>f[2]));
      form.append(choices,field(tr("도구 ID","Tool ID"),agent),field(tr("모델 (선택)","Model (optional)"),model));
      if (mode==="rates") {
        const plan=select(tr("요금제","Plan"),[["api",tr("API 종량제","Metered API")],["subscription",tr("월 구독","Subscription")],["unset",tr("설정 삭제","Delete rule")]],record.plan);
        if (record.model) plan.querySelector("option[value=subscription]").disabled=true;
        const fee=input("number",record.fee);
        const fixed=field(tr("매월 고정 구독료 (USD)","Monthly fee (USD)"),fee);
        const hint=note(tr("토큰 100만 개당 USD 단가입니다. 도구 보고액이 있으면 우선합니다.","USD per million tokens. Reported costs take precedence."));
        const toggle=()=>{
          grid.hidden=hint.hidden=plan.value!=="api";
          fixed.hidden=plan.value!=="subscription";
          fee.required=!fixed.hidden;
          for (const [k,n] of fields) {n.required=!grid.hidden && ["input","output"].includes(k);n.disabled=grid.hidden;}
          fee.disabled=fixed.hidden;
          model.disabled=!fixed.hidden;
        };
        plan.onchange=toggle;toggle();
        form.append(field(tr("요금제","Plan"),plan),hint,grid,fixed,
          note(tr("모델을 비우면 도구 전체에 적용됩니다. 모델별 설정이 우선하며 새 단가는 이전 기록에도 적용됩니다.",
            "Leave model blank for a tool default. Model rules override defaults. Changes apply to past estimates.")));
        prepare=()=>({action:"rates",rate:{agent:agent.value.trim(),model:model.disabled?"":model.value.trim(),plan:plan.value,fee:Number(fee.value),...amounts()}});
      } else {
        const project=select(tr("프로젝트","Project"),projects(),owner || null);
        const name=input("text");name.maxLength=120;
        const end=input("datetime-local",stamp(Date.now()),true),minutes=input("number"),cost=input("number");
        form.append(field(tr("프로젝트","Project"),project),field(tr("작업명","Task"),name),
          field(tr("종료 시각","Ended at"),end),field(tr("소요 시간 (분)","Duration (minutes)"),minutes),
          note(tr("확인할 수 없는 값은 비워 두세요.","Leave unknown values blank.")),grid,
          field(tr("보고된 비용 (USD)","Reported cost (USD)"),cost));
        const id=crypto.randomUUID();
        prepare=()=>{
          const endedAt=Date.parse(end.value);
          return {action:"import",rows:[{id,project:Number(project.value),title:name.value,agent:agent.value.trim(),endedAt,
            startedAt:minutes.value?endedAt-Math.round(Number(minutes.value)*60000):null,
            usage:{...amounts(),model:model.value.trim() || undefined,costUsd:cost.value?Number(cost.value):undefined}}]};
        };
      }
    }
    form.append(status,el("div",{className:"orca-footer"},[cancel,save]));
    form.onsubmit=async event=>{
      event.preventDefault();
      if (save.disabled) return;
      save.disabled=true;
      try {
        const payload=await prepare();
        if (!dialog.open || disposed) return;
        const result=await api.usage(payload);
        if (result?.error==="duplicate") {status.textContent=tr("이미 등록한 기록입니다.","Already recorded.");return;}
        if (result?.error==="expired") {
          status.textContent=tr("최근 3,000건보다 오래된 기록이라 저장하지 않았습니다.","Not saved. Entries predate the latest 3,000 records.");
          return;
        }
        if (!result?.records) throw new Error();
        dialog.close();generation++;data={...result,added:0};
        if (mode==="manual") {period=stamp(payload.rows[0].endedAt).slice(0,7);byYear=false;}
        draw();
        if (mode==="import") panel.prepend(note(tr(
          `총 ${payload.rows.length}건 중 ${result.added}건을 새로 저장했습니다.`,
          `Saved ${result.added} new entries out of ${payload.rows.length}.`)));
      } catch {status.textContent=tr("저장하지 못했습니다. 값과 프로젝트 연결을 확인하세요.","Not saved. Check the fields and project connection.");}
      finally {save.disabled=false;}
    };
    dialog.replaceChildren(heading,form);
    dialog.showModal();
  }

  function trend(records) {
    const bins=new Map();
    for (const row of records) {
      const key=stamp(row.endedAt).slice(0,byYear?7:10);
      if (!bins.has(key)) bins.set(key,[]);
      bins.get(key).push(row);
    }
    const seen=[...bins.keys()].sort();
    const max=Math.max(1,...seen.map(key=>sum(bins.get(key),tokens)));
    const chart=el("div",{className:"usage-chart"});
    for (const key of seen) {
      const rows=bins.get(key);
      const amount=sum(rows,tokens);
      const bar=el("meter");
      bar.min=0;bar.max=max;bar.value=amount || 0;
      bar.setAttribute("aria-label",key+" "+tr("토큰","tokens"));
      chart.append(line(text("span",key.slice(5)),bar,text("span",count(amount)),text("span",usd(sum(rows,r=>r.cost)))));
    }
    return chart;
  }

  function draw() {
    const projectsById=new Map(projects());
    if (owner && !projectsById.has(Number(owner))) owner="";
    const all=data.records.filter(r=>!owner || r.project===Number(owner));
    const sizes=byYear?4:7;
    const dates=[...new Set([data.current,...all.map(r=>stamp(r.endedAt))].map(k=>k.slice(0,sizes)))].sort().reverse();
    period=period.slice(0,sizes);
    if (!dates.includes(period)) period=dates[0];
    const rows=all.filter(r=>stamp(r.endedAt).startsWith(period));
    const filter=(label,items,value,fn)=>when(select(label,items,value),v=>{fn(v);limit=20;draw();});
    const toolbar=line(filter(tr("기간","Period"),[["month",tr("일별","Daily")],["year",tr("월별","Monthly")]],byYear?"year":"month",v=>{byYear=v==="year";}),
      filter(tr("날짜","Date"),dates.map(d=>[d,d]),period,v=>{period=v;}),
      filter(tr("프로젝트","Project"),[["",tr("전체 프로젝트","All projects")],...projects()],owner,v=>{owner=v;}),
      btn(tr("기록 추가","Log usage"),()=>editor("manual")),btn(tr("JSON 가져오기","Import JSON"),()=>editor("import")));
    const stats=el("dl",{className:"usage-stats"});
    const unknown=rows.filter(r=>r.kind==="unknown").length;
    const missing=rows.filter(r=>r.usage.input==null || r.usage.output==null).length;
    for (const [name,value] of [[tr("작업","Tasks"),count(rows.length)],[tr("기록된 토큰","Known tokens"),count(sum(rows,tokens))],
      ...["reported","estimate"].map(k=>[kindName(k),usd(sum(rows.filter(r=>r.kind===k),r=>r.cost))])]) {
      stats.append(el("div",{},[text("dt",name),text("dd",value)]));
    }
    const budget=el("div",{className:"usage-budget"});
    const currentRows=data.records.filter(r=>stamp(r.endedAt).startsWith(data.current));
    const unpriced=!data.fees && currentRows.length && currentRows.every(r=>r.kind==="unknown");
    const head=line(text("strong",tr("이번 달 전체","This month · all")+" · "+(unpriced?tr("비용 미확인","Unknown cost"):usd(data.cost))+(data.budget?" / "+usd(data.budget):"")),
      btn(tr("월 예산","Budget"),()=>editor("budget")),btn(tr("요금 설정","Billing"),()=>editor("rates")));
    const info=note(tr("보고액과 추정액에 구독료 "+usd(data.fees)+" 포함 · 미확인 비용 제외",
      "Reported + estimated + "+usd(data.fees)+" in monthly fees · unknown costs excluded"));
    budget.append(head,info);
    if (data.budget) {
      const meter=el("progress");meter.max=data.budget;meter.value=Math.min(data.budget,data.cost);
      meter.setAttribute("aria-label",tr("월 예산 사용률","Budget used"));
      budget.append(meter);
      if (data.level) {
        budget.dataset.level=data.level;
        const alert=text("strong",tr("월 예산의 "+data.level+"%에 도달했습니다.","Monthly budget at "+data.level+"% or higher."));
        alert.setAttribute("role","status");budget.append(alert);
      }
    }
    if (data.rates.length) {
      const details=el("details",{},[text("summary",tr("등록한 요금제","Billing rules")+" · "+data.rates.length)]);
      for (const r of data.rates) {
        details.append(line(text("span",[agentName(r.agent),r.model,r.plan==="subscription"?tr("월 구독","Monthly")+" "+usd(r.fee):"API"].filter(Boolean).join(" · ")),
          btn(tr("수정","Edit"),()=>editor("rates",r))));
      }
      budget.append(details);
    }
    panel.replaceChildren(toolbar,budget,stats);
    if (data.trimmed) panel.append(note(tr("최근 3,000건 기준입니다. 이전 사용량은 합계에 포함되지 않습니다.","Based on the latest 3,000 entries. Earlier usage is excluded.")));
    if (!rows.length) {
      panel.append(note(tr("직접 실행한 작업이나 가져온 기록이 여기에 표시됩니다. 사용량과 비용은 도구가 제공한 값만 반영하며, API 단가를 설정하면 추정액을 계산합니다.",
        "Direct tasks and imported records appear here. Set API prices to estimate unreported costs.")));
      return;
    }
    panel.append(note(tr("입출력 토큰 미확인 "+missing+"건 · 비용 미확인 "+unknown+"건 · 구독료는 이번 달 전체에만 합산합니다.",
      missing+" tasks with missing token counts · "+unknown+" with unknown cost · fees appear only in this month’s total.")),
      title(byYear?tr("월별 토큰과 비용","Monthly tokens and cost"):tr("일별 토큰과 비용","Daily tokens and cost")),trend(rows));
    const groupName=tr("분류","Group by");
    panel.append(line(title(tr("사용 내역","Breakdown")),filter(groupName,[["agent",tr("도구별","Tool")],["project",tr("프로젝트별","Project")],["model",tr("모델별","Model")]],group,v=>{group=v;})));
    const groups=new Map();
    for (const r of rows) {
      const k=group==="project"?projectsById.get(r.project) || "#"+r.project:group==="agent"?agentName(r.agent):r.usage.model || tr("모델 미확인","Unknown model");
      if (!groups.has(k)) groups.set(k,[]);
      groups.get(k).push(r);
    }
    const table=el("table");
    const values=(tag,items)=>el("tr",{},items.map(v=>text(tag,v)));
    table.append(el("thead",{},[values("th",[groupName,tr("작업","Tasks"),tr("토큰","Tokens"),kindName("reported"),kindName("estimate")])]));
    const tbody=el("tbody");
    for (const [k,entries] of groups) {
      tbody.append(values("td",[k,count(entries.length),count(sum(entries,tokens)),...["reported","estimate"].map(type=>usd(sum(entries.filter(r=>r.kind===type),r=>r.cost)))]));
    }
    table.append(tbody);
    panel.append(el("div",{className:"usage-table"},[table]),title(tr("최근 작업","Recent tasks")));
    for (const r of rows.slice(0,limit)) {
      const meta=[agentName(r.agent),projectsById.get(r.project),r.usage.model,stamp(r.endedAt).replace("T"," "),r.startedAt!=null && tr("소요 ","Duration ")+duration(r),r.source==="manual" && tr("수동 기록","Manual entry")].filter(Boolean).join(" · ");
      const details=el("details",{},[el("summary",{},[text("strong",r.title || agentName(r.agent)),
        text("span",kindName(r.kind)+(r.cost==null?"":" "+usd(r.cost))),note(meta)])]);
      details.append(note(Object.entries(metrics()).map(([k,n])=>n+" "+count(r.usage[k])).join(" · ")));
      if (r.source==="manual") {
        details.append(btn(tr("수동 기록 삭제","Delete manual entry"),async()=>{
          if (!confirm(tr("이 수동 기록을 삭제할까요?","Remove this manual record?"))) return;
          try {
            const result=await api.usage({action:"remove",id:r.id});
            if (!result?.records) throw new Error();
            generation++;data=result;draw();
          } catch {details.append(note(tr("삭제할 수 없습니다.","Could not remove.")));}
        }));
      }
      panel.append(details);
    }
    if (rows.length>limit) panel.append(btn(tr("더 보기","Show more"),()=>{limit+=20;draw();}));
  }

  async function show(silent=false) {
    const token=++generation;
    let result;
    try {result=await api.usage({action:"list"});} catch {}
    if (token!==generation || disposed) return;
    if (!result?.records) {
      if (!silent) panel.replaceChildren(note(tr("사용량을 불러올 수 없습니다.","Usage unavailable.")));
      return;
    }
    if (silent && JSON.stringify(data)===JSON.stringify(result)) return;
    data=result;
    draw();
  }
  const timer=setInterval(()=>{if (view()==="usage" && !document.hidden && !dialog.open) show(true);},15000);
  return {panel,show,destroy(){disposed=true;clearInterval(timer);dialog.remove();}};
}
