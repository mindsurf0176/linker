const { isTlsError, isSupportedNodeVersion } = require("../src/connection-policy.cjs");
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require("electron");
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
    else quitRequested = false;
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
    if (loaded.lang === "ko" || loaded.lang === "en") settings.lang = loaded.lang;
    if (typeof loaded.nodePath === "string") settings.nodePath = loaded.nodePath;
    if (loaded.sharedOrigin !== undefined) settings.sharedOrigin = parseSharedOrigin(loaded.sharedOrigin);
  } catch (error) { if (error.code !== "ENOENT") savedOriginInvalid = true; }
  activeSharedOrigin = settings.sharedOrigin || null;
  delete process.env.LINKER_RUNTIME_FILE;
  if (!activeSharedOrigin && !savedOriginInvalid) await openLocalStore();
  installSetupHandlers();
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
      { label: label("setup"), click: () => showSetup().catch(() => dialog.showErrorBox(t("setupOpenError"), t("restart"))) },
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
  const window = new BrowserWindow({ width: 1180, height: 840, minWidth: 760, minHeight: 560, show: false,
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
  setupWindow.on("close", (event) => {
    // The CLI may be rolling back a partial registration.
    if (registeringAI && !stopping) { event.preventDefault(); quitRequested = false; }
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
  const handler = (channel, callback) => ipcMain.handle(channel, async (event, input) => {
    if (!setupWindow || event.sender !== setupWindow.webContents || event.senderFrame !== setupWindow.webContents.mainFrame || event.senderFrame.url !== setupURL || stopping || setupBusy) return { error: t("requestDenied") };
    setupBusy = true;
    try { return await callback(input); }
    catch (error) { return { error: error.userMessage || t("setupError") }; }
    finally { setupBusy = false; }
  });
  const canRegisterAI = () => !savedOriginInvalid && !sharedUnavailable
    && (settings.sharedOrigin || null) === activeSharedOrigin && Boolean(activeSharedOrigin || server);
  const status = () => ({ projectFolder, canRegisterAI: canRegisterAI(), ...(store?.localSetupStatus() ?? { needs_owner: false, accounts: [] }),
    localAvailable: Boolean(store), nodePath: settings.nodePath || null, userData: app.getPath("userData"),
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
    if (!store) throw new Error();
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
    if (!detected) throw setupError(t("detectNodeNotFound"));
    if (stopping) throw new Error();
    await saveSettings((previous) => ({ ...previous, nodePath: detected }));
    process.env.LINKER_MCP_NODE = detected;
    return detected;
  }
  handler("linker:detect-node", async () => {
    await detectNode();
    return { ...status(), nodeDetected: true };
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
    if (!canRegisterAI() || !input || !["codex", "claude", "both"].includes(input.client)
      || !Number.isSafeInteger(input.project) || input.project < 1
      || typeof input.token !== "string" || !/^[a-f0-9]{64}$/.test(input.token)
      || typeof input.sync !== "boolean" || typeof input.rotate !== "boolean"
      || (input.sync && (typeof input.repo !== "string" || !/^[A-Za-z0-9_.-]{1,80}$/.test(input.repo)))) {
      throw setupError(t("invalidAI"));
    }
    if (!projectFolder && (input.client !== "codex" || input.sync)) throw setupError(t("folderRequired"));
    registeringAI = true;
    try {
      const node = settings.nodePath ? await validateNode(settings.nodePath) : await detectNode();
      if (stopping || !canRegisterAI()) throw new Error();
      const args = [path.join(__dirname, "registration.cjs"),
        ...(activeSharedOrigin ? ["--url", activeSharedOrigin] : ["--runtime-file", runtimeFile]),
        "--project", String(input.project), "--client", input.client];
      if (projectFolder) args.push("--cwd", projectFolder);
      if (input.sync) args.push("--git-root", projectFolder, "--repo-id", input.repo);
      if (input.rotate) args.push("--force");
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
  if (process.platform !== "win32") {
    if (env.HOME && path.isAbsolute(env.HOME)) dirs.push(path.join(env.HOME, ".local", "bin"));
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
