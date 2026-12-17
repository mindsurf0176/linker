import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { promisify } from "node:util";
import { originRepo } from "./bridge/git.js";

const execute = promisify(execFile);
const query = `query($owner:String!, $name:String!) {
  repository(owner:$owner,name:$name) {
    nameWithOwner
    pullRequests(states:OPEN) { totalCount }
    issues(states:OPEN) { totalCount }
    latestRelease { tagName }
  }
}`;

// Query only on demand. Derive the remote from the registered Git root, never IPC input.
export async function githubHealth(root, run = execute) {
  const repo = await realpath(root).catch(()=>null) === root && await originRepo(root);
  if (!repo) return {error:"origin"};
  const [owner,name] = repo.split("/");
  const env = Object.fromEntries(["PATH","HOME","USERPROFILE","APPDATA","LOCALAPPDATA","SystemRoot","WINDIR",
    "XDG_CONFIG_HOME","GH_CONFIG_DIR","DBUS_SESSION_BUS_ADDRESS","XDG_RUNTIME_DIR"]
    .filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  if (process.platform==="darwin") env.PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
  Object.assign(env,{GH_PROMPT_DISABLED:"1",GH_NO_UPDATE_NOTIFIER:"1",NO_COLOR:"1",GH_PAGER:"cat"});
  const api = async (...args) => {
    const {stdout} = await run("gh",["api","--hostname","github.com",...args],{
      env,shell:false,windowsHide:true,timeout:12000,maxBuffer:256*1024,
    });
    return JSON.parse(stdout);
  };
  const [metadata,runs] = await Promise.allSettled([
    api("graphql","-f","query="+query,"-f","owner="+owner,"-f","name="+name),
    api("--method","GET","repos/"+repo+"/actions/runs?per_page=10",
      "--jq","[.workflow_runs[] | {status,conclusion,repo:.repository.full_name}]"),
  ]);
  if (await originRepo(root)!==repo) return {error:"origin"};
  const result = {repo};
  const project = metadata.value?.data?.repository;
  if (project?.nameWithOwner?.toLowerCase()===repo) {
    const pr = project.pullRequests?.totalCount;
    const issues = project.issues?.totalCount;
    if (Number.isSafeInteger(pr) && pr>=0) result.pr=pr;
    if (Number.isSafeInteger(issues) && issues>=0) result.issues=issues;
    if (typeof project.latestRelease?.tagName==="string") {
      result.release = project.latestRelease.tagName.replace(/[\p{Cc}\p{Cf}]/gu,"").slice(0,100);
    } else if (project.latestRelease===null && !metadata.value?.errors) result.release=null;
  }
  if (Array.isArray(runs.value) && runs.value.length<=10 && runs.value.every(r=>
    typeof r?.repo==="string" && r.repo.toLowerCase()===repo && typeof r.status==="string")) {
    result.actions = {
      count:runs.value.length,
      failed:runs.value.filter(r=>["failure","timed_out","startup_failure","action_required"].includes(r.conclusion)).length,
      active:runs.value.filter(r=>r.status!=="completed").length,
    };
  }
  if (Object.keys(result).length===1) {
    return {error:metadata.reason?.code==="ENOENT" ? "unavailable" : "github"};
  }
  return result;
}
