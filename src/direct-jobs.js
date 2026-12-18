import { randomBytes } from "node:crypto";
import { realpath } from "node:fs/promises";
import { reviewStart, reviewDiff } from "./orca-review.js";

const identifier=()=>randomBytes(32).toString("hex");
const clean=text=>String(text || "").replace(/[\p{Cc}\p{Cf}]+/gu," ").trim();
const withoutMarker=value=>value.replace(/\n?LINKER_OK_[a-f0-9]{32}\s*$/,"").trim();

// Only the desktop owns runs. Never expose executable names, raw output streams,
// paths, or the private handoff marker in renderer status snapshots.
export function directJobs({initial=[],linked,run,save,record,change,baseline=reviewStart}) {
  let jobs=structuredClone(initial.filter(j=>j && typeof j.id==="string" && typeof j.path==="string").slice(-60));
  const running=new Map();
  let closed=false;
  for (const job of jobs) {
    if (!job.endedAt) Object.assign(job,{error:"interrupted",endedAt:Date.now()});
  }
  const matches=j=>linked().some(f=>f.id===j.project && f.path===j.path);
  // Serialize history changes, not the CLI processes. A result must be durable
  // before the queue can observe its completion marker.
  let tail=Promise.resolve();
  function serialize(operation) {
    const pending=tail.then(operation);
    tail=pending.catch(()=>{});
    return pending;
  }
  const persist=rows=>save(structuredClone(rows));
  if (initial.some(j=>j && !j.endedAt)) serialize(()=>persist(jobs));
  function snapshot() {
    const agents=[], rows=[];
    for (const job of jobs) {
      if (!matches(job)) continue;
      const {id,agent,project,title,startedAt,endedAt,error}=job;
      agents.unshift({agent,project,title,direct:id,state:endedAt?"done":"working",
        ...(endedAt?{receipt:id,error}:{}),updatedAt:new Date(endedAt || startedAt).toISOString()});
      rows.push({sessionKey:id,project,state:error?"error":endedAt?"done":"working",
        lastAssistantMessage:job.tail || job.message || ""});
    }
    return {agents,rows};
  }
  async function start({project,path,agent,brief},valid) {
    if (closed || !matches({project,path}) || !valid() ||
        !/^cli:(codex|claude|gemini|opencode|kiro|copilot|cursor)$/.test(agent) ||
        typeof brief!=="string" || !brief.trim() || brief.length>4000 || brief.includes("\0") ||
        await realpath(path).catch(()=>null)!==path) return {error:"changed"};
    if (running.size>=8) return {error:"busy"};
    const id=identifier(),controller=new AbortController();
    const job={id,project,path,agent,title:clean(brief.split("\n")[0]).slice(0,140) || agent,startedAt:Date.now()};
    running.set(id,controller);
    const allowed=()=>!closed && valid() && matches(job) && !controller.signal.aborted;
    try {
      job.base=await baseline({id:project,path},id).catch(()=>null);
      return await serialize(async()=>{
        if (!allowed()) return {error:"changed"};
        const next=[...jobs,job];
        if (next.length>60) next.splice(next.findIndex(j=>j.endedAt),1);
        await persist(next);
        if (!allowed()) {
          await persist(jobs);
          return {error:"changed"};
        }
        jobs=next;
        void finish(job,brief,controller).catch(()=>change());
        return {ok:true,sessionKey:id};
      });
    } catch {
      return {error:"storage"};
    } finally {
      if (!jobs.includes(job)) running.delete(id);
    }
  }
  async function finish(job,brief,controller) {
    let result;
    try { result=await run({agent:job.agent,path:job.path,brief,signal:controller.signal}); } catch {}
    running.delete(job.id);
    job={...job,endedAt:Date.now()};
    if (controller.signal.aborted) job.error="cancelled";
    else if (!result?.ok) job.error=result?.error || "failed";
    const message=typeof result?.message==="string"?result.message.trim():"";
    job.message=withoutMarker(message).slice(0,16000);
    job.truncated=message.length>16000;
    // Preserve the first excerpt and final attestation for the queue even for long responses.
    job.tail=message.length>856 ? message.slice(0,600)+"\n"+message.slice(-256) : message;
    await serialize(async()=>{
      const next=jobs.map(j=>j.id===job.id?job:j);
      try { await persist(next); } catch { job.error="storage"; }
      jobs=next;
    });
    if (closed || !matches(job)) return;
    const {id,project,agent,title,startedAt,endedAt}=job;
    try {
      const saved=await record({id,project,agent,title,startedAt,endedAt,usage:result?.usage});
      if (saved?.error) job.usageMissing=true;
    } catch { job.usageMissing=true; }
    if (job.usageMissing) await serialize(()=>persist(jobs)).catch(()=>{job.error="storage";});
    if (!closed && matches(job)) change(job);
  }
  async function review(id) {
    const job=jobs.find(j=>j.id===id && j.endedAt && matches(j));
    if (!job) return;
    const changes=await reviewDiff(job.path,job.base).catch(()=>null);
    if (closed || !matches(job)) return;
    const message=job.message || "";
    const checks=message.split("\n").filter(line=>/테스트|빌드|검증|\b(?:tests?|build|passed|failed|lint)\b/i.test(line));
    return {message,usageMissing:!!job.usageMissing,checks:checks.slice(0,8).map(s=>s.slice(0,350)),changes,truncated:job.truncated};
  }
  function cancel(id) {
    if (!running.has(id)) return {error:"changed"};
    running.get(id).abort();
    return {ok:true};
  }
  function reconcile() {
    for (const j of jobs) if (!matches(j)) running.get(j.id)?.abort();
  }
  function close() {
    closed=true;
    for (const controller of running.values()) controller.abort();
  }
  return {start,snapshot,review,cancel,reconcile,close,get busy(){return running.size>0 || jobs.some(j=>!j.endedAt);}};
}
