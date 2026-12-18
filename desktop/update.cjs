const fs = require("node:fs/promises");
const { createHash, verify } = require("node:crypto");
const { createReadStream } = require("node:fs");
const { join } = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const repo = "mindsurf0176/linker";
const latest = "https://api.github.com/repos/"+repo+"/releases/latest";
const publicKey = require("node:fs").readFileSync(join(__dirname,"update-public.pem"));
const maxBytes = 512*1024*1024;

function stable(version) {
  return typeof version==="string" && /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version);
}
function newer(version,current) {
  if (!stable(version) || !stable(current)) return false;
  const from=current.split(".").map(Number), to=version.split(".").map(Number);
  const i=to.findIndex((n,i)=>n!==from[i]);
  return i>=0 && to[i]>from[i];
}
function assetName(version,target) {
  if (!stable(version)) throw Error("version");
  if (target==="darwin-arm64") return "Linker-"+version+"-arm64-mac.zip";
  if (target==="win32-x64") return "Linker-Setup-"+version+".exe";
  throw Error("platform");
}
function parseManifest(bytes,version,target,key=publicKey) {
  const {payload,signature}=JSON.parse(bytes);
  if (typeof payload!=="string" || typeof signature!=="string" ||
      !verify(null,Buffer.from(payload),key,Buffer.from(signature,"base64"))) throw Error("signature");
  const manifest=JSON.parse(payload);
  const name=assetName(version,target), asset=manifest.assets?.[name];
  if (manifest.repo!==repo || manifest.version!==version || !Number.isSafeInteger(asset?.size) ||
      asset.size<1 || asset.size>maxBytes || typeof asset.sha256!=="string" ||
      !/^[a-f0-9]{64}$/.test(asset.sha256)) throw Error("manifest");
  return {name,version,sha256:asset.sha256,size:asset.size};
}

async function request(url,signal) {
  for(let i=0;i<4;i++) {
    const response=await fetch(url,{redirect:"manual",signal,headers:{"User-Agent":"Linker-Desktop"}});
    if (response.status===200 && response.body) return Readable.fromWeb(response.body);
    await response.body?.cancel();
    if (![301,302,303,307,308].includes(response.status)) throw Error("download");
    const next=new URL(response.headers.get("location"),url);
    if (next.protocol!=="https:" || next.port || next.username || next.password ||
        !["github.com","release-assets.githubusercontent.com","objects.githubusercontent.com"].includes(next.hostname)) throw Error("redirect");
    url=next.href;
  }
  throw Error("redirect");
}
async function small(url,get,signal) {
  const chunks=[];
  let size=0;
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(20000)]);
  for await(const chunk of await get(url,timeout)) {
    if ((size+=chunk.length)>256*1024) throw Error("metadata");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function checkFile(file,asset) {
  const info=await fs.lstat(file);
  if (!info.isFile() || info.size!==asset.size) throw Error("size");
  const hash=createHash("sha256");
  for await(const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex")!==asset.sha256) throw Error("digest");
}
async function download({current,target,cache,signal=new AbortController().signal,get=request,key=publicKey,onDownload}) {
  const release=JSON.parse(await small(latest,get,signal));
  if (release.draft!==false || release.prerelease!==false || !/^v/.test(release.tag_name)) throw Error("release");
  const version=release.tag_name.slice(1);
  if (!stable(version)) throw Error("version");
  if (!newer(version,current)) return null;
  const base="https://github.com/"+repo+"/releases/download/v"+version+"/";
  const asset=parseManifest(await small(base+"linker-update.json",get,signal),version,target,key);
  await fs.mkdir(cache,{recursive:true,mode:0o700});
  const dir=await fs.mkdtemp(join(cache,"linker-"));
  const file=join(dir,asset.name);
  try {
    onDownload?.(version);
    const timeout=AbortSignal.any([signal,AbortSignal.timeout(15*60*1000)]);
    const body=await get(base+asset.name,timeout);
    let received=0;
    const limit=new Transform({transform(chunk,encoding,done){
      received+=chunk.length;
      done(received>asset.size?Error("size"):null,chunk);
    }});
    await pipeline(body,limit,require("node:fs").createWriteStream(file,{flags:"wx",mode:0o600}),{signal:timeout});
    await checkFile(file,asset);
    return {...asset,file,dir};
  } catch(error) {
    await fs.rm(dir,{force:true,recursive:true});
    throw error;
  }
}
module.exports={repo,stable,newer,assetName,parseManifest,checkFile,download};
