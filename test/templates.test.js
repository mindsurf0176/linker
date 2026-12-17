import test from "node:test";
import assert from "node:assert/strict";
import { createTemplates } from "../src/templates.js";
import { createQueue } from "../src/queue.js";

const template={version:1,name:"점검",steps:[{brief:"확인",approval:false},{brief:"검토",approval:true}]};
const create=()=>createTemplates({save:async()=>{}});
const sequence={action:"template",template,task:"Fix regression",project:1,agent:"cli:codex",handoff:true};
const folders=[{id:1,path:process.cwd()}];
function queueFixture(options={}) {
  const persisted=[],started=[];
  const queue=createQueue({getFolders:()=>folders,save:async state=>persisted.push(state),
    launch:async job=>{started.push(job);return {ok:true,sessionKey:"test"+started.length};},...options});
  const finish=()=>queue.tick({offline:true,truncated:true,agents:[{
    project:1,state:"done",sessionKey:"test"+started.length,
    lastAssistantMessage:"Report\n"+started.at(-1).marker
  }]});
  return {started,persisted,command:queue.command,finish,queue};
}

test("five localized presets and immutable bundled records",async()=>{
  const {command}=create();
  const ko=(await command({action:"list"})).templates;
  const en=(await command({action:"list",lang:"en"})).templates;
  assert.deepEqual(ko.map(t=>t.id),["bug","feature","refactor","release","review"]);
  for (const [i,row] of ko.entries()) {
    assert.notEqual(en[i].template.name,row.template.name);
    assert.deepEqual((await command({action:"parse",json:JSON.stringify(row.template)})).template,row.template);
    assert.equal((await command({action:"delete",id:row.id})).error,"invalid");
    assert.equal((await command({action:"save",id:row.id,template})).error,"invalid");
  }
  const release=ko.find(t=>t.id==="release").template;
  assert.ok(release.steps.at(-1).approval);
  assert.match(release.steps.at(-1).brief,/하지 마세요/);
});

test("import previews without persistence, edits survive restart and failed saves roll back",async()=>{
  let saved,fail=false;
  const save=async value=>{if (fail) throw new Error();saved=value;};
  const {command}=createTemplates({save});
  const parsed=await command({action:"parse",json:JSON.stringify(template)});
  assert.deepEqual(parsed.template,template);
  assert.equal(saved,undefined);
  const {selected:id}=await command({action:"save",template});
  assert.ok(id);
  await command({action:"save",id,template:{...template,name:"다시 확인"}});
  const restarted=createTemplates({initial:saved,save});
  assert.equal((await restarted.command({action:"list"})).templates.at(-1).template.name,"다시 확인");
  fail=true;
  assert.equal((await restarted.command({action:"delete",id})).error,"storage");
  fail=false;
  assert.equal((await restarted.command({action:"delete",id})).templates.length,5);
  assert.equal(saved.length,0);
});

test("portable templates reject identities, commands, malformed input and excessive size",async()=>{
  const {command}=create();
  for (const json of ["{"," ".repeat(131073),...[{...template,agent:"codex"},{...template,version:2},
    {...template,steps:[{brief:"hi",approval:false,command:"run"}]}, {...template,steps:[]},
    {...template,steps:[{brief:"a\0b",approval:false}]}, {...template,steps:Array(13).fill(template.steps[0])}
  ].map(t=>JSON.stringify(t))]) {
    assert.equal((await command({action:"parse",json})).error,"invalid");
  }
});

test("template queue insert is all-or-nothing and separate from user start",async()=>{
  const {command,started,persisted}=queueFixture();
  for (const changes of [{task:" "},{project:3},{agent:"cli:bad:cmd"},{template:{...template,steps:[template.steps[0],{}]}}]) {
    assert.equal((await command({...sequence,...changes})).error,"invalid");
  }
  assert.equal(persisted.length,0);
  const {jobs}=await command(sequence);
  assert.equal(persisted.length,1);
  assert.equal(jobs.length,2);
  assert.notEqual(jobs[0].group,jobs[1].group);
  assert.equal(jobs[0].handoff,false);
  assert.equal(jobs[1].handoff,true);
  assert.equal(started.length,0);
  const failing=queueFixture({save:async()=>{throw new Error();}});
  assert.equal((await failing.command(sequence)).error,"storage");
  assert.equal((await failing.command({action:"list"})).jobs.length,0);
});

test("direct CLI results work offline from Orca and approval survives restart without auto dispatch",async()=>{
  const {command,started,persisted,finish}=queueFixture();
  const {jobs}=await command(sequence);
  await command({action:"start"});
  assert.equal((await command(sequence)).error,"running");
  assert.equal((await command({action:"add",jobs:[sequence]})).error,"running");
  const paused=await finish();
  assert.equal(paused.running,false);
  assert.deepEqual(paused.jobs.map(j=>j.state),["done","approval"]);
  assert.equal(started.length,1);
  const next=queueFixture({initial:persisted.at(-1)});
  assert.equal((await next.command({action:"start"})).error,"review");
  assert.equal((await next.command({action:"clear"})).jobs.length,2);
  assert.equal((await next.command({action:"approve",id:jobs[1].id})).jobs[1].state,"pending");
  assert.equal(next.started.length,0);
  await next.command({action:"start"});
  assert.match(next.started[0].brief,/Report/);
});
