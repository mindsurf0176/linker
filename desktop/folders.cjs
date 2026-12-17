const {contextBridge, ipcRenderer} = require("electron");

// No API accepts a path from web content. Selection happens in the native dialog.
if (process.isMainFrame) contextBridge.exposeInMainWorld("linkerFolders", {
  watchTray: callback=>{
    const handler=(_,action)=>callback(action);
    ipcRenderer.on("linker:tray",handler);
    return ()=>ipcRenderer.removeListener("linker:tray",handler);
  },
  queue: input=>ipcRenderer.invoke("linker:folders","queue",input),
  usage: input=>ipcRenderer.invoke("linker:folders","usage",input),
  templates: input=>ipcRenderer.invoke("linker:folders","templates",input),
  tools: ()=>ipcRenderer.invoke("linker:folders","tools"),
  cancelTool: id=>ipcRenderer.invoke("linker:folders","cancelTool",id),
  remote: process.platform==="darwin" ? input=>ipcRenderer.invoke("linker:folders","remote",input) : null,
  health: id=>ipcRenderer.invoke("linker:folders","health",id),
  watchOrca: (tick,alert,open) => {
    const update = () => tick();
    const select = (_event,data) => open(data);
    const notify = (_event,data) => alert(data);
    ipcRenderer.on("linker:orca-tick",update);
    ipcRenderer.on("linker:orca-alert",notify);
    ipcRenderer.on("linker:orca-open",select);
    return () => {
      ipcRenderer.removeListener("linker:orca-tick",update);
      ipcRenderer.removeListener("linker:orca-alert",notify);
      ipcRenderer.removeListener("linker:orca-open",select);
    };
  },
  reviewGit: id=>ipcRenderer.invoke("linker:folders","reviewGit",id),
  reviewResult: receipt=>ipcRenderer.invoke("linker:folders","reviewResult",receipt),
  markTurn: (receipt,read) => ipcRenderer.invoke("linker:folders","markTurn",receipt,read),
  launchOrca: submission => ipcRenderer.invoke("linker:folders","launchOrca",submission),
  replyOrca: (jump,submission,receipt) => ipcRenderer.invoke("linker:folders","replyOrca",jump,submission,receipt),
  openOrca: jump => ipcRenderer.invoke("linker:folders","openOrca",jump),
  agents: () => ipcRenderer.invoke("linker:folders","agents"),
  pick: () => ipcRenderer.invoke("linker:folders","pick"),
  bind: (id, ticket) => ipcRenderer.invoke("linker:folders","bind",id,ticket),
  unlink: id => ipcRenderer.invoke("linker:folders","unlink",id),
  read: id => ipcRenderer.invoke("linker:folders","read",id),
});
