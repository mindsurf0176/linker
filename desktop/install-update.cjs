const fs=require("node:fs/promises");
const path=require("node:path");
const {spawn,execFile}=require("node:child_process");
const exec=require("node:util").promisify(execFile);
const {checkFile}=require("./update.cjs");

// No release text is evaluated as code. Only exchange siblings on the same volume,
// after Electron has closed the database and released its single-instance lock.
const exchange=`
set -eu
pid=$1
app=$2
stage=$3
relaunch=$4
i=0
while kill -0 "$pid" 2>/dev/null; do
  i=$((i+1))
  [ "$i" -lt 300 ] || exit 1
  sleep .2
done
/bin/mv "$app" "$stage/previous.app" || exit 1
if /bin/mv "$stage/Linker.app" "$app"; then
  if [ "$relaunch" = no ] || /usr/bin/open "$app"; then
    /bin/rm -rf "$stage/previous.app"
    /bin/rmdir "$stage"
    exit 0
  fi
  /bin/mv "$app" "$stage/Linker.app"
fi
/bin/mv "$stage/previous.app" "$app"
if [ "$relaunch" = yes ]; then /usr/bin/open "$app"; fi
exit 1`;

const windows=`
$ErrorActionPreference = 'Stop'
$p = Get-Process -Id ([int]$env:LINKER_PARENT) -ErrorAction SilentlyContinue
if ($p) { Wait-Process -InputObject $p -Timeout 60 }
$file = $env:LINKER_INSTALLER
if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $env:LINKER_HASH) { exit 1 }
$result = Start-Process -FilePath $file -ArgumentList '/S','--updated','--force-run' -PassThru -Wait
if ($result.ExitCode -ne 0) { exit 1 }
Remove-Item -LiteralPath $file
`;
async function detached(file,args,env) {
  const child=spawn(file,args,{env,detached:true,windowsHide:true,stdio:"ignore",cwd:path.dirname(file)});
  await new Promise((resolve,reject)=>{child.once("error",reject);child.once("spawn",resolve);});
  child.unref();
}
async function stageMac(asset,app) {
  if (path.basename(app)!=="Linker.app" || await fs.realpath(app)!==app ||
      app.includes("/AppTranslocation/")) throw Error("location");
  const stage=await fs.mkdtemp(path.join(path.dirname(app),".linker-update-"));
  try {
    await exec("/usr/bin/ditto",["-xk",asset.file,stage],{timeout:120000});
    const bundle=path.join(stage,"Linker.app");
    if (await fs.realpath(bundle)!==bundle) throw Error("bundle");
    for(const [property,expected] of [["CFBundleIdentifier","io.linker.desktop"],["CFBundleShortVersionString",asset.version]]) {
      const {stdout}=await exec("/usr/bin/plutil",["-extract",property,"raw",path.join(bundle,"Contents/Info.plist")]);
      if (stdout.trim()!==expected) throw Error("bundle");
    }
    await exec("/usr/bin/codesign",["--verify","--deep","--strict",bundle],{timeout:60000});
    return stage;
  } catch(error) {
    await fs.rm(stage,{recursive:true,force:true});
    throw error;
  }
}
async function prepare(asset) {
  await checkFile(asset.file,asset);
  if (process.platform==="darwin") {
    const app=path.resolve(process.execPath,"../../..");
    const stage=await stageMac(asset,app);
    return {
      cancel:()=>fs.rm(stage,{recursive:true,force:true}),
      start:()=>detached("/bin/sh",["-c",exchange,"linker-update",String(process.pid),app,stage,"yes"],
        {PATH:"/usr/bin:/bin",HOME:process.env.HOME})
    };
  }
  if (process.platform!=="win32") throw Error("platform");
  const powershell=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  return {
    cancel:async()=>{},
    start:()=>detached(powershell,["-NoProfile","-NonInteractive","-Command",windows],{
      ...process.env,LINKER_INSTALLER:asset.file,LINKER_HASH:asset.sha256,LINKER_PARENT:String(process.pid)
    })
  };
}
module.exports={prepare,stageMac,exchange};
