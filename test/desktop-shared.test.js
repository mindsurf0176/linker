import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";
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
