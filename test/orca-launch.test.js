import test from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { orcaLauncher } from "../src/orca-launch.js";

const path=realpathSync(".");
const folders=[{id:7,path}];
const worktree={id:"repo::"+path,path,hostId:"local"};
const agent={id:"codex",name:"Codex",default:true};
const tab={sessionId:"new",type:"agent-session",agent:"codex"};
const valid=()=>true;

async function setup(overrides={}) {
  const commands=[], sends=[];
  let launched=false;
  const command=async (...args)=>{
    commands.push(args);
    if (args[0]==="worktree") return {worktree:{...worktree,...overrides.workspace}};
    if (args[1]==="installed") return {agents:[agent]};
    assert.deepEqual(args,["agent","launch","--worktree","id:"+worktree.id,"--agent","codex","--surface","chat"]);
    launched=true;
    return {worktreeId:worktree.id,outcome:{kind:"structured",sessionId:"new"},...overrides.launch};
  };
  const connect=async()=>async(method,params)=>{
    if (method==="session.tabs.list") return {tabs:launched?[{...tab,...overrides.tab}]:overrides.before || []};
    if (method==="agentSession.history") return {page:{sessionId:"new",fence:1,items:[],working:false,...overrides.history}};
    assert.equal(method,"agentSession.send");
    sends.push(params);
    return overrides.lost ? undefined : {ok:true};
  };
  const launch=orcaLauncher(command,connect,undefined,overrides.forQueue);
  const {ticket,agents}=await launch(folders,valid);
  assert.equal(agents[0].preferred,true);
  const request={ticket,project:7,agent:"codex",brief:"비공개 작업 내용"};
  return {commands,sends,run:(changes={},linked=folders,check=valid)=>launch(linked,check,{...request,...changes})};
}

test("launch sends the brief once over the session socket and never in CLI arguments",async()=>{
  const {commands,sends,run}=await setup();
  const [first,second]=await Promise.all([run(),run()]);
  assert.deepEqual(first,{ok:true});
  assert.equal(second.error,"busy");
  assert.equal((await run()).error,"changed");
  assert.equal(sends.length,1);
  assert.equal(sends[0].envelope.sessionId,"new");
  assert.match(JSON.stringify(sends),/비공개 작업 내용/);
  assert.doesNotMatch(JSON.stringify(commands),/비공개/);
});

test("launch requires the offered agent, live folder and a valid brief",async()=>{
  const {commands,run}=await setup();
  for (const changes of [{project:8},{agent:"other"},{ticket:"bad"},{brief:" "},{brief:"a".repeat(4001)}]) {
    assert.ok((await run(changes)).error);
  }
  assert.equal((await run({},[{id:7,path:"/other"}])).error,"changed");
  assert.equal((await run({},folders,()=>false)).error,"changed");
  assert.ok(!commands.some(c=>c[1]==="launch"));
});

test("launch refuses remote, archived, bare or different worktrees",async()=>{
  for (const workspace of [{hostId:"remote"},{isArchived:true},{isBare:true},{id:"repo::/",path:"/"}]) {
    const {commands,run}=await setup({workspace});
    assert.equal((await run()).error,"workspace");
    assert.ok(!commands.some(c=>c[1]==="launch"));
  }
});

test("launch never sends to a fallback, mismatched, reused or active session",async()=>{
  for (const options of [
    {launch:{outcome:{kind:"terminal"}}},{launch:{worktreeId:"other"}},{before:[tab]},
    {tab:{agent:"other"}},{tab:{sessionId:"other"}},{history:{working:true}},
    {history:{items:[{}]}},{history:{queuedMessages:[{}]}},{history:{actionablePromptIds:["id"]}}
  ]) {
    const {sends,run}=await setup(options);
    assert.equal((await run()).error,"notSent");
    assert.equal(sends.length,0);
  }
});

test("missing send receipt consumes the ticket without retry",async()=>{
  const {sends,run}=await setup({lost:true});
  assert.equal((await run()).error,"uncertain");
  assert.equal((await run()).error,"changed");
  assert.equal(sends.length,1);
});

test("queue launch binds the same private session key as a fresh Orca status read",async()=>{
  const {orcaStatus}=await import("../src/orca-status.js");
  const {run}=await setup({forQueue:true});
  const launched=await run();
  assert.equal(launched.ok,true);
  const rows=[];
  const list=async()=>({ok:true,result:{agents:["other","new"].map(orcaSessionId=>({
    hostId:"local",worktreeId:worktree.id,kind:"chat",state:"done",agent:"codex",
    orcaSessionId,paneKey:"opaque",updatedAt:42,lastAssistantMessage:"result-"+orcaSessionId
  }))}});
  const snapshot=await orcaStatus(folders,list,undefined,undefined,rows);
  assert.equal(rows.find(a=>a.sessionKey===launched.sessionKey).lastAssistantMessage,"result-new");
  assert.equal(new Set(rows.map(a=>a.sessionKey)).size,2);
  assert.doesNotMatch(JSON.stringify(snapshot),/sessionKey|result-new|result-other/);
});
