import { access, lstat, mkdir, open, readFile, realpath, rename, stat, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";

const JSON_CLIENTS = new Set(["cursor", "gemini", "opencode"]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function cursorConfigPath({ home = homedir(), env = process.env } = {}) {
  return join(env.CURSOR_CONFIG_DIR || join(home, ".cursor"), "mcp.json");
}

export function geminiConfigPath({ home = homedir(), env = process.env } = {}) {
  return join(env.GEMINI_CLI_HOME || home, ".gemini", "settings.json");
}

export function opencodeConfigDir({ home = homedir(), env = process.env } = {}) {
  return env.OPENCODE_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(home, ".config"), "opencode");
}

export async function resolveOpencodeConfigPath(options = {}) {
  const dir = opencodeConfigDir(options);
  const jsonFile = join(dir, "opencode.json");
  const jsoncFile = join(dir, "opencode.jsonc");
  try {
    await lstat(jsonFile);
    return jsonFile;
  } catch (err) {
    if (err?.code !== "ENOENT") return jsonFile;
  }
  try {
    await lstat(jsoncFile);
    return jsoncFile;
  } catch (err) {
    if (err?.code !== "ENOENT") return jsoncFile;
  }
  return jsonFile;
}

export function parseJsonc(text) {
  if (typeof text !== "string") throw new SyntaxError("Expected JSONC string");
  let hasComments = false;
  let withoutComments = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      withoutComments += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      withoutComments += ch;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      hasComments = true;
      i += 2;
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i++;
      if (i < text.length) withoutComments += text[i];
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      hasComments = true;
      i += 2;
      let closed = false;
      while (i < text.length) {
        if (text[i] === "*" && text[i + 1] === "/") {
          closed = true;
          i++;
          break;
        }
        if (text[i] === "\n" || text[i] === "\r") withoutComments += text[i];
        i++;
      }
      if (!closed) throw new SyntaxError("Unterminated block comment");
      withoutComments += " ";
      continue;
    }
    withoutComments += ch;
  }

  let cleaned = "";
  inString = false;
  escaped = false;
  for (let i = 0; i < withoutComments.length; i++) {
    const ch = withoutComments[i];
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < withoutComments.length && /[\t\n\r ]/.test(withoutComments[j])) j++;
      if (withoutComments[j] === "}" || withoutComments[j] === "]") continue;
    }
    cleaned += ch;
  }

  return { data: JSON.parse(cleaned), hasComments };
}

function makeCodeError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

async function checkSymlinkIfExists(targetPath) {
  try {
    const info = await lstat(targetPath);
    if (info.isSymbolicLink()) throw makeCodeError("SYMLINK_FORBIDDEN", `Symbolic link forbidden: ${targetPath}`, { path: targetPath });
    return info;
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

export async function assertNoSymlinksForConfig(targetFile) {
  for (let cur = dirname(targetFile); dirname(cur) !== cur; cur = dirname(cur)) {
    if (process.platform === "darwin" && ["/tmp", "/var"].includes(cur)) continue;
    const info = await checkSymlinkIfExists(cur);
    if (info && !info.isDirectory()) throw makeCodeError("CONFIG_CONFLICT", `Not a directory: ${cur}`, { path: cur });
  }
  const existing = await checkSymlinkIfExists(targetFile);
  if (existing && !existing.isFile()) throw makeCodeError("CONFIG_CONFLICT", `Not a regular file: ${targetFile}`, { path: targetFile });
  return existing;
}

export async function clientConfigFile(client, options = {}) {
  if (client === "cursor") return cursorConfigPath(options);
  if (client === "gemini") return geminiConfigPath(options);
  if (client === "opencode") return resolveOpencodeConfigPath(options);
  return null;
}

async function readJsonConfigFile(file) {
  const existing = await checkSymlinkIfExists(file);
  if (!existing) return { exists: false, data: {}, hasComments: false, mode: 0o600 };
  if (!existing.isFile()) throw makeCodeError("CONFIG_CONFLICT", `Not a regular file: ${file}`, { path: file });
  const raw = await readFile(file, "utf8");
  const isJsonc = file.endsWith(".jsonc");
  let data, hasComments = false;
  try {
    if (isJsonc) ({ data, hasComments } = parseJsonc(raw));
    else data = JSON.parse(raw);
  } catch {
    throw makeCodeError("CONFIG_CONFLICT", `Invalid JSON config: ${file}`, { path: file });
  }
  if (!isPlainObject(data)) throw makeCodeError("CONFIG_CONFLICT", `Config root must be an object: ${file}`, { path: file });
  return { exists: true, data, hasComments, mode: (existing.mode & 0o777) || 0o600 };
}

function classifyStdioEntry(entry, { command, args, expectedEnv }, extraDisabled = false) {
  const isDisabled = extraDisabled || entry?.disabled === true || entry?.enabled === false;
  const entryEnv = entry?.env === undefined ? {} : entry.env;
  if (!isDisabled && (entry?.type === undefined || entry?.type === "stdio")
      && entry?.command === command && isDeepStrictEqual(entry?.args, args)
      && isPlainObject(entryEnv) && isDeepStrictEqual(entryEnv, expectedEnv)) {
    return "same";
  }
  const typeOk = entry?.type === undefined || entry?.type === "stdio";
  const hasTeamMcpScript = Array.isArray(entry?.args)
    && entry.args.some((arg) => typeof arg === "string" && basename(arg) === "team-mcp.js");
  const sameProject = entry?.env?.LINKER_PROJECT_ID === expectedEnv?.LINKER_PROJECT_ID;
  if (!typeOk || !hasTeamMcpScript || !sameProject) return "conflict";
  return isDisabled ? "disabled" : "drifted";
}

function classifyOpencodeEntry(entry, { command, args, expectedEnv }) {
  const expectedCommand = [command, ...args];
  const isDisabled = entry?.enabled === false || entry?.disabled === true;
  const entryEnv = entry?.environment === undefined ? {} : entry.environment;
  if (!isDisabled && entry?.type === "local" && isDeepStrictEqual(entry?.command, expectedCommand)
      && isPlainObject(entryEnv) && isDeepStrictEqual(entryEnv, expectedEnv)) {
    return "same";
  }
  const typeOk = entry?.type === "local";
  const hasTeamMcpScript = Array.isArray(entry?.command)
    && entry.command.slice(1).some((arg) => typeof arg === "string" && basename(arg) === "team-mcp.js");
  const sameProject = entry?.environment?.LINKER_PROJECT_ID === expectedEnv?.LINKER_PROJECT_ID;
  if (!typeOk || !hasTeamMcpScript || !sameProject) return "conflict";
  return isDisabled ? "disabled" : "drifted";
}

function classifyHttpEntry(entry, { url, bearerEnvVar, token, client }, extraDisabled = false) {
  const isDisabled = extraDisabled || entry?.disabled === true || entry?.enabled === false;
  if (client === "codex") {
    const typeOk = entry?.type === "streamable_http" || entry?.type === "http";
    const sameUrl = entry?.url === url;
    if (!sameUrl || !typeOk) return "conflict";
    if (!isDisabled && entry?.bearer_token_env_var === bearerEnvVar) return "same";
    return isDisabled ? "disabled" : "drifted";
  }
  const typeOk = client === "opencode" ? entry?.type === "remote"
    : client === "gemini" ? entry?.type === "http"
    : client === "claude" ? (entry?.type === "http" || entry?.type === "streamable-http")
    : (entry?.type === undefined || entry?.type === "http" || entry?.type === "streamable-http");
  if (!typeOk || entry?.url !== url) return "conflict";
  const authHeader = entry?.headers?.Authorization;
  const expectedAuth = typeof token === "string" && token ? `Bearer ${token}` : null;
  const authMatches = expectedAuth ? authHeader === expectedAuth : (typeof authHeader === "string" && authHeader.startsWith("Bearer "));
  const oauthOk = client !== "opencode" || entry?.oauth === false;
  if (!isDisabled && authMatches && oauthOk) return "same";
  return isDisabled ? "disabled" : "drifted";
}

async function inspectJsonClient(client, spec, options = {}) {
  const isHttp = spec.expected?.transport === "http";
  const { name, command, args, env: expectedEnv, url } = spec.expected;
  const file = await clientConfigFile(client, options);
  if (!file) return "unknown";
  await assertNoSymlinksForConfig(file);
  const { exists, data } = await readJsonConfigFile(file);
  if (!exists) return "absent";

  if (client === "cursor") {
    const entry = isPlainObject(data.mcpServers) ? data.mcpServers[name] : undefined;
    if (entry === undefined) return "absent";
    return isHttp
      ? classifyHttpEntry(entry, { url, token: options.token, client })
      : classifyStdioEntry(entry, { command, args, expectedEnv });
  }
  if (client === "gemini") {
    const entry = isPlainObject(data.mcpServers) ? data.mcpServers[name] : undefined;
    if (entry === undefined) return "absent";
    const excluded = Array.isArray(data.mcp?.excluded) && data.mcp.excluded.includes(name);
    return isHttp
      ? classifyHttpEntry(entry, { url, token: options.token, client }, excluded)
      : classifyStdioEntry(entry, { command, args, expectedEnv }, excluded);
  }
  if (client === "opencode") {
    const servers = isPlainObject(data.mcp?.servers) ? data.mcp.servers : null;
    const mcpRoot = isPlainObject(data.mcp) ? data.mcp : null;
    const hasServersEntry = Boolean(servers && Object.hasOwn(servers, name));
    const hasRootEntry = Boolean(mcpRoot && name !== "servers" && name !== "timeout" && Object.hasOwn(mcpRoot, name));
    if (!hasServersEntry && !hasRootEntry) return "absent";
    const classify = (entry) => isHttp
      ? classifyHttpEntry(entry, { url, token: options.token, client })
      : classifyOpencodeEntry(entry, { command, args, expectedEnv });
    if (hasServersEntry && hasRootEntry) {
      const sState = classify(servers[name]);
      const rState = classify(mcpRoot[name]);
      if (sState === "conflict" || rState === "conflict") return "conflict";
      return "drifted";
    }
    const entry = hasServersEntry ? servers[name] : mcpRoot[name];
    return classify(entry);
  }
  return "unknown";
}

async function atomicWriteJsonFile(file, data, mode = 0o600) {
  const dir = dirname(file);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tempFile = join(dir, `.${basename(file)}.${randomBytes(12).toString("hex")}.tmp`);
  const content = `${JSON.stringify(data, null, 2)}\n`;
  let handle;
  try {
    handle = await open(tempFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), mode);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tempFile, file);
  } finally {
    await unlink(tempFile).catch(() => {});
  }
}

export async function writeClientConfig(spec, options = {}) {
  const client = spec.client || spec.bin;
  const file = await clientConfigFile(client, options);
  if (!file) throw makeCodeError("CONFIG_CONFLICT", `Unsupported file config client: ${client}`);
  await assertNoSymlinksForConfig(file);
  const { exists, data, hasComments, mode } = await readJsonConfigFile(file);
  if (file.endsWith(".jsonc") && hasComments) {
    throw makeCodeError("CONFIG_CONFLICT", `Refusing to overwrite commented JSONC file: ${file}`, { path: file });
  }

  const isHttp = spec.expected?.transport === "http";
  if (isHttp && (typeof options.token !== "string" || !/^[a-f0-9]{64}$/.test(options.token))) {
    throw makeCodeError("CONFIG_CONFLICT", `Missing bearer token for HTTP MCP config: ${client}`, { path: file });
  }
  const { name, command, args, env, url } = spec.expected;
  const next = structuredClone(data);
  let previous = null;

  if (client === "cursor") {
    if (next.mcpServers !== undefined && !isPlainObject(next.mcpServers)) {
      throw makeCodeError("CONFIG_CONFLICT", `Invalid mcpServers object in ${file}`, { path: file });
    }
    next.mcpServers ??= {};
    previous = Object.hasOwn(next.mcpServers, name)
      ? { exists, target: "mcpServers", entry: structuredClone(next.mcpServers[name]) }
      : { exists, target: "mcpServers", entry: undefined };
    next.mcpServers[name] = isHttp
      ? { url, headers: { Authorization: `Bearer ${options.token}` } }
      : { command, args: [...args], env: { ...env } };
  } else if (client === "gemini") {
    if (next.mcpServers !== undefined && !isPlainObject(next.mcpServers)) {
      throw makeCodeError("CONFIG_CONFLICT", `Invalid mcpServers object in ${file}`, { path: file });
    }
    next.mcpServers ??= {};
    const excludedBefore = Array.isArray(next.mcp?.excluded) ? next.mcp.excluded.includes(name) : false;
    previous = Object.hasOwn(next.mcpServers, name)
      ? { exists, target: "mcpServers", entry: structuredClone(next.mcpServers[name]), excludedBefore }
      : { exists, target: "mcpServers", entry: undefined, excludedBefore };
    next.mcpServers[name] = isHttp
      ? { url, type: "http", headers: { Authorization: `Bearer ${options.token}` } }
      : { command, args: [...args], env: { ...env } };
    if (Array.isArray(next.mcp?.excluded)) {
      next.mcp.excluded = next.mcp.excluded.filter((item) => item !== name);
    }
  } else if (client === "opencode") {
    if (next.mcp !== undefined && !isPlainObject(next.mcp)) {
      throw makeCodeError("CONFIG_CONFLICT", `Invalid mcp object in ${file}`, { path: file });
    }
    next.mcp ??= {};
    if (next.mcp.servers !== undefined && !isPlainObject(next.mcp.servers)) {
      throw makeCodeError("CONFIG_CONFLICT", `Invalid mcp.servers object in ${file}`, { path: file });
    }
    const useV2 = isPlainObject(next.mcp.servers);
    const prevServers = useV2 && Object.hasOwn(next.mcp.servers, name) ? structuredClone(next.mcp.servers[name]) : undefined;
    const prevRoot = Object.hasOwn(next.mcp, name) ? structuredClone(next.mcp[name]) : undefined;
    previous = { exists, target: useV2 ? "mcp.servers" : "mcp", serversEntry: prevServers, rootEntry: prevRoot };
    const entry = isHttp
      ? { type: "remote", url, headers: { Authorization: `Bearer ${options.token}` }, oauth: false }
      : { type: "local", command: [command, ...args], environment: { ...env } };
    if (useV2) {
      next.mcp.servers[name] = entry;
      if (Object.hasOwn(next.mcp, name)) delete next.mcp[name];
    } else {
      next.mcp[name] = entry;
    }
  }

  await atomicWriteJsonFile(file, next, isHttp ? 0o600 : mode);
  return { file, previous };
}

export async function removeClientConfig(spec, options = {}) {
  const client = spec.client || spec.bin;
  const file = await clientConfigFile(client, options);
  if (!file) throw makeCodeError("CONFIG_CONFLICT", `Unsupported file config client: ${client}`);
  await assertNoSymlinksForConfig(file);
  const { exists, data, hasComments, mode } = await readJsonConfigFile(file);
  if (!exists) return false;
  if (file.endsWith(".jsonc") && hasComments) {
    throw makeCodeError("CONFIG_CONFLICT", `Refusing to overwrite commented JSONC file: ${file}`, { path: file });
  }

  const { name } = spec.expected;
  const next = structuredClone(data);
  const prev = options.previous;

  if (client === "cursor" || client === "gemini") {
    if (!isPlainObject(next.mcpServers)) return false;
    if (prev && prev.target === "mcpServers" && prev.entry !== undefined) {
      next.mcpServers[name] = structuredClone(prev.entry);
      if (client === "gemini" && prev.excludedBefore && isPlainObject(next.mcp)) {
        const list = Array.isArray(next.mcp.excluded) ? [...next.mcp.excluded] : [];
        if (!list.includes(name)) list.push(name);
        next.mcp.excluded = list;
      }
    } else {
      if (!Object.hasOwn(next.mcpServers, name)) return false;
      delete next.mcpServers[name];
    }
  } else if (client === "opencode") {
    if (!isPlainObject(next.mcp)) return false;
    let changed = false;
    if (prev && (prev.target === "mcp.servers" || prev.target === "mcp")) {
      if (isPlainObject(next.mcp.servers)) {
        if (prev.serversEntry !== undefined) next.mcp.servers[name] = structuredClone(prev.serversEntry);
        else delete next.mcp.servers[name];
        changed = true;
      }
      if (prev.rootEntry !== undefined) next.mcp[name] = structuredClone(prev.rootEntry);
      else if (Object.hasOwn(next.mcp, name)) delete next.mcp[name];
      changed = true;
    } else {
      if (isPlainObject(next.mcp.servers) && Object.hasOwn(next.mcp.servers, name)) {
        delete next.mcp.servers[name];
        changed = true;
      }
      if (Object.hasOwn(next.mcp, name) && name !== "servers" && name !== "timeout") {
        delete next.mcp[name];
        changed = true;
      }
    }
    if (!changed) return false;
  }

  await atomicWriteJsonFile(file, next, mode);
  return true;
}

// Inspect only the selected Claude scope. "claude mcp get" starts the server,
// which is inappropriate for a collision check on an unknown registration.
async function claudeEntry(spec, { cwd = process.cwd(), env = process.env, home = homedir() }) {
  const project = await realpath(cwd);
  const file = spec.claudeScope === "project" ? join(project, ".mcp.json")
    : join(env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  let config;
  try { config = JSON.parse(await readFile(file, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
  const scope = spec.claudeScope === "local" ? config.projects?.[project] : config;
  return scope?.mcpServers?.[spec.expected.name];
}

export async function inspectRegistration(spec, run, options = {}) {
  const client = spec.client || spec.bin;
  if (JSON_CLIENTS.has(client)) {
    try {
      const state = await inspectJsonClient(client, spec, options);
      if (state === "same" || state === "absent") return state;
      return state === "unknown" ? "unknown" : "conflict";
    } catch { return "unknown"; }
  }
  const { name, command, args, env, transport, url, bearerEnvVar } = spec.expected;
  const isHttp = transport === "http";
  let entry;
  try {
    if (client === "codex") {
      const lookup = await run(["mcp", "get", name, "--json"]);
      if (lookup.errnoCode === "ENOENT") return "missing_cli";
      if (lookup.code !== 0) {
        const missing = "Error: No MCP server named '" + name + "' found.";
        return lookup.code === 1 && lookup.stderr.trim() === missing ? "absent" : "unknown";
      }
      const data = JSON.parse(lookup.stdout);
      if (data.name !== name || !data.enabled || !data.transport) return "conflict";
      entry = data.transport;
    } else if (client === "claude") {
      entry = await claudeEntry(spec, options);
      if (entry === undefined) return "absent";
    } else {
      return "unknown";
    }
  } catch { return "unknown"; }
  if (isHttp) {
    return classifyHttpEntry(entry, { url, bearerEnvVar, token: options.token, client }) === "same" ? "same" : "conflict";
  }
  return entry?.type === "stdio" && entry.command === command && isDeepStrictEqual(entry.args, args)
    && isDeepStrictEqual(entry.env, env) ? "same" : "conflict";
}

async function readJsonFile(file) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

export async function inspectProjectRegistration(spec, run, options = {}) {
  const client = spec.client || spec.bin;
  if (JSON_CLIENTS.has(client)) {
    try { return await inspectJsonClient(client, spec, options); }
    catch { return "unknown"; }
  }
  const { cwd = process.cwd(), env = process.env, home = homedir() } = options;
  const { name, command, args, env: expectedEnv } = spec.expected;
  let entry, disabled = false;
  try {
    if (client === "codex") {
      const lookup = await run(["mcp", "get", name, "--json"]);
      if (lookup.errnoCode === "ENOENT") return "missing_cli";
      if (lookup.code !== 0) {
        const missing = "Error: No MCP server named '" + name + "' found.";
        return lookup.code === 1 && lookup.stderr.trim() === missing ? "absent" : "unknown";
      }
      const data = JSON.parse(lookup.stdout);
      if (data.name !== name || !data.transport) return "conflict";
      entry = data.transport;
      disabled = data.enabled === false;
    } else if (client === "claude") {
      const project = await realpath(cwd);
      const user = await readJsonFile(join(env.CLAUDE_CONFIG_DIR || home, ".claude.json"));
      const local = user.projects?.[project];
      if (spec.claudeScope === "project") {
        const shared = await readJsonFile(join(project, ".mcp.json"));
        entry = shared.mcpServers?.[name];
        const settings = await readJsonFile(join(project, ".claude", "settings.json"));
        const overrides = await readJsonFile(join(project, ".claude", "settings.local.json"));
        disabled = (overrides.disabledMcpjsonServers ?? settings.disabledMcpjsonServers)?.includes(name) === true;
      } else if (spec.claudeScope === "local") {
        entry = local?.mcpServers?.[name];
        disabled = [user, local].some(scope => scope?.disabledMcpServers?.includes(name));
      } else {
        entry = user.mcpServers?.[name];
        disabled = Boolean(user.disabledMcpServers?.includes(name));
      }
      if (entry === undefined) return "absent";
    } else {
      return "unknown";
    }
  } catch { return "unknown"; }

  const isHttp = spec.expected?.transport === "http";
  const isDisabled = disabled || entry?.enabled === false || entry?.disabled === true;
  if (isHttp) {
    return classifyHttpEntry(entry, { url: spec.expected.url, bearerEnvVar: spec.expected.bearerEnvVar, token: options.token, client }, disabled);
  }
  if (!isDisabled && entry?.type === "stdio" && entry.command === command
      && isDeepStrictEqual(entry.args, args) && isDeepStrictEqual(entry.env, expectedEnv)) {
    return "same";
  }
  const typeOk = entry?.type === "stdio" || (client === "claude" && entry?.type === undefined);
  const hasTeamMcpScript = Array.isArray(entry?.args)
    && entry.args.some(arg => typeof arg === "string" && basename(arg) === "team-mcp.js");
  const sameProject = entry?.env?.LINKER_PROJECT_ID === expectedEnv?.LINKER_PROJECT_ID;
  if (!typeOk || !hasTeamMcpScript || !sameProject) return "conflict";
  return isDisabled ? "disabled" : "drifted";
}

// Doctor reads known client settings only. In particular, never launch a
// registered command (including wrappers or npx) to test an unknown server.
export async function diagnoseRegistration(client, run, {
  cwd = process.cwd(), env = process.env, home = homedir(), root, repo,
} = {}) {
  const name = "linker-bridge";
  const json = async file => {
    try { return JSON.parse(await readFile(file, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return {}; throw error; }
  };
  let entry, disabled = false;
  try {
    if (client === "codex") {
      const result = await run(["mcp", "get", name, "--json"]);
      if (result.code !== 0) {
        return result.code === 1 && result.stderr?.trim() === "Error: No MCP server named 'linker-bridge' found."
          ? "not_configured" : "unknown";
      }
      const data = JSON.parse(result.stdout);
      if (data.name !== name || !data.transport) return "unknown";
      entry = data.transport;
      disabled = data.enabled === false;
    } else {
      const project = await realpath(cwd);
      const user = await json(join(env.CLAUDE_CONFIG_DIR || home, ".claude.json"));
      const local = user.projects?.[project];
      const shared = await json(join(project, ".mcp.json"));
      entry = local?.mcpServers?.[name] ?? shared.mcpServers?.[name] ?? user.mcpServers?.[name];
      disabled = [user, local].some(scope => scope?.disabledMcpServers?.includes(name));
      if (!local?.mcpServers?.[name] && shared.mcpServers?.[name]) {
        const settings = await json(join(project, ".claude", "settings.json"));
        const overrides = await json(join(project, ".claude", "settings.local.json"));
        disabled ||= (overrides.disabledMcpjsonServers ?? settings.disabledMcpjsonServers)?.includes(name) === true;
      }
    }
    if (!entry) return "not_configured";
    // An unrelated user-wide registration is not a failure in this checkout.
    const bound = entry.env?.LINKER_BRIDGE_ROOT;
    if (bound && root && isAbsolute(bound)) {
      const actual = await realpath(bound).catch(() => null);
      if (actual && actual !== root) return "other_project";
      if (!actual) return "moved_project";
    }
    if (disabled || entry.enabled === false || entry.disabled === true) return "disabled";
    if (bound && (!isAbsolute(bound) || (repo && entry.env?.LINKER_BRIDGE_REPOS?.toLowerCase() !== repo))) return "project_mismatch";
    if (entry.env?.LINKER_BRIDGE_BOUND_PROJECT === "1" && !bound) return "project_mismatch";
    if ((entry.type && entry.type !== "stdio") || typeof entry.command !== "string" ||
        !Array.isArray(entry.args) || !entry.args.every(arg => typeof arg === "string")) return "unsupported";
    const command = basename(entry.command).replace(/\.(?:exe|cmd)$/i, "");
    const args = entry.args;
    let script;
    if (command === "node") {
      if (args.length !== 2 || args[1] !== "mcp" || basename(args[0]) !== "linker-bridge.js") return "unsupported";
      script = resolve(cwd, args[0]);
    } else if (command === "npx") {
      const launch = args.filter(arg => !["--yes", "-y"].includes(arg));
      if (launch.length !== 2 || !/^linker-bridge(?:@[^\s]+)?$/.test(launch[0]) || launch[1] !== "mcp") return "unsupported";
    } else if (command !== name || args.length !== 1 || args[0] !== "mcp") return "unsupported";
    const fileExists = async (file, executable = false) => {
      try {
        if (!(await stat(file)).isFile()) return false;
        if (executable) await access(file, constants.X_OK);
        return true;
      } catch { return false; }
    };
    if (script && !await fileExists(script)) return "missing_path";
    const path = entry.env?.PATH ?? env.PATH ?? process.env.PATH ?? "";
    const candidates = isAbsolute(entry.command) || /[\\/]/.test(entry.command)
      ? [resolve(cwd, entry.command)]
      : path.split(delimiter).filter(isAbsolute).flatMap(dir => process.platform === "win32"
        ? [join(dir, entry.command), ...[".exe", ".cmd", ".bat"].map(ext => join(dir, entry.command + ext))]
        : [join(dir, entry.command)]);
    for (const file of candidates) if (await fileExists(file, true)) return "ready";
    return "missing_path";
  } catch { return "unknown"; }
}
