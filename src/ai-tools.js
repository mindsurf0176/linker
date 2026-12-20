import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import policy from "./connection-policy.cjs";

export const { MCP_CLIENT_IDS } = policy;

export const AI_TOOLS = Object.freeze([
  { id: "codex", name: "Codex", bins: ["codex"], kind: "cli", mcpSupported: true },
  { id: "claude", name: "Claude Code", bins: ["claude"], kind: "cli", mcpSupported: true },
  {
    id: "orca",
    name: "Orca",
    bins: ["orca"],
    macApp: "/Applications/Orca.app",
    macBin: "/Applications/Orca.app/Contents/Resources/bin/orca",
    kind: "app",
    mcpSupported: false,
  },
  {
    id: "cursor",
    name: "Cursor",
    bins: ["cursor-agent", "cursor"],
    macApp: "/Applications/Cursor.app",
    kind: "cli",
    mcpSupported: true,
  },
  { id: "gemini", name: "Gemini CLI", bins: ["gemini"], kind: "cli", mcpSupported: true },
  { id: "opencode", name: "OpenCode", bins: ["opencode"], kind: "cli", mcpSupported: true },
  { id: "kiro", name: "Kiro CLI", bins: ["kiro-cli"], kind: "cli", mcpSupported: false },
  { id: "copilot", name: "GitHub Copilot CLI", bins: ["copilot"], kind: "cli", mcpSupported: false },
]);

function pathHelpers(platform) {
  return platform === "win32" ? win32 : posix;
}

export function searchDirs({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  const { isAbsolute, join, delimiter } = pathHelpers(platform);
  const common = platform === "win32"
    ? [
        home && join(home, ".local", "bin"),
        env?.APPDATA && join(env.APPDATA, "npm"),
        env?.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs"),
      ]
    : [
        home && join(home, ".local", "bin"),
        home && join(home, ".opencode", "bin"),
        home && join(home, ".bun", "bin"),
        home && join(home, ".npm-global", "bin"),
        home && join(home, ".volta", "bin"),
        home && join(home, ".asdf", "shims"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
        "/bin",
      ];
  const rawPath = env?.PATH ?? env?.Path ?? "";
  const envDirs = typeof rawPath === "string" ? rawPath.split(delimiter) : [];
  return [...new Set([...common, ...envDirs])]
    .filter((dir) => typeof dir === "string" && dir.length > 0 && isAbsolute(dir) && !/[/\\]node_modules(?:[/\\]|$)/i.test(dir));
}

async function defaultCheckExecutable(file, platform) {
  try {
    const resolved = await realpath(file);
    const info = await stat(resolved);
    if (!info.isFile()) return false;
    if (platform !== "win32") await access(resolved, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function defaultCheckApp(appPath) {
  try {
    const resolved = await realpath(appPath);
    return (await stat(resolved)).isDirectory();
  } catch {
    return false;
  }
}

export async function findExecutable(bin, { platform = process.platform, env = process.env, home = homedir(), checkPath } = {}) {
  if (typeof bin !== "string" || !bin || /[/\\]/.test(bin) || bin === "." || bin === "..") return null;
  const { join } = pathHelpers(platform);
  const dirs = searchDirs({ platform, env, home });
  const verify = checkPath ?? ((file) => defaultCheckExecutable(file, platform));
  const candidates = (dir) => platform === "win32"
    ? [join(dir, bin), ...[".exe", ".cmd", ".bat"].map((ext) => join(dir, bin + ext))]
    : [join(dir, bin)];

  for (const dir of dirs) {
    for (const file of candidates(dir)) {
      if (await verify(file)) return file;
    }
  }
  return null;
}

async function resolveToolEntry(tool, {
  platform = process.platform,
  env = process.env,
  home = homedir(),
  checkPath,
  checkApp,
  findBin,
} = {}) {
  const verifyExec = checkPath ?? ((file) => defaultCheckExecutable(file, platform));
  const customFindBin = typeof findBin === "function" && findBin !== findExecutable;
  const verifyApp = checkApp ?? (customFindBin ? (async () => false) : defaultCheckApp);

  const safeCall = (fn, ...a) => Promise.resolve().then(() => fn(...a)).catch(() => null);
  for (const bin of tool.bins) {
    const matched = customFindBin
      ? await safeCall(findBin, bin, { platform, env, home })
      : await findExecutable(bin, { platform, env, home, checkPath }).catch(() => null);
    if (matched) return { installed: true, binPath: typeof matched === "string" ? matched : bin };
  }
  if (platform === "darwin" && tool.macBin) {
    const macMatched = customFindBin
      ? (checkPath ? await safeCall(verifyExec, tool.macBin) : false)
      : await safeCall(verifyExec, tool.macBin);
    if (macMatched) return { installed: true, binPath: tool.macBin };
  }
  if (platform === "darwin" && tool.macApp) {
    if (await safeCall(verifyApp, tool.macApp)) {
      return { installed: true, binPath: null };
    }
  }
  return { installed: false, binPath: null };
}

export async function resolveToolInstall(toolId, options = {}) {
  const tool = AI_TOOLS.find((item) => item.id === toolId);
  if (!tool) return { installed: false, binPath: null };
  return resolveToolEntry(tool, options);
}

export async function discoverAiTools({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  checkPath,
  checkApp,
} = {}) {
  const resolved = await Promise.all(
    AI_TOOLS.map(async (tool) => ({
      tool,
      status: await resolveToolEntry(tool, { platform, env, home, checkPath, checkApp }),
    })),
  );
  return resolved.map(({ tool, status }) => ({
    id: tool.id,
    name: tool.name,
    installed: status.installed,
    kind: tool.kind,
    mcpSupported: tool.mcpSupported,
  }));
}
