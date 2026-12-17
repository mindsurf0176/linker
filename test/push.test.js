import test from "node:test";
import assert from "node:assert/strict";
import { createPublicKey,verify } from "node:crypto";
import { pushChannel } from "../src/push.js";

test("browser push is opt-in, has no task payload and rejects arbitrary destinations",async()=>{
  const sent=[];
  const push=pushChannel("https://private.example.test",async(url,options)=>{
    sent.push({url,options});
    return {ok:true};
  });
  for (const endpoint of ["http://fcm.googleapis.com/a","https://localhost:8443/a",
    "https://web.push.apple.com.example.com/x","https://a@fcm.googleapis.com/a","https://example.com/"]) {
    assert.equal(push.subscribe(endpoint),false);
  }
  await push.notify();
  assert.equal(sent.length,0);
  assert.equal(push.subscribe("https://web.push.apple.com/test"),true);
  await push.notify();
  const {options}=sent[0];
  assert.equal(options.redirect,"error");
  assert.equal(options.body,undefined);
  const [header,claims,signature]=options.headers.Authorization.split("t=")[1].split(",")[0].split(".");
  assert.equal(JSON.parse(Buffer.from(claims,"base64url")).aud,"https://web.push.apple.com");
  const raw=Buffer.from(push.key,"base64url");
  const key=createPublicKey({format:"jwk",key:{kty:"EC",crv:"P-256",
    x:raw.subarray(1,33).toString("base64url"),y:raw.subarray(33).toString("base64url")}});
  assert.ok(verify("sha256",Buffer.from(header+"."+claims),{key,dsaEncoding:"ieee-p1363"},Buffer.from(signature,"base64url")));
  push.subscribe(null);
  await push.notify();
  assert.equal(sent.length,1);
});
