import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { basename } from "node:path";
import { promisify } from "node:util";
import { localTabs } from "./orca-navigation.js";
import { queueKey } from "./orca-status.js";
import { sendFirstTask } from "./orca-reply.js";

const run = promisify(execFile);
async function localCommand(...args) {
  const {stdout}=await run("/Applications/Orca.app/Contents/Resources/bin/orca",
    [...args,"--environment","local","--json"],{
      timeout:args[1]==="launch"?30000:8000, maxBuffer:2*1024*1024,
      cwd:"/",env:{HOME:process.env.HOME,PATH:"/usr/bin:/bin:/usr/local/bin"}
    });
  const response=JSON.parse(stdout);
  if (!response.ok) throw new Error();
  return response.result;
}

// Bind each one-use launch ticket to the folders and local agents shown to the user.
export function orcaLauncher(command=localCommand,connect=localTabs,remember,forQueue=false) {
  let draft, busy=false;
  return async function launch(folders,valid,submission) {
    if (busy) return {error:"busy"};
    if (!submission) {
      const projects=folders.map(f=>({id:f.id,folder:basename(f.path)}));
      if (!projects.length) return {error:"unlinked"};
      const {agents}=await command("agent","installed");
      if (!valid()) return {error:"changed"};
      const choices=agents.filter(a=>/^[a-z0-9_-]+$/i.test(a.id)).map(a=>({
        id:a.id,name:a.name || a.id,preferred:a.default===true && a.id!=="claude"
      }));
      if (!choices.length) return {error:"noAgents"};
      draft={ticket:randomUUID(),folders,choices};
      return {ticket:draft.ticket,projects,agents:choices};
    }
    const {ticket,project,agent,brief}=submission;
    const folder=folders.find(f=>f.id===project);
    if (!draft || ticket!==draft.ticket || !folder ||
        !draft.folders.some(f=>f.id===project && f.path===folder.path) ||
        !draft.choices.some(a=>a.id===agent)) return {error:"changed"};
    if (typeof brief!=="string" || !brief.trim() || brief.length>4000 || brief.includes("\0")) return {error:"invalid"};
    draft=undefined;
    busy=true;
    let failure="workspace";
    try {
      const {worktree:w}=await command("worktree","show","--worktree","path:"+folder.path);
      if (w?.hostId!=="local" || w.isBare || w.isArchived || !w.id?.endsWith("::"+w.path) ||
          await realpath(w.path)!==folder.path) return {error:"workspace"};
      const worktree="id:"+w.id;
      const {agents}=await command("agent","installed","--worktree",worktree);
      if (!agents.some(a=>a.id===agent)) return {error:"noAgents"};
      const call=await connect();
      const before=await call("session.tabs.list",{worktree});
      if (!Array.isArray(before?.tabs)) return {error:"workspace"};
      if (!valid()) return {error:"changed"};
      // Launch blank and verify its identity before sending anything. Never retry
      // a lost launch receipt or send a prompt to a fallback terminal.
      failure="launchFailed";
      const {outcome,worktreeId}=await command("agent","launch","--worktree",worktree,"--agent",agent,"--surface","chat");
      const sessionId=outcome?.sessionId;
      if (outcome?.kind!=="structured" || !sessionId || worktreeId!==w.id ||
          before.tabs.some(t=>t.sessionId===sessionId) || !valid()) return {error:"notSent"};
      failure="notSent";
      const {tabs}=await call("session.tabs.list",{worktree});
      if (!tabs.some(t=>t.type==="agent-session" && t.agent===agent && t.sessionId===sessionId)) return {error:"notSent"};
      // Missing Git metadata should never block the requested task.
      if (remember) {
        try { await remember(folder,sessionId); } catch {}
      }
      failure="uncertain";
      const result=await sendFirstTask(call,sessionId,brief,valid);
      return result?.ok && forQueue ? {...result,sessionKey:queueKey(project,sessionId)} : result;
    } catch { return {error:failure}; }
    finally { busy=false; }
  };
}
