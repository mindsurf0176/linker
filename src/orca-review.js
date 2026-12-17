import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { disableFilters, inspectWorktree, readGit, shareable } from "./git-scope.js";
import { orcaStatus } from "./orca-status.js";

const hash = value => createHash("sha256").update(value).digest("hex");
const sessionKey = (folder,session) => hash(JSON.stringify([folder.id,folder.path,session]));

// Store identifiers only. A dirty path cannot be compared to HEAD as a clean baseline.
export async function reviewStart(folder,session) {
  const state=await readGit(folder.path,inspectWorktree);
  if (!state.head_sha || !state.branch || state.dirty.length>500) return;
  return {key:sessionKey(folder,session),head:state.head_sha,branch:hash(state.branch),dirty:state.dirty.map(hash)};
}

async function addition(root,path) {
  const file=join(root,path);
  if (await realpath(file)!==file) return null;
  const handle=await open(file,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat=await handle.stat();
    if (!stat.isFile() || stat.size>48000) return null;
    const buf=Buffer.alloc(48001);
    const {bytesRead}=await handle.read(buf);
    const text=buf.toString("utf8",0,bytesRead);
    if (bytesRead!==stat.size || /[\0\ufffd]/u.test(text)) return null;
    return text ? text.replace(/\n$/,"").split("\n").map(line=>"+"+line).join("\n") : "";
  } finally { await handle.close(); }
}

export async function reviewDiff(root,baseline) {
  if (await realpath(root)!==root) throw new Error("changed");
  return readGit(root,async git=>{
    const now=await inspectWorktree(git);
    const flags=disableFilters(await git("config","--null","--name-only","--list"));
    const diff=(...args)=>git(...flags,"--literal-pathspecs","diff","--no-color","--no-ext-diff",
      "--no-textconv","--no-renames","--ignore-submodules=all",...args);
    let base=now.head_sha, tracked=false;
    if (baseline && now.branch && baseline.branch===hash(now.branch) &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseline.head) && Array.isArray(baseline.dirty)) {
      try {
        await git("merge-base","--is-ancestor",baseline.head,now.head_sha);
        base=baseline.head;
        tracked=true;
      } catch { /* branch history changed, show current dirty files only */ }
    }
    const paths=new Set(now.dirty);
    if (tracked && base!==now.head_sha) {
      const names=await diff("--name-only","-z",base,now.head_sha,"--");
      for (const path of names.split("\0")) if (path && shareable(path)) paths.add(path);
    }
    const excluded=new Set(tracked ? baseline.dirty : []);
    const names=[...paths].filter(path=>!excluded.has(hash(path))).sort();
    const files=[];
    let remaining=180000;
    const preview=names.slice(0,40);
    const listed=async (...flags)=>preview.length
      ? (await git("--literal-pathspecs","ls-files","-z",...flags,"--",...preview)).split("\0") : [];
    const untracked=new Set(await listed("--others","--exclude-standard"));
    // A literal Git pathspec can still include descendants after file-to-directory changes.
    const directories=new Set();
    for (const path of await listed()) {
      for (let i=path.indexOf("/");i>=0;i=path.indexOf("/",i+1)) directories.add(path.slice(0,i));
    }
    for (const path of preview) {
      let patch=null;
      if (remaining>0 && !directories.has(path)) {
        try {
          const raw=untracked.has(path) ? await addition(root,path) :
            await diff(...(base?[base]:["--cached"]),"--",path);
          if (raw!==null && raw.length<=Math.min(remaining,64000) && !raw.includes("\0")) {
            patch=raw;
            remaining-=raw.length;
          }
        } catch { /* Individual unreadable files do not hide the other paths. */ }
      }
      files.push({path,patch});
    }
    return {base:tracked?base.slice(0,8):null,files,total:names.length,excluded:paths.size-names.length};
  });
}

export async function reviewResult(folders,receipt,starts,valid,list) {
  if (typeof receipt!=="string" || !/^[a-f0-9]{64}$/.test(receipt)) return;
  const results=new Map();
  const snapshot=await orcaStatus(folders,list,undefined,results);
  const row=snapshot.agents.find(a=>a.receipt===receipt);
  const folder=folders.find(f=>f.id===row?.project);
  const item=results.get(receipt);
  if (!folder || !item || !valid()) return;
  const start=starts.find(s=>s?.key===sessionKey(folder,item.orcaSessionId));
  const changes=await reviewDiff(folder.path,start).catch(()=>null);
  const message=typeof item.lastAssistantMessage==="string" ? item.lastAssistantMessage.trim() : "";
  const checks=message.split("\n").filter(line=>/테스트|빌드|검증|\b(?:tests?|build|passed|failed|lint|typecheck)\b/i.test(line));
  if (valid()) return {message:message.slice(0,16000),truncated:message.length>16000,
    checks:checks.slice(0,8).map(line=>line.slice(0,350)),changes};
}
