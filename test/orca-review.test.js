import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
function fixture(t) {
  const root = mkdtempSync(join(process.env.LINKER_TEST_TMPDIR || tmpdir(), "linker git-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "-c", `core.hooksPath=${devNull}`, ...args], { cwd: root, stdio: "pipe", timeout: 5000 });
  const write = (path, content = "synthetic content") => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  git("init", "--quiet");
  return { root, git, write };
}
import { realpathSync, symlinkSync } from "node:fs";
import { reviewDiff,reviewStart,reviewResult } from "../src/orca-review.js";
import { orcaStatus } from "../src/orca-status.js";

test("review separates prior edits, committed and untracked changes, excludes sensitive files",async t=>{
  const {root,git,write}=fixture(t);
  const path=realpathSync(root);
  write("existing","original");
  write("src/example.js","before\n");
  git("add",".");
  git("commit","--no-gpg-sign","-m","start");
  write("existing","prior edit");
  const start=await reviewStart({id:1,path},"session");
  assert.ok(!JSON.stringify(start).includes("existing"));
  write("src/example.js","after\n");
  git("add","src/example.js");
  git("commit","--no-gpg-sign","-m","update");
  write(".env","hidden");
  write("new.txt","new\n");
  const changes=await reviewDiff(path,start);
  assert.equal(changes.base,start.head.slice(0,8));
  assert.equal(changes.excluded,1);
  assert.deepEqual(changes.files.map(f=>f.path),["new.txt","src/example.js"]);
  assert.equal(changes.files[0].patch,"+new");
  assert.match(changes.files[1].patch,/-before\n\+after/);
  git("checkout","-b","another-branch");
  const fallback=await reviewDiff(path,start);
  assert.equal(fallback.base,null);
  assert.deepEqual(fallback.files.map(f=>f.path),["existing","new.txt"]);
});

test("review omits binary and symlink previews", {skip:process.platform==="win32"},async t=>{
  const {root,write}=fixture(t);
  write("binary","a\0b");
  write(".env","secret");
  symlinkSync(".env",join(root,"link"));
  const changes=await reviewDiff(realpathSync(root));
  assert.deepEqual(changes.files,[{path:"binary",patch:null},{path:"link",patch:null}]);
});

test("review only returns the selected, still current result and quotes checks without guessing pass",async t=>{
  const {root}=fixture(t);
  const path=realpathSync(root);
  const folders=[{id:1,path}];
  const agent={state:"done",hostId:"local",worktreeId:"a::"+path,orcaSessionId:"private",
    lastAssistantMessage:"Summary\nTests not run",updatedAt:30};
  const list=async()=>({ok:true,result:{agents:[agent]}});
  const {receipt}=(await orcaStatus(folders,list)).agents[0];
  const result=await reviewResult(folders,receipt,[],()=>true,list);
  assert.deepEqual(result.checks,["Tests not run"]);
  assert.equal(result.message,agent.lastAssistantMessage);
  assert.equal(await reviewResult(folders,receipt,[],()=>false,list),undefined);
  agent.updatedAt++;
  assert.equal(await reviewResult(folders,receipt,[],()=>true,list),undefined);
});
