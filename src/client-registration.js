import { access, readFile, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, delimiter, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";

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

export async function inspectRegistration(spec, run, options) {
  const { name, command, args, env } = spec.expected;
  let entry;
  try {
    if (spec.bin === "codex") {
      const lookup = await run(["mcp", "get", name, "--json"]);
      if (lookup.errnoCode === "ENOENT") return "missing_cli";
      if (lookup.code !== 0) {
        const missing = "Error: No MCP server named '" + name + "' found.";
        return lookup.code === 1 && lookup.stderr.trim() === missing ? "absent" : "unknown";
      }
      const data = JSON.parse(lookup.stdout);
      if (data.name !== name || !data.enabled || !data.transport) return "conflict";
      entry = data.transport;
    } else {
      entry = await claudeEntry(spec, options);
      if (entry === undefined) return "absent";
    }
  } catch { return "unknown"; }
  return entry?.type === "stdio" && entry.command === command && isDeepStrictEqual(entry.args, args)
    && isDeepStrictEqual(entry.env, env) ? "same" : "conflict";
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
