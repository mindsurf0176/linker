import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resumeContext } from "../public/resume.js";
import { githubHealth } from "../src/health.js";

function repository(t,url="git@github.com:Example/Linker.git") {
  const root=realpathSync(mkdtempSync(join(process.env.LINKER_TEST_TMPDIR || tmpdir(),"health-")));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",["-c","core.hooksPath="+devNull,...args],{cwd:root,stdio:"pipe"});
  git("init","--quiet");
  git("remote","add","origin",url);
  return {root,git};
}

test("project health scopes both read-only queries to the canonical GitHub origin",async t=>{
  const {root}=repository(t);
  const calls=[];
  const result=await githubHealth(root,async(file,args,options)=>{
    calls.push({file,args,options});
    const data=args.includes("graphql") ? { data:{repository:{nameWithOwner:"Example/Linker",pullRequests:{totalCount:0},
      issues:{totalCount:3},latestRelease:{tagName:"v1"}}} } : [
      {repo:"Example/Linker",status:"completed",conclusion:"failure"},
      {repo:"Example/Linker",status:"queued",conclusion:null},
    ];
    return {stdout:JSON.stringify(data)};
  });
  assert.deepEqual(result,{repo:"example/linker",pr:0,issues:3,release:"v1",actions:{count:2,active:1,failed:1}});
  assert.equal(calls.length,2);
  for (const {file,args,options} of calls) {
    assert.equal(file,"gh");
    assert.deepEqual(args.slice(0,3),["api","--hostname","github.com"]);
    assert.ok(!args.join(" ").includes("mutation"));
    assert.equal(options.env.GH_TOKEN,undefined);
    assert.equal(options.shell,false);
  }
  assert.ok(calls[1].args.includes("GET"));
});

test("health rejects credentialed origins, handles missing gh, and drops results after remote changes",async t=>{
  const {root,git}=repository(t,"https://secret@github.com/org/repo");
  let count=0;
  const unavailable=async()=>{count++;throw Object.assign(new Error("private"),{code:"ENOENT"});};
  assert.deepEqual(await githubHealth(root,unavailable),{error:"origin"});
  assert.equal(count,0);
  git("remote","set-url","origin","https://github.com/org/repo");
  assert.deepEqual(await githubHealth(root,unavailable),{error:"unavailable"});
  const result=await githubHealth(root,async()=>{
    git("remote","set-url","origin","https://github.com/org/another");
    return {stdout:"[]"};
  });
  assert.deepEqual(result,{error:"origin"});
});

test("missing Actions access does not inflate open issues or imply CI passed",async t=>{
  const {root}=repository(t);
  const result=await githubHealth(root,async(_,args)=>{
    if (!args.includes("graphql")) throw new Error("private");
    return {stdout:JSON.stringify({data:{repository:{nameWithOwner:"example/linker",issues:{totalCount:0},latestRelease:null}}})};
  });
  assert.deepEqual(result,{repo:"example/linker",issues:0,release:null});
});

test("resume picks the latest same-project session, prioritizes blockers and limits context",()=>{
  const summary={git:{state:"ready",sha:"abc",branch:"main",count:2},log:{items:[
    {title:"Today",body:"사용자 요청 private\n- 남은 일 Fix layout\n- 기록 private"},
    {title:"private",body:"private"},
  ]}};
  const tasks=[{title:"active",status:"active",updated_at:"2026-12-16"},
    {title:"wait",status:"blocked",blocked_reason:"needs approval",updated_at:"2026-12-01"},
    {title:"private",status:"done",updated_at:"2026-10-01"}];
  const agents=[{project:2,jump:"other",updatedAt:"2026-12-17"},{project:1,jump:"older",updatedAt:"2026-12-10"},
    {project:1,jump:"latest",updatedAt:"2026-12-16"}];
  const result=resumeContext(summary,tasks,agents,1,Date.parse("2026-12-17"));
  assert.equal(result.open[0].title,"wait");
  assert.equal(result.stale,1);
  assert.equal(result.remaining,"Fix layout");
  assert.equal(result.recent.jump,"latest");
  assert.match(result.brief,/main · abc/);
  assert.match(result.brief,/needs approval/);
  assert.doesNotMatch(result.brief,/private/);
  assert.ok(result.brief.length<4000);
});
