import { basename } from "node:path";
import { randomUUID } from "node:crypto";
import { directJobs } from "./direct-jobs.js";
import { orcaLauncher } from "./orca-launch.js";
import { discover, run } from "./direct-tools.js";
import { createUsage } from "./usage.js";
import { createTemplates } from "./templates.js";

export function toolHub({initial,save,linked,getProjects=linked,remember,local,change,onAlert,approve,
    withOrca=process.platform==="darwin",detect=discover,execute=run,makeLauncher=orcaLauncher}) {
  const usage=createUsage({initial:initial.usage,getProjects,save:data=>save("usage",data),onAlert});
  const templates=createTemplates({initial:initial.templates,save:data=>save("templates",data)});
  const jobs=directJobs({initial:initial.directJobs,linked,run:execute,save:data=>save("directJobs",data),
    record:job=>usage.record(job),change});
  let draft;
  let closed=false;
  const alive=folders=>!closed && local() && JSON.stringify(folders)===JSON.stringify(linked());
  async function options(single=false) {
    const folders=linked();
    if (!folders.length) return {error:"unlinked"};
    const launch=makeLauncher(undefined,undefined,remember);
    const [tools,orca]=await Promise.all([detect(),withOrca?
      launch(folders,()=>alive(folders)).catch(()=>null):null]);
    if (!alive(folders)) return {error:"changed"};
    const agents=[
      ...(orca?.agents || []).map(a=>({...a,name:"Orca · "+a.name})),
      ...tools.filter(t=>t.installed).map(t=>({id:t.id,name:"CLI · "+t.name}))
    ];
    if (!agents.length) return {error:"noAgents"};
    const projects=folders.map(f=>({id:f.id,folder:basename(f.path)}));
    if (!single) return {agents,projects};
    const ticket=randomUUID();
    draft={ticket,agents,folders,launch,orcaTicket:orca?.ticket};
    return {ticket,agents,projects};
  }
  async function submit(input,valid) {
    const current=draft;
    if (!current || input.ticket!==current.ticket) return {error:"changed"};
    draft=undefined;
    const {folders,agents,launch,orcaTicket}=current;
    const check=()=>valid() && alive(folders);
    const folder=folders.find(f=>f.id===input.project);
    const agent=agents.find(a=>a.id===input.agent);
    if (!check() || !folder || !agent) return {error:"changed"};
    if (!agent.id.startsWith("cli:")) return launch(folders,check,{...input,ticket:orcaTicket});
    if (!await approve([{agent:agent.name,project:folder.id}])) {
      if (!draft && check()) draft=current;
      return {error:"cancelled"};
    }
    const result=await jobs.start({...input,path:folder.path},check);
    return result.ok ? {ok:true,direct:true} : result;
  }
  return {jobs,usage,templates,options,submit,detect,close(){closed=true;draft=null;jobs.close();}};
}
