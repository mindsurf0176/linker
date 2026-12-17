import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdtemp, realpath, rm, symlink, writeFile, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { folderSummary } from "../src/folder-summary.js";

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(process.env.LINKER_TEST_TMPDIR || tmpdir(),"linker-local-")));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}
test("folder summary reads only recent log sections, excluding headings inside code",async t=>{
  const root = await fixture(t);
  const log = join(root,"WORKLOG.md");
  const empty = await folderSummary(root);
  assert.equal(empty.git.state,"missing");
  assert.equal(empty.log.state,"missing");
  await writeFile(log, "x".repeat(160000)+"\r\n"+Array.from({length:7},(_,i)=>"## note "+i+"\r\n- **result** OK\r\n").join("")+"~~~\n## not a section\n~~~");
  const result = await folderSummary(root);
  assert.equal(result.log.items.length,5);
  assert.deepEqual(result.log.items[0],{title:"note 6",body:"- result OK"});
  await appendFile(log,"\n## 변경 사항\n<script>text</script>");
  assert.equal((await folderSummary(root)).log.items[0].title,"변경 사항");
  assert.equal((await folderSummary(join(root,"missing"))).unavailable,true);
});
test("worklog symlinks are ignored", {skip:process.platform==="win32"},async t=>{
  const root = await fixture(t);
  await writeFile(join(root,"other"),"not readable");
  await symlink("other",join(root,"WORKLOG.md"));
  assert.equal((await folderSummary(root)).log.state,"unreadable");
});
test("local project reads branch, HEAD, safe GitHub slug and filtered paths, without raw remotes",async t=>{
  const root=await fixture(t);
  const git=(...args)=>execFileSync("git",args,{cwd:root,encoding:"utf8"});
  git("init","-q","-b","main");
  git("remote","add","origin","git@github.com:example/project.git");
  await writeFile(join(root,"demo.txt"),"test");
  await writeFile(join(root,".env"),"ignored");
  const initial=await folderSummary(root);
  assert.equal(initial.git.branch,"main");
  assert.equal(initial.git.repo,"example/project");
  assert.deepEqual(initial.git.paths,["demo.txt"]);
  git("add","demo.txt");
  git("-c","user.name=QA","-c","user.email=test@example.invalid","-c","commit.gpgSign=false","commit","-qm","first change");
  git("remote","set-url","origin","https://user:synthetic@github.com/example/project.git");
  const result=await folderSummary(root);
  assert.equal(result.git.repo,null);
  assert.equal(result.git.subject,"first change");
  assert.equal(result.git.sha,git("rev-parse","HEAD").slice(0,8));
  assert.ok(!JSON.stringify(result).includes("synthetic"));
});
