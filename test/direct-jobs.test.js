import test from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { toolHub } from "../src/tool-hub.js";
import { directJobs } from "../src/direct-jobs.js";

const folder={id:7,path:realpathSync(".")};
const task={agent:"cli:codex",project:7,path:folder.path,brief:"Fix search"};
const valid=()=>true;
const linked=()=>[folder];
const detect=async()=>[{id:task.agent,name:"Codex",installed:true},{id:"cli:kiro",installed:false}];

test("CLI without Orca requires approval, saves usage once and consumes its ticket",async()=>{
  let approved=false,calls=0;
  const state={},done=Promise.withResolvers();
  const hub=toolHub({initial:{},linked,detect,local:valid,withOrca:false,
    approve:()=>approved,change:done.resolve,save:async(k,v)=>{state[k]=v;},
    execute:async()=>{calls++;return {ok:true,message:"tests passed",usage:{costUsd:2.5}};}});
  const {ticket,agents}=await hub.options(true);
  assert.deepEqual(agents.map(a=>a.id),[task.agent]);
  const send=()=>hub.submit({...task,ticket},valid);
  assert.equal((await send()).error,"cancelled");
  assert.equal(calls,0);
  approved=true;
  assert.equal((await send()).direct,true);
  assert.equal((await send()).error,"changed");
  await done.promise;
  assert.equal(calls,1);
  assert.equal((await hub.usage.command()).records[0].cost,2.5);
  assert.equal(state.directJobs[0].message,"tests passed");
  hub.close();
});

test("a changed folder invalidates a CLI draft before confirmation",async()=>{
  let folders=linked();
  const hub=toolHub({initial:{},linked:()=>folders,detect,local:valid,withOrca:false,
    approve:()=>assert.fail(),execute:()=>assert.fail()});
  const {ticket}=await hub.options(true);
  folders=[];
  assert.equal((await hub.submit({...task,ticket},valid)).error,"changed");
});

function fixture(options) {
  const done=Promise.withResolvers();
  const jobs=directJobs({linked,baseline:async()=>null,save:async()=>{},record:async()=>{},
    change:done.resolve,...options});
  return {jobs,done:done.promise};
}
test("cancellation aborts the CLI and restart does not reissue an interrupted job",async()=>{
  let copy;
  const {jobs,done}=fixture({save:async data=>{copy=data;},
    run:({signal})=>new Promise(resolve=>signal.onabort=()=>resolve({ok:false}))});
  const {sessionKey}=await jobs.start(task,valid);
  const restored=fixture({initial:copy});
  assert.equal(restored.jobs.snapshot().agents[0].error,"interrupted");
  assert.ok(jobs.cancel(sessionKey).ok);
  await done;
  assert.equal(jobs.snapshot().agents[0].error,"cancelled");
  assert.equal(jobs.snapshot().rows[0].state,"error");
});
test("only queue sees the completion marker, usage storage failure remains visible",async()=>{
  const marker="LINKER_OK_"+"a".repeat(32);
  const {jobs,done}=fixture({run:async()=>({ok:true,message:"x".repeat(17000)+"\n"+marker}),
    record:async()=>({error:"storage"})});
  const {sessionKey}=await jobs.start(task,valid);
  await done;
  const {rows,agents}=jobs.snapshot();
  assert.ok(rows[0].lastAssistantMessage.endsWith(marker));
  assert.equal(agents[0].path,undefined);
  const review=await jobs.review(sessionKey);
  assert.ok(review.truncated && review.usageMissing);
  assert.ok(!review.message.includes(marker));
});

test("a cancelled start during persistence leaves no phantom job after restart",async()=>{
  let allowed=true,stored=[],sends=0;
  const {jobs}=fixture({save:async data=>{stored=data;allowed=false;},run:()=>sends++});
  assert.equal((await jobs.start(task,()=>allowed)).error,"changed");
  assert.equal(sends,0);
  assert.deepEqual(stored,[]);
});

test("failed start at the history limit does not evict an existing result",async()=>{
  const initial=Array.from({length:60},(_,i)=>({...task,id:String(i),startedAt:1,endedAt:2}));
  const {jobs}=fixture({initial,save:async()=>{throw new Error("disk full");}});
  const result=await jobs.start(task,valid);
  assert.equal(jobs.snapshot().agents.length,60);
  assert.equal(result.error,"storage");
});

test("an unsaved completion cannot advance the queue",async()=>{
  const gate=Promise.withResolvers(),saving=Promise.withResolvers();
  const {jobs,done}=fixture({run:async()=>({ok:true,message:"Done"}),
    save:async rows=>{if(rows[0].endedAt){saving.resolve();await gate.promise;throw Error("disk full");}}});
  await jobs.start(task,valid);
  await saving.promise;
  const before=jobs.snapshot().rows[0].state;
  gate.resolve();
  await done;
  assert.equal(before,"working");
  assert.equal(jobs.snapshot().rows[0].state,"error");
});
