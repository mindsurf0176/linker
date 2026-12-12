import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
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
