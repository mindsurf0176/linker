import { createHash, randomUUID } from "node:crypto";
import { localTabs } from "./orca-navigation.js";
import { orcaStatus } from "./orca-status.js";

// Orca fingerprints mutations over canonical JSON (sorted object keys).
function canonical(value) {
  if (Array.isArray(value)) return "["+value.map(canonical).join(",")+"]";
  if (!value || typeof value!=="object") return JSON.stringify(value);
  return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
}
const digest = value => createHash("sha256").update(canonical(value)).digest("hex");

function questionSet(questions) {
  if (!Array.isArray(questions) || !questions.length || questions.length>12) return;
  const result = [];
  for (const q of questions) {
    const title = q.title || q.question;
    if (typeof title!=="string" || !title.trim() || title.length>4000 || q.isSecret) return;
    const options = (q.options || []).map(o=>typeof o==="string" ? o : o.label);
    if (options.some(o=>typeof o!=="string" || !o.trim() || o.length>2000)) return;
    result.push({title,options});
  }
  return result;
}

async function inspect(call,sessionId,state) {
  const {page} = await call("agentSession.history",{sessionId,direction:"tail",limit:12});
  if (page?.sessionId!==sessionId || !Number.isSafeInteger(page.fence) || !Array.isArray(page.actionablePromptIds)) return;
  const ids = page.actionablePromptIds;
  const base = {sessionId,fence:page.fence,epoch:page.epoch,turn:page.latestTurn?.itemId};
  if (ids.length) {
    if (ids.length!==1) return;
    const {item} = await call("agentSession.item",{sessionId,itemId:ids[0]});
    if (item?.itemId!==ids[0] || item?.body?.kind!=="question" || item.body.resolution?.state!=="pending") return;
    const questions = questionSet(item.body.questions);
    if (!questions) return;
    return {...base,questions,item};
  }
  if (state==="blocked") return;
  if (state==="waiting") {
    for (const item of [...page.items].reverse()) {
      if (item.body.role==="user" || item.body.kind==="turn") break;
      const question = item.body.blocks?.find(b=>b.type==="tool-call" && b.name==="request_user_input_async");
      if (!question) continue;
      if (!question.callId || question.state==="failed") return;
      const questions = questionSet(question.input?.questions);
      return questions && {...base,questions,callId:question.callId};
    }
    return;
  }
  return {...base,queued:!!page.working};
}

function mutation(context,answers) {
  const {sessionId,fence,questions,item} = context;
  if (!Array.isArray(answers) || answers.length!==(questions?.length || 1) ||
      answers.some(v=>typeof v!=="string" || !v.trim() || v.includes("\0") || v.length>4000)) return;
  let method, fields;
  if (item) {
    method="agentSession.respondToQuestion";
    fields={itemId:item.itemId,expectedRevision:item.revision,answers:answers.map((text,i)=>{
      const q=item.body.questions[i];
      const option=q.options?.find(o=>o.label===text);
      return {questionId:q.id,optionIds:option?[option.id]:[],...(!option?{other:text.trim()}:{})};
    })};
  } else {
    method="agentSession.send";
    const text=questions ? questions.map((q,i)=>"> "+q.title+"\n\n"+answers[i].trim()).join("\n\n") : answers[0].trim();
    fields={body:{kind:"message",role:"user",blocks:[{type:"text",text}]},...(!questions?{delivery:"queue-if-active"}:{})};
  }
  const fingerprintMethod=item ? "agentSession.respondTo:question" : method;
  const envelope={sessionId,expectedRuntimeFence:fence,clientOperationId:Date.now()+"-"+randomUUID().replaceAll("-",""),
    payloadFingerprint:digest({method:fingerprintMethod,sessionId,fields})};
  return {method,params:{envelope,...fields}};
}

// One composer per personal window. The renderer never supplies a session ID,
// RPC method, permission answer or command. Consume the ticket before any await.
export function orcaReplies(connect=localTabs,list) {
  let draft;
  return async function reply(folders,jump,valid,submission,receipt) {
    const prior=draft;
    draft=undefined;
    if (submission && (!prior || !submission.ticket || submission.ticket!==prior.ticket || prior.jump!==jump)) return {error:"changed"};
    if (typeof jump!=="string" || !/^[a-f0-9]{64}$/.test(jump)) return {error:"changed"};
    const targets=new Map();
    const snapshot=await orcaStatus(folders,list,targets);
    const target=targets.get(jump);
    if (target?.kind!=="chat" || !valid()) return {error:"changed"};
    const row=snapshot.agents.find(a=>a.jump===jump);
    if (receipt && receipt!==row.receipt) return {error:"changed"};
    const call=await connect();
    const context=await inspect(call,target.orcaSessionId,row.state);
    if (!context || !valid()) return {error:"unsupported"};
    const version=digest({context,title:row.title,receipt:row.receipt});
    if (!submission) {
      draft={jump,version,ticket:randomUUID()};
      return {ticket:draft.ticket,questions:context.questions,queued:context.queued,title:row.title,project:row.project};
    }
    if (version!==prior.version) return {error:"changed"};
    const op=mutation(context,submission.answers);
    if (!op) return {error:"invalid"};
    try {
      const result=await call(op.method,op.params);
      if (result?.ok!==true) return {error:"refused"};
      return {ok:true,queued:!!context.queued};
    } catch { return {error:"uncertain"}; }
  };
}

// A newly launched tab is not visible in agent list until its first turn.
// Send through the private socket so the brief stays out of process arguments.
export async function sendFirstTask(call,sessionId,brief,valid) {
  const {page}=await call("agentSession.history",{sessionId,direction:"tail",limit:1});
  if (page?.sessionId!==sessionId || !Number.isSafeInteger(page.fence) || page.working ||
      page.items?.length!==0 || page.queuedMessages?.length || page.actionablePromptIds?.length || !valid()) {
    return {error:"notSent"};
  }
  const op=mutation({sessionId,fence:page.fence},[brief]);
  if (!op) return {error:"notSent"};
  const result=await call(op.method,op.params);
  return result?.ok===true ? {ok:true} : {error:result?.ok===false ? "notSent" : "uncertain"};
}
