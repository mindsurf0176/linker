import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkBoundProject, runSetup } from "../src/bridge/setup.js";

const repo = "example/shop";
function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(process.env.LINKER_TEST_TMPDIR || tmpdir(), "setup-")));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const root = join(home, "test repo");
  const cwd = join(root, "sub");
  mkdirSync(cwd, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:Example/Shop.git");
  const registrations = [];
  let codex;
  const io = {
    cwd, env: { CLAUDE_CONFIG_DIR: home }, interactive: false, locate: async c => [c],
    gh: { async login() { return "example"; }, async repository(name) { assert.equal(name, repo); } },
    async testConnection() { return true; },
    async invoke([client], args, dir) {
      assert.equal(dir, root);
      if (client === "codex" && args[1] === "get") {
        return codex ? { code: 0, stdout: JSON.stringify(codex) }
          : { code: 1, stderr: "Error: No MCP server named 'linker-bridge' found." };
      }
      registrations.push(client);
      if (client === "codex") {
        const env = {}, stop = args.indexOf("--");
        for (let i = 3; i < stop; i += 2) {
          assert.equal(args[i], "--env");
          const [key, value] = args[i + 1].split("=");
          env[key] = value;
        }
        codex = { name: args[2], enabled: true, transport: {
          type: "stdio", command: args[stop + 1], args: args.slice(stop + 2), env,
        } };
      } else {
        assert.deepEqual(args.slice(0, 5), ["mcp", "add-json", "--scope", "local", "linker-bridge"]);
        const mcpServers = { "linker-bridge": JSON.parse(args[5]) };
        writeFileSync(join(home, ".claude.json"), JSON.stringify({ projects: { [root]: { mcpServers } } }));
      }
      return { code: 0 };
    },
  };
  async function execute(args = [], cmd = "init", lang = "en") {
    let output;
    const code = await runSetup(cmd, args, lang, { ...io, print: text => { output = text; } });
    return { code, report: code === 2 ? output : JSON.parse(output) };
  }
  return { io, execute, root, home, git, registrations, setCodex: value => { codex = value; } };
}

test("init discovers a subdirectory's project, connects via stdio and requires explicit consent", async t => {
  const { io, root, git, execute, registrations } = fixture(t);
  delete io.testConnection;
  const { code, report } = await execute();
  assert.equal(code, 0, JSON.stringify(report.issues));
  assert.equal(report.applied, false);
  assert.equal(report.mcp, true);
  assert.equal(report.plan.env.LINKER_BRIDGE_ROOT, root);
  assert.equal(report.plan.env.LINKER_BRIDGE_REPOS, repo);
  assert.equal(report.plan.env.LINKER_BRIDGE_BOUND_PROJECT, "1");
  io.interactive = true;
  io.testConnection = async () => true;
  io.ask = async () => false;
  const output = [];
  assert.equal(await runSetup("init", [], "ko", { ...io, print: text => output.push(text) }), 0);
  assert.match(output[0], /Codex \(사용자\)/);
  assert.match(output[0], /Claude Code \(로컬\)/);
  assert.ok(output[0].includes(root) && output[0].includes(repo));
  assert.match(output[1], /등록을 취소/);
  io.ask = async () => assert.fail();
  assert.equal((await execute(["--dry-run"])).report.applied, false);
  for (const args of [["--yes"], ["--client", "other"], ["--dry-run", "--yes", "--client", "both"]]) {
    assert.equal((await execute(args)).code, 2);
  }
  assert.deepEqual(registrations, []);
  await checkBoundProject(io.cwd, report.plan.env);
  await checkBoundProject(io.cwd, { ...report.plan.env, LINKER_BRIDGE_ROOT: root + "/." });
  await assert.rejects(checkBoundProject(io.cwd, { ...report.plan.env, LINKER_BRIDGE_ROOT: "." }), { code: "REPO_DENIED" });
  await assert.rejects(checkBoundProject(io.cwd, { ...report.plan.env, LINKER_BRIDGE_ROOT: io.cwd }), { code: "REPO_DENIED" });
  git("remote", "set-url", "origin", "https://github.com/example/Other");
  await assert.rejects(checkBoundProject(io.cwd, report.plan.env), { code: "REPO_DENIED" });
});

test("init previews and persists only the validated public attribution for both clients", async t => {
  const { io, execute, registrations } = fixture(t);
  const args = ["--client", "both", "--yes"];
  const attribution = "[AI:Codex for 예시]";
  io.env.LINKER_BRIDGE_ATTRIBUTION = "[AI:ghp_example for Test]";
  io.env.GH_TOKEN = "never-forward";
  const invalid = await execute(args);
  assert.equal(invalid.code, 1);
  assert.doesNotMatch(JSON.stringify(invalid), /ghp_example|never-forward/);
  assert.deepEqual(registrations, []);
  io.env.LINKER_BRIDGE_ATTRIBUTION = attribution;
  const observed = [];
  io.testConnection = async config => { observed.push(config.env); return true; };
  const output = [];
  await runSetup("init", [], "ko", { ...io, interactive: true, ask: async () => false, print: s => output.push(s) });
  assert.ok(output[0].includes(attribution));
  assert.deepEqual(registrations, []);
  const { code, report } = await execute(args);
  assert.equal(code, 0);
  assert.equal(report.plan.env.LINKER_BRIDGE_ATTRIBUTION, attribution);
  assert.doesNotMatch(JSON.stringify(report), /never-forward/);
  assert.equal((await execute([], "doctor")).code, 0);
  assert.equal(observed.length, 3);
  assert.ok(observed.every(env => env.LINKER_BRIDGE_ATTRIBUTION === attribution && !env.GH_TOKEN));
  assert.equal((await execute(args)).code, 0);
  delete io.env.LINKER_BRIDGE_ATTRIBUTION;
  assert.equal((await execute(args)).code, 1);
  assert.deepEqual(registrations, ["codex", "claude"]);
});

test("init rereads client settings, reuses matching registrations and refuses unknown or conflicting config", async t => {
  const { io, execute, registrations } = fixture(t);
  const args = ["--client", "both", "--yes"];
  const first = await execute(args);
  assert.equal(first.report.applied, true, JSON.stringify(first.report.issues));
  assert.deepEqual((await execute(args)).report.clients, { codex: "same", claude: "same" });
  io.invoke = async () => ({ code: 0, stdout: JSON.stringify({ name: "linker-bridge", enabled: true, transport: { command: "other" } }) });
  assert.equal((await execute(args)).report.clients.codex, "conflict");
  io.invoke = async () => ({ code: 1, stderr: "private-diagnostic" });
  const result = await execute(args);
  assert.equal(result.code, 1);
  assert.equal(result.report.clients.codex, "unknown");
  assert.ok(!JSON.stringify(result).includes("private-diagnostic"));
  assert.deepEqual(registrations, ["codex", "claude"]);
});

test("init stops on invalid GitHub origin, allowlist, account or connection without echoing secrets", async t => {
  const { io, git, execute, registrations } = fixture(t);
  const args = ["--yes", "--client", "codex"];
  io.env.LINKER_BRIDGE_REPOS = "example/other";
  assert.equal((await execute(args)).report.issues[0].code, "REPO_DENIED");
  delete io.env.LINKER_BRIDGE_REPOS;
  io.testConnection = async () => false;
  assert.equal((await execute(args)).code, 1);
  io.testConnection = async () => true;
  git("remote", "set-url", "origin", "https://secret@github.com/example/shop");
  const result = await execute(args);
  assert.equal(result.code, 1);
  assert.ok(!JSON.stringify(result).includes("secret"));
  io.gh.login = async () => { throw Object.assign(new Error("private-diagnostic"), { code: "GH_AUTH" }); };
  const doctor = await execute([], "doctor");
  assert.equal(doctor.code, 1);
  assert.equal(doctor.report.github, false);
  assert.match(doctor.report.issues[0].message, /gh auth login/);
  assert.ok(!JSON.stringify(doctor).includes("private-diagnostic"));
  assert.deepEqual(registrations, []);
});

test("doctor distinguishes GitHub login, repository access, and missing optional clients", async t => {
  const { io, execute, registrations } = fixture(t);
  io.locate = async () => null;
  io.env.LINKER_BRIDGE_REPOS = "Example/Shop";
  const { code, report } = await execute([], "doctor");
  assert.equal(code, 0);
  assert.equal(report.github, true);
  assert.deepEqual(report.allowed_repos, [repo]);
  assert.equal(report.repository_access, true);
  assert.deepEqual(report.clients, { codex: "missing", claude: "missing" });
  assert.equal(report.registrations.codex.status, "missing_cli");
  assert.equal(report.registrations.claude.status, "missing_cli");
  assert.equal((await execute()).code, 1);
  io.gh.repository = async () => { throw { code: "GH_PERMISSION" }; };
  const result = await execute([], "doctor");
  assert.equal(result.code, 1);
  assert.equal(result.report.repository_access, false);
  assert.equal(result.report.issues[0].code, "GH_PERMISSION");
  assert.deepEqual(registrations, []);
});

test("doctor reports absent and installed registrations separately from CLI and its own MCP probe", async t => {
  const { io, execute, registrations } = fixture(t);
  const absent = await execute([], "doctor");
  assert.equal(absent.code, 0);
  assert.equal(absent.report.registrations.codex.status, "not_configured");
  assert.equal(absent.report.registrations.claude.status, "not_configured");
  assert.match(absent.report.registrations.codex.hint, /init --client codex/);
  await execute(["--client", "both", "--yes"]);
  const installed = await execute([], "doctor");
  assert.equal(installed.code, 0);
  assert.equal(installed.report.registrations.codex.status, "ready");
  assert.equal(installed.report.registrations.claude.status, "ready");
  io.testConnection = async () => false;
  const failed = await execute([], "doctor");
  assert.equal(failed.report.mcp, false);
  assert.equal(failed.report.registrations.codex.status, "ready");
  assert.deepEqual(failed.report.issues.map(issue => issue.code), ["MCP"]);
  assert.deepEqual(registrations, ["codex", "claude"]);
});

test("doctor diagnoses disabled, moved, broken and unknown Codex entries without running or echoing them", async t => {
  const { io, execute, setCodex, root, home } = fixture(t);
  const plan = (await execute()).report.plan;
  const entry = { type: "stdio", command: plan.command, args: plan.args, env: plan.env };
  const register = (transport = entry, enabled = true) => setCodex({ name: "linker-bridge", enabled, transport });
  register(entry, false);
  let result = await execute([], "doctor");
  assert.equal(result.code, 1);
  assert.equal(result.report.clients.codex, "detected");
  assert.equal(result.report.mcp, true);
  assert.equal(result.report.registrations.codex.status, "disabled");
  assert.match(result.report.registrations.codex.hint, /Enable linker-bridge/);
  register({ ...entry, args: [join(root, "missing", "linker-bridge.js"), "mcp"] });
  assert.equal((await execute([], "doctor")).report.registrations.codex.status, "missing_path");
  register({ ...entry, command: join(root, "missing", process.platform === "win32" ? "node.exe" : "node") });
  assert.equal((await execute([], "doctor")).report.registrations.codex.status, "missing_path");
  register({ ...entry, command: join(root, "missing-node") });
  assert.equal((await execute([], "doctor")).report.registrations.codex.status, "unsupported");
  register({ ...entry, env: { ...entry.env, LINKER_BRIDGE_ROOT: join(home, "moved") } });
  assert.equal((await execute([], "doctor")).report.registrations.codex.status, "moved_project");
  register({ ...entry, env: { ...entry.env, LINKER_BRIDGE_REPOS: "example/other" } });
  assert.equal((await execute([], "doctor")).report.registrations.codex.status, "project_mismatch");
  const other = join(home, "other project");
  mkdirSync(other);
  register({ ...entry, env: { ...entry.env, LINKER_BRIDGE_ROOT: other } });
  result = await execute([], "doctor");
  assert.equal(result.code, 0);
  assert.equal(result.report.registrations.codex.status, "other_project");
  register({ ...entry, command: "secret-wrapper", env: { ...entry.env, TOKEN: "config-secret" } });
  const calls = [];
  const invoke = io.invoke;
  io.invoke = async (executable, args, cwd) => { calls.push([executable, args]); return invoke(executable, args, cwd); };
  result = await execute([], "doctor", "ko");
  assert.equal(result.report.registrations.codex.status, "unsupported");
  assert.match(result.report.registrations.codex.hint, /직접 확인/);
  assert.doesNotMatch(JSON.stringify(result), /secret-wrapper|config-secret/);
  assert.deepEqual(calls, [[["codex"], ["mcp", "get", "linker-bridge", "--json"]]]);
  io.invoke = async () => ({ code: 1, stderr: "private-config-secret" });
  result = await execute([], "doctor");
  assert.equal(result.report.registrations.codex.status, "unknown");
  assert.doesNotMatch(JSON.stringify(result), /private-config-secret/);
});

test("doctor accepts compatible npx, global and alternate development paths without executing registrations", async t => {
  const { io, execute, setCodex, root, home } = fixture(t);
  const tools = join(home, "tools");
  mkdirSync(tools);
  const launcher = join(tools, process.platform === "win32" ? "npx.cmd" : "npx");
  writeFileSync(launcher, "must never run");
  chmodSync(launcher, 0o755);
  const direct = join(tools, process.platform === "win32" ? "linker-bridge.cmd" : "linker-bridge");
  writeFileSync(direct, "must never run");
  chmodSync(direct, 0o755);
  const script = join(home, "dev", "bin", "linker-bridge.js");
  mkdirSync(join(home, "dev", "bin"), { recursive: true });
  writeFileSync(script, "must never run");
  io.env.PATH = tools;
  io.testConnection = async config => {
    assert.notEqual(config.command, launcher);
    assert.notEqual(config.command, direct);
    assert.notEqual(config.args[0], script);
    return true;
  };
  for (const launch of [
    { command: launcher, args: ["--yes", "linker-bridge@0.5.0-beta.1", "mcp"] },
    { command: "npx", args: ["-y", "linker-bridge", "mcp"] },
    { command: direct, args: ["mcp"] },
    { command: process.execPath, args: [script, "mcp"] },
  ]) {
    setCodex({ name: "linker-bridge", enabled: true, transport: { type: "stdio", ...launch, env: { LINKER_BRIDGE_ROOT: root, LINKER_BRIDGE_REPOS: repo, EXTRA: "private-secret" } } });
    const result = await execute([], "doctor");
    assert.equal(result.code, 0, JSON.stringify(result.report));
    assert.equal(result.report.registrations.codex.status, "ready");
    assert.doesNotMatch(JSON.stringify(result), /private-secret/);
  }
});

test("doctor reads effective Claude scopes and disabled project settings without invoking Claude", async t => {
  const { io, execute, root, home } = fixture(t);
  const plan = (await execute()).report.plan;
  const entry = { type: "stdio", command: plan.command, args: plan.args, env: plan.env };
  const name = "linker-bridge";
  const save = value => writeFileSync(join(home, ".claude.json"), JSON.stringify(value));
  const status = async () => (await execute([], "doctor")).report.registrations.claude.status;
  io.invoke = async ([client]) => {
    assert.equal(client, "codex");
    return { code: 1, stderr: "Error: No MCP server named 'linker-bridge' found." };
  };
  save({ mcpServers: { [name]: entry }, projects: { [join(home, "unrelated")]: { mcpServers: { [name]: { command: "unrelated" } } } } });
  assert.equal(await status(), "ready");
  writeFileSync(join(root, ".mcp.json"), JSON.stringify({ mcpServers: { [name]: { ...entry, args: [join(home, "missing", "linker-bridge.js"), "mcp"] } } }));
  assert.equal(await status(), "missing_path");
  save({ projects: { [root]: { mcpServers: { [name]: entry }, disabledMcpServers: [name] } } });
  assert.equal(await status(), "disabled");
  save({ projects: { [root]: { mcpServers: { [name]: entry } } } });
  assert.equal(await status(), "ready");
  save({});
  mkdirSync(join(root, ".claude"));
  writeFileSync(join(root, ".claude", "settings.local.json"), JSON.stringify({ disabledMcpjsonServers: [name] }));
  assert.equal(await status(), "disabled");
  writeFileSync(join(home, ".claude.json"), "private-invalid-json");
  const result = await execute([], "doctor");
  assert.equal(result.code, 1);
  assert.equal(result.report.registrations.claude.status, "unknown");
  assert.doesNotMatch(JSON.stringify(result), /private-invalid-json/);
});

test("doctor refuses an unrelated bound checkout and reports missing gh separately", async t => {
  const { io, root, execute } = fixture(t);
  io.env.LINKER_BRIDGE_ROOT = root;
  io.env.LINKER_BRIDGE_REPOS = repo;
  io.env.LINKER_BRIDGE_BOUND_PROJECT = "1";
  assert.equal((await execute([], "doctor")).code, 0);
  io.cwd = io.env.CLAUDE_CONFIG_DIR;
  io.gh.login = async () => { throw { code: "GH_UNAVAILABLE" }; };
  const { report, code } = await execute([], "doctor");
  assert.equal(code, 1);
  assert.equal(report.github, false);
  assert.equal(report.mcp, false);
  assert.deepEqual(report.issues.map(item => item.code), ["PROJECT_BINDING", "GH_UNAVAILABLE"]);
  assert.match(report.issues[1].message, /gh --version/);
});
