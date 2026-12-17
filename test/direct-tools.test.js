import test from "node:test";
import assert from "node:assert/strict";
import { discover, parseToolResult, run } from "../src/direct-tools.js";

const parse=(id,...rows)=>parseToolResult("cli:"+id,rows.map(r=>JSON.stringify(r)).join("\n"),0);
const reply={type:"item.completed",item:{type:"agent_message",text:"Done\nLINKER_OK_demo"}};
const finish={type:"turn.completed",usage:{input_tokens:57,cached_input_tokens:10,output_tokens:9}};

test("direct tool discovery reveals no paths, settings, credentials or raw CLI output",async()=>{
  const all=await discover();
  assert.equal(all.length,7);
  assert.equal(new Set(all.map(t=>t.id)).size,7);
  for (const item of all) {
    assert.deepEqual(Object.keys(item).sort(),["id","installed","name"]);
    assert.equal(typeof item.installed,"boolean");
  }
});

test("Codex requires completed turn, keeps the marker and excludes cache from input",()=>{
  const result=parse("codex",{type:"item.completed",item:{type:"reasoning",text:"private"}},reply,finish);
  assert.deepEqual(result,{ok:true,message:reply.item.text,usage:{input:47,cacheRead:10,output:9}});
  assert.equal(parse("codex",reply).ok,false);
  assert.equal(parse("codex",reply,{type:"turn.failed"},finish).ok,false);
  assert.equal(parse("codex",finish).error,"empty");
  assert.equal(parseToolResult("cli:codex",JSON.stringify(reply)+"\n"+JSON.stringify(finish),1).ok,false);
});

test("Claude and Cursor read terminal result metrics, missing costs stay unknown",()=>{
  const response={type:"result",subtype:"success",is_error:false,result:"ok",usage:{
    input_tokens:41,output_tokens:7,cache_read_input_tokens:50,cache_creation_input_tokens:18
  }};
  assert.deepEqual(parse("cursor",response).usage,{input:41,cacheRead:50,cacheWrite:18,output:7});
  assert.deepEqual(parse("claude",{...response,modelUsage:{"some-model":{}},total_cost_usd:0.1}).usage,
    {input:41,cacheRead:50,cacheWrite:18,output:7,model:"some-model",costUsd:0.1});
  assert.equal(parse("claude",{...response,permission_denials:[{}]}).error,"approval");
  assert.equal(parse("claude",{...response,stop_reason:"max_tokens"}).ok,false);
  assert.equal(parse("cursor",{...response,is_error:true}).ok,false);
});

test("Gemini and OpenCode aggregate measured usage without inventing totals",()=>{
  const gemini={response:"ok",stats:{models:{first:{tokens:{prompt:50,cached:40,candidates:4}},
    second:{tokens:{input:18,prompt:30,cached:12,candidates:7}}}}};
  assert.deepEqual(parseToolResult("cli:gemini",JSON.stringify(gemini,null,2),0).usage,
    {input:28,output:11,cacheRead:52});
  const step=reason=>({type:"step_finish",part:{reason,cost:0.2,tokens:{input:5,output:1,cache:{read:8,write:3}}}});
  const task={type:"text",part:{text:"result"}};
  const done=parse("opencode",step("tool-calls"),{type:"step_start"},task,step("stop"));
  assert.deepEqual(done,{ok:true,message:"result",usage:{input:10,output:2,cacheRead:16,cacheWrite:6,costUsd:0.4}});
  assert.equal(parse("opencode",task,step("length")).ok,false);
  assert.equal(parse("opencode",task,step("tool-calls")).ok,false);
});

test("Copilot and Kiro use final messages only",()=>{
  const message={type:"assistant.message",data:{content:"complete"}};
  const result=parse("copilot",message,{type:"session.shutdown",data:{shutdownType:"routine",
    modelMetrics:{"test-model":{usage:{inputTokens:8,outputTokens:9,cacheReadTokens:14}}}}});
  assert.deepEqual(result,{ok:true,message:"complete",usage:{model:"test-model",input:8,output:9,cacheRead:14}});
  assert.equal(parse("copilot",message,{type:"session.error"}).ok,false);
  assert.equal(parse("kiro",{type:"runFinished",finalText:"complete"}).message,"complete");
  assert.equal(parse("kiro",{type:"runFinished",finalText:"partial",finalTextTruncated:true}).ok,false);
  assert.equal(parse("kiro",{type:"sessionUpdate",update:{text:"partial"}}).ok,false);
});

test("reject unknown CLI, invalid folder, empty brief and cancellation before launch",async()=>{
  const job={agent:"cli:codex",path:process.cwd(),brief:"test"};
  for (const change of [{agent:"cli:other"},{path:"."},{brief:""},{brief:"\0"},{brief:"x".repeat(4001)}]) {
    assert.equal((await run({...job,...change})).error,"invalid");
  }
  assert.equal((await run({...job,signal:AbortSignal.abort()})).error,"cancelled");
  assert.deepEqual(parseToolResult("cli:codex","bad secret",1,"login required: secret"),
    {ok:false,message:"",error:"auth"});
});

test("Codex never reuses a previous turn's success for an empty turn",()=>{
  assert.equal(parse("codex",reply,finish,{type:"turn.started"},finish).ok,false);
});
