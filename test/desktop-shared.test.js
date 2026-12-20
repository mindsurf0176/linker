import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { constants as vmConstants, runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import shared from "../desktop/shared.cjs";
import i18n from "../desktop/i18n.cjs";

const { parseSharedOrigin, sharedPartition, isSharedURL, isDecisionDownload } = shared;
const origin = "https://team.example.test:8443";

test("desktop shared setting canonicalizes HTTPS but rejects URL components", () => {
  assert.equal(parseSharedOrigin(" HTTPS://TEAM.example.TEST:8443/ "), origin);
  assert.equal(parseSharedOrigin("https://[::1]:443"), "https://[::1]");
  for (const input of [null, "", "http://team.example.test", "https:team.example.test", "https:///team.example.test", "https://x@y.test", "https://example.test/a/..", "https://example.test?", "https://example.test/#", "https://example.test\\", "https://ex\nam ple.test", "https://%65xample.test"]) {
    assert.throws(() => parseSharedOrigin(input));
  }
  assert.equal(sharedPartition(`${origin}/`), sharedPartition(origin));
  assert.notEqual(sharedPartition(origin), sharedPartition("https://team.example.test"));
  assert.doesNotMatch(sharedPartition(origin), /persist:|linker-team|linker-setup/);
});

test("desktop shared network and download filters are exact", () => {
  const md = `${origin}/api/projects/42/decisions/export.md`;
  assert.equal(isSharedURL(`${origin}/api/session`, origin), true);
  for (const url of ["http://127.0.0.1:4177", "file:///local/setup.html", `blob:${origin}/id`, `${origin}.evil`, "https://other.example.test", "https://user@team.example.test:8443"]) assert.equal(isSharedURL(url, origin), false);
  assert.equal(isDecisionDownload([md], "text/markdown; charset=utf-8", origin), true);
  assert.equal(isDecisionDownload([md.replace(/md$/, "json")], "application/json", origin), true);
  assert.equal(isDecisionDownload([md, md], "text/markdown", origin), false);
  assert.equal(isDecisionDownload([md], "text/html", origin), false);
  assert.equal(isDecisionDownload([`${md}?x`], "text/markdown", origin), false);
});

const entry = new URL("../desktop/main.cjs", import.meta.url);
const source = readFileSync(entry, "utf8");
const realRequire = createRequire(entry);

async function startup({ saved = origin, response = 200, locale, savedLang } = {}) {
  const app = new EventEmitter();
  const requests = [], windows = [], writes = [], alerts = [], renames = [], handlers = new Map();
  Object.assign(app, { getPath: () => "/profile", setName() {}, requestSingleInstanceLock: () => true,
    whenReady: () => new Promise(() => {}), exit() {}, quit() {} });
  if (locale !== undefined) app.getLocale = () => locale;
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super(); this.options = options;
      const session = new EventEmitter();
      Object.assign(session, { webRequest: { onBeforeRequest: (fn) => { session.request = fn; } }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} });
      const contents = new EventEmitter();
      Object.assign(contents, { session, getURL: () => this.url, setWindowOpenHandler() {}, isDestroyed: () => this.closed, mainFrame: {},
        send: (...args) => contents.emit("sent", ...args) });
      this.webContents = contents;
      windows.push(this);
    }
    async loadURL(url) {
      requests.push(url); this.url = url; this.webContents.mainFrame.url = url;
      if (url.startsWith("https:")) {
        if (response === "tls") throw new Error("ERR_CERT_AUTHORITY_INVALID");
        this.webContents.emit("did-navigate", {}, url, response);
      }
    }
    destroy() { this.closed = true; this.emit("closed"); }
    isDestroyed() { return Boolean(this.closed); }
    show() { this.shown = true; }
  }
  const noop = async () => {};
  const fs = { mkdir: noop, unlink: noop, readFile: async () => JSON.stringify({ nodePath: "/preserve/node", sharedOrigin: saved, lang: savedLang }),
    writeFile: async (_path, content) => writes.push(JSON.parse(content)), rename: async (_path, destination) => renames.push(destination) };
  const electron = { app, BrowserWindow, ipcMain: { handle: (key, fn) => handlers.set(key, fn) },
    Menu: { buildFromTemplate: (items) => items, setApplicationMenu: (items) => { app.menu = items; } },
    dialog: { showErrorBox: (...args) => alerts.push(args) } };
  const context = { require: (id) => id === "electron" ? electron : id === "node:fs/promises" ? fs : realRequire(id),
    __dirname: "/app/desktop", URL, process: { env: { LINKER_RUNTIME_FILE: "/old" }, platform: "darwin" }, setTimeout, clearTimeout, queueMicrotask };
  await runInNewContext(`${source}\nlaunch()`, context);
  return { app, windows, requests, context, handlers, writes, alerts, renames };
}

test("remote startup has no local store/runtime/preload; only trusted setup can change saved mode", async () => {
  const { app, windows, requests, context, handlers, writes } = await startup();
  assert.deepEqual(requests, [origin]);
  assert.equal(context.process.env.LINKER_RUNTIME_FILE, undefined);
  assert.equal(windows[0].shown, true);
  assert.equal(windows[0].options.webPreferences.preload, undefined);
  assert.equal(windows[0].options.webPreferences.sandbox, true);
  let decision;
  windows[0].webContents.session.request({ url: "http://127.0.0.1:4177" }, (result) => { decision = result.cancel; });
  assert.equal(decision, true);
  let redirectBlocked = false;
  windows[0].webContents.emit("will-redirect", { url: `${origin}/new`, preventDefault: () => { redirectBlocked = true; } });
  assert.equal(redirectBlocked, true);
  app.menu[0].submenu[0].click();
  const save = handlers.get("linker:save-connection");
  const eventFor = (window) => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });
  assert.ok((await save(eventFor(windows[0]), null)).error);
  const state = await save(eventFor(windows[1]), null);
  assert.equal(state.connectionSaved, true);
  assert.equal(state.activeSharedOrigin, origin);
  assert.equal(state.localAvailable, false);
  assert.deepEqual(writes, [{ nodePath: "/preserve/node" }]);
  assert.equal(windows[0].closed, undefined);
});

test("TLS errors and non-success responses show recovery setup, never a local fallback", async () => {
  for (const response of ["tls", 302, 503]) {
    const { windows, requests, context, handlers } = await startup({ response });
    assert.equal(requests.length, 2);
    assert.equal(requests[0], origin);
    assert.match(requests[1], /^file:.*setup\.html$/);
    assert.equal(windows[0].closed, true);
    assert.equal(windows[0].shown, undefined);
    assert.equal(windows[1].shown, true);
    assert.equal(context.process.env.LINKER_RUNTIME_FILE, undefined);
    const sender = windows[1].webContents;
    const state = await handlers.get("linker:setup-status")({ sender, senderFrame: sender.mainFrame });
    assert.equal(state.sharedUnavailable, true);
    assert.equal(state.localAvailable, false);
  }
});

const setupEvent = (window) => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });

test("desktop language detection honors overrides, app locale, and environment precedence", () => {
  const { detectDesktopLang, normalizeLang } = i18n;
  assert.equal(normalizeLang("EN-us"), "en");
  assert.equal(normalizeLang("ko-KR"), "ko");
  assert.equal(normalizeLang("english", null), null);
  assert.equal(detectDesktopLang("en", { getLocale: () => "ko-KR" }, {}), "en");
  assert.equal(detectDesktopLang("ko-KR", { getLocale: () => "fr-FR" }, { LANG: "ko-KR" }), "en");
  assert.equal(detectDesktopLang(undefined, {}, { LC_ALL: "ko-KR", LANG: "en-US" }), "ko");
  assert.equal(detectDesktopLang(undefined, {}, { LANG: "en-US" }), "en");
});

test("desktop menu and setup start in the detected language without persisting it", async () => {
  const { app, windows, handlers, writes } = await startup({ locale: "en-US" });
  assert.equal(app.menu[0].label, "Linker");
  assert.equal(app.menu[0].submenu[0].label, "Connection & Local Account Setup");
  assert.equal(app.menu[0].submenu[1].label, "Language");
  assert.equal(app.menu[0].submenu[1].submenu[1].checked, true);
  await app.menu[0].submenu[0].click();
  assert.equal((await handlers.get("linker:setup-status")(setupEvent(windows[1]))).lang, "en");
  assert.deepEqual(writes, []);
});

test("trusted language changes persist and update the menu while invalid and untrusted requests are rejected", async () => {
  const { app, windows, handlers, writes, renames } = await startup({ locale: "ko-KR" });
  await app.menu[0].submenu[0].click();
  const event = setupEvent(windows[1]);
  const setLang = handlers.get("linker:set-lang");
  const status = handlers.get("linker:setup-status");
  const attempted = await setLang(setupEvent(windows[0]), "en");
  assert.equal(attempted.error, "이 설정 요청은 허용되지 않습니다.");
  assert.deepEqual(writes, []);

  for (const [lang, label, radio] of [["en", "Connection & Local Account Setup", 1], ["ko", "연결 · 로컬 계정 설정", 0]]) {
    assert.equal((await setLang(event, lang)).lang, lang);
    assert.equal((await status(event)).lang, lang);
    assert.equal(app.menu[0].submenu[0].label, label);
    assert.equal(app.menu[0].submenu[1].submenu[radio].checked, true);
    assert.deepEqual(writes.at(-1), { nodePath: "/preserve/node", sharedOrigin: origin, lang });
  }
  for (const invalid of ["en-US", "fr", null]) {
    assert.equal((await setLang(event, invalid)).error, "한국어 또는 English를 선택해 주세요.");
  }
  assert.deepEqual(renames, ["/profile/desktop-settings.json", "/profile/desktop-settings.json"]);
  assert.equal((await status(event)).lang, "ko");
});

test("saved language overrides detection and the native menu notifies open setup without losing concurrent settings", async () => {
  const { app, windows, handlers, writes } = await startup({ locale: "en-US", savedLang: "ko" });
  assert.equal(app.menu[0].submenu[0].label, "연결 · 로컬 계정 설정");
  await app.menu[0].submenu[0].click();
  const event = setupEvent(windows[1]);
  const notifications = [];
  event.sender.on("sent", (...args) => notifications.push(args));
  const switchLanguage = app.menu[0].submenu[1].submenu[1].click();
  const saveConnection = handlers.get("linker:save-connection")(event, null);
  await Promise.all([switchLanguage, saveConnection]);
  assert.deepEqual(notifications, [["linker:lang-changed", "en"]]);
  assert.deepEqual(writes.at(-1), { nodePath: "/preserve/node", lang: "en" });
  assert.equal((await handlers.get("linker:setup-status")(event)).lang, "en");
});

test("setup renderer translates every setup.html key and switches state messages dynamically", async () => {
  const html = readFileSync(new URL("../desktop/setup.html", import.meta.url), "utf8");
  const source = readFileSync(new URL("../desktop/setup.js", import.meta.url), "utf8");
  const nodes = new Map();
  const makeNode = (id, attrs = {}) => ({
    id, attrs: { ...attrs }, dataset: {}, listeners: {}, children: [], textContent: "", value: "", placeholder: "", disabled: false, hidden: false,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    replaceChildren(...items) { this.children = items; },
    focus() { document.activeElement = this; },
    querySelector(sel) {
      if (id === "owner" && sel === "button") return ownerSubmit;
      return null;
    },
  });
  const ownerSubmit = makeNode("owner-submit");
  const i18nElements = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m, index) => {
    const tagStart = html.lastIndexOf("<", m.index);
    const snippet = html.slice(tagStart >= 0 ? tagStart : Math.max(0, m.index - 80), m.index + 40);
    const idMatch = snippet.match(/\bid="([^"]+)"/);
    const n = idMatch && nodes.has(idMatch[1]) ? nodes.get(idMatch[1]) : makeNode(idMatch?.[1] ?? `anon-${index}`);
    n.dataset.i18n = m[1];
    if (idMatch) nodes.set(idMatch[1], n);
    return n;
  });
  const get = (id) => { if (!nodes.has(id)) nodes.set(id, makeNode(id)); return nodes.get(id); };
  get("lang-switch").dataset.i18nLabel = html.match(/id="lang-switch"[^>]*data-i18n-label="([^"]+)"/)[1];
  get("shared-origin").dataset.i18nPlaceholder = html.match(/id="shared-origin"[^>]*data-i18n-placeholder="([^"]+)"/)[1];
  const document = {
    documentElement: { lang: "ko" }, body: {}, activeElement: null,
    getElementById: get,
    createElement: (tag) => makeNode(tag),
    querySelectorAll: (sel) => sel === "[data-i18n]" ? i18nElements : [ownerSubmit, get("lang-ko"), get("lang-en"), get("finish")],
  };
  document.activeElement = document.body;

  let currentLang = "en";
  let onLangChanged = () => {};
  let currentStatus = () => ({
    lang: currentLang, sharedOrigin: "", activeSharedOrigin: null, savedOriginInvalid: false,
    sharedUnavailable: false, localAvailable: true, needs_owner: false, accounts: [{ username: "alice", is_member: true }],
    nodePath: null, userData: "/app/data",
  });
  const linkerSetup = {
    status: async () => currentStatus(),
    setLang: async (lang) => { currentLang = lang; return currentStatus(); },
    saveConnection: async () => ({ ...currentStatus(), connectionSaved: true }),
    register: async () => currentStatus(),
    initializeOwner: async () => currentStatus(),
    chooseNode: async () => currentStatus(),
    finish: async () => ({ ok: true }),
    onLangChanged: (cb) => { onLangChanged = cb; },
  };
  runInNewContext(source, { document, window: { linkerSetup }, FormData: class { constructor() {} } });
  const flush = () => new Promise((r) => setTimeout(r, 10));
  await flush();

  assert.equal(document.documentElement.lang, "en");
  assert.equal(get("lang-en").attrs["aria-pressed"], "true");
  assert.equal(get("shared-origin").placeholder, "https://team.example.com");
  assert.equal(get("connection-state").textContent, "Current connection: local team");
  assert.match(get("node-path").textContent, /No Node executable selected/);
  for (const el of i18nElements) {
    assert.ok(el.textContent.length > 0, el.dataset.i18n);
    if (el.dataset.i18n !== "korean") assert.doesNotMatch(el.textContent, /[\uAC00-\uD7A3]/, el.dataset.i18n);
  }

  get("shared-form").listeners.submit({ preventDefault() {} });
  await flush();
  assert.match(get("status").textContent, /Quit Linker completely/);
  await get("lang-ko").listeners.click();
  await flush();
  assert.equal(document.documentElement.lang, "ko");
  assert.match(get("status").textContent, /연결 설정을 저장했습니다/);
  assert.equal(get("connection-state").textContent, "현재 연결: 로컬 팀");

  currentStatus = () => ({
    lang: "en", sharedOrigin: "https://team.example.test", activeSharedOrigin: "https://team.example.test",
    savedOriginInvalid: false, sharedUnavailable: true, localAvailable: false, needs_owner: false, accounts: [],
    nodePath: "/usr/local/bin/node", userData: "/app/data",
  });
  get("use-local").listeners.click();
  await flush();
  assert.match(get("connection-state").textContent, /Couldn’t connect to the team server at https:\/\/team\.example\.test/);
  assert.equal(get("node-path").textContent, "/usr/local/bin/node");

  currentStatus = () => ({
    lang: "en", sharedOrigin: "", activeSharedOrigin: null,
    savedOriginInvalid: true, sharedUnavailable: false, localAvailable: false, needs_owner: false, accounts: [],
    nodePath: null, userData: "/app/data",
  });
  get("use-local").listeners.click();
  await flush();
  assert.match(get("connection-state").textContent, /couldn’t read the saved server address/);
});

test("linker:test-connection, linker:relaunch, and linker:detect-node enforce trusted setup frame and work cleanly", async (t) => {
  const { mkdtempSync, rmSync } = realRequire("node:fs");
  const { join, dirname } = realRequire("node:path");
  const { tmpdir } = realRequire("node:os");
  const realDesktopDir = dirname(realRequire.resolve("../desktop/main.cjs"));

  async function customStartup({ mode = "shared", httpsImpl, execFileImpl } = {}) {
    const profileDir = mkdtempSync(join(tmpdir(), "linker-desktop-test-"));
    t.after(() => rmSync(profileDir, { recursive: true, force: true }));
    const app = new EventEmitter();
    let relaunched = 0;
    let exitedCode = null;
    const windows = [];
    const writes = [];
    const handlers = new Map();
    Object.assign(app, {
      getPath: () => profileDir,
      setName() {},
      requestSingleInstanceLock: () => true,
      whenReady: () => new Promise(() => {}),
      relaunch: () => { relaunched++; },
      exit: (code) => { exitedCode = code; },
      quit() {},
    });
    class BrowserWindow extends EventEmitter {
      constructor(options) {
        super(); this.options = options;
        const session = new EventEmitter();
        Object.assign(session, { webRequest: { onBeforeRequest() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} });
        const contents = new EventEmitter();
        Object.assign(contents, { session, getURL: () => this.url, setWindowOpenHandler() {}, isDestroyed: () => this.closed, mainFrame: {}, send() {} });
        this.webContents = contents;
        windows.push(this);
      }
      async loadURL(url) {
        this.url = url; this.webContents.mainFrame.url = url;
        if (url.startsWith("https:")) this.webContents.emit("did-navigate", {}, url, 200);
      }
      close() { this.destroy(); }
      destroy() { this.closed = true; this.emit("closed"); }
      isDestroyed() { return Boolean(this.closed); }
      show() { this.shown = true; }
    }
    const noop = async () => {};
    const fsPromises = {
      mkdir: noop, unlink: noop, chmod: noop,
      realpath: async (p) => p,
      stat: async () => ({ isFile: () => true }),
      readFile: async () => mode === "shared" ? JSON.stringify({ sharedOrigin: origin }) : "{invalid-json",
      writeFile: async (_p, c) => writes.push(JSON.parse(c)),
      rename: noop,
    };
    const electron = {
      app, BrowserWindow,
      ipcMain: { handle: (k, fn) => handlers.set(k, fn) },
      Menu: { buildFromTemplate: (items) => items, setApplicationMenu: (items) => { app.menu = items; } },
      dialog: { showErrorBox() {} },
    };
    const context = {
      require: (id) => {
        if (id === "electron") return electron;
        if (id === "node:fs/promises") return fsPromises;
        if (id === "node:https" && httpsImpl) return httpsImpl;
        if (id === "node:child_process" && execFileImpl) return { execFile: execFileImpl };
        return realRequire(id);
      },
      __dirname: realDesktopDir, URL,
      process: {
        env: { PATH: "/bad/bin:/opt/homebrew/bin", LANG: "en_US.UTF-8" },
        platform: "darwin",
      },
      setTimeout, clearTimeout, queueMicrotask,
    };
    const ctx = await runInNewContext(
      `${source}\nlaunch().then(() => ({ setLocalStore: (s) => { store = s; } }))`,
      context,
      { importModuleDynamically: vmConstants.USE_MAIN_CONTEXT_DEFAULT_LOADER },
    );
    const bootstrap = await ctx;
    return { app, windows, handlers, writes, context, setLocalStore: bootstrap.setLocalStore, getRelaunched: () => relaunched, getExited: () => exitedCode };
  }

  let nextOutcome = { statusCode: 401 };
  const httpsImpl = {
    request(_url, _opts, cb) {
      const listeners = {};
      return {
        on(ev, fn) { listeners[ev] = fn; return this; },
        destroy(err) { listeners.error?.(err); },
        end() {
          queueMicrotask(() => {
            if (nextOutcome.err) listeners.error?.(nextOutcome.err);
            else cb({ statusCode: nextOutcome.statusCode, resume() {} });
          });
        },
      };
    },
  };
  const cliCalls = [];
  const execAI = (bin, args, opts, cb) => {
    const child = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.end = (value) => {
      cliCalls.push({ bin, args, opts, value });
      queueMicrotask(() => {
        if (cliCalls.length === 1) cb(null, "registered");
        else cb(new Error("not safe to display"), value, value);
        child.emit("close");
      });
    };
    if (args.includes("-e")) queueMicrotask(() => {
      cb(null, JSON.stringify({ version: "26.0.0" }));
      child.emit("close");
    });
    return child;
  };
  const sharedEnv = await customStartup({ mode: "shared", httpsImpl, execFileImpl: execAI });
  await sharedEnv.app.menu[0].submenu[0].click();
  const setupEvt = setupEvent(sharedEnv.windows[1]);
  const untrustedEvt = setupEvent(sharedEnv.windows[0]);
  const testConn = sharedEnv.handlers.get("linker:test-connection");
  assert.ok((await testConn(untrustedEvt, origin)).error);
  assert.equal((await testConn(setupEvt, "http://plain.example")).ok, false);

  nextOutcome = { statusCode: 401 };
  const connOk = await testConn(setupEvt, `${origin}/`);
  assert.equal(connOk.ok, true);
  assert.equal(connOk.origin, origin);
  assert.equal(connOk.statusCode, 401);
  nextOutcome = { statusCode: 302 };
  const redirectRes = await testConn(setupEvt, origin);
  assert.equal(redirectRes.ok, false);
  assert.match(redirectRes.error, /HTTP 302/);
  nextOutcome = { err: Object.assign(new Error("self signed"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" }) };
  const tlsRes = await testConn(setupEvt, origin);
  assert.equal(tlsRes.ok, false);
  assert.match(tlsRes.error, /TLS certificate/i);
  assert.equal(sharedEnv.writes.length, 0);

  const registerAI = sharedEnv.handlers.get("linker:register-ai");
  const input = { project: 3, token: "a".repeat(64), client: "codex", sync: false, rotate: false };
  assert.ok((await sharedEnv.handlers.get("linker:choose-project")(untrustedEvt)).error);
  assert.ok((await registerAI(untrustedEvt, input)).error);
  assert.ok((await registerAI(setupEvt, { ...input, client: "claude" })).error);
  assert.ok((await registerAI(setupEvt, { ...input, sync: true, repo: "shop" })).error);
  assert.ok((await registerAI(setupEvt, { ...input, project: 0 })).error);
  assert.ok((await registerAI(setupEvt, { ...input, token: "invalid" })).error);
  assert.equal(cliCalls.length, 0);
  const registered = await registerAI(setupEvt, { ...input, url: "https://other.example", folder: "/untrusted" });
  assert.equal(registered.aiRegistered, true);
  assert.equal(cliCalls[0].value, input.token + "\n");
  assert.deepEqual(Array.from(cliCalls[0].args.slice(1)), ["--url", origin, "--project", "3", "--client", "codex"]);
  assert.equal(cliCalls[0].opts.shell, false);
  assert.ok(!JSON.stringify([registered, cliCalls[0].args, cliCalls[0].opts, sharedEnv.writes]).includes(input.token));
  const failed = await registerAI(setupEvt, { ...input, rotate: true });
  assert.ok(failed.error && !failed.error.includes(input.token));
  assert.ok(cliCalls[1].args.includes("--force"));
  await sharedEnv.handlers.get("linker:save-connection")(setupEvt, "https://other.example");
  assert.ok((await registerAI(setupEvt, input)).error);
  assert.equal(cliCalls.length, 2);

  // linker:detect-node & linker:relaunch in local mode
  const triedPaths = [];
  const execFileImpl = (candidate, _args, _opts, cb) => {
    triedPaths.push(candidate);
    let closeCb;
    queueMicrotask(() => {
      if (candidate === "/opt/homebrew/bin/node") cb(null, JSON.stringify({ version: "24.22.3" }));
      else cb(new Error("unsupported"));
      closeCb?.();
    });
    return { once(ev, fn) { if (ev === "close") closeCb = fn; }, kill() {} };
  };
  const localEnv = await customStartup({ mode: "local", execFileImpl });
  const localSetupEvt = setupEvent(localEnv.windows[0]);
  const detectNode = localEnv.handlers.get("linker:detect-node");
  assert.ok((await detectNode(localSetupEvt)).error); // no local store -> denied
  localEnv.setLocalStore({ localSetupStatus: () => ({ needs_owner: false, accounts: [] }), close() {} });
  assert.ok((await detectNode({ sender: {}, senderFrame: {} })).error);
  const detectState = await detectNode(localSetupEvt);
  assert.equal(detectState.nodeDetected, true);
  assert.equal(detectState.nodePath, "/opt/homebrew/bin/node");
  assert.equal(triedPaths[0], "/bad/bin/node");
  assert.equal(localEnv.context.process.env.LINKER_MCP_NODE, "/opt/homebrew/bin/node");
  assert.deepEqual(JSON.parse(JSON.stringify(localEnv.writes.at(-1))), { nodePath: "/opt/homebrew/bin/node" });

  // Relaunch must invoke app.relaunch and exit(0) after closing
  const relaunch = localEnv.handlers.get("linker:relaunch");
  assert.ok((await relaunch({ sender: {}, senderFrame: {} })).error);
  const r = await relaunch(localSetupEvt);
  assert.equal(r.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(localEnv.getRelaunched(), 1);
  assert.equal(localEnv.getExited(), 0);

  // Multi-client linker:register-ai support (cursor, gemini, opencode without folder; all resolved dynamically)
  const multiCalls = [];
  const execAIAll = (bin, args, opts, cb) => {
    const child = new EventEmitter();
    child.stdin = new EventEmitter();
    child.stdin.end = (value) => {
      multiCalls.push({ bin, args, opts, value });
      queueMicrotask(() => {
        cb(null, "registered");
        child.emit("close");
      });
    };
    if (args.includes("-e")) {
      queueMicrotask(() => {
        cb(null, JSON.stringify({ version: "26.0.0" }));
        child.emit("close");
      });
    }
    return child;
  };
  const multiEnv = await customStartup({ mode: "shared", httpsImpl, execFileImpl: execAIAll });
  await multiEnv.app.menu[0].submenu[0].click();
  const multiSetupEvt = setupEvent(multiEnv.windows[1]);
  const registerMulti = multiEnv.handlers.get("linker:register-ai");
  for (const [idx, client] of ["cursor", "gemini", "opencode"].entries()) {
    const res = await registerMulti(multiSetupEvt, { ...input, client });
    assert.equal(res.aiRegistered, true);
    assert.equal(multiCalls[idx].value, input.token + "\n");
    assert.deepEqual(Array.from(multiCalls[idx].args.slice(1)), ["--url", origin, "--project", "3", "--client", client]);
  }
  const callsBeforeAll = multiCalls.length;
  const registeredAll = await registerMulti(multiSetupEvt, { ...input, client: "all" });
  if (registeredAll.aiRegistered) {
    assert.equal(multiCalls.length, callsBeforeAll + 1);
    const args = Array.from(multiCalls[callsBeforeAll].args.slice(1));
    assert.equal(args[0], "--url");
    assert.equal(args[2], "--project");
    assert.equal(args[3], "3");
    assert.equal(args[4], "--client");
    const chosen = args[5].split(",").filter(Boolean);
    assert.ok(chosen.length > 0);
    assert.ok(chosen.every((c) => ["codex", "claude", "cursor", "gemini", "opencode"].includes(c)));
  } else {
    assert.ok(typeof registeredAll.error === "string" && registeredAll.error.length > 0);
    assert.ok(!registeredAll.error.includes(input.token));
  }
});

test("setup renderer wires test-connection, restart-app, and detect-node in KO and EN", async () => {
  const html = readFileSync(new URL("../desktop/setup.html", import.meta.url), "utf8");
  const source = readFileSync(new URL("../desktop/setup.js", import.meta.url), "utf8");
  const nodes = new Map();
  const ownerSubmit = { id: "owner-submit", disabled: false, attrs: {}, dataset: {}, listeners: {} };
  const makeNode = (id, attrs = {}) => ({
    id, attrs: { ...attrs }, dataset: {}, listeners: {}, children: [], textContent: "", value: "", placeholder: "", disabled: false, hidden: id === "restart-app",
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    replaceChildren(...items) { this.children = items; },
    focus() { document.activeElement = this; },
    querySelector: (sel) => id === "owner" && sel === "button" ? ownerSubmit : null,
  });
  const i18nElements = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m, index) => {
    const tagStart = html.lastIndexOf("<", m.index);
    const snippet = html.slice(tagStart >= 0 ? tagStart : Math.max(0, m.index - 80), m.index + 40);
    const idMatch = snippet.match(/\bid="([^"]+)"/);
    const n = idMatch && nodes.has(idMatch[1]) ? nodes.get(idMatch[1]) : makeNode(idMatch?.[1] ?? `anon-${index}`);
    n.dataset.i18n = m[1];
    if (idMatch) nodes.set(idMatch[1], n);
    return n;
  });
  const get = (id) => { if (!nodes.has(id)) nodes.set(id, makeNode(id)); return nodes.get(id); };
  get("lang-switch").dataset.i18nLabel = "language";
  get("shared-origin").dataset.i18nPlaceholder = "sharedPlaceholder";
  const document = {
    documentElement: { lang: "en" }, body: {}, activeElement: null,
    getElementById: get,
    createElement: (tag) => makeNode(tag),
    querySelectorAll: (sel) => sel === "[data-i18n]" ? i18nElements : [ownerSubmit, get("lang-ko"), get("lang-en"), get("finish")],
  };
  document.activeElement = document.body;

  let relaunched = 0;
  let currentLang = "en";
  const baseStatus = () => ({
    lang: currentLang, sharedOrigin: "", activeSharedOrigin: null, savedOriginInvalid: false,
    sharedUnavailable: false, localAvailable: true, needs_owner: false, accounts: [{ username: "alice", is_member: true }],
    nodePath: null, userData: "/app/data",
  });
  const linkerSetup = {
    status: async () => baseStatus(),
    setLang: async (l) => { currentLang = l; return baseStatus(); },
    saveConnection: async () => ({ ...baseStatus(), connectionSaved: true }),
    testConnection: async () => ({ ok: true, origin: "https://team.example.test", statusCode: 401 }),
    relaunch: async () => { relaunched++; return { ok: true }; },
    detectNode: async () => ({ ...baseStatus(), nodePath: "/opt/homebrew/bin/node", nodeDetected: true }),
    register: async () => baseStatus(),
    initializeOwner: async () => baseStatus(),
    chooseNode: async () => baseStatus(),
    finish: async () => ({ ok: true }),
    onLangChanged() {},
  };
  runInNewContext(source, { document, window: { linkerSetup }, FormData: class { constructor() {} } });
  const flush = () => new Promise((r) => setTimeout(r, 10));
  await flush();

  assert.equal(get("restart-app").hidden, true);
  await get("test-connection").listeners.click();
  await flush();
  assert.equal(get("status").dataset.tone, "ok");
  assert.match(get("status").textContent, /Verified connection/);

  await get("shared-form").listeners.submit({ preventDefault() {} });
  await flush();
  assert.equal(get("restart-app").hidden, false);

  await get("detect-node").listeners.click();
  await flush();
  assert.equal(get("node-path").textContent, "/opt/homebrew/bin/node");
  assert.match(get("status").textContent, /Found and saved/);

  await get("restart-app").listeners.click();
  await flush();
  assert.equal(relaunched, 1);
});

test("personal desktop session stays in the app and lasts until the local server stops", async t => {
  const { openStore } = await import("../src/store.js");
  const { startWeb } = await import("../src/web.js");
  const store = openStore(":memory:", undefined, { mode: "team" });
  let now = Date.now();
  const start = () => startWeb({ store, port: 0, runtimeVerifier: "a".repeat(64), sessionNow: () => now });
  const owner = store.createPersonalOwner("pilot");
  assert.equal(store.createPersonalOwner("another"), null);
  assert.equal(owner.role, "owner");
  assert.equal(store.personalOwner().id, owner.id);
  let server = await start();
  t.after(async () => { await server.stop(); store.close(); });
  const base = () => "http://127.0.0.1:" + server.address().port;
  const cookie = server.personalCookie();
  assert.ok(cookie.httpOnly);
  const headers = { Cookie: cookie.name + "=" + cookie.value };
  const session = () => fetch(base() + "/api/session", { headers });
  assert.equal((await fetch(base() + "/api/session")).status, 401);
  assert.equal((await fetch(base() + "/api/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "pilot", password: store.findAccount("pilot").password_hash }),
  })).status, 401);
  now += 24 * 3600 * 1000;
  const account = await (await session()).json();
  assert.equal(account.personal, true);
  const post = async (path, data) => {
    const response = await fetch(base() + path, {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const project = await post("/api/team/channels", { name: "Personal", request_key: "project-1" });
  const path = "/api/projects/" + project.id + "/tasks";
  const quick = { title: "New personal task", request_key: "quick-1", resources: [] };
  const { task } = await post(path, quick);
  assert.equal(task.owner_account_id, owner.id);
  assert.equal((await post(path, quick)).task.id, task.id);
  await post(path + "/" + task.id, { ...quick, expected_revision: task.revision, status: "active", request_key: "quick-2" });
  assert.equal(account.username, owner.username);
  await server.stop();
  server = await start();
  assert.equal((await session()).status, 401);
  const renewed = server.personalCookie();
  assert.notEqual(renewed.value, cookie.value);
  const response = await fetch(base() + path, { headers: { Cookie: renewed.name + "=" + renewed.value } });
  const { tasks } = await response.json();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].status, "active");
});

test("desktop never takes over a password account, even when no owner is set", async t => {
  const { openStore } = await import("../src/store.js");
  const { startWeb } = await import("../src/web.js");
  const store = openStore(":memory:", undefined, { mode: "team" });
  const server = await startWeb({ store, port: 0, runtimeVerifier: "b".repeat(64) });
  t.after(async () => { await server.stop(); store.close(); });
  store.createAccount({ username: "pilot", passwordHash: "synthetic" });
  assert.equal(store.createPersonalOwner("pilot"), null);
  assert.equal(server.personalCookie(), null);
  store.initializeOwner("pilot");
  assert.equal(store.createPersonalOwner("other"), null);
  assert.equal(server.personalCookie(), null);
  assert.equal(store.localSetupStatus().accounts.length, 1);
});

test("preload forwards detect and repair options and setup renders detected AI tools without overriding default client", async () => {
  const preloadSrc = readFileSync(new URL("../desktop/preload.cjs", import.meta.url), "utf8");
  const invoked = [];
  let exposed;
  runInNewContext(preloadSrc, {
    require: (id) => id === "electron" ? {
      contextBridge: { exposeInMainWorld: (_k, api) => { exposed = api; } },
      ipcRenderer: { invoke: async (...args) => { invoked.push(args); return { ok: true }; }, on() {} },
    } : realRequire(id),
  });
  await exposed.detectAiTools();
  await exposed.registerAI({ project: 1, client: "codex", token: "a".repeat(64), sync: true, repo: "shop", rotate: true, detect: true, repair: true });
  assert.deepEqual(JSON.parse(JSON.stringify(invoked[0])), ["linker:detect-ai-tools"]);
  assert.deepEqual(JSON.parse(JSON.stringify(invoked[1])), ["linker:register-ai", { project: 1, client: "codex", token: "a".repeat(64), sync: true, repo: "shop", rotate: true, detect: true, repair: true }]);

  const html = readFileSync(new URL("../desktop/setup.html", import.meta.url), "utf8");
  const source = readFileSync(new URL("../desktop/setup.js", import.meta.url), "utf8");
  const nodes = new Map();
  const makeNode = (id) => ({
    id, attrs: {}, dataset: {}, listeners: {}, children: [], textContent: "", value: id === "ai-client" ? "codex" : "", placeholder: "", disabled: false, hidden: false, checked: false,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    replaceChildren(...items) { this.children = items; },
    focus() { document.activeElement = this; },
    querySelector: () => makeNode("btn"),
  });
  const i18nElements = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m, i) => {
    const n = makeNode(`i18n-${i}`); n.dataset.i18n = m[1]; return n;
  });
  const get = (id) => { if (!nodes.has(id)) nodes.set(id, makeNode(id)); return nodes.get(id); };
  get("lang-switch").dataset.i18nLabel = "language";
  get("shared-origin").dataset.i18nPlaceholder = "sharedPlaceholder";
  const document = {
    documentElement: { lang: "en" }, body: {}, activeElement: null,
    getElementById: get,
    createElement: (tag) => makeNode(tag),
    querySelectorAll: (sel) => sel === "[data-i18n]" ? i18nElements : [],
  };
  document.activeElement = document.body;
  const linkerSetup = {
    status: async () => ({ lang: "en", sharedOrigin: "", activeSharedOrigin: null, savedOriginInvalid: false, sharedUnavailable: false, localAvailable: true, needs_owner: false, accounts: [], nodePath: null, userData: "/d" }),
    detectAiTools: async () => ({
      tools: [
        { id: "claude", name: "Claude Code", installed: true, mcpSupported: true },
        { id: "cursor", name: "Cursor", installed: true, mcpSupported: true },
        { id: "gemini", name: "Gemini CLI", installed: true, mcpSupported: true },
        { id: "opencode", name: "OpenCode", installed: true, mcpSupported: true },
      ],
    }),
    onLangChanged() {},
  };
  runInNewContext(source, { document, window: { linkerSetup }, FormData: class {} });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(get("ai-client").value, "codex");
  const currentPills = () => get("ai-detected").children.filter((c) => c.className === "ai-detected-pill");
  let pills = currentPills();
  assert.deepEqual(pills.map((p) => p.textContent), ["Claude Code", "Cursor", "Gemini CLI", "OpenCode"]);
  assert.ok(pills.every((p) => !p.disabled));
  assert.doesNotMatch(get("ai-detected").children.map((c) => c.textContent).join(" "), /[\uAC00-\uD7A3]/);

  pills[0].listeners.click();
  assert.equal(get("ai-client").value, "claude");
  pills = currentPills();
  assert.equal(pills[0].attrs["aria-pressed"], "true");
  assert.equal(pills[1].attrs["aria-pressed"], "false");

  pills[1].listeners.click();
  assert.equal(get("ai-client").value, "cursor");
  pills = currentPills();
  assert.equal(pills[1].attrs["aria-pressed"], "true");
  assert.equal(pills[0].attrs["aria-pressed"], "false");

  pills[2].listeners.click();
  assert.equal(get("ai-client").value, "gemini");
  pills = currentPills();
  assert.equal(pills[2].attrs["aria-pressed"], "true");

  pills[3].listeners.click();
  assert.equal(get("ai-client").value, "opencode");
  pills = currentPills();
  assert.equal(pills[3].attrs["aria-pressed"], "true");
});
