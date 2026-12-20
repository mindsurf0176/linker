import { execFile as nodeExecFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { AI_TOOLS, MCP_CLIENT_IDS, findExecutable, resolveToolInstall } from "./ai-tools.js";
import { inspectProjectRegistration } from "./client-registration.js";
import policy from "./connection-policy.cjs";
import { buildClientCommands, probeConnection, validateServerUrl } from "./team-connect.js";
import { readConnectionSecret } from "./team-mcp.js";

const { defaultTokenFile, isSupportedNodeVersion, serverKey } = policy;
const CLIENT_LABELS = Object.fromEntries(AI_TOOLS.filter((tool) => tool.mcpSupported).map((tool) => [tool.id, tool.name]));

function runExec(execFileFn, bin, args, cwd) {
  return new Promise((resolve) => {
    execFileFn(
      bin,
      args,
      { cwd, shell: false, windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024 },
      (error, stdout = "", stderr = "") => {
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          errnoCode: typeof error?.code === "string" ? error.code : null,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      },
    );
  });
}

async function inspectToken({
  tokenFile,
  projectId,
  runtimeFile,
  url,
  env,
  readSecret,
  probe,
}) {
  let secret;
  try {
    secret = await readSecret(tokenFile, { lang: "en" });
  } catch (error) {
    if (error?.code === "ENOENT") return { status: "missing" };
    try {
      const info = await lstat(tokenFile);
      if (info.isSymbolicLink() || !info.isFile()) return { status: "invalid" };
      return { status: "invalid" };
    } catch (statError) {
      return { status: statError?.code === "ENOENT" ? "missing" : "invalid" };
    }
  }
  try {
    const summary = await probe({
      url,
      runtimeFile,
      projectId,
      token: secret,
      env,
      lang: "en",
    });
    return {
      status: "valid",
      connectionId: summary.access.connection_id,
      documentCount: summary.documentCount,
      decisionCount: summary.decisionCount,
    };
  } catch (error) {
    return { status: error?.code === "PROBE_REJECTED" ? "rejected" : "unreachable" };
  }
}

export async function diagnoseProjectMcp({
  projectId,
  runtimeFile,
  url,
  cwd = process.cwd(),
  gitRoot,
  repoId,
  autoDetect = false,
  claudeScope = "local",
  nodePath,
  nodeVersion,
  mcpPath = fileURLToPath(new URL("./team-mcp.js", import.meta.url)),
  clients = [...MCP_CLIENT_IDS],
  home = homedir(),
  env = process.env,
  platform = process.platform,
  execFile = nodeExecFile,
  findBin = findExecutable,
  checkApp,
  probe = probeConnection,
  readSecret = readConnectionSecret,
} = {}) {
  const effectiveNodePath = nodePath ?? process.execPath;
  const nodeReady = nodePath === null || nodePath === ""
    ? false
    : nodeVersion !== undefined
      ? isSupportedNodeVersion(nodeVersion)
      : nodePath === undefined
        ? isSupportedNodeVersion(process.versions.node)
        : true;

  const normalizedUrl = runtimeFile || !url ? undefined : validateServerUrl(url, "en");
  const key = serverKey(runtimeFile ?? normalizedUrl ?? `project-${projectId}`);
  const tokenFile = defaultTokenFile(projectId, { platform, env, home, key });
  const name = `linker-project-${projectId}-${key}`;
  const commands = buildClientCommands({
    client: "all",
    name,
    claudeScope,
    nodePath: effectiveNodePath || process.execPath,
    mcpPath,
    url: normalizedUrl,
    runtimeFile,
    projectId,
    tokenFile,
    gitRoot,
    repoId,
    autoDetect,
    platform,
  });

  const requested = clients.filter((id) => Object.hasOwn(commands, id));
  const [token, clientResults] = await Promise.all([
    inspectToken({
      tokenFile,
      projectId,
      runtimeFile,
      url: normalizedUrl,
      env,
      readSecret,
      probe,
    }),
    Promise.all(requested.map(async (id) => {
      const spec = commands[id];
      const { installed, binPath } = await resolveToolInstall(id, {
        platform,
        env,
        home,
        findBin,
        checkApp,
      });
      if (!installed) {
        return { id, name: CLIENT_LABELS[id] || spec.label, installed: false, status: "missing_cli" };
      }
      let status;
      if (spec.mode === "file") {
        status = await inspectProjectRegistration(spec, null, { cwd, env, home });
      } else {
        const executable = typeof binPath === "string" && execFile === nodeExecFile ? binPath : spec.bin;
        const run = (args) => runExec(execFile, executable, args, cwd);
        status = await inspectProjectRegistration(spec, run, { cwd, env, home });
      }
      return { id, name: CLIENT_LABELS[id] || spec.label, installed: true, status };
    })),
  ]);

  const installedClients = clientResults.filter((c) => c.installed).map((c) => c.id);
  const connectedClients = clientResults.filter((c) => c.installed && c.status === "same").map((c) => c.id);
  const hasConflict = clientResults.some((c) => c.installed && c.status === "conflict");
  const hasDrift = clientResults.some((c) => c.installed && ["drifted", "disabled"].includes(c.status));
  const hasRepairableClient = clientResults.some((c) => c.installed && ["drifted", "disabled", "absent"].includes(c.status));
  const hasUnknown = clientResults.some((c) => c.installed && c.status === "unknown");

  const reasons = [];
  if (!nodeReady) reasons.push("missing_node");
  if (!installedClients.length) reasons.push("no_clients");
  if (token.status !== "valid") reasons.push(`token_${token.status}`);
  for (const c of clientResults) {
    if (c.installed && c.status !== "same") reasons.push(`${c.id}_${c.status}`);
  }

  let overall = "not_connected";
  if (!nodeReady) overall = "missing_node";
  else if (!installedClients.length) overall = "no_clients";
  else if (hasConflict) overall = "conflict";
  else if (token.status === "valid" && connectedClients.length === installedClients.length) overall = "connected";
  else if (
    (connectedClients.length > 0 && (token.status !== "valid" || hasRepairableClient || hasUnknown))
    || hasDrift
    || ["invalid", "rejected"].includes(token.status)
  ) {
    overall = "needs_repair";
  }

  const repairable = nodeReady && installedClients.length > 0 && !hasConflict && !hasUnknown && overall !== "connected";

  return {
    projectId,
    overall,
    nodeReady,
    token,
    clients: clientResults,
    repairable,
    reasons,
    installedClients,
    connectedClients,
  };
}
