const {contextBridge, ipcRenderer} = require("electron");

// No API accepts a path from web content. Selection happens in the native dialog.
if (process.isMainFrame) contextBridge.exposeInMainWorld("linkerFolders", {
  watchTray: callback=>{
    const handler=(_,action)=>callback(action);
    ipcRenderer.on("linker:tray",handler);
    return ()=>ipcRenderer.removeListener("linker:tray",handler);
  },
  aiTools: ()=>ipcRenderer.invoke("linker:folders","aiTools"),
  discoverProjects: ()=>ipcRenderer.invoke("linker:folders","discoverProjects"),
  mcpStatus: id=>ipcRenderer.invoke("linker:folders","mcpStatus",id),
  mcpConnect: (id,options)=>ipcRenderer.invoke("linker:folders","mcpConnect",id,options),
  scanMemory: id=>ipcRenderer.invoke("linker:folders","scanMemory",id),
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
  replyOrca: (jump,submission,receipt) => ipcRenderer.invoke("linker:folders","replyOrca",jump,submission,receipt),
  openOrca: jump => ipcRenderer.invoke("linker:folders","openOrca",jump),
  agents: () => ipcRenderer.invoke("linker:folders","agents"),
  pick: () => ipcRenderer.invoke("linker:folders","pick"),
  bind: (id, ticket) => ipcRenderer.invoke("linker:folders","bind",id,ticket),
  unlink: id => ipcRenderer.invoke("linker:folders","unlink",id),
  read: id => ipcRenderer.invoke("linker:folders","read",id),
});
