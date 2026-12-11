const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("linkerSetup", Object.freeze({
  status: () => ipcRenderer.invoke("linker:setup-status"),
  setLang: (lang) => ipcRenderer.invoke("linker:set-lang", lang),
  onLangChanged: (callback) => {
    ipcRenderer.on("linker:lang-changed", (_event, lang) => callback(lang));
  },
  register: ({ username, password, makeOwner }) => ipcRenderer.invoke("linker:register", { username, password, makeOwner }),
  initializeOwner: (username) => ipcRenderer.invoke("linker:initialize-owner", username),
  chooseNode: () => ipcRenderer.invoke("linker:choose-node"),
  saveConnection: (origin) => ipcRenderer.invoke("linker:save-connection", origin),
  finish: () => ipcRenderer.invoke("linker:finish-setup")
}));
