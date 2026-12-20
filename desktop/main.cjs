const { isTlsError, isSupportedNodeVersion, parseClientSelection } = require("../src/connection-policy.cjs");
const { app, BrowserWindow, Menu, Notification, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs/promises");
const https = require("node:https");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { execFile } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { parseSharedOrigin, isSharedURL, sharedPartition, isDecisionDownload } = require("./shared.cjs");
const { detectDesktopLang, normalizeLang, td } = require("./i18n.cjs");

app.setName("Linker");
if (process.platform === "win32") app.setAppUserModelId("io.linker.desktop");
const root = path.join(__dirname, "..");
const setupURL = pathToFileURL(path.join(__dirname, "setup.html")).href;
const ownedChildren = new Set();
let mainWindow, setupWindow, store, server, settingsFile, runtimeFile;
let settings = {}, origin, stopping = false, readyToQuit = false, setupBusy = false;
let quitRequested = false;
let activeSharedOrigin = null, sharedUnavailable = false, savedOriginInvalid = false;
let settingsWrite = Promise.resolve();
let updater;
let projectFolder = null, registeringAI = false;
const currentLang = () => detectDesktopLang(settings.lang, app, process.env);
const t = (key, vars) => td(currentLang(), key, vars);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { const window = setupWindow ?? mainWindow; if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => { if (!readyToQuit) { event.preventDefault(); quitRequested = true; requestQuit(); } });
  app.whenReady().then(launch).catch(async () => {
    if (!stopping) dialog.showErrorBox(t("startupTitle"), t("startupDetail"));
    await shutdown(1);
  });
}

function requestQuit() {
  if (mainWindow) { mainWindow.close(); return; }
  if (setupWindow) { setupWindow.close(); return; }
  shutdown();
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  try { await server?.stop(); } catch { code = 1; }
  for (const child of ownedChildren) child.kill();
  await Promise.all([...ownedChildren].map((child) => new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 1500);
    child.once("close", () => { clearTimeout(timer); resolve(); });
  })));
  try { store?.close(); } catch { code = 1; }
  try { if (runtimeFile) await fs.unlink(runtimeFile); } catch (error) { if (error.code !== "ENOENT") code = 1; }
  await settingsWrite;
  await updater?.shutdown(code===0);
  readyToQuit = true;
  app.exit(code);
}

function lockWindow(window, allowedURL, setup = false, shared = false) {
  const contents = window.webContents;
  contents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  contents.session.setPermissionCheckHandler(() => false);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  const permitted = (url) => { const target = new URL(url); return setup ? url === allowedURL : target.origin === allowedURL && !target.username && !target.password; };
  contents.on("will-navigate", (event, url) => { try { if (!permitted(event.url ?? url)) event.preventDefault(); } catch { event.preventDefault(); } });
  contents.on("will-redirect", (event, url) => { try { if (shared || !permitted(event.url ?? url)) event.preventDefault(); } catch { event.preventDefault(); } });
  contents.on("will-frame-navigate", (event) => { try { if (!event.isMainFrame || !permitted(event.url)) event.preventDefault(); } catch { event.preventDefault(); } });
  contents.setWindowOpenHandler(() => {
    // Chromium's foreground-tab disposition is not proof of a real user gesture.
    return { action: "deny" };
  });
  contents.on("render-process-gone", () => { if (!stopping) { dialog.showErrorBox(t("renderTitle"), t("renderDetail")); app.quit(); } });
  contents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(window, { type: "warning", buttons: [t("keepEditing"), t("discardAndQuit")], defaultId: 0, cancelId: 0,
      message: t("unsavedMessage"), detail: t("unsavedDetail") });
    if (choice === 1) event.preventDefault();
    else { quitRequested = false; updater?.cancel(); }
  });
  if (shared) return;
  // Only an explicit native context-menu click can open an external link.
  contents.on("context-menu", (_event, params) => {
    let link;
    try { link = new URL(params.linkURL); } catch { return; }
    if (!["http:", "https:"].includes(link.protocol) || link.username || link.password || link.origin === origin) return;
    Menu.buildFromTemplate([{ label: t("openLink"), click: () => shell.openExternal(link.href).catch(() => dialog.showErrorBox(t("linkErrorTitle"), t("linkErrorDetail"))) }]).popup({ window });
  });
}

async function launch() {
  const userData = app.getPath("userData");
  await fs.mkdir(userData, { recursive: true });
  settingsFile = path.join(userData, "desktop-settings.json");
  runtimeFile = path.join(userData, "runtime.json");
  await fs.unlink(runtimeFile).catch((error) => { if (error.code !== "ENOENT") throw error; });
  try {
    const loaded = JSON.parse(await fs.readFile(settingsFile, "utf8"));
    if (!loaded || typeof loaded !== "object" || Array.isArray(loaded)) throw new Error("settings");
    if (Array.isArray(loaded.readTurns)) settings.readTurns=loaded.readTurns.filter(id=>/^[a-f0-9]{64}$/.test(id)).slice(-2000);
    if (Array.isArray(loaded.reviewStarts)) settings.reviewStarts=loaded.reviewStarts.slice(-80);
    if (loaded.orcaAlerts === false) settings.orcaAlerts = false;
    if (loaded.autoUpdates === false) settings.autoUpdates = false;
    if (loaded.lang === "ko" || loaded.lang === "en") settings.lang = loaded.lang;
    if (typeof loaded.nodePath === "string") settings.nodePath = loaded.nodePath;
    if (Array.isArray(loaded.folders)) settings.folders = loaded.folders.filter(item =>
      Number.isSafeInteger(item?.id) && item.id > 0 && typeof item.path === "string" && path.isAbsolute(item.path));
    if (loaded.sharedOrigin !== undefined) settings.sharedOrigin = parseSharedOrigin(loaded.sharedOrigin);
  } catch (error) { if (error.code !== "ENOENT") savedOriginInvalid = true; }
  activeSharedOrigin = settings.sharedOrigin || null;
  delete process.env.LINKER_RUNTIME_FILE;
  if (!activeSharedOrigin && !savedOriginInvalid) await openLocalStore();
  installSetupHandlers();
  if (app.isPackaged && ["darwin-arm64","win32-x64"].includes(process.platform+"-"+process.arch)) {
    updater=require("./updater.cjs").createUpdater({app,dialog,t,refresh:applyMenu,
      enabled:()=>settings.autoUpdates!==false,
      blocked:()=>stopping || quitRequested || setupBusy || registeringAI || ownedChildren.size>0});
    updater.schedule(true);
  }
  applyMenu();
  if (activeSharedOrigin) await showSharedTeam();
  else if (!store || store.localSetupStatus().needs_owner) await showSetup();
  else await showTeam();
}

function applyMenu() {
  const lang = currentLang();
  const label = (key) => td(lang, key);
  const selectLanguage = (next) => setDesktopLang(next).catch(() => {
    applyMenu();
    dialog.showErrorBox(t("languageErrorTitle"), t("languageErrorDetail"));
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: label("app"), submenu: [
      ...(updater ? [updater.item(),{
        label:label("autoUpdates"),type:"checkbox",checked:settings.autoUpdates!==false,
        click:async item=>{
          try {
            await saveSettings(previous=>({...previous,autoUpdates:item.checked}));
            updater.schedule(true);
          } catch { dialog.showErrorBox(t("updateError"),t("updateRetry")); }
          applyMenu();
        }
      },{type:"separator"}] : []),
      { label: label("setup"), click: () => showSetup().catch(() => dialog.showErrorBox(t("setupOpenError"), t("restart"))) },
      ...(process.platform === "darwin" && !activeSharedOrigin && store?.personalOwner() ? [{
        label:label("orcaAlerts"), type:"checkbox", checked:settings.orcaAlerts!==false,
        click:async item=>{
          const orcaAlerts = item.checked;
          try { await saveSettings(previous=>({...previous,orcaAlerts})); }
          catch { applyMenu(); dialog.showErrorBox(t("orcaSave"),t("restart")); }
        }
      }] : []),
      { label: label("language"), submenu: [
        { label: label("korean"), type: "radio", checked: lang === "ko", click: () => selectLanguage("ko") },
        { label: label("english"), type: "radio", checked: lang === "en", click: () => selectLanguage("en") }
      ] },
      { type: "separator" },
      { role: "quit", label: label("quit") }
    ] },
    { label: label("edit"), submenu: ["undo", "redo", "cut", "copy", "paste", "selectAll"].map((role) => ({ role, label: label(role) })) }
  ]));
}

async function setDesktopLang(nextLang) {
  const lang = normalizeLang(nextLang, null);
  if (!lang || lang !== nextLang) throw setupError(t("invalidLanguage"));
  await saveSettings((previous) => ({ ...previous, lang }));
  applyMenu();
  if (setupWindow && !setupWindow.isDestroyed()) setupWindow.webContents.send("linker:lang-changed", currentLang());
}

async function openLocalStore() {
  if (settings.nodePath) {
    try { settings.nodePath = await validateNode(settings.nodePath); }
    catch { delete settings.nodePath; dialog.showErrorBox(t("nodePathTitle"), t("nodePathDetail")); }
  }
  process.env.LINKER_MCP_NODE = settings.nodePath || "";
  process.env.LINKER_RUNTIME_FILE = runtimeFile;
  const { openStore } = await import(pathToFileURL(path.join(root, "src/store.js")));
  store = openStore(path.join(app.getPath("userData"), "team.db"), undefined, { mode: "team" });
  if (!store.localSetupStatus().accounts.length) {
    let username;
    try { username = require("node:os").userInfo().username.trim().slice(0, 40); }
    catch { /* Some environments have no OS account name. */ }
    store.createPersonalOwner(username || "Linker");
  }
}

function saveSettings(update) {
  // Native menu actions and setup requests share the same settings file.
  const write = settingsWrite.then(() => writeSettings(update(settings)));
  settingsWrite = write.catch(() => {});
  return write;
}

async function writeSettings(next) {
  const temp = `${settingsFile}.${randomBytes(12).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
    await fs.rename(temp, settingsFile);
    settings = next;
  } finally { await fs.unlink(temp).catch(() => {}); }
}

async function showSharedTeam() {
  const shared = activeSharedOrigin;
  let opened = false, responseCode = 0, timer;
  const onNavigate = (_event, _url, code) => { responseCode = code; };
  const window = new BrowserWindow({ width: 1180, height: 840, minWidth: 760, minHeight: 560, show: false, backgroundColor: "#101114",
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false,
      devTools: false, partition: sharedPartition(shared) } });
  mainWindow = window;
  const contents = window.webContents;
  const session = contents.session;
  session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isSharedURL(details.url, shared) }));
  const allowDownload = (event, item, source) => {
    if (source !== contents || !isDecisionDownload(item.getURLChain(), item.getMimeType(), shared)) event.preventDefault();
    else item.setSaveDialogOptions({ title: t("saveExport") });
  };
  session.on("will-download", allowDownload);
  window.on("closed", () => {
    session.removeListener("will-download", allowDownload);
    mainWindow = null;
    if (quitRequested) queueMicrotask(requestQuit);
  });
  lockWindow(window, shared, false, true);
  try {
    contents.on("did-navigate", onNavigate);
    await Promise.race([window.loadURL(shared), new Promise((_, reject) => { timer = setTimeout(reject, 12000); })]);
    if (quitRequested || stopping || responseCode < 200 || responseCode >= 300 || !isSharedURL(contents.getURL(), shared)) throw new Error("shared response");
    window.show();
    opened = true;
  } catch {
    if (!stopping && !quitRequested) { sharedUnavailable = true; await showSetup(); }
  } finally {
    clearTimeout(timer);
    if (!contents.isDestroyed()) contents.removeListener("did-navigate", onNavigate);
    if (!opened && !window.isDestroyed()) window.destroy();
  }
}

async function showTeam() {
  if (stopping) return;
  if (!server) {
    const { startWeb } = await import(pathToFileURL(path.join(root, "src/web.js")));
    const verifier = randomBytes(32).toString("hex");
    const starting = await startWeb({ port: 0, store, runtimeVerifier: verifier });
    origin = `http://127.0.0.1:${starting.address().port}`;
    try {
      const runtime = JSON.stringify({ base_url: origin, verifier });
      if (process.platform === "win32") {
        const { writeRuntimeFile } = await import(pathToFileURL(path.join(root, "src/team-connect.js")));
        await writeRuntimeFile(runtimeFile, runtime, currentLang());
      } else {
        await fs.writeFile(runtimeFile, runtime, { mode: 0o600, flag: "wx" });
        await fs.chmod(runtimeFile, 0o600);
      }
      server = starting;
    } catch (error) { await starting.stop(); throw error; }
  }
  if (!mainWindow) {
    const cookie = server.personalCookie();
    const preload = cookie ? { preload: path.join(__dirname, "folders.cjs") } : {};
    mainWindow = new BrowserWindow({ width: 1180, height: 840, minWidth: 760, minHeight: 560, show: false, backgroundColor: "#101114",
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, partition: "linker-team", ...preload } });
    mainWindow.on("closed", () => { mainWindow = null; if (quitRequested) queueMicrotask(requestQuit); });
    lockWindow(mainWindow, origin);
    try {
      // This cookie exists only in the board's non-persistent Electron partition.
      if (cookie) {
        await mainWindow.webContents.session.cookies.set({ url: origin, ...cookie });
        installFolderHandlers(mainWindow, cookie);
      }
      await mainWindow.loadURL(origin);
    } catch (error) { mainWindow?.destroy(); throw error; }
    mainWindow.show();
  } else mainWindow.show();
}

function installFolderHandlers(window, cookie) {
  let selection, picking = false, statusRead;
  const reads = new Map();
  const discovered = new Map();
  let detectedNodeCache;
  const contents = window.webContents;
  const trusted = event => !stopping && !activeSharedOrigin && mainWindow === window && !window.isDestroyed()
    && event.sender === contents && event.senderFrame === contents.mainFrame
    && new URL(event.senderFrame.url).origin === origin;
  const allowed = id => Number.isSafeInteger(id) && id > 0 && store.findChannelMember(store.personalOwner()?.id ?? -1, id);
  const linked = () => (settings.folders || []).filter(item => allowed(item.id));
  const local = () => !stopping && !activeSharedOrigin && mainWindow===window && !window.isDestroyed()
    && contents.getURL().startsWith(origin+"/") && store.personalOwner();
  const orca = () => import(pathToFileURL(path.join(root,"src/orca-status.js")));
  let transitions, reply, tray;
  const mac=process.platform==="darwin";
  const loadModule=name=>import(pathToFileURL(path.join(root,"src",name+".js")));
  function select(action) {
    if (!local()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    contents.send("linker:tray",action);
  }
  const notifications = new Map();
  const pending = new Map();
  function inApp(alert) {
    if (!local() || settings.orcaAlerts===false) return;
    if (window.isFocused()) contents.send("linker:orca-alert",alert);
    else pending.set(alert.jump,alert);
  }
  function notify(row) {
    const title = t(row.state==="done" ? "orcaDone" : "orcaInput");
    const project = store.listChannels(store.personalOwner().id).find(p=>p.id===row.project);
    if (!project) return;
    const body = [project.name,row.title || row.agent].filter(Boolean).join(" · ");
    const alert = {title,body,jump:row.jump,canReply:row.canReply};
    pending.delete(row.jump);
    notifications.get(row.jump)?.close();
    if (window.isFocused() || !Notification.isSupported()) {
      inApp(alert);
      if (!window.isFocused()) app.dock?.setBadge("•");
      return;
    }
    app.dock?.setBadge("•");
    const note = new Notification({title,body});
    notifications.set(row.jump,note);
    const remove = () => { if (notifications.get(row.jump)===note) notifications.delete(row.jump); };
    note.once("close",remove);
    note.once("failed",()=>{
      remove();
      inApp(alert);
    });
    note.once("click",()=>{
      remove();
      if (!local()) return;
      app.dock?.setBadge("");
      if (window.isMinimized()) window.restore();
      window.show();
      contents.send("linker:orca-open",alert);
    });
    try { note.show(); } catch { remove(); inApp(alert); }
  }
  function readStatus() {
    const folders = linked();
    const key = JSON.stringify(folders);
    if (statusRead?.key!==key) {
      const promise = orca().then(async mod=>{
        const result = mac ? await mod.orcaStatus(folders)
          : {projects:folders.map(f=>f.id),agents:[],checkedAt:Date.now()};
        if (!local() || JSON.stringify(linked())!==key) return {error:true};
        if (tray) {
          const read=new Set(settings.readTurns || []);
          tray.update({...result,agents:(result.agents || []).map(a=>({...a,read:read.has(a.receipt)}))},folders);
        }
        transitions ??= mod.orcaTransitions();
        const alerts = transitions(folders,result);
        if (!result.offline && !result.truncated) {
          const current = new Set(result.agents.filter(a=>a.state!=="working").map(a=>a.jump));
          for (const jump of pending.keys()) if (!current.has(jump)) pending.delete(jump);
          for (const [jump,note] of notifications) if (!current.has(jump)) {
            notifications.delete(jump);
            note.close();
          }
        }
        if (settings.orcaAlerts!==false) for (const row of alerts) notify(row);
        return result;
      }).finally(()=>{ if (statusRead?.promise===promise) statusRead=null; });
      statusRead = {key,promise};
    }
    return statusRead.promise;
  }
  // A single main-process clock also runs while Electron throttles hidden pages.
  let timer;
  if (process.platform==="darwin") {
    try { tray=require("./tray.cjs").createTray({root,lang:currentLang,select}); }
    catch { console.warn("Linker menu bar unavailable"); }
    window.on("focus",()=>{
      app.dock?.setBadge("");
      for (const alert of pending.values()) {
        if (local() && settings.orcaAlerts!==false) contents.send("linker:orca-alert",alert);
      }
      pending.clear();
    });
    timer = setInterval(()=>{
      if (!local()) return;
      if (tray || (settings.orcaAlerts!==false && settings.folders?.length)) readStatus().catch(()=>{});
      contents.send("linker:orca-tick");
    },5000);
  }
  if (!mac) timer=setInterval(()=>{
    if (!local()) return;
    contents.send("linker:orca-tick");
  },5000);
  window.once("closed", () => {
    clearInterval(timer);
    tray?.destroy();
    for (const note of notifications.values()) note.close();
    ipcMain.removeHandler("linker:folders");
  });
  ipcMain.handle("linker:folders", async (event, action, id, ticket, receipt) => {
    try {
      if (!trusted(event) || !store.personalOwner()) throw new Error();
      const current = await contents.session.cookies.get({url:origin, name:cookie.name});
      if (!trusted(event) || !current.some(c => c.value === cookie.value)) throw new Error();
      if (action === "aiTools") {
        const { discoverAiTools } = await loadModule("ai-tools");
        const toolsList = await discoverAiTools();
        return trusted(event) ? toolsList : { error: true };
      }
      if (action === "discoverProjects") {
        const { discoverGitProjects } = await loadModule("project-discovery");
        const folders = linked();
        const rows = await discoverGitProjects({ linkedPaths: folders.map(f => f.path) });
        if (!trusted(event)) throw new Error();
        return rows.map(({ path: dir, ...safe }) => {
          const itemTicket = randomBytes(16).toString("hex");
          discovered.set(itemTicket, { path: dir, name: safe.name, repo: safe.repo, repoId: safe.repoId });
          if (discovered.size > 100) discovered.delete(discovered.keys().next().value);
          return { ...safe, ticket: itemTicket };
        });
      }
      if (action === "mcpStatus") {
        const owner = store.personalOwner();
        if (!owner) throw new Error();
        let nodePath = null;
        if (settings.nodePath) {
          try { nodePath = await validateNode(settings.nodePath); } catch {}
        }
        if (!nodePath) {
          nodePath = detectedNodeCache || await findSupportedNode({ persist: false, required: false });
          if (nodePath) detectedNodeCache = nodePath;
        }
        const [{ diagnoseProjectMcp }, { deriveRepoId }, { originRepo }, { readGit }] = await Promise.all([
          loadModule("mcp-health"),
          loadModule("project-discovery"),
          loadModule("bridge/git"),
          loadModule("git-scope"),
        ]);
        const inspectTarget = async (projectId) => {
          const folder = linked().find(f => f.id === projectId);
          let gitRoot, repoId, claudeScope = "user", autoDetect = false;
          if (folder) {
            const isGit = await readGit(folder.path, () => true).then(() => true, () => false);
            if (isGit) {
              const repo = await originRepo(folder.path);
              gitRoot = folder.path;
              repoId = deriveRepoId(repo, path.basename(folder.path));
              claudeScope = "local";
              autoDetect = true;
            }
          }
          const report = await diagnoseProjectMcp({
            projectId,
            runtimeFile,
            cwd: folder?.path || root,
            gitRoot,
            repoId,
            autoDetect,
            claudeScope,
            nodePath,
          });
          let scopeOutdated = false;
          if (report.token.status === "valid" && Number.isSafeInteger(report.token.connectionId)) {
            const { connections } = store.projectRequest({ accountId: owner.id, personal: true }, projectId, "list_connections");
            const context = store.projectRequest({ accountId: owner.id, personal: true }, projectId, "get_project_context");
            const conn = connections.find(c => c.id === report.token.connectionId);
            if (conn) {
              const docs = new Set(conn.document_ids || []);
              const decs = new Set(conn.decision_ids || []);
              const missingMemory = (context.project_memory?.notes || []).some(n => n.pin?.active && !docs.has(n.pin.document_id));
              const missingDecs = (context.decisions || []).some(d => d.status === "approved" && !decs.has(d.id));
              scopeOutdated = missingMemory || missingDecs;
            }
          }
          return { ...report, folderLinked: Boolean(folder), gitReady: Boolean(gitRoot), scopeOutdated };
        };
        if (id === "all") {
          const projects = await Promise.all(store.listChannels(owner.id).map(c => inspectTarget(c.id)));
          return trusted(event) ? { nodeReady: Boolean(nodePath), projects } : { error: true };
        }
        if (!allowed(id)) throw new Error();
        const report = await inspectTarget(id);
        return trusted(event) ? report : { error: true };
      }
      if (action === "mcpConnect" && allowed(id)) {
        if (registeringAI) return { ok: false, error: t("aiWorking") };
        const owner = store.personalOwner();
        if (!owner) throw new Error();
        let nodePath = null;
        if (settings.nodePath) {
          try { nodePath = await validateNode(settings.nodePath); } catch {}
        }
        if (!nodePath) nodePath = await findSupportedNode({ persist: true, required: false });
        if (!nodePath) return { ok: false, error: t("detectNodeNotFound") };
        detectedNodeCache = nodePath;
        const [{ diagnoseProjectMcp }, { discoverAiTools }, { parseClientSelection }, { deriveRepoId }, { originRepo }, { readGit }, { readConnectionSecret }, policyMod] = await Promise.all([
          loadModule("mcp-health"),
          loadModule("ai-tools"),
          loadModule("team-connect"),
          loadModule("project-discovery"),
          loadModule("bridge/git"),
          loadModule("git-scope"),
          loadModule("team-mcp"),
          import(pathToFileURL(path.join(root, "src/connection-policy.cjs"))),
        ]);
        const policy = policyMod.default || policyMod;
        const folder = linked().find(f => f.id === id);
        let gitRoot, repoId, claudeScope = "user";
        if (folder) {
          const isGit = await readGit(folder.path, () => true).then(() => true, () => false);
          if (isGit) {
            const repo = await originRepo(folder.path);
            gitRoot = folder.path;
            repoId = deriveRepoId(repo, path.basename(folder.path));
            claudeScope = "local";
          }
        }
        const opts = ticket && typeof ticket === "object" ? ticket : {};
        const autoDetect = Boolean(gitRoot && (opts.autoDetect ?? true));
        let selectedClients = typeof opts.client === "string" ? parseClientSelection(opts.client) : null;
        if (!selectedClients || opts.client === "all") {
          const detectedTools = await discoverAiTools();
          selectedClients = detectedTools.filter(item => item.installed && item.mcpSupported).map(item => item.id);
        }
        if (!selectedClients.length) return { ok: false, error: t("aiMissing") };
        const client = selectedClients.join(",");
        const before = await diagnoseProjectMcp({
          projectId: id, runtimeFile, cwd: folder?.path || root, gitRoot, repoId, autoDetect, claudeScope, nodePath,
        });
        if (before.overall === "conflict") return { ok: false, error: t("aiConflict") };
        if (before.overall === "connected" && !opts.syncScope) {
          return { ok: true, action: "already_connected", status: { ...before, folderLinked: Boolean(folder), gitReady: Boolean(gitRoot), scopeOutdated: false } };
        }
        let tokenToUse = null;
        let issuedConnection = null;
        if (before.token.status === "valid" && !opts.syncScope) {
          try {
            const tokenFile = policy.defaultTokenFile(id, { key: policy.serverKey(runtimeFile) });
            tokenToUse = await readConnectionSecret(tokenFile, { lang: currentLang() });
          } catch {}
        }
        if (!tokenToUse) {
          const context = store.projectRequest({ accountId: owner.id, personal: true }, id, "get_project_context");
          const priorityDocs = new Set([
            ...(context.project_memory?.notes || []).map(n => n.pin?.document_id),
            ...(context.rules || []).map(r => r.document_id),
          ]);
          const orderedDocs = [
            ...context.documents.filter(d => priorityDocs.has(d.id)),
            ...context.documents.filter(d => !priorityDocs.has(d.id)),
          ];
          issuedConnection = store.projectRequest({ accountId: owner.id, personal: true }, id, "issue_connection", {
            request_key: randomBytes(16).toString("hex"),
            label: `Desktop (${client})`,
            document_ids: orderedDocs.slice(0, 100).map(d => d.id),
            decision_ids: context.decisions.filter(d => d.status === "approved").slice(-100).map(d => d.id),
            expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
          });
          tokenToUse = issuedConnection.token;
        }
        registeringAI = true;
        try {
          const args = [
            path.join(__dirname, "registration.cjs"),
            "--runtime-file", runtimeFile,
            "--project", String(id),
            "--client", client,
            "--claude-scope", claudeScope,
            "--cwd", folder?.path || root,
            "--force",
            "--repair",
          ];
          if (gitRoot && repoId) {
            args.push("--git-root", gitRoot, "--repo-id", repoId);
            if (autoDetect) args.push("--auto-detect");
          }
          await registerAI(nodePath, args, tokenToUse);
        } catch (err) {
          if (issuedConnection) {
            try {
              store.projectRequest({ accountId: owner.id, personal: true }, id, "revoke_connection", {
                id: issuedConnection.id,
                expected_revision: issuedConnection.revision,
                request_key: randomBytes(16).toString("hex"),
              });
            } catch {}
          }
          return { ok: false, error: err.userMessage || t("aiFailed") };
        } finally {
          registeringAI = false;
        }
        const after = await diagnoseProjectMcp({
          projectId: id, runtimeFile, cwd: folder?.path || root, gitRoot, repoId, autoDetect, claudeScope, nodePath,
        });
        return {
          ok: true,
          action: before.overall === "needs_repair" ? "repaired" : "connected",
          status: { ...after, folderLinked: Boolean(folder), gitReady: Boolean(gitRoot), scopeOutdated: false },
        };
      }
      if (action === "scanMemory" && allowed(id)) {
        const folder = linked().find(f => f.id === id);
        if (!folder) return { candidates: [] };
        const { extractFolderCandidates } = await loadModule("memory-candidates");
        const candidates = await extractFolderCandidates(folder.path, { lang: currentLang() });
        if (!trusted(event) || !linked().some(f => f.id === id && f.path === folder.path)) throw new Error();
        return { candidates: candidates.map(({ category, source, title, body }) => ({ category, source, title, body })) };
      }
      if (action==="health" && allowed(id)) {
        const folder=linked().find(f=>f.id===id);
        if (!folder) throw new Error();
        const {githubHealth}=await loadModule("health");
        const result=await githubHealth(folder.path);
        if (!trusted(event) || !linked().some(f=>f.id===id && f.path===folder.path)) throw new Error();
        return result;
      }
      if (action === "reviewGit") {
        const folder=linked().find(f=>f.id===id);
        if (!folder) throw new Error();
        const {reviewDiff}=await import(pathToFileURL(path.join(root,"src/orca-review.js")));
        const changes=await reviewDiff(folder.path);
        if (!trusted(event) || !linked().some(f=>f.id===id && f.path===folder.path)) throw new Error();
        return {changes};
      }
      if (action === "reviewResult") {
        if (!mac) return null;
        const folders=linked();
        const valid=()=>trusted(event) && JSON.stringify(linked())===JSON.stringify(folders);
        const {reviewResult}=await import(pathToFileURL(path.join(root,"src/orca-review.js")));
        return await reviewResult(folders,id,settings.reviewStarts || [],valid);
      }
      if (action === "replyOrca" && process.platform === "darwin") {
        const folders = linked();
        const valid = () => trusted(event) && JSON.stringify(linked())===JSON.stringify(folders);
        const {orcaReplies} = await import(pathToFileURL(path.join(root,"src/orca-reply.js")));
        reply ??= orcaReplies();
        return await reply(folders,id,valid,ticket,receipt);
      }
      if (action === "openOrca" && process.platform === "darwin") {
        const folders = linked();
        const valid = () => trusted(event) && JSON.stringify(linked()) === JSON.stringify(folders);
        const {openOrca} = await import(pathToFileURL(path.join(root,"src/orca-status.js")));
        return {ok:await openOrca(folders,id,valid)};
      }
      if (action === "markTurn") {
        if (typeof id!=="string" || !/^[a-f0-9]{64}$/.test(id) || typeof ticket!=="boolean") throw new Error();
        await saveSettings(previous=>{
          const receipts = (previous.readTurns || []).filter(key=>key!==id);
          if (ticket) receipts.push(id);
          return {...previous,readTurns:receipts.slice(-2000)};
        });
        return {ok:true};
      }
      if (action === "agents") {
        const result = await readStatus();
        if (!trusted(event)) return {error:true};
        const read = new Set(settings.readTurns || []);
        return {...result,agents:(result.agents || []).map(a=>a.receipt ? {...a,read:read.has(a.receipt)} : a)};
      }
      if (action === "pick") {
        if (picking) throw new Error();
        picking = true;
        try {
          const result = await dialog.showOpenDialog(window, {title:t("chooseProject"), properties:["openDirectory"]});
          if (result.canceled) return null;
          const folder = await fs.realpath(result.filePaths[0]);
          if (!trusted(event) || !(await fs.stat(folder)).isDirectory() || !path.basename(folder)) throw new Error();
          selection = {path:folder, ticket:randomBytes(16).toString("hex")};
          return {name:path.basename(folder), ticket:selection.ticket, existing:linked().find(f=>f.path===folder)?.id};
        } finally { picking = false; }
      }
      if (!allowed(id)) throw new Error();
      if (action === "read") {
        const folder = linked().find(item => item.id === id)?.path;
        if (!folder) return null;
        if (!reads.has(folder)) {
          const pending = import(pathToFileURL(path.join(root,"src/folder-summary.js")))
            .then(mod => mod.folderSummary(folder)).finally(() => reads.delete(folder));
          reads.set(folder,pending);
        }
        const result = await reads.get(folder);
        return trusted(event) && linked().some(f=>f.id===id && f.path===folder) ? result : null;
      }
      let folder = null;
      if (action === "bind") {
        if (selection && ticket === selection.ticket) {
          folder = selection.path;
          selection = undefined;
        } else if (typeof ticket === "string" && discovered.has(ticket)) {
          const entry = discovered.get(ticket);
          discovered.delete(ticket);
          const resolved = await fs.realpath(entry.path);
          if (!trusted(event) || !(await fs.stat(resolved)).isDirectory() || !path.basename(resolved)) throw new Error();
          folder = resolved;
        } else {
          throw new Error();
        }
      } else if (action !== "unlink") {
        throw new Error();
      }
      await saveSettings(previous => {
        if (!trusted(event) || !allowed(id)) throw new Error();
        const folders = (previous.folders || []).filter(item => item.id !== id);
        if (folder && folders.some(f=>f.path===folder)) throw new Error();
        if (folder) folders.push({id,path:folder});
        return {...previous,folders};
      });
      return {ok:true};
    } catch { return {error:true}; }
  });
}

async function showSetup() {
  if (stopping) return;
  if (setupWindow) { setupWindow.show(); setupWindow.focus(); return; }
  setupWindow = new BrowserWindow({ width: 680, height: 760, show: false, backgroundColor: "#101114", webPreferences: {
    preload: path.join(__dirname, "preload.cjs"), nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, partition: "linker-setup" } });
  setupWindow.on("close", (event) => {
    // The CLI may be rolling back a partial registration.
    if (registeringAI && !stopping) { event.preventDefault(); quitRequested = false; updater?.cancel(); }
  });
  setupWindow.on("closed", () => { projectFolder = null; setupWindow = null; if (quitRequested) queueMicrotask(requestQuit); });
  lockWindow(setupWindow, setupURL, true);
  await setupWindow.loadURL(setupURL);
  setupWindow.show();
}

function setupError(userMessage) {
  return Object.assign(new Error(), { userMessage });
}

function installSetupHandlers() {
  const isTrustedSetupEvent = (event) => Boolean(
    setupWindow && event.sender === setupWindow.webContents
    && event.senderFrame === setupWindow.webContents.mainFrame
    && event.senderFrame.url === setupURL && !stopping,
  );
  const handler = (channel, callback) => ipcMain.handle(channel, async (event, input) => {
    if (!isTrustedSetupEvent(event) || setupBusy) return { error: t("requestDenied") };
    setupBusy = true;
    try { return await callback(input); }
    catch (error) { return { error: error.userMessage || t("setupError") }; }
    finally { setupBusy = false; }
  });
  const canRegisterAI = () => !savedOriginInvalid && !sharedUnavailable
    && (settings.sharedOrigin || null) === activeSharedOrigin && Boolean(activeSharedOrigin || server);
  const status = () => ({ projectFolder, canRegisterAI: canRegisterAI(), ...(store?.localSetupStatus() ?? { needs_owner: false, accounts: [] }),
    localAvailable: Boolean(store), personal: Boolean(store?.personalOwner?.()), nodePath: settings.nodePath || null, userData: app.getPath("userData"),
    sharedOrigin: settings.sharedOrigin || "", activeSharedOrigin, sharedUnavailable, savedOriginInvalid, lang: currentLang() });
  handler("linker:setup-status", status);
  handler("linker:set-lang", async (input) => {
    await setDesktopLang(input);
    return status();
  });
  handler("linker:save-connection", async (input) => {
    let sharedOrigin;
    try {
      if (input !== null) sharedOrigin = parseSharedOrigin(input);
    } catch { throw setupError(t("invalidOrigin", { example: "https://team.example.com:4177" })); }
    await saveSettings((previous) => {
      const next = { ...previous };
      if (input === null) delete next.sharedOrigin;
      else next.sharedOrigin = sharedOrigin;
      return next;
    });
    return { ...status(), connectionSaved: true };
  });
  handler("linker:test-connection", async (input) => {
    let sharedOrigin;
    try { sharedOrigin = parseSharedOrigin(input); }
    catch { return { ok: false, error: t("invalidOrigin", { example: "https://team.example.com:4177" }) }; }
    return probeSharedServer(sharedOrigin);
  });
  handler("linker:relaunch", async () => {
    if (typeof app.relaunch === "function") app.relaunch();
    queueMicrotask(() => shutdown(0));
    return { ok: true };
  });
  handler("linker:register", async (input) => {
    if (!store || store.personalOwner()) throw new Error();
    const { agentNameSchema } = await import(pathToFileURL(path.join(root, "src/limits.js")));
    const { hashPassword } = await import(pathToFileURL(path.join(root, "src/team-auth.js")));
    const username = agentNameSchema.safeParse(input?.username);
    if (!username.success || typeof input.password !== "string" || input.password.length < 12 || input.password.length > 256 || /[\r\n]/.test(input.password) || typeof input.makeOwner !== "boolean") throw new Error();
    if (store.findAccount(username.data)) throw setupError(t("accountExists"));
    if (input.makeOwner && !store.localSetupStatus().needs_owner) throw new Error();
    store.createAccount({ username: username.data, passwordHash: await hashPassword(input.password) });
    if (input.makeOwner) store.initializeOwner(username.data);
    return status();
  });
  handler("linker:initialize-owner", (input) => {
    if (!store || typeof input !== "string" || !store.localSetupStatus().needs_owner) throw new Error();
    store.initializeOwner(input); return status();
  });
  handler("linker:choose-node", async () => {
    if (!store && !activeSharedOrigin) throw new Error();
    const selection = await dialog.showOpenDialog(setupWindow, { title: t("chooseNode"), properties: ["openFile"] });
    if (selection.canceled) return status();
    const nodePath = await validateNode(selection.filePaths[0]);
    if (stopping) throw new Error();
    await saveSettings((previous) => ({ ...previous, nodePath }));
    process.env.LINKER_MCP_NODE = nodePath;
    return status();
  });
  async function detectNode() {
    if (!store && !activeSharedOrigin) throw new Error();
    return findSupportedNode({ persist: true, required: true });
  }
  handler("linker:detect-node", async () => {
    await detectNode();
    return { ...status(), nodeDetected: true };
  });
  // Read-only AI discovery runs concurrently on setup open without blocking user actions via setupBusy.
  ipcMain.handle("linker:detect-ai-tools", async (event) => {
    if (!isTrustedSetupEvent(event)) return { tools: [], error: t("requestDenied") };
    try {
      const { discoverAiTools } = await import(pathToFileURL(path.join(root, "src/ai-tools.js")));
      return { tools: await discoverAiTools() };
    } catch {
      return { tools: [] };
    }
  });
  handler("linker:choose-project", async () => {
    if (!canRegisterAI()) throw new Error();
    const window = setupWindow;
    const selection = await dialog.showOpenDialog(window, { title: t("chooseProject"), properties: ["openDirectory"] });
    if (!selection.canceled) {
      const folder = await fs.realpath(selection.filePaths[0]);
      if (!path.isAbsolute(folder) || !(await fs.stat(folder)).isDirectory() || window !== setupWindow) throw new Error();
      projectFolder = folder;
    }
    return status();
  });
  handler("linker:register-ai", async (input) => {
    const selected = typeof input?.client === "string" ? parseClientSelection(input.client) : null;
    if (!canRegisterAI() || !input || !selected || input.client === "print"
      || !Number.isSafeInteger(input.project) || input.project < 1
      || typeof input.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)
      || typeof input.sync !== "boolean" || typeof input.rotate !== "boolean"
      || (input.sync && (typeof input.repo !== "string" || !/^[A-Za-z0-9_.-]{1,80}$/.test(input.repo)))) {
      throw setupError(t("invalidAI"));
    }
    let resolvedClients = selected;
    let clientArg = input.client;
    if (input.client === "all") {
      const { discoverAiTools } = await import(pathToFileURL(path.join(root, "src/ai-tools.js")));
      const installedMcp = (await discoverAiTools()).filter(item => item.installed && item.mcpSupported).map(item => item.id);
      if (!installedMcp.length) throw setupError(t("aiMissing"));
      resolvedClients = installedMcp;
      clientArg = installedMcp.join(",");
    }
    if (!projectFolder && (resolvedClients.includes("claude") || input.sync)) throw setupError(t("folderRequired"));
    registeringAI = true;
    try {
      const node = settings.nodePath ? await validateNode(settings.nodePath) : await detectNode();
      if (stopping || !canRegisterAI()) throw new Error();
      const args = [path.join(__dirname, "registration.cjs"),
        ...(activeSharedOrigin ? ["--url", activeSharedOrigin] : ["--runtime-file", runtimeFile]),
        "--project", String(input.project), "--client", clientArg];
      if (projectFolder) args.push("--cwd", projectFolder);
      if (input.sync && input.detect === true) args.push("--auto-detect");
      if (input.sync) args.push("--git-root", projectFolder, "--repo-id", input.repo);
      if (input.rotate) args.push("--force");
      if (input.repair === true) args.push("--repair");
      await registerAI(node, args, input.token);
      return { ...status(), aiRegistered: true };
    } finally { registeringAI = false; }
  });
  handler("linker:finish-setup", async () => {
    if (!store) throw new Error();
    if (store.localSetupStatus().needs_owner) throw setupError(t("ownerRequired"));
    await showTeam(); setupWindow?.close(); return { ok: true };
  });
}

function registerAI(node, args, token) {
  const env = { ...process.env };
  for (const key of ["NODE_OPTIONS", "NODE_PATH", "ELECTRON_RUN_AS_NODE", "LINKER_RUNTIME_FILE"]) delete env[key];
  const dirs = (env.PATH || "").split(path.delimiter).filter(dir => path.isAbsolute(dir));
  dirs.push(path.dirname(node));
  if (process.platform === "win32") {
    if (env.USERPROFILE && path.isAbsolute(env.USERPROFILE)) dirs.push(path.join(env.USERPROFILE, ".local", "bin"));
    if (env.APPDATA && path.isAbsolute(env.APPDATA)) dirs.push(path.join(env.APPDATA, "npm"));
    if (env.LOCALAPPDATA && path.isAbsolute(env.LOCALAPPDATA)) dirs.push(path.join(env.LOCALAPPDATA, "Programs"));
  } else {
    if (env.HOME && path.isAbsolute(env.HOME)) {
      dirs.push(
        path.join(env.HOME, ".local", "bin"),
        path.join(env.HOME, ".opencode", "bin"),
        path.join(env.HOME, ".npm-global", "bin"),
        path.join(env.HOME, ".bun", "bin"),
        path.join(env.HOME, ".volta", "bin"),
        path.join(env.HOME, ".asdf", "shims"),
      );
    }
    dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  }
  env.PATH = [...new Set(dirs)].join(path.delimiter);
  return new Promise((resolve, reject) => {
    const child = execFile(node, args, { env, cwd: root, shell: false, windowsHide: true, timeout: 120000, maxBuffer: 4096 }, (error, stdout) => {
      if (!error && stdout === "registered") return resolve();
      const code = ["aiMissing", "aiConflict", "aiExisting", "aiConnection", "aiGit"].includes(stdout) ? stdout : "aiFailed";
      reject(setupError(t(code)));
    });
    ownedChildren.add(child);
    child.once("close", () => ownedChildren.delete(child));
    // A child that exits before reading can close the pipe. The callback reports failure.
    child.stdin.on("error", () => {});
    child.stdin.end(token + "\n");
  });
}

async function probeSharedServer(sharedOrigin) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (payload) => { if (!settled) { settled = true; resolve(payload); } };
    try {
      const req = https.request(new URL("/api/session", sharedOrigin), {
        method: "GET",
        agent: false,
        timeout: 6000,
        minVersion: "TLSv1.2",
        rejectUnauthorized: true,
        headers: { "X-Linker-Lang": currentLang() },
      }, (res) => {
        res.resume();
        const code = res.statusCode ?? 0;
        if (code === 200 || code === 401) done({ ok: true, origin: sharedOrigin, statusCode: code });
        else done({ ok: false, error: t("testUnexpectedStatus", { status: code }) });
      });
      req.on("timeout", () => { req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })); });
      req.on("error", (err) => {
        const code = String(err?.code || "");
        if (isTlsError(code)) {
          done({ ok: false, error: t("testTlsError") });
          return;
        }
        done({ ok: false, error: t("testNetworkError", { origin: sharedOrigin }) });
      });
      req.end();
    } catch {
      done({ ok: false, error: t("invalidOrigin", { example: "https://team.example.com:4177" }) });
    }
  });
}

async function findSupportedNode({ persist = true, required = true } = {}) {
  const binName = process.platform === "win32" ? "node.exe" : "node";
  const envPaths = (process.env.PATH || "").split(path.delimiter).filter(dir => path.isAbsolute(dir)).map((dir) => path.join(dir, binName));
  const defaults = process.platform === "win32"
    ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LocalAppData, "C:\\Program Files"]
        .filter(Boolean)
        .map((dir) => path.join(dir, "nodejs", "node.exe"))
    : process.platform === "darwin"
      ? ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
      : ["/usr/local/bin/node", "/usr/bin/node"];
  const candidates = [...new Set([...envPaths, ...defaults])];
  let detected = null;
  for (const candidate of candidates) {
    try {
      detected = await validateNode(candidate);
      break;
    } catch {}
  }
  if (!detected) {
    if (required) throw setupError(t("detectNodeNotFound"));
    return null;
  }
  if (stopping) throw new Error();
  if (persist) {
    await saveSettings((previous) => ({ ...previous, nodePath: detected }));
    process.env.LINKER_MCP_NODE = detected;
  }
  return detected;
}

async function validateNode(candidate) {
  const executable = await fs.realpath(candidate);
  if (!path.isAbsolute(executable) || !["node", "node.exe"].includes(path.basename(executable).toLowerCase()) || !(await fs.stat(executable)).isFile()) throw new Error();
  const probe = "import { DatabaseSync } from 'node:sqlite'; const ok=process.release.name==='node'&&!process.versions.electron&&typeof DatabaseSync==='function'; if(!ok)process.exit(1); console.log(JSON.stringify({version:process.versions.node}));";
  const env = Object.fromEntries(["PATH", "SystemRoot", "WINDIR", "HOME", "USERPROFILE", "TEMP", "TMP", "LANG", "LC_ALL", "SystemDrive"].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
  await new Promise((resolve, reject) => {
    const child = execFile(executable, ["--input-type=module", "-e", probe], { env, shell: false, windowsHide: true, timeout: 5000, maxBuffer: 4096 }, (error, stdout) => {
      try { if (error || !isSupportedNodeVersion(JSON.parse(stdout).version)) throw new Error(); resolve(); } catch { reject(new Error()); }
    });
    if (child) {
      ownedChildren.add(child);
      child.once?.("close", () => ownedChildren.delete(child));
    }
  });
  return executable;
}
