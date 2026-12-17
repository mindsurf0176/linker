import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";

// Renderer input never supplies an executable, command-line options or a shell.
// In particular do not request automatic approvals or change workspace trust.
const providers = [
  ["codex", "Codex", "codex", ["exec", "--json", "-"]],
  ["claude", "Claude Code", "claude", ["--print", "--output-format", "json"]],
  ["gemini", "Gemini CLI", "gemini", ["--output-format", "json", "--prompt", "Follow the task provided on stdin."]],
  ["opencode", "OpenCode", "opencode", ["run", "--format", "json"]],
  ["kiro", "Kiro CLI", "kiro-cli", ["chat", "--no-interactive", "--output-format", "stream-json"]],
  ["copilot", "GitHub Copilot CLI", "copilot", ["--output-format", "json", "--prompt", "Follow the task provided on stdin."]],
  ["cursor", "Cursor Agent", "cursor-agent", ["--print", "--output-format", "json"]],
].map(([id,name,bin,args])=>({id:"cli:"+id,name,bin,args}));

const windows = process.platform==="win32";
function inside(root,file) {
  const part=relative(root,file);
  return part!==".." && !part.startsWith(".."+sep) && !isAbsolute(part);
}
function dirs() {
  const home=homedir();
  const common=windows ? [join(home,".local","bin")] : [
    join(home,".local","bin"),join(home,".opencode","bin"),join(home,".bun","bin"),
    join(home,".npm-global","bin"),"/opt/homebrew/bin","/usr/local/bin","/usr/bin","/bin",
  ];
  return [...new Set([...common,...(process.env.PATH || "").split(delimiter)])]
    .filter(p=>isAbsolute(p) && !/[/\\]node_modules([/\\]|$)/.test(p));
}

async function findTool(tool,paths,root) {
  for (const dir of paths) {
    const file=join(dir,tool.bin+(windows?".exe":""));
    try {
      const resolved=await realpath(file);
      if (root && (inside(root,file) || inside(root,resolved))) continue;
      if (!(await stat(resolved)).isFile()) continue;
      await access(resolved,constants.X_OK);
      return file;
    } catch { /* Not installed at this location. */ }
  }
}

export async function discover() {
  const paths=dirs();
  return Promise.all(providers.map(async tool=>({
    id:tool.id,name:tool.name,installed:!!await findTool(tool,paths),
  })));
}

const count=n=>Number.isSafeInteger(n) && n>=0 ? n : undefined;
const cost=n=>Number.isFinite(n) && n>=0 ? n : undefined;
const string=value=>typeof value==="string" ? value : "";
function usage({model,input,output,cacheRead,cacheWrite,costUsd}) {
  const values={
    model:/^[\w./:+@-]{1,150}$/.test(string(model)) ? model : undefined,
    input:count(input),output:count(output),cacheRead:count(cacheRead),cacheWrite:count(cacheWrite),costUsd:cost(costUsd)
  };
  return Object.fromEntries(Object.entries(values).filter(([,v])=>v!==undefined));
}
function aggregate(parts) {
  if (!parts.length) return {};
  const result={};
  for (const field of ["input","output","cacheRead","cacheWrite","costUsd"]) {
    if (parts.every(p=>p[field]!==undefined)) result[field]=parts.reduce((total,p)=>total+p[field],0);
  }
  if (parts.every(p=>p.model===parts[0].model)) result.model=parts[0].model;
  return usage(result);
}
function errorCode(text) {
  if (/unauthenticated|not (?:logged|signed) in|authentication (?:required|failed)|invalid api key|please (?:log|sign) in|login required|missing api key/i.test(text)) return "auth";
  if (/permission (?:denied|required)|approval (?:required|denied)|not trusted|trust this (?:folder|workspace)|requires? (?:confirmation|approval)/i.test(text)) return "approval";
  return "failed";
}
function events(raw) {
  try { return [JSON.parse(raw)]; }
  catch {
    return raw.split("\n").filter(s=>s.trim()).map(s=>JSON.parse(s));
  }
}
function uncached(input,cached) {
  return count(input)!==undefined ? count(input-(count(cached) ?? 0)) : undefined;
}

function decode(id,rows) {
  const last=rows.at(-1);
  if (rows.some(r=>!r || typeof r!=="object" || r.error || r.is_error ||
    ["error","runError","session.error","turn.failed","run_error"].includes(r.type))) return {};
  if (id==="cli:codex") {
    const stats=last.usage || {};
    const boundary=rows.findLastIndex((r,i)=>i<rows.length-1 &&
      (r.type==="turn.started" || r.type==="turn.completed"));
    const reply=rows.findLast((r,i)=>i>boundary && r.type==="item.completed" && r.item?.type==="agent_message");
    return {complete:last.type==="turn.completed",message:reply?.item.text,
      usage:usage({model:last.model ?? rows.find(r=>r.model)?.model,
        input:uncached(stats.input_tokens,stats.cached_input_tokens),output:stats.output_tokens,cacheRead:stats.cached_input_tokens})};
  }
  if (id==="cli:claude" || id==="cli:cursor") {
    const stats=last.usage || {};
    const models=Object.keys(last.modelUsage || {});
    return {complete:last.type==="result" && last.subtype==="success" && last.is_error===false &&
        !["max_tokens","refusal","tool_use"].includes(last.stop_reason),
      denied:!!last.permission_denials?.length,message:last.result,
      usage:usage({model:last.model ?? (models.length===1?models[0]:undefined),input:stats.input_tokens,
        output:stats.output_tokens,cacheRead:stats.cache_read_input_tokens,cacheWrite:stats.cache_creation_input_tokens,
        costUsd:last.total_cost_usd})};
  }
  if (id==="cli:gemini") {
    const models=Object.entries(last.stats?.models || {});
    return {complete:rows.length===1,denied:last.stats?.tools?.decisions?.reject>0,message:last.response,
      usage:aggregate(models.map(([model,entry])=>{
        const s=entry.tokens || {};
        return usage({model,input:s.input ?? uncached(s.prompt,s.cached),cacheRead:s.cached,output:s.candidates});
      }))};
  }
  if (id==="cli:opencode") {
    const steps=rows.filter(r=>r.type==="step_finish");
    const final=steps.at(-1)?.part;
    const text=rows.slice(rows.findLastIndex(r=>r.type==="step_start")<0?0:rows.findLastIndex(r=>r.type==="step_start"))
      .filter(r=>r.type==="text").map(r=>string(r.part?.text)).join("\n");
    return {complete:last.type==="step_finish" && ["stop","end_turn"].includes(final?.reason),
      message:text,usage:aggregate(steps.map(({part:p})=>usage({model:p.modelID,input:p.tokens?.input,
        output:p.tokens?.output,cacheRead:p.tokens?.cache?.read,cacheWrite:p.tokens?.cache?.write,costUsd:p.cost})))};
  }
  if (id==="cli:kiro") {
    const summary=last.runFinished ?? last.data ?? last;
    const kind=last.type ?? last.event ?? last.kind;
    return {complete:(["runFinished","run_finished"].includes(kind) || !!last.runFinished) &&
        !summary.finalTextTruncated && !summary.error && summary.success!==false &&
        (!summary.stopReason || ["end_turn","endTurn","stop"].includes(summary.stopReason)),
      message:summary.finalText,usage:usage({model:summary.modelId ?? rows[0].modelId})};
  }
  if (id==="cli:copilot") {
    const final=rows.findLast(r=>r.type==="assistant.message")?.data;
    const summary=rows.findLast(r=>r.type==="session.shutdown")?.data;
    const metrics=Object.entries(summary?.modelMetrics || {});
    return {complete:["assistant.message","session.shutdown","session.idle","result"].includes(last.type) &&
        !final?.toolRequests?.length && !last.error && last.success!==false &&
        (!last.subtype || last.subtype==="success") && (!summary?.shutdownType || summary.shutdownType==="routine"),
      message:final?.content ?? last.result,
      usage:aggregate(metrics.map(([model,metric])=>{
        const s=metric.usage || {};
        return usage({model,input:s.inputTokens,output:s.outputTokens,cacheRead:s.cacheReadTokens,cacheWrite:s.cacheWriteTokens});
      }))};
  }
  return {};
}

const failure=error=>({ok:false,message:"",error});
export function parseToolResult(agent,raw,exitCode,stderr="") {
  try {
    const {complete,message,usage,denied}=decode(agent,events(raw));
    const stats=usage && Object.keys(usage).length ? {usage} : {};
    if (denied || exitCode!==0 || !complete) return {...failure(denied?"approval":errorCode(stderr+"\n"+raw)),...stats};
    if (!string(message).trim()) return {...failure("empty"),...stats};
    return {ok:true,message:message.trim(),...stats};
  } catch { return failure(errorCode(stderr+"\n"+raw)); }
}

const maxBytes=8*1024*1024;
const maxDuration=20*60*1000;

function execute(file,tool,path,brief,env,signal) {
  return new Promise(resolve=>{
    const child=spawn(file,tool.args,{cwd:path,env,shell:false,detached:!windows,
      windowsHide:true,stdio:["pipe","pipe","pipe"]});
    const output=[],errors=[];
    let bytes=0,reason,killTimer;
    const timeout=setTimeout(()=>stop("timeout"),maxDuration);
    function kill(kind) {
      try {
        if (windows) child.kill(kind);
        else if (child.pid) process.kill(-child.pid,kind);
      } catch { /* Process already exited. */ }
    }
    function stop(code) {
      if (reason) return;
      reason=code;
      kill("SIGTERM");
      killTimer=setTimeout(()=>kill("SIGKILL"),2000);
    }
    function cancel() { stop("cancelled"); }
    const collect=list=>chunk=>{
      if (reason) return;
      bytes+=chunk.length;
      if (bytes>maxBytes) return stop("limit");
      list.push(chunk);
    };
    child.stdout.on("data",collect(output));
    child.stderr.on("data",collect(errors));
    child.once("error",err=>{ reason??=err.code==="ENOENT"?"missing":"failed"; });
    child.once("close",code=>{
      clearTimeout(timeout);
      clearTimeout(killTimer);
      signal?.removeEventListener("abort",cancel);
      if (reason) return resolve(failure(reason));
      resolve(parseToolResult(tool.id,Buffer.concat(output).toString(),code,Buffer.concat(errors).toString()));
    });
    child.stdin.on("error",()=>{ /* A CLI may reject startup before reading stdin. */ });
    signal?.addEventListener("abort",cancel,{once:true});
    if (signal?.aborted) cancel();
    else child.stdin.end(brief+"\n");
  });
}

export async function run({agent,path,brief,signal}={}) {
  const tool=providers.find(p=>p.id===agent);
  if (!tool || typeof path!=="string" || !isAbsolute(path) || typeof brief!=="string" ||
      !brief.trim() || brief.includes("\0") || brief.length>4000 || (signal && !(signal instanceof AbortSignal))) {
    return failure("invalid");
  }
  try {
    if (signal?.aborted) return failure("cancelled");
    if (await realpath(path)!==path || !(await stat(path)).isDirectory()) return failure("invalid");
    const paths=(await Promise.all(dirs().map(async dir=>{
      try { return !inside(path,dir) && !inside(path,await realpath(dir)) ? dir : null; }
      catch { return null; }
    }))).filter(Boolean);
    const file=await findTool(tool,paths,path);
    if (!file) return failure("missing");
    const env={...process.env,PATH:paths.join(delimiter),NO_COLOR:"1"};
    for (const key of Object.keys(env)) {
      if (/^(?:ORCA_|LINKER_|ELECTRON_|NODE_OPTIONS$|NODE_PATH$|BASH_ENV$|ENV$|GIT_DIR$|GIT_WORK_TREE$|GIT_INDEX_FILE$)/i.test(key)) delete env[key];
    }
    if (signal?.aborted) return failure("cancelled");
    return await execute(file,tool,path,brief,env,signal);
  } catch { return failure("failed"); }
}
