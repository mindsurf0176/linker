import { changedPaths } from "./git-scope.js";
import { msg } from "./connect-messages.js";
import policy from "./connection-policy.cjs";
import {
  assertNoSymlinksForConfig,
  clientConfigFile,
  inspectProjectRegistration,
  inspectRegistration,
  removeClientConfig,
  writeClientConfig,
} from "./client-registration.js";
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { rootCertificates } from "node:tls";
import { execFile as nodeExecFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalizeLang } from "./i18n.js";
import { readConnectionSecret, resolveRuntime, restrictNewWindowsToken } from "./team-mcp.js";

const { serverKey, defaultTokenFile, isSupportedNodeVersion, parseClientSelection } = policy;
export { defaultTokenFile, isSupportedNodeVersion, parseClientSelection };

const TOKEN_RE = /^[a-f0-9]{64}$/;
const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PROJECT_RE = /^[1-9]\d{0,15}$/;
const VALID_CLAUDE_SCOPES = new Set(["local", "user", "project"]);
const PROBE_TIMEOUT_MS = 8000;
const EXEC_TIMEOUT_MS = 15000;
const MAX_STDIN_BYTES = 4096;

export class ConnectError extends Error {
  constructor(message, code = "CONNECT_ERROR") {
    super(message);
    this.name = "ConnectError";
    this.code = code;
  }
}

export function validateServerUrl(rawUrl, lang = "ko") {
  try { return policy.serverOrigin(rawUrl); }
  catch { throw new ConnectError(msg(lang, "invalidUrl"), "INVALID_URL"); }
}

export function parseConnectArgs(argv = [], { env = process.env, platform = process.platform, home = homedir(), cwd = process.cwd() } = {}) {
  let activeLang = normalizeLang(env?.LINKER_LANG, "ko");
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--lang" || arg.startsWith("--lang=")) {
      const value = arg === "--lang" ? argv[++i] : arg.slice("--lang=".length);
      const normalized = normalizeLang(value, null);
      if (!normalized) throw new ConnectError(msg(activeLang, "invalidLang"), "INVALID_ARGS");
      activeLang = normalized;
    }
  }

  for (const arg of argv) {
    if (arg === "--token" || arg.startsWith("--token=")) {
      throw new ConnectError(msg(activeLang, "tokenArgForbidden"), "TOKEN_ARG_FORBIDDEN");
    }
  }

  const args = [...argv];
  let mode = "connect";
  if (args[0] === "verify" || args[0] === "connect") mode = args.shift();

  const opts = {
    mode,
    lang: activeLang,
    langExplicit: false,
    help: false,
    url: undefined,
    transport: "stdio",
    projectId: undefined,
    client: "both",
    name: undefined,
    tokenFile: undefined,
    caPath: undefined,
    claudeScope: "local",
    cwd,
    force: false,
    repair: false,
    printOnly: false,
  };

  const nextValue = (flag, inlineValue) => {
    if (inlineValue !== undefined) {
      if (!inlineValue) throw new ConnectError(msg(activeLang, "invalidFlagValue", { flag }), "INVALID_ARGS");
      return inlineValue;
    }
    return undefined;
  };

  for (let i = 0; i < args.length; i++) {
    const raw = args[i];
    if (raw === "-h" || raw === "--help") {
      opts.help = true;
      continue;
    }
    if (raw === "--auto-detect") { opts.autoDetect = true; continue; }
    if (raw === "--force") {
      opts.force = true;
      continue;
    }
    if (raw === "--repair") {
      opts.repair = true;
      continue;
    }
    if (raw === "--print-only") {
      opts.printOnly = true;
      continue;
    }
    if (!raw.startsWith("-")) {
      throw new ConnectError(msg(activeLang, "unexpectedPositional", { arg: raw }), "INVALID_ARGS");
    }
    const eq = raw.indexOf("=");
    const flag = eq === -1 ? raw : raw.slice(0, eq);
    const value = eq === -1 ? args[++i] : nextValue(flag, raw.slice(eq + 1));
    if (value === undefined || value === "") {
      throw new ConnectError(msg(activeLang, "invalidFlagValue", { flag }), "INVALID_ARGS");
    }
    switch (flag) {
      case "--runtime-file": opts.runtimeFile = value; break;
      case "--url": opts.url = value; break;
      case "--project": {
        if (!PROJECT_RE.test(value) || !Number.isSafeInteger(Number(value))) {
          throw new ConnectError(msg(activeLang, "invalidProject"), "INVALID_ARGS");
        }
        opts.projectId = Number(value);
        break;
      }
      case "--client": {
        if (!parseClientSelection(value)) throw new ConnectError(msg(activeLang, "invalidClient"), "INVALID_ARGS");
        opts.client = value;
        break;
      }
      case "--transport": {
        if (value !== "stdio" && value !== "http") throw new ConnectError(msg(activeLang, "invalidTransport"), "INVALID_ARGS");
        opts.transport = value;
        break;
      }
      case "--name": {
        if (!NAME_RE.test(value)) throw new ConnectError(msg(activeLang, "invalidName"), "INVALID_ARGS");
        opts.name = value;
        break;
      }
      case "--token-file": opts.tokenFile = value; break;
      case "--ca": opts.caPath = value; break;
      case "--lang": {
        const parsedLang = normalizeLang(value, null);
        if (!parsedLang) throw new ConnectError(msg(activeLang, "invalidLang"), "INVALID_ARGS");
        opts.lang = parsedLang;
        opts.langExplicit = true;
        break;
      }
      case "--claude-scope": {
        if (!VALID_CLAUDE_SCOPES.has(value)) throw new ConnectError(msg(activeLang, "invalidClaudeScope"), "INVALID_ARGS");
        opts.claudeScope = value;
        break;
      }
      case "--git-root": opts.gitRoot = value; break;
      case "--repo-id": opts.repoId = value; break;
      case "--cwd": opts.cwd = value; break;
      default:
        throw new ConnectError(msg(activeLang, "unknownOption", { arg: raw }), "INVALID_ARGS");
    }
  }

  if (opts.help) return opts;

  if (opts.runtimeFile) {
    if (!isAbsolute(opts.runtimeFile) || opts.url || opts.caPath) throw new ConnectError(msg(opts.lang, "runtimeError"), "INVALID_ARGS");
    opts.runtimeFile = resolve(opts.runtimeFile);
  } else {
    if (!opts.url) throw new ConnectError(msg(opts.lang, "missingUrl"), "INVALID_ARGS");
    opts.url = validateServerUrl(opts.url, opts.lang);
  }
  if (!opts.projectId) throw new ConnectError(msg(opts.lang, "missingProject"), "INVALID_ARGS");

  if (opts.transport === "http") {
    if (opts.runtimeFile || !opts.url) throw new ConnectError(msg(opts.lang, "invalidTransport"), "INVALID_ARGS");
    if (opts.autoDetect || opts.gitRoot || opts.repoId) throw new ConnectError(msg(opts.lang, "invalidTransport"), "INVALID_ARGS");
  }
  if (opts.autoDetect || opts.gitRoot || opts.repoId) {
    if (mode !== "connect" || !opts.gitRoot || !isAbsolute(opts.gitRoot) || !opts.repoId ||
        !/^[A-Za-z0-9_.-]{1,80}$/.test(opts.repoId) || opts.claudeScope === "project") {
      throw new ConnectError(msg(opts.lang, "gitError"), "GIT_ERROR");
    }
    opts.gitRoot = resolve(opts.gitRoot);
  }
  const key = serverKey(opts.runtimeFile ?? opts.url);
  opts.name ??= `linker-project-${opts.projectId}-${key}`;
  opts.cwd = resolve(cwd, opts.cwd);
  if (opts.caPath !== undefined) opts.caPath = resolve(cwd, opts.caPath);

  if (mode === "verify") {
    if (!opts.tokenFile) throw new ConnectError(msg(opts.lang, "missingTokenFile"), "INVALID_ARGS");
    if (!isAbsolute(opts.tokenFile)) throw new ConnectError(msg(opts.lang, "tokenFileNotAbsolute"), "INVALID_ARGS");
  } else {
    opts.tokenFile ??= defaultTokenFile(opts.projectId, { platform, env, home, key });
    if (!isAbsolute(opts.tokenFile)) throw new ConnectError(msg(opts.lang, "tokenFileNotAbsolute"), "INVALID_ARGS");
    if (opts.client === "print") opts.printOnly = true;
  }

  return opts;
}

async function loadCaPem(caPath, env, lang) {
  const candidate = caPath ?? env?.NODE_EXTRA_CA_CERTS;
  if (!candidate) return undefined;
  let info;
  try {
    info = await lstat(candidate);
  } catch {
    throw new ConnectError(msg(lang, "caNotFound", { path: candidate }), "CA_ERROR");
  }
  if (info.isSymbolicLink()) throw new ConnectError(msg(lang, "caSymlink", { path: candidate }), "CA_ERROR");
  if (!info.isFile()) throw new ConnectError(msg(lang, "caNotFound", { path: candidate }), "CA_ERROR");
  try {
    return await readFile(candidate);
  } catch {
    throw new ConnectError(msg(lang, "caNotFound", { path: candidate }), "CA_ERROR");
  }
}

export async function readTokenInput({ stdin = process.stdin, stderr = process.stderr, lang = "ko" } = {}) {
  const raw = await new Promise((resolveToken, rejectToken) => {
    if (stdin.isTTY && typeof stdin.setRawMode === "function") {
      stderr.write(msg(lang, "promptToken"));
      const wasRaw = Boolean(stdin.isRaw);
      let buf = "";
      const finish = (err, val) => {
        stdin.off("data", onData);
        stdin.off("error", onErr);
        stdin.off("end", onEnd);
        try { stdin.setRawMode(wasRaw); } catch {}
        stdin.pause();
        stderr.write("\n");
        if (err) rejectToken(err);
        else resolveToken(val);
      };
      const onErr = (err) => finish(err);
      const onEnd = () => finish(null, buf);
      const onData = (chunk) => {
        const str = chunk.toString("utf8");
        for (const ch of str) {
          if (ch === "\u0003") return finish(new ConnectError(msg(lang, "aborted"), "ABORTED"));
          if (ch === "\r" || ch === "\n") return finish(null, buf);
          if (ch === "\u007f" || ch === "\b") {
            buf = buf.slice(0, -1);
            continue;
          }
          if (Buffer.byteLength(buf + ch) > MAX_STDIN_BYTES) {
            return finish(new ConnectError(msg(lang, "invalidTokenInput"), "INVALID_TOKEN"));
          }
          buf += ch;
        }
      };
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on("data", onData);
      stdin.on("error", onErr);
      stdin.on("end", onEnd);
      return;
    }

    const chunks = [];
    let total = 0;
    const onData = (chunk) => {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      total += b.length;
      if (total > MAX_STDIN_BYTES) {
        cleanup();
        rejectToken(new ConnectError(msg(lang, "invalidTokenInput"), "INVALID_TOKEN"));
        return;
      }
      chunks.push(b);
    };
    const onErr = (err) => { cleanup(); rejectToken(err); };
    const onEnd = () => { cleanup(); resolveToken(Buffer.concat(chunks).toString("utf8")); };
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.off("error", onErr);
      stdin.off("end", onEnd);
    };
    stdin.on("data", onData);
    stdin.on("error", onErr);
    stdin.on("end", onEnd);
    if (typeof stdin.resume === "function") stdin.resume();
  });

  const singleLine = raw.replace(/\r?\n$/, "");
  if (/[\r\n]/.test(singleLine) || !TOKEN_RE.test(singleLine.trim())) {
    throw new ConnectError(msg(lang, "invalidTokenInput"), "INVALID_TOKEN");
  }
  return singleLine.trim();
}

export async function probeConnection({ url, runtimeFile, projectId, token, caPath, env = process.env, lang = "ko", timeoutMs = PROBE_TIMEOUT_MS }) {
  let base;
  try { base = runtimeFile ? await resolveRuntime(runtimeFile, lang) : new URL(validateServerUrl(url, lang)); }
  catch (error) {
    if (!runtimeFile) throw error;
    throw new ConnectError(msg(lang, "runtimeError"), "RUNTIME_ERROR");
  }
  const caPem = base.protocol === "https:" ? await loadCaPem(caPath, env, lang) : undefined;
  const endpoint = new URL(`/api/projects/${projectId}/connection-summary`, base);
  const client = base.protocol === "https:" ? https : http;

  const response = await new Promise((resolveRes, rejectRes) => {
    const req = client.request(
      endpoint,
      {
        method: "GET",
        agent: false,
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Linker-Lang": lang,
          Accept: "application/json",
        },
        ...(base.protocol === "https:"
          ? {
              minVersion: "TLSv1.2",
              rejectUnauthorized: true,
              ...(caPem ? { ca: [...rootCertificates, caPem] } : {}),
            }
          : {}),
      },
      (res) => {
        const chunks = [];
        let bytes = 0;
        res.on("data", (c) => {
          bytes += c.length;
          if (bytes > 64 * 1024) {
            rejectRes(new ConnectError(msg(lang, "probeInvalidResponse"), "PROBE_INVALID_RESPONSE"));
            res.destroy();
          } else chunks.push(c);
        });
        res.on("end", () => {
          resolveRes({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") });
        });
        res.on("error", rejectRes);
      },
    );
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    req.on("error", (err) => {
      if (policy.isTlsError(err?.code)) {
        rejectRes(new ConnectError(msg(lang, "probeTlsError"), "PROBE_TLS_ERROR"));
        return;
      }
      rejectRes(new ConnectError(msg(lang, "probeNetworkError", { origin: base.origin }), "PROBE_NETWORK_ERROR"));
    });
    req.end();
  });

  if (response.status >= 300 && response.status < 400) {
    throw new ConnectError(msg(lang, "probeRedirect"), "PROBE_REDIRECT");
  }
  let body = null;
  try { body = JSON.parse(response.text); } catch {}
  if (response.status !== 200) {
    throw new ConnectError(msg(lang, "probeRejected", { status: response.status }), "PROBE_REJECTED");
  }
  if (body?.project?.id !== projectId || typeof body.project.name !== "string" ||
      ![body.access?.account_id, body.access?.connection_id].every(id => Number.isSafeInteger(id) && id > 0) ||
      ![body.documentCount, body.decisionCount].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new ConnectError(msg(lang, "probeInvalidResponse"), "PROBE_INVALID_RESPONSE");
  }
  return {
    project: body.project,
    access: body.access,
    documentCount: body.documentCount,
    decisionCount: body.decisionCount,
  };
}

async function assertNoSymlinkIfExists(targetPath, lang) {
  try {
    const info = await lstat(targetPath);
    if (info.isSymbolicLink()) {
      throw new ConnectError(msg(lang, "symlinkForbidden", { path: targetPath }), "SYMLINK_FORBIDDEN");
    }
    return info;
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    if (err instanceof ConnectError) throw err;
    throw err;
  }
}

async function assertNoSymlinkParent(dir, lang) {
  for (let cur = dir; dirname(cur) !== cur; cur = dirname(cur)) {
    // macOS aliases for system temporary folders.
    if (process.platform === "darwin" && ["/tmp", "/var"].includes(cur)) continue;
    const info = await assertNoSymlinkIfExists(cur, lang);
    if (info && !info.isDirectory()) throw new ConnectError(msg(lang, "tokenFileNotRegular", { path: cur }), "TOKEN_FILE_ERROR");
  }
}

// Keep the original in place until every client has accepted its configuration.
// Create the file exclusively and restrict it before any sensitive bytes are written.
async function writePrivateStagingFile(tempFile, value, lang) {
  const handle = await open(tempFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    try {
      if (process.platform === "win32") await restrictNewWindowsToken(tempFile, lang);
      await handle.writeFile(value);
      await handle.sync();
    } finally { await handle.close(); }
  } catch (error) {
    await unlink(tempFile).catch(() => {});
    throw error;
  }
}

export async function writeRuntimeFile(runtimeFile, value, lang) {
  const tempFile = runtimeFile + "." + randomBytes(12).toString("hex") + ".tmp";
  await writePrivateStagingFile(tempFile, value, lang);
  try { await link(tempFile, runtimeFile); }
  finally { await unlink(tempFile); }
}

async function stageToken(tokenFile, token, { force = false, repair = false, lang = "ko" }) {
  if (!isAbsolute(tokenFile)) throw new ConnectError(msg(lang, "tokenFileNotAbsolute"), "INVALID_ARGS");
  if (!TOKEN_RE.test(token)) throw new ConnectError(msg(lang, "invalidTokenInput"), "INVALID_TOKEN");
  const dir = dirname(tokenFile);
  await assertNoSymlinkParent(dir, lang);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const existing = await assertNoSymlinkIfExists(tokenFile, lang);
  if (existing) {
    if (!existing.isFile()) throw new ConnectError(msg(lang, "tokenFileNotRegular", { path: tokenFile }), "TOKEN_FILE_ERROR");
    if (!force) throw new ConnectError(msg(lang, "tokenFileExists", { path: tokenFile }), "TOKEN_FILE_EXISTS");
    if (repair && (process.platform === "win32" || existing.uid === process.getuid())) {
      try { await readConnectionSecret(tokenFile, { lang }); } catch { /* Repair permission or content drift on user-owned file. */ }
    } else {
      await readConnectionSecret(tokenFile, { lang });
    }
  }

  const tempFile = join(dir, `.${basename(tokenFile)}.${randomBytes(12).toString("hex")}.tmp`);
  const discard = () => unlink(tempFile).catch(error => { if (error.code !== "ENOENT") throw error; });
  let created = false;
  try {
    await writePrivateStagingFile(tempFile, token + "\n", lang);
    created = true;
    if (await readConnectionSecret(tempFile, { lang }) !== token) throw new Error("token mismatch");
  } catch (error) {
    if (created) await discard();
    throw new ConnectError(msg(lang, "tokenFileAclFailed", { detail: error.message }), "TOKEN_VERIFY_FAILED");
  }
  return {
    discard,
    replacing: Boolean(existing),
    async publish() {
      if (!existing) {
        await link(tempFile, tokenFile); // Never clobber a concurrent first writer.
        return;
      }
      const current = await assertNoSymlinkIfExists(tokenFile, lang);
      if (current?.ino !== existing.ino || current.dev !== existing.dev || current.ctimeMs !== existing.ctimeMs) {
        throw new ConnectError(msg(lang, "tokenFileExists", { path: tokenFile }), "TOKEN_FILE_CHANGED");
      }
      await rename(tempFile, tokenFile);
    },
  };
}

export async function writeTokenFile(tokenFile, token, options = {}) {
  const staged = await stageToken(tokenFile, token, options);
  try { await staged.publish(); } finally { await staged.discard(); }
}

function shellQuote(arg, platform = process.platform) {
  if (platform === "win32") {
    return /^[A-Za-z0-9_./:\\-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "''")}'`;
  }
  return /^[A-Za-z0-9_./:@=-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'"'"'`)}'`;
}

export function buildClientCommands({
  client = "both",
  name,
  claudeScope = "local",
  nodePath = process.execPath,
  mcpPath = fileURLToPath(new URL("./team-mcp.js", import.meta.url)),
  url,
  runtimeFile,
  projectId,
  tokenFile,
  gitRoot,
  repoId,
  autoDetect,
  lang,
  langExplicit = false,
  caPath,
  transport = "stdio",
  platform = process.platform,
}) {
  const selected = new Set(parseClientSelection(client) ?? ["codex", "claude"]);
  if (transport === "http") {
    const endpoint = `${url}/mcp/projects/${projectId}`;
    const tokenEnvVar = `LINKER_TOKEN_${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const expected = { name, transport: "http", url: endpoint, projectId: String(projectId), bearerEnvVar: tokenEnvVar };
    const envExportHint = platform === "win32"
      ? `$env:${tokenEnvVar}="<YOUR_TOKEN>"; `
      : `export ${tokenEnvVar}="<YOUR_TOKEN>" && `;
    const codexAdd = ["mcp", "add", name, "--url", endpoint, "--bearer-token-env-var", tokenEnvVar];
    const codexRemove = ["mcp", "remove", name];
    const claudeAdd = ["mcp", "add", "--transport", "http", "--scope", claudeScope, name, endpoint];
    const claudeRemove = ["mcp", "remove", "--scope", claudeScope, name];
    const headerPlaceholder = "Authorization: Bearer <YOUR_TOKEN>";
    const commands = {};
    if (selected.has("codex")) {
      commands.codex = {
        client: "codex", mode: "cli",
        expected, bin: "codex",
        label: "Codex",
        addArgs: codexAdd,
        removeArgs: codexRemove,
        manual: envExportHint + ["codex", ...codexAdd].map((a) => shellQuote(a, platform)).join(" "),
      };
    }
    if (selected.has("claude")) {
      commands.claude = {
        client: "claude", mode: "cli",
        expected, claudeScope, bin: "claude",
        label: "Claude Code",
        addArgs: claudeAdd,
        removeArgs: claudeRemove,
        manual: ["claude", ...claudeAdd, "--header", headerPlaceholder].map((a) => shellQuote(a, platform)).join(" "),
      };
    }
    if (selected.has("cursor")) {
      const cursorPathHint = platform === "win32" ? "%USERPROFILE%\\.cursor\\mcp.json" : "~/.cursor/mcp.json";
      commands.cursor = {
        client: "cursor", mode: "file",
        expected, bin: "cursor",
        label: "Cursor",
        manual: `${cursorPathHint}: ${JSON.stringify({ mcpServers: { [name]: { url: endpoint, headers: { Authorization: "Bearer <YOUR_TOKEN>" } } } })}`,
      };
    }
    if (selected.has("gemini")) {
      const geminiManual = ["gemini", "mcp", "add", "--scope", "user", "--transport", "http", "-H", headerPlaceholder, name, endpoint];
      commands.gemini = {
        client: "gemini", mode: "file",
        expected, bin: "gemini",
        label: "Gemini CLI",
        manual: geminiManual.map((a) => shellQuote(a, platform)).join(" "),
      };
    }
    if (selected.has("opencode")) {
      const opencodePathHint = platform === "win32" ? "%USERPROFILE%\\.config\\opencode\\opencode.json" : "~/.config/opencode/opencode.json";
      commands.opencode = {
        client: "opencode", mode: "file",
        expected, bin: "opencode",
        label: "OpenCode",
        manual: `${opencodePathHint}: ${JSON.stringify({ mcp: { [name]: { type: "remote", url: endpoint, headers: { Authorization: "Bearer <YOUR_TOKEN>" }, oauth: false } } })}`,
      };
    }
    return commands;
  }
  const envEntries = [
    runtimeFile ? ["LINKER_RUNTIME_FILE", runtimeFile] : ["LINKER_TEAM_URL", url],
    ["LINKER_PROJECT_ID", String(projectId)],
    ["LINKER_TOKEN_FILE", tokenFile],
  ];
  if (autoDetect && gitRoot && repoId) envEntries.push(["LINKER_AUTO_DETECT", "1"]);
  if (gitRoot && repoId) envEntries.push(["LINKER_GIT_ROOT", gitRoot], ["LINKER_REPO_ID", repoId]);
  if (langExplicit) envEntries.push(["LINKER_LANG", lang]);
  if (caPath) envEntries.push(["NODE_EXTRA_CA_CERTS", caPath]);
  const envArgs = envEntries.flatMap(([k, v]) => ["--env", `${k}=${v}`]);

  const codexAdd = ["mcp", "add", name, ...envArgs, "--", nodePath, mcpPath];
  const codexRemove = ["mcp", "remove", name];
  const claudeAdd = ["mcp", "add", "--transport", "stdio", "--scope", claudeScope, name, ...envArgs, "--", nodePath, mcpPath];
  const claudeRemove = ["mcp", "remove", "--scope", claudeScope, name];
  const geminiManual = ["gemini", "mcp", "add", "--scope", "user", "--transport", "stdio", ...envEntries.flatMap(([k, v]) => ["-e", `${k}=${v}`]), name, nodePath, mcpPath];
  const opencodeManual = ["opencode", "mcp", "add", name, ...envArgs, "--", nodePath, mcpPath];

  const expected = { name, command: nodePath, args: [mcpPath], env: Object.fromEntries(envEntries) };
  const commands = {};
  if (selected.has("codex")) {
    commands.codex = {
      client: "codex", mode: "cli",
      expected, bin: "codex",
      label: "Codex",
      addArgs: codexAdd,
      removeArgs: codexRemove,
      manual: ["codex", ...codexAdd].map((a) => shellQuote(a, platform)).join(" "),
    };
  }
  if (selected.has("claude")) {
    commands.claude = {
      client: "claude", mode: "cli",
      expected, claudeScope, bin: "claude",
      label: "Claude Code",
      addArgs: claudeAdd,
      removeArgs: claudeRemove,
      manual: ["claude", ...claudeAdd].map((a) => shellQuote(a, platform)).join(" "),
    };
  }
  if (selected.has("cursor")) {
    const cursorPathHint = platform === "win32" ? "%USERPROFILE%\\.cursor\\mcp.json" : "~/.cursor/mcp.json";
    commands.cursor = {
      client: "cursor", mode: "file",
      expected, bin: "cursor",
      label: "Cursor",
      manual: `${cursorPathHint}: ${JSON.stringify({ mcpServers: { [name]: { command: nodePath, args: [mcpPath], env: expected.env } } })}`,
    };
  }
  if (selected.has("gemini")) {
    commands.gemini = {
      client: "gemini", mode: "file",
      expected, bin: "gemini",
      label: "Gemini CLI",
      manual: geminiManual.map((a) => shellQuote(a, platform)).join(" "),
    };
  }
  if (selected.has("opencode")) {
    commands.opencode = {
      client: "opencode", mode: "file",
      expected, bin: "opencode",
      label: "OpenCode",
      manual: opencodeManual.map((a) => shellQuote(a, platform)).join(" "),
    };
  }
  return commands;
}

const rollbackData = new WeakMap();

function mapFileConfigError(error, spec, lang) {
  if (error instanceof ConnectError) return error;
  if (error?.code === "SYMLINK_FORBIDDEN") {
    return new ConnectError(msg(lang, "symlinkForbidden", { path: error.path || spec.label }), "SYMLINK_FORBIDDEN");
  }
  if (error?.code === "CONFIG_CONFLICT") {
    return new ConnectError(msg(lang, "conflict", { client: spec.label }), "CONFIG_CONFLICT");
  }
  return new ConnectError(msg(lang, "registerFailed", { client: spec.label, detail: error?.code || error?.message || "config error" }), "REGISTER_FAILED");
}

function runExec(execFileFn, bin, args, options) {
  return new Promise((resolveExec) => {
    execFileFn(
      bin,
      args,
      { ...options, shell: false, windowsHide: true, timeout: EXEC_TIMEOUT_MS, maxBuffer: 64 * 1024 },
      (error, stdout = "", stderr = "") => {
        resolveExec({
          code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          errnoCode: typeof error?.code === "string" ? error.code : null,
          stdout: String(stdout),
          stderr: String(stderr),
          error,
        });
      },
    );
  });
}

export async function registerClient(spec, options = {}) {
  const { cwd, force = false, repair = false, lang = "ko", execFile = nodeExecFile } = options;
  const result = status => ({ client: spec.label, bin: spec.bin, status, manual: spec.manual });
  if (spec.mode === "file") {
    const client = spec.client || spec.bin;
    try {
      const file = await clientConfigFile(client, options);
      if (file) await assertNoSymlinksForConfig(file);
    } catch (error) {
      throw mapFileConfigError(error, spec, lang);
    }
    if (repair) {
      const state = await inspectProjectRegistration(spec, null, options);
      if (state === "same") return result("reused");
      if (state === "drifted" || state === "disabled" || state === "absent") {
        let written;
        try { written = await writeClientConfig(spec, options); }
        catch (error) { throw mapFileConfigError(error, spec, lang); }
        const out = result(state === "absent" ? "registered" : "repaired");
        rollbackData.set(out, written.previous);
        return out;
      }
      throw new ConnectError(msg(lang, "conflict", { client: spec.label }), "CONFIG_CONFLICT");
    }
    const state = await inspectRegistration(spec, null, options);
    if (state === "same" && force) return result("reused");
    if (state === "same") throw new ConnectError(msg(lang, "alreadyConfiguredHint", { client: spec.label, name: spec.expected.name }), "ALREADY_CONFIGURED");
    if (state !== "absent") throw new ConnectError(msg(lang, "conflict", { client: spec.label }), "CONFIG_CONFLICT");
    let written;
    try { written = await writeClientConfig(spec, options); }
    catch (error) { throw mapFileConfigError(error, spec, lang); }
    const out = result("registered");
    rollbackData.set(out, written.previous);
    return out;
  }

  const run = args => runExec(execFile, spec.bin, args, { cwd });
  const isClaudeHttp = spec.client === "claude" && spec.expected?.transport === "http";
  const addArgs = isClaudeHttp && typeof options.token === "string" && options.token
    ? [...spec.addArgs, "--header", `Authorization: Bearer ${options.token}`]
    : spec.addArgs;
  if (repair) {
    const state = await inspectProjectRegistration(spec, run, options);
    if (state === "missing_cli") return result(state);
    if (state === "same") return result("reused");
    if (state === "drifted" || state === "disabled") {
      const removed = await run(spec.removeArgs);
      if (removed.errnoCode === "ENOENT") return result("missing_cli");
      if (removed.code !== 0) {
        throw new ConnectError(msg(lang, "registerFailed", { client: spec.label, detail: removed.errnoCode || `exit ${removed.code}` }), "REGISTER_FAILED");
      }
      const add = await run(addArgs);
      if (add.code === 0) return result("repaired");
      if (add.errnoCode === "ENOENT") return result("missing_cli");
      throw new ConnectError(msg(lang, "registerFailed", { client: spec.label, detail: add.errnoCode || `exit ${add.code}` }), "REGISTER_FAILED");
    }
    if (state !== "absent") throw new ConnectError(msg(lang, "conflict", { client: spec.label }), "CONFIG_CONFLICT");
    const add = await run(addArgs);
    if (add.code === 0) return result("registered");
    if (add.errnoCode === "ENOENT") return result("missing_cli");
    throw new ConnectError(msg(lang, "registerFailed", { client: spec.label, detail: add.errnoCode || `exit ${add.code}` }), "REGISTER_FAILED");
  }
  // Codex add can overwrite a name without a conflict error. Never add over a
  // known or unreadable entry. Token rotation needs no client config changes.
  const state = await inspectRegistration(spec, run, options);
  if (state === "missing_cli") return result(state);
  if (state === "same" && force) return result("reused");
  if (state === "same") throw new ConnectError(msg(lang, "alreadyConfiguredHint", { client: spec.label, name: spec.expected.name }), "ALREADY_CONFIGURED");
  if (state !== "absent") throw new ConnectError(msg(lang, "conflict", { client: spec.label }), "CONFIG_CONFLICT");

  const add = await run(addArgs);
  if (add.code === 0) return result("registered");
  if (add.errnoCode === "ENOENT") return result("missing_cli");
  // Do not echo arbitrary CLI output or remove an entry after a failed add.
  throw new ConnectError(msg(lang, "registerFailed", { client: spec.label, detail: add.errnoCode || `exit ${add.code}` }), "REGISTER_FAILED");
}

async function registerAndPublish(commands, token, opts, io) {
  const staged = await stageToken(opts.tokenFile, token, opts);
  const created = [];
  const registrations = [];
  try {
    for (const spec of Object.values(commands)) {
      const regOpts = spec.expected?.transport === "http" ? { ...opts, ...io, token } : { ...opts, ...io };
      const reg = opts.printOnly ? { client: spec.label, status: "manual", manual: spec.manual }
        : await registerClient(spec, regOpts);
      if (reg.status === "missing_cli" && (staged.replacing || io.requireClients)) {
        throw new ConnectError(msg(opts.lang, "registerFailed", { client: spec.label, detail: "ENOENT" }), "MISSING_CLIENT");
      }
      registrations.push(reg);
      if (reg.status === "registered" || reg.status === "repaired") {
        created.push({ spec, previous: rollbackData.get(reg) });
      }
    }
    await staged.publish();
    return registrations;
  } catch (error) {
    for (const { spec, previous } of created.reverse()) {
      let removed = false;
      const inspectOpts = spec.expected?.transport === "http" ? { ...opts, ...io, token } : { ...opts, ...io };
      try {
        if (spec.mode === "file") {
          if (await inspectRegistration(spec, null, inspectOpts) === "same") {
            removed = await removeClientConfig(spec, { ...inspectOpts, previous });
          }
        } else {
          const run = args => runExec(io.execFile, spec.bin, args, { cwd: opts.cwd });
          if (await inspectRegistration(spec, run, inspectOpts) === "same") {
            removed = (await run(spec.removeArgs)).code === 0;
          }
        }
      } catch { /* Preserve the original failure and report incomplete cleanup. */ }
      io.stderr.write(msg(opts.lang, "rollback", { client: spec.label, status: removed ? "OK" : (opts.lang === "ko" ? "직접 확인 필요" : "check manually") }) + "\n");
    }
    throw error;
  } finally { await staged.discard(); }
}

function verifyCommandHint(opts, platform) {
  const parts = ["npm", "run", "team:connect", "--", "verify", ...(opts.runtimeFile ? ["--runtime-file", opts.runtimeFile] : ["--url", opts.url]), "--project", String(opts.projectId), "--token-file", opts.tokenFile];
  if (opts.caPath) parts.push("--ca", opts.caPath);
  if (opts.langExplicit) parts.push("--lang", opts.lang);
  return parts.map((p) => shellQuote(p, platform)).join(" ");
}

export async function runConnectCli(argv = process.argv.slice(2), io = {}) {
  const env = io.env ?? process.env;
  const stdin = io.stdin ?? process.stdin;
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const platform = io.platform ?? process.platform;
  const home = io.home ?? homedir();
  const cwd = io.cwd ?? process.cwd();
  const execFile = io.execFile ?? nodeExecFile;
  const nodeVersion = io.nodeVersion ?? process.versions.node;
  const nodePath = io.nodePath ?? process.execPath;
  const mcpPath = io.mcpPath ?? fileURLToPath(new URL("./team-mcp.js", import.meta.url));

  const opts = parseConnectArgs(argv, { env, platform, home, cwd });
  if (opts.help) {
    stdout.write(`${msg(opts.lang, "usage")}\n`);
    return { code: 0, mode: "help" };
  }

  if (opts.mode === "verify") {
    const token = await readConnectionSecret(opts.tokenFile, { lang: opts.lang });
    const summary = await probeConnection({
      runtimeFile: opts.runtimeFile,
      url: opts.url,
      projectId: opts.projectId,
      token,
      caPath: opts.caPath,
      env,
      lang: opts.lang,
    });
    stdout.write(
      `${msg(opts.lang, "verifySuccess", {
        projectId: summary.project.id,
        projectName: summary.project.name,
        accountId: summary.access.account_id,
        connectionId: summary.access.connection_id,
        documents: summary.documentCount,
        decisions: summary.decisionCount,
      })}\n`,
    );
    return { code: 0, mode: "verify", summary };
  }

  if (!isSupportedNodeVersion(nodeVersion)) {
    throw new ConnectError(msg(opts.lang, "nodeUnsupported", { version: nodeVersion }), "UNSUPPORTED_NODE");
  }

  if (opts.gitRoot) {
    try { await changedPaths(opts.gitRoot); }
    catch { throw new ConnectError(msg(opts.lang, "gitError"), "GIT_ERROR"); }
  }

  const token = await readTokenInput({ stdin, stderr, lang: opts.lang });
  const summary = await probeConnection({
    runtimeFile: opts.runtimeFile,
    url: opts.url,
    projectId: opts.projectId,
    token,
    caPath: opts.caPath,
    env,
    lang: opts.lang,
  });

  const commands = buildClientCommands({
    client: opts.client,
    name: opts.name,
    claudeScope: opts.claudeScope,
    nodePath,
    mcpPath,
    runtimeFile: opts.runtimeFile,
    url: opts.url,
    projectId: opts.projectId,
    tokenFile: opts.tokenFile,
    autoDetect: opts.autoDetect,
    gitRoot: opts.gitRoot,
    repoId: opts.repoId,
    lang: opts.lang,
    langExplicit: opts.langExplicit,
    caPath: opts.caPath,
    transport: opts.transport,
    platform,
  });

  const registrations = await registerAndPublish(commands, token, opts, { execFile, env, home, stderr, requireClients: io.requireClients });

  const lines = [
    msg(opts.lang, "connectSuccessTitle"),
    msg(opts.lang, "connectProjectLine", {
      projectId: summary.project.id,
      projectName: summary.project.name,
      accountId: summary.access.account_id,
      connectionId: summary.access.connection_id,
    }),
    msg(opts.lang, "connectScopeLine", { documents: summary.documentCount, decisions: summary.decisionCount }),
    msg(opts.lang, "connectTokenFileLine", { tokenFile: opts.tokenFile }),
  ];

  for (const reg of registrations) {
    if (reg.status === "registered") {
      lines.push(msg(opts.lang, "connectClientRegistered", { client: reg.client, name: opts.name }));
    } else if (reg.status === "repaired") {
      lines.push(msg(opts.lang, "connectClientRepaired", { client: reg.client, name: opts.name }));
    } else if (reg.status === "reused") {
      lines.push(msg(opts.lang, "reused", { client: reg.client, name: opts.name }));
    } else if (reg.status === "missing_cli") {
      lines.push(msg(opts.lang, "missingCliHint", { cli: reg.bin }), `  ${reg.manual}`);
    } else {
      lines.push(msg(opts.lang, "connectManualHeading", { client: reg.client }), `  ${reg.manual}`);
    }
  }
  lines.push(msg(opts.lang, "connectVerifyHint", { command: verifyCommandHint(opts, platform) }));
  stdout.write(`${lines.join("\n")}\n`);
  return { code: 0, mode: "connect", summary, tokenFile: opts.tokenFile, registrations };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runConnectCli().catch((err) => {
    const lang = normalizeLang(process.env.LINKER_LANG, "ko");
    const text = err instanceof ConnectError ? err.message : (err?.message || msg(lang, "probeInvalidResponse"));
    console.error(text);
    process.exitCode = 1;
  });
}
