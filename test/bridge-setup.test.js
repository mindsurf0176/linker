import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  async function execute(args = [], cmd = "init") {
    let output;
    const code = await runSetup(cmd, args, "en", { ...io, print: text => { output = text; } });
    return { code, report: code === 2 ? output : JSON.parse(output) };
  }
  return { io, execute, root, git, registrations };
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
  assert.equal((await execute()).code, 1);
  io.gh.repository = async () => { throw { code: "GH_PERMISSION" }; };
  const result = await execute([], "doctor");
  assert.equal(result.code, 1);
  assert.equal(result.report.repository_access, false);
  assert.equal(result.report.issues[0].code, "GH_PERMISSION");
  assert.deepEqual(registrations, []);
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
