import { readFile, writeFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash, sign } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import update from "../desktop/update.cjs";

const dir=process.argv[2];
if (!dir || process.argv.length!==3) throw Error("Usage: npm run desktop:sign-update -- <release-directory>");
const {version}=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8"));
const assets={};
const sums=(await readFile(join(dir,"SHA256SUMS.txt"),"utf8")).split(/\r?\n/);
const targets=["darwin-arm64","win32-x64"];
for (const target of targets) {
  const name=update.assetName(version,target);
  const file=join(dir,name);
  const hash=createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const sha256=hash.digest("hex");
  if (!sums.includes(sha256+"  "+name)) throw Error("Checksum mismatch: "+name);
  assets[name]={size:(await stat(file)).size,sha256};
}
const location=join(homedir(),".config","linker-release","desktop-ed25519.pem");
if (process.platform!=="win32" && ((await stat(location)).mode & 0o077)) throw Error("Restrict signing key permissions to the owner.");
const payload=JSON.stringify({repo:update.repo,version,assets});
const signature=sign(null,Buffer.from(payload),await readFile(location)).toString("base64");
const manifest=JSON.stringify({payload,signature})+"\n";
for(const target of targets) update.parseManifest(manifest,version,target);
await writeFile(join(dir,"linker-update.json"),manifest);
console.log("Signed Linker "+version+" for "+targets.join(", "));
