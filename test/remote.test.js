import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { createRemote } from "../src/remote.js";

const origin="https://phone.example.test";
const host=new URL(origin).host;
async function setup(t, extra={}) {
  const probe=createServer();
  probe.listen(0,"127.0.0.1");
  await once(probe,"listening");
  const {port}=probe.address();
  await new Promise(resolve=>probe.close(resolve));
  const linked=()=>[{id:2,path:"/private/sample"}];
  const remote=createRemote({linked,local:()=>true,readStatus:async()=>({agents:[{project:2,title:"Sample"}]}),...extra});
  t.after(remote.stop);
  const start=()=>remote.control({action:"start",origin,port});
  const send=(data={},token,headers={},path="/api")=>new Promise((resolve,reject)=>{
    const req=request({host:"127.0.0.1",port,path,method:data?"POST":"GET",agent:false,headers:{
      host,origin,"x-forwarded-proto":"https","content-type":"application/json",authorization:"Bearer "+token,...headers,
    }},res=>{
      let text="";
      res.setEncoding("utf8");
      res.on("data",chunk=>text+=chunk);
      res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,text}));
    });
    req.on("error",reject);
    req.end(data?JSON.stringify(data):undefined);
  });
  return {remote,port,start,send};
}

test("remote listener is opt-in, restricts HTTPS origin and consumes each pairing code once",async t=>{
  const {start,remote,send,port}=await setup(t);
  assert.deepEqual(await remote.control(),{running:false});
  assert.equal((await remote.control({action:"start",origin:"http://phone.example.test",port})).error,"origin");
  const {code}=await start();
  assert.ok(code);
  const pair={action:"pair",code};
  for (const headers of [{origin:"https://other.test"},{host:"other.test"},{"x-forwarded-proto":"http"},{"content-type":"text/plain"}]) {
    assert.equal((await send(pair,null,headers)).status,403);
  }
  for (const path of ["/","/mobile.js","/mobile.css"]) {
    const page=await send(null,null,{},path);
    assert.equal(page.status,200);
    assert.equal(page.headers["cache-control"],"no-store");
    assert.ok(!page.text.includes(code));
  }
  assert.equal((await send(null,null,{},"/../src/remote.js")).status,403);
  assert.equal((await send({action:"status"})).status,403);
  const {token}=JSON.parse((await send(pair)).text);
  assert.equal(token.length,64);
  assert.equal((await send(pair)).status,403);
  assert.equal((await remote.control()).code,undefined);
  assert.equal((await send({action:"status"},"invalid")).status,403);
  const info=await send({action:"status"},token);
  assert.equal(info.status,200);
  assert.equal(JSON.parse(info.text).projects[0].folder,"sample");
  assert.ok(!info.text.includes("/private"));
  assert.equal((await send({action:"markTurn"},token)).status,403);
  await remote.control({action:"stop"});
  assert.deepEqual(await remote.control(),{running:false});
});

test("mobile keeps dispatch scoped, omits patches and invalidates credentials on folder change",async t=>{
  let changed=false;
  const linked=()=>[{id:1,path:changed?"/private/b":"/private/a"}];
  const perform=async(folders,valid,input)=>({ok:valid() && folders[0].id===1,brief:input?.brief});
  const {start,send}=await setup(t,{linked,launchFactory:()=>perform,
    replyFactory:()=>async(folders,jump,valid)=>({jump,ok:valid()}),
    review:async()=>({message:"ready",changes:{total:1,files:[{path:"app.js",patch:"secret"}]}})});
  const {token}=JSON.parse((await send({action:"pair",code:(await start()).code})).text);
  assert.deepEqual(JSON.parse((await send({action:"launch",submission:{brief:"synthetic"}},token)).text),
    {ok:true,brief:"synthetic"});
  assert.deepEqual(JSON.parse((await send({action:"reply",jump:"test"},token)).text),{jump:"test",ok:true});
  const result=await send({action:"result"},token);
  assert.ok(!result.text.includes("secret"));
  assert.equal(JSON.parse(result.text).files[0],"app.js");
  changed=true;
  assert.equal((await send({action:"launch"},token)).status,403);
});

test("phone pairing timeout and explicit disconnect revoke the listener",async t=>{
  let clock=1;
  const {remote,start,send}=await setup(t,{now:()=>clock});
  await start();
  clock+=300001;
  assert.equal((await remote.control()).running,false);
  const {token}=JSON.parse((await send({action:"pair",code:(await start()).code})).text);
  assert.equal((await send({action:"disconnect"},token)).status,200);
  assert.equal((await remote.control()).running,false);
});
