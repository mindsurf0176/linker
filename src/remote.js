import { pushChannel } from "./push.js";
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { orcaLauncher } from "./orca-launch.js";
import { orcaReplies } from "./orca-reply.js";
import { reviewResult } from "./orca-review.js";

const pages = new Map([
  ["/", ["mobile.html", "text/html"]],
  ["/mobile.css", ["mobile.css", "text/css"]],
  ["/phone-worker.js",["phone-worker.js","text/javascript"]],
  ["/phone.webmanifest",["phone.webmanifest","application/manifest+json"]],
  ["/icon.png",["../desktop/icon.png","image/png"]],
  ["/mobile.js", ["mobile.js", "text/javascript"]],
]);
const headers = {
  "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff",
  "Referrer-Policy":"no-referrer", "X-Frame-Options":"DENY",
  "Content-Security-Policy":"default-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; object-src 'none'",
};
function matches(expected, value) {
  return !!expected && typeof value==="string" && Buffer.byteLength(value)===expected.length &&
    timingSafeEqual(Buffer.from(value),Buffer.from(expected));
}

async function body(req) {
  const chunks=[];
  let size=0;
  for await (const chunk of req) {
    if ((size+=chunk.length)>210000) throw new Error();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

// Only a dedicated private HTTPS origin should proxy to this separate loopback
// listener. Never extend reachability of the desktop server or reuse its cookies.
export function createRemote({linked,local,readStatus,starts=()=>[],remember,
  launchFactory=()=>orcaLauncher(undefined,undefined,remember),replyFactory=orcaReplies,
  review=reviewResult,now=Date.now}) {
  let active;
  function stop() {
    const session=active;
    active=undefined;
    if (!session) return;
    clearInterval(session.timer);
    session.server.close();
    session.server.closeAllConnections();
  }
  function valid(s) {
    return !!s && s===active && now()<s.until && local() &&
      JSON.stringify(linked())===s.scope;
  }
  function status() {
    if (!valid(active)) { stop(); return {running:false}; }
    const {origin,port,until,code,token}=active;
    return {running:true,origin,port,until,code,paired:!!token};
  }
  async function handle(s,req,res) {
    function send(code,data,type) {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(code,{...headers,"Content-Type":(type || "application/json")+"; charset=utf-8"});
      res.end(type ? data : JSON.stringify(data));
    }
    const deny=()=>send(403,{error:"denied"});
    if (!valid(s) || req.headers.host!==s.host || req.headers["x-forwarded-proto"]!=="https") return deny();
    if (req.method==="GET" && pages.has(req.url)) {
      const [file,type]=pages.get(req.url);
      return send(200,await readFile(new URL("../public/"+file,import.meta.url)),type);
    }
    if (req.method!=="POST" || req.url!=="/api" || req.headers.origin!==s.origin ||
        req.headers["content-type"]!=="application/json") return deny();
    const input=await body(req);
    if (!valid(s)) return deny();
    if (input?.action==="pair" && s.code) {
      if (!matches(s.code,input.code)) {
        if (++s.failures>=10) stop();
        return deny();
      }
      s.code=undefined;
      s.token=randomBytes(32).toString("hex");
      s.until=now()+8*3600000;
      return send(200,{token:s.token});
    }
    if (!s.token || !matches("Bearer "+s.token,req.headers.authorization)) return deny();
    const alive=()=>valid(s);
    let data;
    switch(input?.action) {
      case "disconnect": {
        s.token=undefined;
        res.once("finish",()=>{ if (s===active) stop(); });
        return send(200,{ok:true});
      }
      case "push-key":
        s.push ??=pushChannel(s.origin);
        data={key:s.push.key};
        break;
      case "push":
        if (!s.push?.subscribe(input.endpoint)) return send(400,{error:"unsupported"});
        data={ok:true};
        break;
      case "status": {
        const result=await readStatus();
        data={push:!!s.push?.active,agents:result.agents || [],offline:!!(result.error || result.offline),truncated:!!result.truncated,
          projects:s.folders.map(f=>({id:f.id,folder:basename(f.path)}))};
        break;
      }
      case "reply": data=await s.reply(s.folders,input.jump,alive,input.submission,input.receipt); break;
      case "launch": data=await s.launch(s.folders,alive,input.submission); break;
      case "result": {
        const result=await review(s.folders,input.receipt,starts(),alive);
        // Source patches remain on the Mac.
        if (result) data={message:result.message,truncated:result.truncated,checks:result.checks,
          total:result.changes?.total,files:result.changes?.files.map(f=>f.path)};
        break;
      }
      default: return deny();
    }
    if (!alive()) return deny();
    send(200,data || {error:"changed"});
  }
  async function control(input) {
    if (input?.action==="stop") stop();
    if (input?.action!=="start") return status();
    if (active || !local()) return {error:"busy"};
    const folders=linked();
    if (!folders.length) return {error:"folders"};
    let url;
    try { url=new URL(input.origin); } catch { return {error:"origin"}; }
    const port=input.port;
    if (url.protocol!=="https:" || url.href!==url.origin+"/" || !Number.isInteger(port) ||
        port<1024 || port>65535) return {error:"origin"};
    const s={origin:url.origin,host:url.host,port,folders,scope:JSON.stringify(folders),
      until:now()+300000,code:randomBytes(10).toString("hex"),failures:0,
      launch:launchFactory(),reply:replyFactory()};
    active=s;
    s.server=createServer({requestTimeout:15000,headersTimeout:10000},(req,res)=>{
      handle(s,req,res).catch(()=>{
        if (!res.headersSent && !res.destroyed) res.writeHead(400,headers).end();
      });
    });
    s.server.maxConnections=16;
    try {
      await new Promise((resolve,reject)=>{
        s.server.once("error",reject);
        s.server.listen(port,"127.0.0.1",resolve);
      });
    } catch {
      if (active===s) stop();
      return {error:"listen"};
    }
    if (active!==s) { s.server.close();return {running:false}; }
    s.timer=setInterval(()=>{ if (s===active && !valid(s)) stop(); },5000);
    s.timer.unref();
    return status();
  }
  function notify() {
    if (valid(active) && active.token) active.push?.notify().catch(()=>{});
  }
  return {control,stop,notify};
}
