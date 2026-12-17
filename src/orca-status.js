import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { realpath } from "node:fs/promises";

import { createHash, createHmac, randomBytes } from "node:crypto";
import { activateTab } from "./orca-navigation.js";

export const queueKey=(project,session)=>createHash("sha256").update(JSON.stringify([project,session])).digest("hex");
const key = randomBytes(32);
const run = promisify(execFile);
const cli = "/Applications/Orca.app/Contents/Resources/bin/orca";
const priority = ["blocked","waiting","working","done"];
const clean = value => typeof value === "string" ? value.replace(/[\s\p{Cc}\p{Cf}]+/gu," ").trim().slice(0,140) : "";

async function listLocal() {
  const {stdout} = await run(cli, ["agent","list","--environment","local","--json"], {
    timeout:4000, maxBuffer:2*1024*1024, cwd:"/",
    env:{HOME:process.env.HOME, PATH:"/usr/bin:/bin:/usr/local/bin"}
  });
  return JSON.parse(stdout);
}

// Only send display fields for explicitly linked worktrees across the IPC boundary.
// Orca's workspace names are ambiguous. Opaque folder IDs have no path to verify.
export async function orcaStatus(folders, list = listLocal, targets, results, queueRows) {
  const projects = folders.map(f=>f.id);
  if (!folders.length) return {projects,agents:[]};
  try {
    const {ok,result} = await list();
    if (!ok || !Array.isArray(result?.agents)) throw new Error();
    const paths = new Map(folders.map(f=>[f.path,f.id]));
    const resolved = new Map();
    const rows = await Promise.all(result.agents.map(async item => {
      if (item?.hostId !== "local" || !priority.includes(item.state)) return;
      const path = /^[^:]+::(\/.*)$/u.exec(item.worktreeId)?.[1];
      if (!path) return;
      if (!resolved.has(path)) resolved.set(path,realpath(path).catch(()=>null));
      const project = paths.get(await resolved.get(path));
      if (!project) return;
      const updated = new Date(item.updatedAt);
      const {kind,worktreeId,orcaSessionId,paneKey} = item;
      let jump;
      if ((kind==="chat" || kind==="terminal") && orcaSessionId && paneKey) {
        const target = {project,kind,worktreeId,orcaSessionId,paneKey};
        jump = createHmac("sha256",key).update(JSON.stringify(target)).digest("hex");
        targets?.set(jump,target);
      }
      // Navigation handles rotate at startup. Keep a separate non-navigable receipt per turn.
      const receipt = item.state==="done" && orcaSessionId && Number.isFinite(item.updatedAt)
        ? createHash("sha256").update(JSON.stringify([project,worktreeId,orcaSessionId,item.updatedAt])).digest("hex") : null;
      if (queueRows && orcaSessionId) queueRows.push({project,jump,state:item.state,sessionKey:queueKey(project,orcaSessionId),
        lastAssistantMessage:typeof item.lastAssistantMessage==="string"?item.lastAssistantMessage:""});
      if (receipt) results?.set(receipt,item);
      return {project,...(receipt ? {receipt} : {}),...(jump ? {jump,canReply:kind==="chat"} : {}),state:item.state,agent:clean(item.agent),title:clean(item.title),
        updatedAt:Number.isFinite(item.updatedAt) && Number.isFinite(updated.getTime()) ? updated.toISOString() : ""};
    }));
    const agents = rows.filter(Boolean).sort((a,b)=>priority.indexOf(a.state)-priority.indexOf(b.state)
      || b.updatedAt.localeCompare(a.updatedAt));
    return {projects,agents,truncated:!!result.truncated,checkedAt:Date.now()};
  } catch (err) {
    return {projects,agents:[],offline:err.code==="ENOENT" ? "missing" : "offline"};
  }
}

// Resolve the opaque row key against a fresh local list, never by title or position.
export async function openOrca(folders, jump, valid, list = listLocal, activate = activateTab) {
  if (typeof jump!=="string" || !/^[a-f0-9]{64}$/.test(jump)) return false;
  const targets = new Map();
  await orcaStatus(folders,list,targets);
  return targets.has(jump) && valid() && activate(targets.get(jump),valid);
}

// Baseline each linked folder separately. An offline or partial response is not
// evidence that a turn ended. Waiting and blocked both ask for human input.
export function orcaTransitions() {
  const history = new Map();
  return (folders, snapshot) => {
    const paths = new Map(folders.map(f=>[f.id,f.path]));
    for (const [id,entry] of history) if (entry.path!==paths.get(id)) history.delete(id);
    if (snapshot.offline || snapshot.error) return [];
    const alerts = [];
    for (const {id,path} of folders) {
      const previous = history.get(id)?.states;
      const states = new Map(snapshot.truncated ? previous : []);
      for (const row of snapshot.agents) {
        if (row.project!==id || !row.jump) continue;
        const state = ["waiting","blocked"].includes(row.state) ? "input" : row.state;
        const before = previous?.get(row.jump);
        if (previous && before!==state && states.get(row.jump)!==state &&
            (state==="input" || (state==="done" && before))) alerts.push(row);
        states.set(row.jump,state);
      }
      history.set(id,{path,states});
    }
    return alerts;
  };
}
