import { createConnection } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

// The local Orca runtime supports selecting chat tabs as well as terminal leaves.
// Keep its credentials in the desktop process and restrict calls to its private socket.
export async function localTabs() {
  const dir = join(homedir(),"Library/Application Support/orca");
  const file = join(dir,"orca-runtime.json");
  const privateFile = stat => stat.uid===process.getuid() && (stat.mode & 0o077)===0;
  const info = await lstat(file);
  if (!privateFile(info) || !info.isFile() || info.size>65536) throw new Error();
  const {authToken,transports} = JSON.parse(await readFile(file,"utf8"));
  const endpoint = transports.find(t=>t.kind==="unix")?.endpoint;
  if (!authToken || dirname(endpoint)!==dir) throw new Error();
  const socket = await lstat(endpoint);
  if (!privateFile(socket) || !socket.isSocket()) throw new Error();

  return (method,params)=>new Promise((resolve,reject)=>{
    const id = randomUUID();
    const client = createConnection(endpoint);
    let buffer = "";
    const timeout = setTimeout(fail,4000);
    function fail() {
      clearTimeout(timeout);
      client.destroy();
      reject(new Error("Orca unavailable"));
    }
    client.once("connect",()=>client.write(JSON.stringify({id,authToken,method,params})+"\n"));
    client.once("error",fail);
    client.once("end",fail);
    client.setEncoding("utf8").on("data",part=>{
      buffer += part;
      if (buffer.length>2*1024*1024) return fail();
      const end = buffer.indexOf("\n");
      if (end<0) return;
      try {
        const reply = JSON.parse(buffer.slice(0,end));
        if (reply.id!==id || !reply.ok) return fail();
        clearTimeout(timeout);
        client.destroy();
        resolve(reply.result);
      } catch { fail(); }
    });
  });
}

// Orca can acknowledge a tab request without leaving Home or another project.
// Only activate the local worktree after verifying the exact open tab.
async function selectWorkspace(worktree) {
  const {stdout} = await promisify(execFile)("/Applications/Orca.app/Contents/Resources/bin/orca",
    ["worktree","activate","--environment","local","--worktree",worktree,"--json"],
    {timeout:8000,cwd:"/",env:{HOME:process.env.HOME,PATH:"/usr/bin:/bin:/usr/local/bin"}});
  const {ok,result} = JSON.parse(stdout);
  return ok && result?.activated && "id:"+result.worktreeId===worktree;
}

export async function activateTab(target, valid, request = localTabs, foreground = showOrca, select = selectWorkspace) {
  const call = await request();
  const worktree = "id:"+target.worktreeId;
  const {tabs} = await call("session.tabs.list",{worktree});
  const matches = tabs.filter(tab=>target.kind==="chat"
    ? tab.type==="agent-session" && tab.sessionId===target.orcaSessionId
    : tab.type==="terminal" && tab.parentTabId && tab.leafId && tab.parentTabId+":"+tab.leafId===target.paneKey);
  if (matches.length!==1 || !matches[0].id || !valid()) return false;
  const tab = matches[0];
  if (!await select(worktree) || !valid()) return false;
  let result = await call("session.tabs.activate",{worktree,tabId:tab.id,navigation:"host",
    ...(tab.type==="terminal" ? {leafId:tab.leafId} : {})});
  // Orca may acknowledge activation with the previous tab still selected.
  // Re-read selection only. Replaying activation could steal focus twice.
  for (const ms of [100,200,400,800,1200]) {
    if (result.activeTabId===tab.id) break;
    await delay(ms);
    if (!valid()) return false;
    result = await call("session.tabs.list",{worktree});
    if (!result.tabs.some(item=>item.id===tab.id)) return false;
  }
  if (result.activeTabId!==tab.id || !valid()) return false;
  await foreground();
  return true;
}

const showOrca = ()=>promisify(execFile)("/usr/bin/open",["-a","/Applications/Orca.app"],{timeout:3000});
