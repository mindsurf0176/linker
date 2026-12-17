import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { createQueue } from "../src/queue.js";

const task={project:1,agent:"codex",brief:"Implement examples"};
function fixture(options={}) {
  const folders=[{id:1,path:resolve("sample")},{id:2,path:resolve("sample/nested")}];
  const saves=[], sent=[];
  const queue=createQueue({
    getFolders:()=>folders,
    save:async data=>saves.push(data),
    launch:async job=>{
      sent.push(job);
      return {ok:true,sessionKey:"private-"+sent.length};
    },
    ...options
  });
  const command=(action,id)=>queue.command({action,id});
  const add=(...jobs)=>queue.command({action:"add",jobs});
  const row=(index=0,state="done",lastAssistantMessage="result "+index+"\n"+sent[index].brief.split("\n").at(-1))=>({
    project:sent[index].project,sessionKey:"private-"+(index+1),state,lastAssistantMessage
  });
  const tick=(...agents)=>queue.tick({agents});
  return {queue,folders,saves,sent,command,add,row,tick};
}

test("starts only on command, advances exactly once with verified marker, keeps context private",async()=>{
  const {add,command,saves,sent,row,tick}=fixture({getJump:key=>key==="private-1"?"opaque":null});
  await add(task);
  await add({...task,handoff:true});
  await tick();
  assert.equal(sent.length,0);
  const [view]=await Promise.all([command("start"),command("start")]);
  assert.equal(sent.length,1);
  assert.equal(view.jobs[0].jump,"opaque");
  assert.equal(saves.at(-2).jobs[0].state,"launching");
  assert.match(sent[0].brief,/LINKER_OK_[a-f0-9]{32}$/);
  const done=await tick(row());
  assert.equal(sent.length,2);
  assert.match(sent[1].brief,/result 0/);
  assert.equal(done.jobs[0].state,"done");
  assert.doesNotMatch(JSON.stringify(done),/result 0|private-|LINKER_OK|sample/);
  assert.equal((await tick(row(1))).running,false);
  assert.deepEqual((await command("clear")).jobs,[]);
});

test("parallel agents use distinct declared scopes and all must finish before group advances",async()=>{
  const {add,command,sent,row,tick}=fixture();
  for (const [left,right] of [["SRC/","src/lib"],["café","CAFE\u0301"],["bin","bin"]]) {
    assert.equal((await add({...task,paths:[left]},{...task,paths:[right]})).error,"overlap");
  }
  assert.equal((await add(task,{...task,project:2})).error,"overlap");
  for (const path of ["../src","./src","/abs","**/*","src/../dir","x\ny"]) {
    assert.equal((await add({...task,paths:[path]})).error,"invalid");
  }
  await add({...task,paths:["src"]},{...task,agent:"kiro",paths:["src-old/"]});
  await add({...task,handoff:true});
  await command("start");
  assert.equal(sent.length,2);
  await tick(row(),row(1,"working"));
  assert.equal(sent.length,2);
  await tick(row(1));
  assert.equal(sent.length,3);
  assert.match(sent[2].brief,/result 0\nresult 1/);
  assert.equal((await tick(row(2,"done",row().lastAssistantMessage))).jobs[2].state,"review");
});

test("waiting, failure, missing status and unmarked completion cannot step over a gate",async()=>{
  for (const state of ["waiting","blocked","error","missing","offline","stale","truncated","done"]) {
    const {add,command,sent,row,tick,queue}=fixture();
    await add(task); await add(task);
    await command("start");
    const snapshot={agents:[row(0,state,"Needs approval")]};
    if (["offline","stale","truncated"].includes(state)) {
      snapshot.agents=[row()];
      if (state==="stale") snapshot.checkedAt=Date.now()-40000;
      else snapshot[state]=true;
    }
    const result=await queue.tick(snapshot);
    assert.equal(result.running,false,state);
    assert.equal((await command("start")).error,"review");
    if (state==="done") await command("confirm",result.jobs[0].id);
    else if (state==="error") await command("skip",result.jobs[0].id);
    else await tick(row());
    assert.equal(sent.length,1);
    await command("start");
    assert.equal(sent.length,2);
  }
});

test("restart is paused, never replays unknown sends and rechecks folder identity",async()=>{
  const {add,command,saves}=fixture();
  await add(task); await add(task); await command("start");
  const recovering=fixture({initial:saves.at(-2)});
  const first=await recovering.command("list");
  assert.equal(first.running,false);
  assert.equal(first.jobs[0].state,"failed");
  await recovering.command("start");
  assert.equal(recovering.sent.length,0);
  const restored=fixture({initial:saves.at(-1)});
  assert.equal((await restored.command("list")).jobs[0].state,"blocked");
  restored.folders[0].path=resolve("different");
  await restored.tick();
  await restored.command("skip",first.jobs[0].id);
  assert.equal((await restored.command("start")).error,"changed");
  assert.equal(restored.sent.length,0);
});

test("handoff never crosses projects or a skipped or removed predecessor",async()=>{
  const {add,command,sent,tick,row}=fixture();
  assert.equal((await add({...task,handoff:true})).error,"handoff");
  const id=(await add(task)).jobs[0].id;
  assert.equal((await add({...task,project:2,handoff:true})).error,"handoff");
  await add({...task,handoff:true});
  assert.equal((await command("remove",id)).error,"handoff");
  await command("start");
  await tick(row(0,"done","no success marker"));
  await command("skip",id);
  assert.equal((await command("start")).error,"handoff");
  assert.equal(sent.length,1);
});

test("failed persistence, rejected launch and uncertain receipt cannot dispatch twice",async()=>{
  const failed=fixture({save:async data=>{
    if (data.running) throw new Error("disk");
  }});
  await failed.add(task);
  assert.equal((await failed.command("start")).error,"storage");
  assert.equal(failed.sent.length,0);
  for (const send of [async()=>{throw new Error();},async()=>({ok:true})]) {
    let calls=0;
    const f=fixture({launch:job=>{calls++; return send(job);}});
    await f.add(task); await f.add(task);
    const result=await f.command("start");
    assert.equal(result.running,false);
    assert.equal(result.jobs[0].error,"uncertain");
    await f.command("start");
    assert.equal(calls,1);
  }
});

test("pause cancels launch validity immediately and snapshots started before dispatch are ignored",async()=>{
  for (const pause of [false,true]) {
    const started=Promise.withResolvers(), release=Promise.withResolvers();
    const {add,command,tick,queue}=fixture({launch:async(job,valid)=>{
      started.resolve(valid);
      await release.promise;
      return {ok:true,sessionKey:"new"};
    }});
    await add(task);
    const launching=command("start");
    const valid=await started.promise;
    const early=tick();
    assert.equal(early,tick());
    const paused=pause && command("pause");
    assert.equal(valid(),!pause);
    release.resolve();
    await Promise.all([launching,early,paused]);
    const result=await queue.tick({startedAt:Date.now()-1000,agents:[]});
    assert.equal(result.jobs[0].state,"working");
    assert.equal(result.running,!pause);
    queue.close();
    assert.equal(valid(),false);
  }
});

test("pause during approval cancels the start; repeated starts never resend",async()=>{
  const {queue,add,command,sent}=fixture();
  await add({...task,agent:"cli:codex"});
  const gate=Promise.withResolvers(),prompt=Promise.withResolvers();
  const start=approve=>queue.command({action:"start"},approve);
  const pending=start(direct=>{prompt.resolve(direct);return gate.promise;});
  assert.deepEqual(await prompt.promise,[{project:1,agent:"cli:codex"}]);
  const paused=command("pause");
  gate.resolve(true);
  assert.equal((await pending).error,"paused");
  await paused;
  assert.equal((await start(()=>false)).running,false);
  assert.equal(sent.length,0);
  await Promise.all([start(()=>true),start(()=>assert.fail("duplicate confirmation"))]);
  assert.equal(sent.length,1);
});
