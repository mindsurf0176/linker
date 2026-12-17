import test from "node:test";
import assert from "node:assert/strict";
import { orcaReplies } from "../src/orca-reply.js";
import { orcaStatus } from "../src/orca-status.js";

async function fixture() {
  const folders=[{id:2,path:process.cwd()}];
  const agent={kind:"chat",worktreeId:"repo::"+process.cwd(),hostId:"local",state:"done",paneKey:"pane",orcaSessionId:"private-id",title:"Test"};
  const list=async()=>({ok:true,result:{agents:[agent]}});
  const page={sessionId:agent.orcaSessionId,fence:1,epoch:"one",working:false,items:[],actionablePromptIds:[]};
  const sent=[];
  const call=async(method,params)=>{
    if(method==="agentSession.history")return {page};
    if(method==="agentSession.item")return {item:{body:{kind:"approval"}}};
    sent.push({method,params});
    return {ok:true};
  };
  const {jump}= (await orcaStatus(folders,list)).agents[0];
  const reply=orcaReplies(async()=>call,list);
  const run=(data,valid=()=>true)=>reply(folders,jump,valid,data);
  return {agent,page,sent,run,folders};
}

test("Orca queues ordinary replies once and hides session identifiers",async()=>{
  const {page,agent,sent,run}=await fixture();
  agent.state="working";
  page.working=true;
  const draft=await run();
  assert.ok(draft.queued);
  assert(!JSON.stringify(draft).includes(agent.orcaSessionId));
  const data={ticket:draft.ticket,answers:["첫 줄\n둘째 줄"]};
  const out=await Promise.all([run(data),run(data)]);
  assert.equal(out.filter(r=>r.ok).length,1);
  assert.equal(sent.length,1);
  assert.equal(sent[0].params.delivery,"queue-if-active");
  assert.equal(sent[0].params.envelope.sessionId,agent.orcaSessionId);
  assert.equal(sent[0].params.body.blocks[0].text,data.answers[0]);
});

test("Orca replies to the pending question only, never an approval",async()=>{
  const {page,agent,sent,run}=await fixture();
  agent.state="waiting";
  const block={name:"request_user_input_async",type:"tool-call",callId:"test",input:{questions:[{title:"색?",options:["파랑","초록"]}]}};
  page.items=[{body:{role:"assistant",blocks:[block]}}];
  const draft=await run();
  assert.deepEqual(draft.questions,block.input.questions);
  block.callId="new";
  assert.equal((await run({ticket:draft.ticket,answers:["초록"]})).error,"changed");
  assert.equal(sent.length,0);
  const {ticket}=await run();
  assert.ok((await run({ticket,answers:["직접 입력"]})).ok);
  assert.equal(sent[0].params.body.blocks[0].text,"> 색?\n\n직접 입력");
  assert(!sent[0].params.delivery);
  page.actionablePromptIds=["approval"];
  assert.equal((await run()).error,"unsupported");
  assert.equal(sent.length,1);
});

test("Orca rejects empty, stale, unlinked, or untrusted replies",async()=>{
  for(const mutate of [
    f=>{f.page.fence++;},f=>{f.agent.kind="terminal";},f=>{f.agent.hostId="remote";},
    f=>{f.folders.length=0;},f=>{f.data.answers=["  "];},f=>{f.data.answers=["a".repeat(4001)];},
    f=>{f.valid=false;},f=>{f.agent.state="blocked";}
  ]) {
    const f=await fixture();
    f.valid=true;
    f.data={ticket:(await f.run()).ticket,answers:["reply"]};
    mutate(f);
    assert.ok((await f.run(f.data,()=>f.valid)).error);
    assert.equal(f.sent.length,0);
  }
});

test("revision requests reject an obsolete reviewed turn before composing or sending",async()=>{
  const {agent,folders,sent}=await fixture();
  agent.updatedAt=100;
  const list=async()=>({ok:true,result:{agents:[agent]}});
  const {jump,receipt}=(await orcaStatus(folders,list)).agents[0];
  const reply=orcaReplies(async()=>async(method,params)=>{
    if (method==="agentSession.history") return {page:{sessionId:agent.orcaSessionId,fence:1,items:[],actionablePromptIds:[]}};
    sent.push(params);
  },list);
  const draft=await reply(folders,jump,()=>true,undefined,receipt);
  assert.ok(draft.ticket);
  agent.updatedAt++;
  assert.equal((await reply(folders,jump,()=>true,{ticket:draft.ticket,answers:["revise"]})).error,"changed");
  assert.equal((await reply(folders,jump,()=>true,undefined,receipt)).error,"changed");
  assert.equal(sent.length,0);
});
