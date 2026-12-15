import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { diagnoseRegistration, inspectRegistration } from "../client-registration.js";
import { createGh } from "./gh.js";
import { originRepo } from "./git.js";
import metadata from "./metadata.json" with { type: "json" };
import { checkText } from "./redact.js";
import { createBridge } from "./service.js";
import { diagnostic } from "./tool.js";

const exec = promisify(execFile);
const bin = fileURLToPath(new URL("../../bin/linker-bridge.js", import.meta.url));
const clients = ["codex", "claude"];
const usage = "linker-bridge init [--client codex|claude|both] [--dry-run | --yes]  /  linker-bridge doctor";
const limits = { timeout: 10000, windowsHide: true, maxBuffer: 1024 * 1024 };
const clean = value => {
  try { checkText(value); return !value.includes("\n"); }
  catch { return false; }
};

async function worktree(cwd) {
  try {
    if (!isAbsolute(cwd)) return null;
    const env = Object.fromEntries(["PATH", "HOME", "USERPROFILE", "SystemRoot", "WINDIR", "XDG_CONFIG_HOME"]
      .filter(key => process.env[key]).map(key => [key, process.env[key]]));
    const { stdout } = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "rev-parse", "--show-toplevel"],
      { ...limits, cwd, env });
    const top = stdout.replace(/\r?\n$/, "");
    if (isAbsolute(top) && clean(top)) {
      const root = await realpath(top);
      return clean(root) ? root : null;
    }
  } catch { /* git diagnostics can contain local paths */ }
  return null;
}

// Codex registrations are user-wide. A launch in another checkout must not
// silently use the original repository's posting permission.
export async function checkBoundProject(cwd = process.cwd(), env = process.env) {
  const root = await worktree(cwd);
  // Compare native paths on both sides, including Windows short path aliases.
  const configured = env.LINKER_BRIDGE_ROOT;
  if (!root || !configured || !isAbsolute(configured) ||
      await realpath(configured).catch(() => null) !== root || !env.LINKER_BRIDGE_REPOS ||
      await originRepo(root) !== env.LINKER_BRIDGE_REPOS) {
    throw Object.assign(new Error("REPO_DENIED"), { code: "REPO_DENIED" });
  }
}

// Resolve absolute files. Never interpolate environment or checkout paths into cmd.exe.
async function findClient(client) {
  const windows = process.platform === "win32";
  const script = client === "codex" ? "@openai/codex/bin/codex.js" : "@anthropic-ai/claude-code/cli.js";
  for (const dir of (process.env.PATH || "").split(delimiter)) {
    if (!isAbsolute(dir) || /[\\/]node_modules[\\/]\.bin[\\/]?$/i.test(dir)) continue;
    const path = join(dir, client + (windows ? ".exe" : ""));
    try {
      await access(path, constants.X_OK);
      if ((await stat(path)).isFile()) return [path];
    } catch { /* try another PATH entry */ }
    if (windows) {
      const entry = join(dir, "node_modules", script);
      try {
        if ((await stat(entry)).isFile()) return [process.execPath, entry];
      } catch { /* no npm installation here */ }
    }
  }
  return null;
}

async function run([command, ...prefix], args, cwd) {
  try { return { code: 0, ...await exec(command, [...prefix, ...args], { ...limits, cwd }) }; }
  catch (error) { return { code: error.code, stderr: error.stderr ?? "" }; }
}

function registration(root, repo, lang) {
  // An npx installation lives in an evictable cache. Pin the version for
  // subsequent launches. A local checkout or global install can run directly.
  const cached = /[\\/]_npx[\\/]/.test(bin);
  const launch = cached
    ? { command: process.platform === "win32" ? "npx.cmd" : "npx", args: ["--yes", metadata.name + "@" + metadata.version, "mcp"] }
    : { command: process.execPath, args: [bin, "mcp"] };
  return { ...launch, env: { LINKER_BRIDGE_ROOT: root, LINKER_BRIDGE_REPOS: repo, LINKER_LANG: lang, LINKER_BRIDGE_BOUND_PROJECT: "1" } };
}

async function probe(config, cwd) {
  const client = new Client({ name: "linker-setup", version: metadata.version });
  const timeout = { timeout: 15000 };
  try {
    await client.connect(new StdioClientTransport({ ...config, cwd, stderr: "ignore" }), timeout);
    const { tools } = await client.listTools({}, timeout);
    const version = client.getServerVersion();
    return version?.name === metadata.name && version.version === metadata.version &&
      ["handoff_push", "handoff_pull", "check_scope_overlap"].every(name => tools.some(tool => tool.name === name));
  } finally { await client.close(); }
}

async function confirm(prompt) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try { return /^(?:y|yes|예)$/i.test((await rl.question(prompt)).trim()); }
  catch { return false; }
  finally { rl.close(); }
}

function parse(args) {
  let selected, yes = false, dry = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--client" && !selected && [...clients, "both"].includes(args[i + 1])) selected = args[++i];
    else if (args[i] === "--yes" && !yes && !dry) yes = true;
    else if (args[i] === "--dry-run" && !dry && !yes) dry = true;
    else return null;
  }
  if (yes && !selected) return null;
  return { selected, yes, dry };
}

function describeSetup(report, tr) {
  const state = {
    detected: tr("설치됨", "installed"), missing: tr("찾을 수 없음", "missing"),
    absent: tr("등록 예정", "ready to register"), same: tr("이미 등록됨", "already registered"),
    registered: tr("등록 완료", "registered"), conflict: tr("설정 충돌", "conflict"),
    unverified: tr("등록 확인 필요", "unverified"),
  };
  const lines = ["Linker Bridge " + report.version + " · Node " + report.node];
  if (report.repo) lines.push("GitHub · " + report.repo);
  if (report.plan) {
    lines.push(report.plan.env.LINKER_BRIDGE_ROOT);
    const attribution = report.plan.env.LINKER_BRIDGE_ATTRIBUTION;
    if (attribution) lines.push(tr("댓글 첫 줄", "Public comment byline") + " · " + attribution);
    lines.push([report.plan.command, ...report.plan.args].map(value => JSON.stringify(value)).join(" "));
  }
  for (const id of report.plan?.clients ?? Object.keys(report.clients)) {
    const name = id === "codex" ? tr("Codex (사용자)", "Codex (user)") : tr("Claude Code (로컬)", "Claude Code (local)");
    lines.push(name + " · " + (state[report.clients[id]] ?? tr("설정 확인 필요", "check settings")));
  }
  for (const item of report.issues) lines.push("[" + item.code + "] " + item.message);
  if (report.applied) {
    lines.push(tr("이 작업 폴더에서 클라이언트를 다시 시작하고 브리지 도구 3개를 확인하세요.",
      "Restart the client in this checkout and check for all three bridge tools."));
  } else if (!report.issues.length && report.hint) lines.push(report.hint);
  return lines.join("\n");
}

export async function runSetup(command, args, lang, {
  cwd = process.cwd(), env = process.env, gh = createGh(), locate = findClient, invoke = run, testConnection = probe,
  interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY), ask = confirm, print = console.log,
} = {}) {
  const tr = (ko, en) => lang === "en" ? en : ko;
  const init = command === "init";
  const opts = parse(args);
  if (!opts || (!init && args.length)) { print(usage); return 2; }
  const report = { node: process.versions.node, version: metadata.version, github: false, allowed_repos: [],
    repo: null, repository_access: false, clients: {}, mcp: false, issues: [] };
  const issue = (code, ko, en) => report.issues.push({ code, message: tr(ko, en) });
  const human = init && interactive && !opts.yes && !opts.dry;
  const finish = code => { print(human ? describeSetup(report, tr) : JSON.stringify(report)); return code; };
  const explicitRoot = env.LINKER_BRIDGE_ROOT;
  const root = await worktree(init ? cwd : explicitRoot || cwd);
  if (env.LINKER_BRIDGE_BOUND_PROJECT === "1") {
    try { await checkBoundProject(cwd, env); }
    catch {
      issue("PROJECT_BINDING", "등록한 Git 작업 폴더에서 시작하고 origin과 LINKER_BRIDGE_REPOS를 확인하세요.",
        "Launch from the registered checkout and check origin and LINKER_BRIDGE_REPOS.");
    }
  }
  let bridge;
  try {
    bridge = createBridge({ gh, lang, root: explicitRoot || cwd, repos: env.LINKER_BRIDGE_REPOS ?? "", attribution: env.LINKER_BRIDGE_ATTRIBUTION ?? "" });
    const status = await bridge.doctor();
    report.github = status.github;
    if (!status.allowed_repos.every(clean)) throw Object.assign(new Error(), { code: "INVALID_ALLOWLIST" });
    report.allowed_repos = status.allowed_repos;
  } catch (error) {
    if (error.code === "GH_UNAVAILABLE") {
      issue("GH_UNAVAILABLE", "GitHub CLI를 설치하고 PATH에서 gh --version을 확인하세요.",
        "Install GitHub CLI and check gh --version on PATH.");
    } else report.issues.push(diagnostic(error, lang));
  } finally { await bridge?.close(); }
  const repo = root && await originRepo(root);
  const rootMatches = !explicitRoot || (root && await realpath(explicitRoot).catch(() => null) === root);
  if (repo && clean(repo)) report.repo = repo;
  if (!report.repo || !rootMatches) {
    issue("PROJECT", "Git 작업 폴더와 GitHub origin을 확인하세요. LINKER_BRIDGE_ROOT는 최상위 절대 경로여야 합니다.",
      "Check the Git checkout and its GitHub origin. LINKER_BRIDGE_ROOT must be the absolute worktree root.");
  } else if (report.allowed_repos.length && !report.allowed_repos.includes(repo)) {
    report.issues.push(diagnostic({ code: "REPO_DENIED" }, lang));
  } else if (report.github && !report.issues.length) {
    try { await gh.repository(repo); report.repository_access = true; }
    catch (error) { report.issues.push(diagnostic(error, lang)); }
  }
  const executables = {};
  for (const client of clients) {
    executables[client] = await locate(client);
    report.clients[client] = executables[client] ? "detected" : "missing";
  }
  const config = init && report.repository_access ? registration(root, repo, lang) : null;
  const local = { command: process.execPath, args: [bin, "mcp"], env: { LINKER_LANG: lang } };
  if (report.allowed_repos.length) local.env.LINKER_BRIDGE_REPOS = report.allowed_repos.join(",");
  if (root) local.env.LINKER_BRIDGE_ROOT = root;
  // Only forward the explicit public byline after createBridge has validated it.
  if (bridge && env.LINKER_BRIDGE_ATTRIBUTION) {
    (config ?? local).env.LINKER_BRIDGE_ATTRIBUTION = env.LINKER_BRIDGE_ATTRIBUTION;
  }
  if (!report.issues.some(item => item.code === "PROJECT_BINDING")) {
    report.mcp = await testConnection(config ?? local, root ?? cwd).catch(() => false);
    if (!report.mcp) issue("MCP", "브리지 설치와 Node.js 버전을 확인하세요.", "Check the bridge installation and Node.js version.");
  }
  if (!init) {
    report.registrations = {};
    for (const client of clients) {
      const status = executables[client] ? await diagnoseRegistration(client,
        args => invoke(executables[client], args, root ?? cwd), { cwd: root ?? cwd, env, root, repo: report.repo }) : "missing_cli";
      const hints = {
        missing_cli: tr("선택 사항입니다. 사용하려면 클라이언트 CLI를 설치하세요.", "Optional client. Install its CLI if needed."),
        not_configured: tr("이 프로젝트에서 init --client " + client + "를 실행하세요.", "Run init --client " + client + " in this project."),
        ready: tr("등록 경로와 프로젝트 설정을 확인했습니다. 클라이언트에서 도구 연결을 확인하세요.", "Registration paths and project settings checked. Verify tool connectivity in the client."),
        other_project: tr("다른 프로젝트의 등록입니다. 해당 작업 폴더에서 doctor를 실행하세요.", "Registered for another project. Run doctor in that checkout."),
        disabled: tr("클라이언트 MCP 설정에서 linker-bridge를 활성화하고 다시 시작하세요.", "Enable linker-bridge in the client's MCP settings and restart the client."),
        moved_project: tr("등록된 작업 폴더가 없습니다. MCP 등록의 LINKER_BRIDGE_ROOT를 현재 프로젝트 경로로 수정하세요.", "Registered checkout is missing. Update LINKER_BRIDGE_ROOT in the MCP registration to the current project path."),
        project_mismatch: tr("MCP 등록의 LINKER_BRIDGE_ROOT와 LINKER_BRIDGE_REPOS를 현재 프로젝트에 맞게 수정하세요.", "Update LINKER_BRIDGE_ROOT and LINKER_BRIDGE_REPOS in the MCP registration for this project."),
        missing_path: tr("등록된 실행 파일이나 스크립트가 없습니다. 클라이언트의 linker-bridge 명령 경로를 수정하거나 브리지를 다시 설치하세요.", "Registered executable or script is missing. Fix the client's linker-bridge command path or reinstall the bridge."),
        unsupported: tr("등록된 전송 방식과 명령을 직접 확인하세요. doctor는 등록 명령을 실행하지 않습니다.", "Review the registered transport and command manually. Doctor does not execute registered commands."),
        unknown: tr("클라이언트 MCP 설정 파일의 형식과 읽기 권한을 확인하세요.", "Check the client MCP configuration format and read permissions."),
      };
      report.registrations[client] = { status, hint: hints[status] };
      if (!["ready", "not_configured", "missing_cli", "other_project"].includes(status)) {
        report.issues.push({ code: "CLIENT_REGISTRATION", client, status, message: hints[status] });
      }
    }
    if (!report.allowed_repos.length && !env.LINKER_BRIDGE_REPOS) report.hint = tr("기본 설정은 조회와 미리보기만 허용합니다. 게시 설정은 init을 실행하세요.",
      "Reads and previews only. Run init to configure posting.");
    const projectRequired = explicitRoot || report.allowed_repos.length;
    return finish(report.issues.some(item => item.code !== "PROJECT" || projectRequired) ? 1 : 0);
  }
  if (!config || report.issues.length) return finish(1);

  const requested = clients.filter(c => opts.selected === "both" || opts.selected === c || (!opts.selected && executables[c]));
  if (!requested.length || requested.some(c => !executables[c])) {
    issue("CLIENT", "선택한 Codex 또는 Claude Code CLI를 PATH에 설치하세요.", "Install the selected Codex or Claude Code CLI on PATH.");
    return finish(1);
  }
  const name = metadata.name;
  report.plan = { name, clients: requested, ...config };
  report.hint = tr("Codex 사용자 설정과 Claude Code 로컬 설정 중 선택한 곳에 등록합니다. 이 저장소에서 댓글 게시가 가능해집니다. 클라이언트를 이 작업 폴더에서 시작하세요.",
    "Registers the selected clients (Codex user scope, Claude Code local scope) and enables posting to this repo. Launch clients from this checkout.");
  const inspect = client => inspectRegistration({ bin: client, claudeScope: "local", expected: { name, ...config } },
    args => invoke(executables[client], args, root), { cwd: root, env });
  for (const client of requested) {
    const state = report.clients[client] = await inspect(client);
    if (!["absent", "same"].includes(state)) {
      issue("CONFIG_CONFLICT", "기존 설정을 확인하세요. 덮어쓰지 않습니다.", "Check existing settings. No entries will be overwritten.");
      return finish(1);
    }
  }
  report.applied = false;
  const pending = requested.filter(client => report.clients[client] === "absent");
  if (!pending.length) { report.applied = true; return finish(0); }
  if (opts.dry || (!interactive && !opts.yes)) return finish(0);
  if (!opts.yes) {
    print(describeSetup(report, tr));
    if (!await ask(tr("위 설정을 등록할까요? [y/N] ", "Register these settings? [y/N] "))) {
      print(tr("등록을 취소했습니다. 설정은 그대로입니다.", "Registration cancelled. Settings unchanged."));
      return 0;
    }
  }
  for (const client of pending) {
    const add = client === "codex" ? ["mcp", "add", name,
      ...Object.entries(config.env).flatMap(([key, value]) => ["--env", key + "=" + value]), "--", config.command, ...config.args]
      : ["mcp", "add-json", "--scope", "local", name, JSON.stringify({ type: "stdio", ...config })];
    // Recheck after user interaction. Never remove preexisting or uncertain entries.
    if (await inspect(client) !== "absent" || (await invoke(executables[client], add, root)).code !== 0 ||
        await inspect(client) !== "same") {
      report.clients[client] = "unverified";
      issue("REGISTER", "선택한 클라이언트의 설정을 확인한 뒤 init을 다시 실행하세요.", "Check the selected client settings, then rerun init.");
      return finish(1);
    }
    report.clients[client] = "registered";
  }
  report.applied = true;
  return finish(0);
}
