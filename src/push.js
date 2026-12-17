import { generateKeyPairSync, sign } from "node:crypto";

// A paired client cannot select arbitrary outbound destinations.
const providers=new Set(["fcm.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"]);
function endpoint(value) {
  if (typeof value!=="string" || value.length>4096) return;
  try {
    const url=new URL(value);
    if (url.protocol==="https:" && providers.has(url.hostname) && !url.port &&
        !url.username && !url.password && !url.hash && url.pathname!=="/") return url;
  } catch {}
}

const encode=data=>Buffer.from(JSON.stringify(data)).toString("base64url");
export function pushChannel(origin,post=fetch) {
  // Keys and subscriptions last only for this pairing. No push payload or user identifiers.
  const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const {x,y}=publicKey.export({format:"jwk"});
  const key=Buffer.concat([Buffer.from([4]),Buffer.from(x,"base64url"),Buffer.from(y,"base64url")]).toString("base64url");
  let target;
  return {
    key,
    get active(){return !!target;},
    subscribe(value) {
      if (value===null) {target=undefined;return true;}
      const url=endpoint(value);
      if (!url) return false;
      target=url;
      return true;
    },
    async notify() {
      const url=target;
      if (!url) return;
      const data=encode({typ:"JWT",alg:"ES256"})+"."+encode({
        aud:url.origin,exp:Math.floor(Date.now()/1000)+3600,sub:origin
      });
      const sig=sign("sha256",Buffer.from(data),{key:privateKey,dsaEncoding:"ieee-p1363"}).toString("base64url");
      const response=await post(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
        headers:{TTL:"60",Authorization:"vapid t="+data+"."+sig+", k="+key}});
      if (!response.ok && url===target && response.status<500) target=undefined;
      await response.body?.cancel();
    }
  };
}
