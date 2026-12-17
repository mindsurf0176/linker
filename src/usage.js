import { createHash } from "node:crypto";

const counts=["input","output","cacheRead","cacheWrite"];
const amount=(v,limit=1e8)=>Number.isFinite(v) && v>=0 && v<=limit;
const text=(v,n)=>typeof v==="string" && !!v.trim() && v.length<=n && !/[\0-\x1f\x7f]/.test(v);
const key=v=>text(v,64) && /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(v);
const epoch=v=>typeof v==="string" ? Date.parse(v) : v;
const month=ms=>{const d=new Date(ms);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");};
const cap=3000;

// Keep only the billing fields, never the command, prompt, raw events or credentials.
function normalize(input,source,projects,now) {
  const {id,agent,project,usage={},title}=input || {};
  const end=epoch(input?.endedAt),start=epoch(input?.startedAt);
  if (!(Number.isSafeInteger(id) || text(id,180)) || !key(agent) || !projects.has(project)
      || !Number.isSafeInteger(end) || end<0 || end>now+60000
      || (start!=null && (!Number.isSafeInteger(start) || start<0 || start>end))) return;
  const u=usage ?? {};
  if (typeof u!=="object" || Array.isArray(u)) return;
  if (u.model!=null && !text(u.model,160)) return;
  const data={};
  if (u.model) data.model=u.model.trim();
  for (const name of counts) {
    if (u[name]==null) continue;
    if (!Number.isSafeInteger(u[name]) || !amount(u[name],1e11)) return;
    data[name]=u[name];
  }
  if (u.costUsd!=null) {
    if (!amount(u.costUsd)) return;
    data.costUsd=u.costUsd;
  }
  const uid=createHash("sha256").update(JSON.stringify([source,project,agent,String(id)])).digest("hex");
  return {id:uid,source,agent,project,endedAt:end,startedAt:start ?? null,
    title:typeof title==="string" ? title.replace(/[\s\p{Cc}\p{Cf}]+/gu," ").trim().slice(0,120) : "",usage:data};
}

function rate(input) {
  const {agent,model="",plan}=input || {};
  if (!key(agent) || (model!=="" && !text(model,160)) || !["api","subscription","unset"].includes(plan)) return;
  const result={agent,model:model.trim(),plan};
  if (plan==="subscription") {
    if (result.model || !amount(input.fee)) return;
    result.fee=input.fee;
  }
  if (plan==="api") {
    for (const name of counts) {
      if (input[name]==null && name.startsWith("cache")) continue;
      if (!amount(input[name])) return;
      result[name]=input[name];
    }
  }
  return result;
}

export function priceUsage(row,rates) {
  const u=row.usage;
  const defaults=rates.find(r=>r.agent===row.agent && !r.model);
  const r=(u.model && rates.find(p=>p.agent===row.agent && p.model===u.model)) || defaults;
  // A subscription's per-task dollar figures can represent nominal API prices.
  if (r?.plan==="subscription") return {kind:"subscription",cost:null};
  if (u.costUsd!=null) return {kind:"reported",cost:u.costUsd};
  if (!r || u.input==null || u.output==null || counts.some(k=>u[k]>0 && r[k]==null)) {
    return {kind:"unknown",cost:null};
  }
  return {kind:"estimate",cost:counts.reduce((n,k)=>n+(u[k] || 0)*(r[k] || 0),0)/1e6};
}

export function createUsage({initial,save,getProjects,onAlert,now=Date.now}) {
  let state={records:Array.isArray(initial?.records)?initial.records.slice(0,cap):[],
    rates:Array.isArray(initial?.rates)?initial.rates.map(rate).filter(Boolean).slice(0,200):[],
    budget:amount(initial?.budget)?initial.budget:0,notified:initial?.notified,trimmed:!!initial?.trimmed};
  let tail=Promise.resolve();
  function execute(input,auto=false) {
    const run=tail.then(async()=>{
      const time=now(),current=month(time);
      const projects=new Set(getProjects().map(p=>p.id ?? p).filter(Number.isSafeInteger));
      const next={...state};
      const action=input?.action;
      let added=0;
      if (action==="import") {
        const rows=input.rows;
        if (!Array.isArray(rows) || !rows.length || rows.length>500) return {error:"invalid"};
        const records=new Map(state.records.map(r=>[r.id,r]));
        for (const data of rows) {
          const row=normalize(data,auto?"tool":"manual",projects,time);
          if (!row) return {error:"invalid"};
          if (records.has(row.id)) continue;
          records.set(row.id,row);
          added++;
        }
        if (!added) return {error:"duplicate"};
        next.records=[...records.values()].sort((a,b)=>b.endedAt-a.endedAt).slice(0,cap);
        if (records.size>cap) {
          const previous=new Set(state.records.map(row=>row.id));
          added=next.records.filter(row=>!previous.has(row.id)).length;
          if (!added) return {error:"expired"};
          next.trimmed=true;
        }
      } else if (action==="remove") {
        next.records=state.records.filter(r=>r.id!==input.id || r.source!=="manual" || !projects.has(r.project));
        if (state.records.length===next.records.length) return {error:"invalid"};
      } else if (action==="rates") {
        const item=rate(input.rate);
        if (!item) return {error:"invalid"};
        next.rates=state.rates.filter(r=>r.agent!==item.agent || r.model!==item.model);
        if (item.plan!=="unset") next.rates.push(item);
        if (next.rates.length>200) return {error:"full"};
      } else if (action==="budget") {
        if (!amount(input.budget)) return {error:"invalid"};
        if (next.budget!==input.budget) next.notified=null;
        next.budget=input.budget;
      } else if (action!=="list") return {error:"invalid"};
      const records=next.records.filter(r=>projects.has(r.project)).map(r=>({...r,...priceUsage(r,next.rates)}));
      const fees=next.rates.reduce((n,r)=>n+(r.fee || 0),0);
      const cost=records.reduce((n,r)=>month(r.endedAt)===current?n+(r.cost || 0):n,fees);
      const budget=next.budget;
      const level=budget>0 && cost>=budget?100:budget>0 && cost>=budget*.8?80:0;
      const alert=level && (next.notified?.month!==current || level>next.notified.level);
      if (alert) next.notified={month:current,level};
      if (action!=="list" || alert) {
        await save(next);
        state=next;
        if (alert && onAlert) {
          try { await onAlert({month:current,budget,cost,percent:level}); } catch { /* dashboard remains authoritative */ }
        }
      }
      if (auto) return {ok:true};
      return {records,rates:next.rates,fees,budget,cost,level,current,added,trimmed:next.trimmed};
    }).catch(()=>({error:"storage"}));
    tail=run;
    return run;
  }
  return {record:job=>execute({action:"import",rows:[job]},true),
    command:(input={action:"list"})=>execute(input)};
}
