import test from "node:test";
import assert from "node:assert/strict";
import { activateTab } from "../src/orca-navigation.js";
import { openOrca, orcaStatus, orcaTransitions } from "../src/orca-status.js";

const folders = [{id:7,path:process.cwd()}];
const agent = {hostId:"local",worktreeId:"id::"+process.cwd(),state:"working",title:"작업\n검토",agent:"codex",
  updatedAt:1730000000000,orcaSessionId:"secret",lastAssistantMessage:"secret"};
const list = (...agents)=>async()=>({ok:true,result:{agents,truncated:true}});

test("Orca returns only linked local worktree display fields, prioritizing input requests",async()=>{
  const result = await orcaStatus(folders,list(agent,...["done","blocked","waiting","other"].map(state=>({...agent,state})),
    {...agent,hostId:"remote"},{...agent,worktreeId:"folder:abc"},{...agent,worktreeId:agent.worktreeId+"/src"}));
  assert.deepEqual(result.agents.map(a=>a.state),["blocked","waiting","working","done"]);
  assert.deepEqual(result.agents[2],{project:7,agent:"codex",state:"working",title:"작업 검토",updatedAt:new Date(agent.updatedAt).toISOString()});
  assert.equal(result.truncated,true);
  assert.ok(!JSON.stringify(result).includes("secret"));
});

test("Orca distinguishes no links, empty results and unavailable CLI without keeping stale work",async()=>{
  let calls = 0;
  const fail = async()=>{calls++; throw Object.assign(new Error("private"),{code:"ENOENT"});};
  assert.deepEqual(await orcaStatus([],fail),{projects:[],agents:[]});
  assert.equal(calls,0);
  assert.deepEqual(await orcaStatus(folders,fail),{projects:[7],agents:[],offline:"missing"});
  assert.equal((await orcaStatus(folders,async()=>({ok:false}))).offline,"offline");
  assert.deepEqual((await orcaStatus(folders,list())).agents,[]);
});

test("Orca jump follows the exact local session after reorder and rejects stale or unlinked rows",async()=>{
  const a = {...agent,kind:"chat",paneKey:"first"};
  const b = {...a,orcaSessionId:"second",paneKey:"another"};
  const {agents} = await orcaStatus(folders,list(a,b));
  const {jump} = agents[0];
  assert.notEqual(jump,agents[1].jump);
  assert.ok(!JSON.stringify(agents).includes("secret"));
  const called = [];
  const activate = async target=>{called.push(target.orcaSessionId);return true;};
  for (const stale of [b,{...a,hostId:"remote"},{...a,paneKey:"other"},{...a,worktreeId:a.worktreeId+"/src"}]) {
    assert.equal(await openOrca(folders,jump,()=>true,list(stale),activate),false);
  }
  assert.equal(await openOrca(folders,jump,()=>false,list(a),activate),false);
  assert.equal(await openOrca(folders,"secret",()=>true,list(a),activate),false);
  assert.equal(await openOrca(folders,jump,()=>true,list(b,a),activate),true);
  assert.deepEqual(called,["secret"]);
});

test("Orca requires one matching tab and confirms activation before showing the app",async()=>{
  for (const kind of ["chat","terminal"]) {
    const target = {...agent,kind,paneKey:"parent:leaf"};
    const tab = kind==="chat" ? {type:"agent-session",id:"tab",sessionId:"secret"} :
      {type:"terminal",id:"tab",parentTabId:"parent",leafId:"leaf"};
    let tabs = [tab,tab], activeTabId = "other", shown = 0, requests = 0;
    const request = async()=>async(method,params)=>{
      if (method==="session.tabs.list") return {tabs};
      assert.equal(method,"session.tabs.activate");
      assert.equal(params.tabId,"tab");
      assert.equal(params.leafId,kind==="terminal"?"leaf":undefined);
      requests++;
      return {activeTabId};
    };
    const jump = (valid=true)=>activateTab(target,()=>valid,request,async()=>shown++,async()=>true);
    assert.equal(await jump(),false);
    tabs = [{...tab,sessionId:"other",leafId:"other"}];
    assert.equal(await jump(),false);
    tabs.push(tab);
    assert.equal(await jump(false),false);
    assert.equal(requests,0);
    assert.equal(await jump(),false);
    assert.equal(shown,0);
    activeTabId = "tab";
    assert.equal(await jump(),true);
    assert.equal(shown,1);
  }
});

test("Orca notifications use a per-folder baseline and group blocked and waiting",()=>{
  const update = orcaTransitions();
  const scan = (...states)=>update(folders,{agents:states.map((state,i)=>({state,project:7,jump:String(i)}))}).map(row=>row.state);
  assert.deepEqual(scan("done","working","waiting"),[]);
  assert.deepEqual(scan("done","blocked","waiting","waiting"),["blocked","waiting"]);
  assert.deepEqual(scan("done","waiting","blocked","blocked"),[]);
  assert.deepEqual(scan("working","working","done"),["done"]);
  assert.deepEqual(scan("done","waiting","done"),["done","waiting"]);
  assert.deepEqual(scan("done","waiting","done"),[]);
});

test("Orca alerts never infer completion from missing rows and discard changed links",()=>{
  const update = orcaTransitions();
  const row = {project:7,jump:"session",state:"working"};
  update(folders,{agents:[row]});
  assert.deepEqual(update(folders,{offline:"offline",agents:[]}),[]);
  assert.deepEqual(update(folders,{truncated:true,agents:[]}),[]);
  row.state="done";
  assert.deepEqual(update(folders,{agents:[row]}),[row]);
  row.state="working";
  update(folders,{agents:[row]});
  row.state="waiting";
  assert.deepEqual(update([{id:7,path:"another"}],{agents:[row]}),[]);
  update([],{agents:[]});
  row.state="done";
  assert.deepEqual(update(folders,{agents:[row]}),[]);
});

test("Orca can acknowledge a jump before the host switches the active tab",async()=>{
  const target={...agent,kind:"chat"};
  const tabs=[{type:"agent-session",id:"requested",sessionId:agent.orcaSessionId}];
  let reads=0, switches=0, shown=0;
  const request=async()=>async method=>{
    if (method==="session.tabs.activate") { switches++; return {activeTabId:"previous"}; }
    return {tabs,activeTabId:++reads===3 ? "requested" : "previous"};
  };
  assert.equal(await activateTab(target,()=>true,request,async()=>shown++,async()=>true),true);
  assert.deepEqual([reads,switches,shown],[3,1,1]);
});

test("Orca selects the linked workspace only after matching a tab, and stops on refusal",async()=>{
  const calls=[];
  const request=async()=>async method=>{
    calls.push(method);
    return {tabs:[{type:"agent-session",id:"requested",sessionId:agent.orcaSessionId}]};
  };
  const select=async worktree=>{calls.push(worktree);return false;};
  assert.equal(await activateTab({...agent,kind:"chat"},()=>true,request,()=>assert.fail(),select),false);
  assert.deepEqual(calls,["session.tabs.list","id:"+agent.worktreeId]);
});
