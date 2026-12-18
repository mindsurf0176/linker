const fs=require("node:fs/promises");
const path=require("node:path");
const {download}=require("./update.cjs");
const {prepare}=require("./install-update.cjs");

function createUpdater({app,dialog,t,refresh,enabled,blocked,fetchUpdate=download,stage=prepare,
  target=process.platform+"-"+process.arch}) {
  const current=app.getVersion();
  const cache=path.join(app.getPath("userData"),"updates");
  let state="checkUpdate",controller,ready,install,timer,deferred,stopped=false,automatic=false;
  function set(next) {
    state=next;
    if (!stopped) refresh();
  }
  function schedule(first=false) {
    clearTimeout(timer);
    if (!enabled() || stopped) {
      clearTimeout(deferred);
      if (automatic) controller?.abort();
      return;
    }
    timer=setTimeout(()=>{void check(false);schedule();},first?30000:12*3600000);
    timer.unref();
  }
  const remove=asset=>asset && fs.rm(asset.dir,{recursive:true,force:true}).catch(()=>{});
  const notice=(message,detail)=>dialog.showMessageBoxSync({
    type:"info",title:"Linker",message:t(message,{version:current}),detail:t(detail),buttons:[t("updateOK")]
  });
  async function check(manual=true,retry=false) {
    if (stopped || controller || install || (!manual && (!enabled() || (ready && !retry)))) return;
    clearTimeout(deferred);
    controller=new AbortController();
    const {signal}=controller;
    automatic=!manual;
    try {
      if (!ready) {
        set("checkingUpdate");
        ready=await fetchUpdate({current,target,cache,signal,onDownload:()=>set("gettingUpdate")});
      }
      if (stopped || signal.aborted) {await remove(ready);ready=null;return;}
      if (!ready) {
        if (manual) notice("updateCurrent","updateStable");
        return;
      }
      if (blocked()) {
        if (manual) notice("updateBusy","updateFinish");
        else {
          deferred=setTimeout(()=>void check(false,true),60000);
          deferred.unref();
        }
        return;
      }
      const answer=dialog.showMessageBoxSync({type:"info",title:"Linker",
        message:t("updateAvailable",{version:ready.version}),
        detail:t("updatePrompt",{current}),buttons:[t("updateRestart"),t("updateLater")],defaultId:1,cancelId:1});
      if (answer!==0) return;
      set("preparingUpdate");
      const prepared=await stage(ready);
      if (stopped || blocked() || signal.aborted) {
        await prepared.cancel();
        if (!stopped) notice("updateBusy","updateFinish");
        return;
      }
      install=prepared;
      app.quit();
    } catch {
      await remove(ready);ready=null;
      if (!stopped && !signal.aborted && (manual || state==="preparingUpdate")) notice("updateError","updateRetry");
    } finally {
      controller=null;automatic=false;
      set(ready?"installUpdate":"checkUpdate");
    }
  }
  function cancel() {
    const pending=install; install=null;
    pending?.cancel().catch(()=>{});
    if (pending && !stopped) refresh();
  }
  async function shutdown(success) {
    stopped=true;clearTimeout(timer);clearTimeout(deferred);controller?.abort();
    if (!success) cancel();
    if (install) {
      try {await install.start();}
      catch {cancel();notice("updateError","updateRetry");}
    }
    if (!install || !target.startsWith("win32")) await remove(ready);
  }
  return {schedule,check,cancel,shutdown,
    item:()=>({label:t(state,{version:ready?.version}),enabled:!controller && !install,click:()=>check()})};
}
module.exports={createUpdater};
