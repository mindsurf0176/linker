import test from "node:test";
import assert from "node:assert/strict";
import { createUsage, priceUsage } from "../src/usage.js";

const start=new Date(2026,5,30,18).getTime();
function setup() {
  let state,time=start,projects=[7,8],fail=false;
  const alerts=[];
  const restart=()=>createUsage({initial:state,getProjects:()=>projects,
    now:()=>time,save:async s=>{if(fail)throw new Error();state=s;},onAlert:a=>alerts.push(a)});
  return {...restart(),restart,alerts,change:t=>{time=t;},unlink:()=>{projects=[8];},fail:f=>{fail=f;},
    stored:()=>state};
}
const job=(id,usage={},extras={})=>({id,project:7,agent:"cli:codex",startedAt:start-90000,endedAt:start,usage,...extras});
const prices={agent:"cli:codex",plan:"api",input:5,output:20,cacheRead:1,cacheWrite:2};

test("reported amount wins, cache tokens are counted separately, incomplete metrics never become free",()=>{
  assert.deepEqual(priceUsage(job("a",{input:1000000,output:500000,cacheWrite:100000,cacheRead:200000}),[prices]),
    {kind:"estimate",cost:15.4});
  assert.deepEqual(priceUsage(job("a",{input:100,output:0,costUsd:0}),[prices]),{kind:"reported",cost:0});
  assert.deepEqual(priceUsage(job("a",{input:100}),[prices]),{kind:"unknown",cost:null});
  assert.equal(priceUsage(job("a",{input:10,output:1,cacheRead:10}),[{...prices,cacheRead:undefined}]).kind,"unknown");
});

test("usage persists only permitted fields and deduplicates concurrent delivery without dropping other models",async()=>{
  const {record,command,stored,unlink}=setup();
  const a=job(1,{model:"one",input:12,output:2,token:"SECRET"},{brief:"SECRET",message:"SECRET"});
  const b=job(2,{model:"two"},{agent:"codex",project:8});
  await Promise.all([record(a),record(b),record(a)]);
  assert.doesNotMatch(JSON.stringify(stored()),/SECRET/);
  const {records}=await command();
  assert.equal(records.length,2);
  assert.equal(records[0].endedAt-records[0].startedAt,90000);
  assert.equal(records[1].usage.model,"two");
  assert.equal(records[1].cost,null);
  unlink();
  assert.deepEqual((await command()).records.map(r=>r.project),[8]);
  assert.equal((await record(a)).error,"invalid");
});

test("subscription fees count once, model-specific rates override the plan, budgets alert once per threshold and month",async()=>{
  const u=setup();
  await u.command({action:"budget",budget:100});
  await u.command({action:"rates",rate:{agent:"cli:codex",plan:"subscription",fee:79}});
  await u.record(job("one",{costUsd:500}));
  await u.record(job("two",{costUsd:400}));
  assert.equal((await u.command()).cost,79);
  await u.command({action:"rates",rate:{...prices,model:"api"}});
  await u.record(job("three",{model:"api",input:200000,output:0}));
  assert.equal((await u.command()).cost,80);
  const next=u.restart();
  await next.command();
  await next.record(job("four",{model:"api",costUsd:25}));
  assert.equal((await next.command()).cost,105);
  assert.deepEqual(u.alerts.map(a=>a.percent),[80,100]);
  const later=new Date(2026,6,1,2).getTime();
  u.change(later);
  assert.equal((await next.command()).cost,79);
  await next.record(job("five",{model:"api",costUsd:10},{endedAt:later}));
  assert.deepEqual(u.alerts.map(a=>a.percent),[80,100,80]);
});

test("manual import is atomic, validated and removable; direct records cannot be removed by import",async()=>{
  const u=setup();
  const add=rows=>u.command({action:"import",rows});
  const row=job("one",{input:0,costUsd:0},{endedAt:new Date(start).toISOString()});
  for (const bad of [{project:1},{agent:"bad\noption"},{endedAt:"bad"},{usage:{input:-1}},
    {usage:{input:1.2}},{usage:{costUsd:Infinity}},{usage:{model:12}}]) {
    assert.equal((await add([row,{...row,...bad}])).error,"invalid");
  }
  assert.equal((await u.command()).records.length,0);
  await u.record(row);
  const direct=(await u.command()).records[0];
  assert.equal((await u.command({action:"remove",id:direct.id})).error,"invalid");
  assert.equal((await add([row,row])).added,1);
  assert.equal((await add([row])).error,"duplicate");
  const manual=(await u.command()).records.find(r=>r.source==="manual");
  assert.equal((await u.command({action:"remove",id:manual.id})).records.length,1);
});

test("failed storage keeps previous usage and does not emit phantom alerts",async()=>{
  const u=setup();
  await u.command({action:"budget",budget:5});
  u.fail(true);
  assert.equal((await u.record(job(1,{costUsd:9}))).error,"storage");
  assert.equal((await u.command()).cost,0);
  assert.equal(u.alerts.length,0);
  u.fail(false);
  assert.equal((await u.record(job(1,{costUsd:9}))).ok,true);
  assert.equal(u.alerts.length,1);
});

test("imports count only retained entries at the history limit",async()=>{
  const u=setup();
  const add=rows=>u.command({action:"import",rows});
  for (let i=0;i<6;i++) await add(Array.from({length:500},(_,j)=>job(i*500+j,{}, {endedAt:start-50})));
  const old=job("old",{},{endedAt:start-100});
  const mixed=await add([old,job("new",{})]);
  assert.equal(mixed.added,1);
  assert.equal(mixed.records.length,3000);
  assert.equal((await add([old])).error,"expired");
});
