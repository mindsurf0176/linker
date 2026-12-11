const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { execFile } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { parseSharedOrigin, isSharedURL, sharedPartition, isDecisionDownload } = require("./shared.cjs");

app.setName("Linker");
if (process.platform === "win32") app.setAppUserModelId("io.linker.desktop");
const root = path.join(__dirname, "..");
const setupURL = pathToFileURL(path.join(__dirname, "setup.html")).href;
const ownedChildren = new Set();
let mainWindow, setupWindow, store, server, settingsFile, runtimeFile;
let settings = {}, origin, stopping = false, readyToQuit = false, setupBusy = false;
let quitRequested = false;
let activeSharedOrigin = null, sharedUnavailable = false, savedOriginInvalid = false;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { const window = setupWindow ?? mainWindow; if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => { if (!readyToQuit) { event.preventDefault(); quitRequested = true; requestQuit(); } });
  app.whenReady().then(launch).catch(async () => {
    if (!stopping) dialog.showErrorBox("링커를 시작하지 못했습니다", "앱 데이터 폴더나 DB를 열지 못했습니다. 폴더 권한과 디스크 공간을 확인하세요. 기존 DB는 자동으로 가져오지 않습니다.");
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
  contents.on("render-process-gone", () => { if (!stopping) { dialog.showErrorBox("화면이 닫혔습니다", "링커를 다시 실행해 주세요. 저장된 DB는 앱 데이터 폴더에 남아 있습니다."); app.quit(); } });
  contents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(window, { type: "warning", buttons: ["계속 편집", "미저장 입력 버리고 종료"], defaultId: 0, cancelId: 0,
      message: "아직 서버에 보관하지 못한 입력이 있습니다.", detail: "계속 편집한 뒤 저장을 마치고 다시 종료할 수 있습니다." });
    if (choice === 1) event.preventDefault();
    else quitRequested = false;
  });
  if (shared) return;
  // Only an explicit native context-menu click can open an external link.
  contents.on("context-menu", (_event, params) => {
    let link;
    try { link = new URL(params.linkURL); } catch { return; }
    if (!["http:", "https:"].includes(link.protocol) || link.username || link.password || link.origin === origin) return;
    Menu.buildFromTemplate([{ label: "브라우저에서 이 링크 열기", click: () => shell.openExternal(link.href).catch(() => dialog.showErrorBox("링크를 열지 못했습니다", "기본 브라우저를 확인하세요.")) }]).popup({ window });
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
    if (typeof loaded.nodePath === "string") settings.nodePath = loaded.nodePath;
    if (loaded.sharedOrigin !== undefined) settings.sharedOrigin = parseSharedOrigin(loaded.sharedOrigin);
  } catch (error) { if (error.code !== "ENOENT") savedOriginInvalid = true; }
  activeSharedOrigin = settings.sharedOrigin || null;
  delete process.env.LINKER_RUNTIME_FILE;
  if (!activeSharedOrigin && !savedOriginInvalid) await openLocalStore();
  installSetupHandlers();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "링커", submenu: [{ label: "연결 · 로컬 계정 설정", click: () => showSetup().catch(() => dialog.showErrorBox("설정 화면을 열지 못했습니다", "앱을 다시 실행해 주세요.")) }, { type: "separator" }, { role: "quit", label: "종료" }] },
    { label: "편집", submenu: [{ role: "undo" }, { role: "redo" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] }
  ]));
  if (activeSharedOrigin) await showSharedTeam();
  else if (!store || store.localSetupStatus().needs_owner) await showSetup();
  else await showTeam();
}

async function openLocalStore() {
  if (settings.nodePath) {
    try { settings.nodePath = await validateNode(settings.nodePath); }
    catch { delete settings.nodePath; dialog.showErrorBox("Node 경로 확인이 필요합니다", "AI 연결용 Node 경로를 다시 선택해 주세요. 팀 앱은 계속 사용할 수 있습니다."); }
  }
  process.env.LINKER_MCP_NODE = settings.nodePath || "";
  process.env.LINKER_RUNTIME_FILE = runtimeFile;
  const { openStore } = await import(pathToFileURL(path.join(root, "src/store.js")));
  store = openStore(path.join(app.getPath("userData"), "team.db"), undefined, { mode: "team" });
}

async function saveSettings(next) {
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
  const window = new BrowserWindow({ width: 1180, height: 840, minWidth: 760, minHeight: 560, show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false,
      devTools: false, partition: sharedPartition(shared) } });
  mainWindow = window;
  const contents = window.webContents;
  const session = contents.session;
  session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isSharedURL(details.url, shared) }));
  const allowDownload = (event, item, source) => {
    if (source !== contents || !isDecisionDownload(item.getURLChain(), item.getMimeType(), shared)) event.preventDefault();
    else item.setSaveDialogOptions({ title: "결정 내보내기 저장" });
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
      await fs.writeFile(runtimeFile, JSON.stringify({ base_url: origin, verifier }), { mode: 0o600, flag: "wx" });
      await fs.chmod(runtimeFile, 0o600);
      server = starting;
    } catch (error) { await starting.stop(); throw error; }
  }
  if (!mainWindow) {
    mainWindow = new BrowserWindow({ width: 1180, height: 840, minWidth: 760, minHeight: 560, show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, partition: "linker-team" } });
    mainWindow.on("closed", () => { mainWindow = null; if (quitRequested) queueMicrotask(requestQuit); });
    lockWindow(mainWindow, origin);
    try { await mainWindow.loadURL(origin); } catch (error) { mainWindow?.destroy(); throw error; }
    mainWindow.show();
  } else mainWindow.show();
}

async function showSetup() {
  if (stopping) return;
  if (setupWindow) { setupWindow.show(); setupWindow.focus(); return; }
  setupWindow = new BrowserWindow({ width: 680, height: 760, show: false, webPreferences: {
    preload: path.join(__dirname, "preload.cjs"), nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, partition: "linker-setup" } });
  setupWindow.on("closed", () => { setupWindow = null; if (quitRequested) queueMicrotask(requestQuit); });
  lockWindow(setupWindow, setupURL, true);
  await setupWindow.loadURL(setupURL);
  setupWindow.show();
}

function installSetupHandlers() {
  const handler = (channel, callback) => ipcMain.handle(channel, async (event, input) => {
    if (!setupWindow || event.sender !== setupWindow.webContents || event.senderFrame !== setupWindow.webContents.mainFrame || event.senderFrame.url !== setupURL || stopping || setupBusy) return { error: "이 설정 요청은 허용되지 않습니다." };
    setupBusy = true;
    try { return await callback(input); }
    catch (error) { return { error: error.userMessage || "설정을 마치지 못했습니다. 입력과 폴더 권한을 확인해 주세요." }; }
    finally { setupBusy = false; }
  });
  const status = () => ({ ...(store?.localSetupStatus() ?? { needs_owner: false, accounts: [] }),
    localAvailable: Boolean(store), nodePath: settings.nodePath || null, userData: app.getPath("userData"),
    sharedOrigin: settings.sharedOrigin || "", activeSharedOrigin, sharedUnavailable, savedOriginInvalid });
  handler("linker:setup-status", status);
  handler("linker:save-connection", async (input) => {
    const next = { ...settings };
    try {
      if (input === null) delete next.sharedOrigin;
      else next.sharedOrigin = parseSharedOrigin(input);
    } catch { throw Object.assign(new Error(), { userMessage: "팀 서버의 HTTPS 주소만 입력하세요. 예: https://team.example.com:4177" }); }
    await saveSettings(next);
    return { ...status(), connectionSaved: true };
  });
  handler("linker:register", async (input) => {
    if (!store) throw new Error();
    const { agentNameSchema } = await import(pathToFileURL(path.join(root, "src/limits.js")));
    const { hashPassword } = await import(pathToFileURL(path.join(root, "src/team-auth.js")));
    const username = agentNameSchema.safeParse(input?.username);
    if (!username.success || typeof input.password !== "string" || input.password.length < 12 || input.password.length > 256 || /[\r\n]/.test(input.password) || typeof input.makeOwner !== "boolean") throw new Error();
    if (store.findAccount(username.data)) { const error = new Error(); error.userMessage = "이미 있는 계정입니다. 기존 계정 지정 영역을 사용하세요."; throw error; }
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
    if (!store) throw new Error();
    const selection = await dialog.showOpenDialog(setupWindow, { title: "AI 연결용 Node 실행 파일 선택", properties: ["openFile"] });
    if (selection.canceled) return status();
    const nodePath = await validateNode(selection.filePaths[0]);
    if (stopping) throw new Error();
    await saveSettings({ ...settings, nodePath });
    process.env.LINKER_MCP_NODE = nodePath;
    return status();
  });
  handler("linker:finish-setup", async () => {
    if (!store) throw new Error();
    if (store.localSetupStatus().needs_owner) { const error = new Error(); error.userMessage = "계정을 만들고 최초 소유자를 직접 지정해 주세요."; throw error; }
    await showTeam(); setupWindow?.close(); return { ok: true };
  });
}

async function validateNode(candidate) {
  const executable = await fs.realpath(candidate);
  if (!path.isAbsolute(executable) || !["node", "node.exe"].includes(path.basename(executable).toLowerCase()) || !(await fs.stat(executable)).isFile()) throw new Error();
  const probe = "import { DatabaseSync } from 'node:sqlite'; const [m,n,p]=process.versions.node.split('.').map(Number); const ok=process.release.name==='node'&&!process.versions.electron&&((m===24&&(n>22||(n===22&&p>=3)))||m===26)&&typeof DatabaseSync==='function'; if(!ok)process.exit(1); console.log(JSON.stringify({ok:true}));";
  const env = Object.fromEntries(["PATH", "SystemRoot", "WINDIR", "HOME", "USERPROFILE", "TEMP", "TMP", "LANG", "LC_ALL", "SystemDrive"].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
  await new Promise((resolve, reject) => {
    const child = execFile(executable, ["--input-type=module", "-e", probe], { env, shell: false, windowsHide: true, timeout: 5000, maxBuffer: 4096 }, (error, stdout) => {
      try { if (error || JSON.parse(stdout).ok !== true) throw new Error(); resolve(); } catch { reject(new Error()); }
    });
    ownedChildren.add(child); child.once("close", () => ownedChildren.delete(child));
  });
  return executable;
}
