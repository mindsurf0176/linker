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
  detectNode: () => ipcRenderer.invoke("linker:detect-node"),
  saveConnection: (origin) => ipcRenderer.invoke("linker:save-connection", origin),
  testConnection: (origin) => ipcRenderer.invoke("linker:test-connection", origin),
  relaunch: () => ipcRenderer.invoke("linker:relaunch"),
  chooseProject: () => ipcRenderer.invoke("linker:choose-project"),
  detectAiTools: () => ipcRenderer.invoke("linker:detect-ai-tools"),
  registerAI: ({ project, client, token, sync, repo, rotate, detect, repair }) =>
    ipcRenderer.invoke("linker:register-ai", { project, client, token, sync, repo, rotate, detect, repair }),
  finish: () => ipcRenderer.invoke("linker:finish-setup")
}));
