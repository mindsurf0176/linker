import test from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {mkdtemp,readdir,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {Readable} from "node:stream";
import {execFileSync} from "node:child_process";
import {existsSync} from "node:fs";
import {assetName,repo,download,parseManifest,newer,checkFile} from "../desktop/update.cjs";
import {createUpdater} from "../desktop/updater.cjs";
import {exchange} from "../desktop/install-update.cjs";

const {publicKey:key,privateKey}=generateKeyPairSync("ed25519");
const version="0.4.10", target="darwin-arm64",name=assetName(version,target);
const bytes=Buffer.from("signed content");
const asset={size:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
function signed(data) {
  const payload=JSON.stringify(data);
  return JSON.stringify({payload,signature:sign(null,Buffer.from(payload),privateKey).toString("base64")});
}
const manifest=signed({version,repo,assets:{[name]:asset}});
const release=JSON.stringify({tag_name:"v"+version,draft:false,prerelease:false});
async function directory(t) {
  const dir=await mkdtemp(join(process.env.LINKER_TEST_TMPDIR||tmpdir(),"linker-check-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test("desktop versions are strictly increasing and never cross to Bridge betas",async()=>{
  assert.equal(newer(version,"0.4.9"),true);
  for(const v of ["0.4.9","0.4.8","0.5.0-beta.5","0.04.10","v1.2.3","1/../2"]) assert.equal(newer(v,"0.4.9"),false);
  let requests=0;
  assert.equal(await download({current:version,get:async()=>{requests++;return Readable.from([Buffer.from(release)]);}}),null);
  assert.equal(requests,1);
  assert.equal(assetName(version,"win32-x64"),"Linker-Setup-0.4.10.exe");
  assert.throws(()=>assetName(version,"darwin-x64"));
});
test("a signature must match the exact version, product, key and platform",()=>{
  assert.equal(parseManifest(manifest,version,target,key).name,name);
  assert.throws(()=>parseManifest(manifest.replace("content","changed").replace("0.4.10","0.4.11"),version,target,key));
  assert.throws(()=>parseManifest(manifest,version,target));
  assert.throws(()=>parseManifest(manifest,version,"win32-x64",key));
  assert.throws(()=>parseManifest(manifest,"0.5.0",target,key));
  assert.throws(()=>parseManifest(signed({version,repo:"other",assets:{[name]:asset}}),version,target,key));
});
test("downloads enforce byte count, digest and a second integrity check before install",async t=>{
  const cache=await directory(t);
  const run=body=>download({cache,current:"0.4.2",target,key,get:async url=>{
    if (url.endsWith("/latest")) return Readable.from([Buffer.from(release)]);
    if (url.endsWith("linker-update.json")) return Readable.from([Buffer.from(manifest)]);
    assert.equal(url,"https://github.com/"+repo+"/releases/download/v"+version+"/"+name);
    return Readable.from([body]);
  }});
  for(const bad of [Buffer.from("x"),Buffer.alloc(bytes.length),Buffer.alloc(bytes.length+1)]) {
    await assert.rejects(run(bad));
    assert.deepEqual(await readdir(cache),[]);
  }
  const result=await run(bytes);
  await writeFile(result.file,Buffer.alloc(bytes.length));
  await assert.rejects(checkFile(result.file,result),/digest/);
});
function fixture(options) {
  const calls=[];
  const updater=createUpdater({app:{getVersion:()=>"0.4.2",getPath:()=>".",quit:()=>calls.push("quit")},
    dialog:{showMessageBoxSync:({message})=>{calls.push(message);return 0;}},
    t:x=>x,refresh:()=>{},enabled:()=>true,blocked:()=>false,
    fetchUpdate:async()=>({version}),stage:async()=>({start:async()=>calls.push("install"),cancel:async()=>calls.push("cancel")}),
    ...options});
  return {updater,calls};
}
test("an active task or cancelled quit prevents installation",async()=>{
  let busy=true;
  const {updater,calls}=fixture({blocked:()=>busy});
  await updater.check();
  assert.deepEqual(calls,["updateBusy"]);
  busy=false;
  await updater.check();
  updater.cancel();
  await updater.shutdown(true);
  assert.deepEqual(calls,["updateBusy","updateAvailable","quit","cancel"]);
});
test("duplicate checks coalesce and installation waits for a clean shutdown",async()=>{
  for(const success of [true,false]) {
    const {updater,calls}=fixture();
    await Promise.all([updater.check(),updater.check()]);
    assert.deepEqual(calls,["updateAvailable","quit"]);
    await updater.shutdown(success);
    assert.equal(calls.at(-1),success?"install":"cancel");
  }
});
test("macOS replacement restores the existing bundle if a staged move fails",{skip:process.platform!=="darwin"},async t=>{
  const dir=await directory(t);
  const app=join(dir,"Linker.app");
  await writeFile(app,"previous");
  const stage=await mkdtemp(join(dir,"stage space "));
  assert.throws(()=>execFileSync("/bin/sh",["-c",exchange,"test","99999999",app,stage,"no"],{stdio:"pipe"}));
  assert.ok(existsSync(app));
});

test("disabled automation does no network work and manual check remains available",async()=>{
  let count=0;
  const {updater,calls}=fixture({enabled:()=>false,fetchUpdate:async()=>{count++;return null;}});
  updater.schedule(true);
  await updater.check(false);
  assert.equal(count,0);
  await updater.check();
  assert.deepEqual(calls,["updateCurrent"]);
  assert.equal(count,1);
  await updater.shutdown(true);
});
test("turning automation off aborts an in-flight download quietly",async()=>{
  let enabled=true;
  const {updater,calls}=fixture({enabled:()=>enabled,fetchUpdate:({signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener("abort",()=>reject(Error("aborted")),{once:true});
  })});
  const pending=updater.check(false);
  enabled=false;
  updater.schedule();
  await pending;
  assert.deepEqual(calls,[]);
  assert.equal(updater.item().enabled,true);
  await updater.shutdown(true);
});
test("tasks started during staging cancel the pending installation",async()=>{
  let busy=false;
  const {updater,calls}=fixture({blocked:()=>busy,stage:async()=>{
    busy=true;
    return {cancel:async()=>calls.push("cancel")};
  }});
  await updater.check();
  await updater.shutdown(true);
  assert.deepEqual(calls,["updateAvailable","cancel","updateBusy"]);
});
