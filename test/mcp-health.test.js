import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as nodeFs from "node:fs";
import * as nodeOs from "node:os";
import * as nodePath from "node:path";
import * as nodeStream from "node:stream";
import {
  cursorConfigPath,
  geminiConfigPath,
  inspectProjectRegistration,
  opencodeConfigDir,
  parseJsonc,
  removeClientConfig,
  resolveOpencodeConfigPath,
  writeClientConfig,
} from "../src/client-registration.js";
import { diagnoseProjectMcp } from "../src/mcp-health.js";
import { openStore } from "../src/store.js";
import { hashPassword } from "../src/team-auth.js";
import { buildClientCommands, registerClient, runConnectCli } from "../src/team-connect.js";
import { startWeb } from "../src/web.js";

function bufferStream() {
  const chunks = [];
  return {
    write(chunk) { chunks.push(String(chunk)); },
    text() { return chunks.join(""); },
  };
}

function stdinWith(text) {
  return {
    isTTY: false,
    async *[Symbol.asyncIterator]() { yield Buffer.from(text, "utf8"); },
    on(event, fn) {
      if (event === "data") queueMicrotask(() => { fn(Buffer.from(text, "utf8")); });
      if (event === "end") queueMicrotask(() => { queueMicrotask(fn); });
    },
    off() {},
    resume() {},
  };
}

test("inspectProjectRegistration classifies Codex and Claude states without matching unrelated entries", async (t) => {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "linker-mcp-reg-")));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const projectDir = join(sandbox, "repo");
  mkdirSync(join(projectDir, ".claude"), { recursive: true });
  const mcpPath = fileURLToPath(new URL("../src/team-mcp.js", import.meta.url));
  const { codex, claude } = buildClientCommands({
    client: "both",
    name: "linker-project-1-abc",
    claudeScope: "local",
    nodePath: "/opt/homebrew/bin/node",
    mcpPath,
    runtimeFile: join(sandbox, "runtime.json"),
    projectId: 1,
    tokenFile: join(sandbox, "project-1.token"),
  });

  // Codex variants
  assert.equal(await inspectProjectRegistration(codex, async () => ({ errnoCode: "ENOENT", code: 1, stdout: "", stderr: "" })), "missing_cli");
  assert.equal(await inspectProjectRegistration(codex, async () => ({ code: 1, stdout: "", stderr: "Error: No MCP server named 'linker-project-1-abc' found.\n" })), "absent");
  assert.equal(await inspectProjectRegistration(codex, async () => ({
    code: 0, stderr: "", stdout: JSON.stringify({ name: codex.expected.name, enabled: true, transport: { type: "stdio", ...codex.expected } }),
  })), "same");
  assert.equal(await inspectProjectRegistration(codex, async () => ({
    code: 0, stderr: "", stdout: JSON.stringify({ name: codex.expected.name, enabled: false, transport: { type: "stdio", ...codex.expected } }),
  })), "disabled");
  assert.equal(await inspectProjectRegistration(codex, async () => ({
    code: 0, stderr: "", stdout: JSON.stringify({
      name: codex.expected.name,
      enabled: true,
      transport: { type: "stdio", command: "/old/node", args: [mcpPath], env: { ...codex.expected.env } },
    }),
  })), "drifted");
  assert.equal(await inspectProjectRegistration(codex, async () => ({
    code: 0, stderr: "", stdout: JSON.stringify({
      name: codex.expected.name,
      enabled: true,
      transport: { type: "stdio", command: "node", args: ["/other/server.js"], env: { LINKER_PROJECT_ID: "1" } },
    }),
  })), "conflict");

  // Claude variants
  const claudeOpts = { cwd: projectDir, home: sandbox, env: {} };
  const claudeJson = join(sandbox, ".claude.json");
  assert.equal(await inspectProjectRegistration(claude, async () => {}, claudeOpts), "absent");

  writeFileSync(claudeJson, JSON.stringify({
    projects: { [projectDir]: { mcpServers: { [claude.expected.name]: { type: "stdio", ...claude.expected } } } },
  }));
  assert.equal(await inspectProjectRegistration(claude, async () => {}, claudeOpts), "same");

  writeFileSync(claudeJson, JSON.stringify({
    projects: { [projectDir]: { disabledMcpServers: [claude.expected.name], mcpServers: { [claude.expected.name]: { type: "stdio", ...claude.expected } } } },
  }));
  assert.equal(await inspectProjectRegistration(claude, async () => {}, claudeOpts), "disabled");

  writeFileSync(claudeJson, JSON.stringify({
    projects: { [projectDir]: { mcpServers: { [claude.expected.name]: { type: "stdio", command: "/old/node", args: [mcpPath], env: { ...claude.expected.env } } } } },
  }));
  assert.equal(await inspectProjectRegistration(claude, async () => {}, claudeOpts), "drifted");

  writeFileSync(claudeJson, JSON.stringify({
    projects: { [projectDir]: { mcpServers: { [claude.expected.name]: { type: "stdio", command: "custom", args: ["other.js"] } } } },
  }));
  assert.equal(await inspectProjectRegistration(claude, async () => {}, claudeOpts), "conflict");
});

test("registerClient with repair=true repairs drifted/disabled Linker entries and refuses unrelated conflicts", async () => {
  const mcpPath = fileURLToPath(new URL("../src/team-mcp.js", import.meta.url));
  const { codex } = buildClientCommands({
    client: "codex",
    name: "linker-project-1-abc",
    nodePath: "/opt/homebrew/bin/node",
    mcpPath,
    url: "https://team.example.test",
    projectId: 1,
    tokenFile: "/tmp/t.token",
  });

  // Drifted -> remove + add -> repaired
  const ops = [];
  const driftedResult = await registerClient(codex, {
    repair: true,
    execFile(_bin, args, _opts, cb) {
      ops.push(args[1]);
      if (args[1] === "get") {
        cb(null, JSON.stringify({
          name: codex.expected.name,
          enabled: true,
          transport: { type: "stdio", command: "/old/node", args: [mcpPath], env: codex.expected.env },
        }));
      } else cb(null, "");
    },
  });
  assert.equal(driftedResult.status, "repaired");
  assert.deepEqual(ops, ["get", "remove", "add"]);

  // Unrelated conflict -> refuses without remove
  const conflictOps = [];
  await assert.rejects(registerClient(codex, {
    repair: true,
    execFile(_bin, args, _opts, cb) {
      conflictOps.push(args[1]);
      cb(null, JSON.stringify({
        name: codex.expected.name,
        enabled: true,
        transport: { type: "stdio", command: "other-tool", args: ["x"] },
      }));
    },
  }), { code: "CONFIG_CONFLICT" });
  assert.deepEqual(conflictOps, ["get"]);
});

test("diagnoseProjectMcp reports missing_node, no_clients, conflict, needs_repair, not_connected, and connected", async (t) => {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "linker-mcp-health-")));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const mcpPath = fileURLToPath(new URL("../src/team-mcp.js", import.meta.url));
  const common = {
    projectId: 1,
    url: "https://team.example.test",
    cwd: sandbox,
    nodePath: "/opt/homebrew/bin/node",
    nodeVersion: "24.22.3",
    mcpPath,
    home: sandbox,
    env: {},
    readSecret: async () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); },
    probe: async () => ({ project: { id: 1, name: "P" }, access: { account_id: 1, connection_id: 2 }, documentCount: 3, decisionCount: 1 }),
  };

  // missing_node
  const noNode = await diagnoseProjectMcp({ ...common, nodePath: null, findBin: async () => "/usr/local/bin/codex" });
  assert.equal(noNode.overall, "missing_node");
  assert.equal(noNode.repairable, false);

  // no_clients
  const noClients = await diagnoseProjectMcp({ ...common, findBin: async () => null });
  assert.equal(noClients.overall, "no_clients");
  assert.equal(noClients.repairable, false);

  // not_connected
  const notConn = await diagnoseProjectMcp({
    ...common,
    clients: ["codex"],
    findBin: async () => "/usr/local/bin/codex",
    execFile(_bin, args, _opts, cb) {
      cb(Object.assign(new Error("missing"), { code: 1 }), "", `Error: No MCP server named '${args[2]}' found.\n`);
    },
  });
  assert.equal(notConn.overall, "not_connected");
  assert.equal(notConn.repairable, true);

  // conflict
  const conflict = await diagnoseProjectMcp({
    ...common,
    clients: ["codex"],
    findBin: async () => "/usr/local/bin/codex",
    execFile(_bin, args, _opts, cb) {
      cb(null, JSON.stringify({ name: args[2], enabled: true, transport: { type: "stdio", command: "other", args: ["other.js"] } }), "");
    },
  });
  assert.equal(conflict.overall, "conflict");
  assert.equal(conflict.repairable, false);

  // needs_repair (drifted client + rejected token)
  const needsRepair = await diagnoseProjectMcp({
    ...common,
    clients: ["codex"],
    findBin: async () => "/usr/local/bin/codex",
    readSecret: async () => "a".repeat(64),
    probe: async () => { throw Object.assign(new Error("403"), { code: "PROBE_REJECTED" }); },
    execFile(_bin, args, _opts, cb) {
      cb(null, JSON.stringify({
        name: args[2],
        enabled: true,
        transport: { type: "stdio", command: "/old/node", args: [mcpPath], env: { LINKER_PROJECT_ID: "1" } },
      }), "");
    },
  });
  assert.equal(needsRepair.overall, "needs_repair");
  assert.equal(needsRepair.token.status, "rejected");
  assert.equal(needsRepair.repairable, true);

  // connected (with real built expected transport)
  const expected = buildClientCommands({
    client: "codex",
    name: "linker-project-1-579aa1ecfd794a0a",
    nodePath: "/opt/homebrew/bin/node",
    mcpPath,
    url: "https://team.example.test",
    projectId: 1,
    tokenFile: join(sandbox, ".local/share/linker/579aa1ecfd794a0a/project-1.token"),
  });
  // Actually call with url matching key cleanly by letting diagnoseProjectMcp compute tokenFile
  const token = "a".repeat(64);
  const connected = await diagnoseProjectMcp({
    ...common,
    clients: ["codex"],
    findBin: async () => "/usr/local/bin/codex",
    readSecret: async () => token,
    execFile(_bin, args, _opts, cb) {
      const name = args[2];
      const built = buildClientCommands({
        client: "codex",
        name,
        nodePath: "/opt/homebrew/bin/node",
        mcpPath,
        url: "https://team.example.test",
        projectId: 1,
        tokenFile: join(sandbox, ".local", "share", "linker", name.split("-").at(-1), "project-1.token"),
      });
      cb(null, JSON.stringify({ name, enabled: true, transport: { type: "stdio", ...built.codex.expected } }), "");
    },
  });
  assert.equal(connected.overall, "connected");
  assert.equal(connected.token.connectionId, 2);
  assert.equal(JSON.stringify(connected).includes(token), false);
});

test("runConnectCli --force --repair repairs drifted Codex entry and 0644 token file while refusing symlinks", async (t) => {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "linker-repair-e2e-")));
  const store = openStore(join(sandbox, "team.db"), undefined, { mode: "team" });
  const server = await startWeb({ store, port: 0, runtimeVerifier: "b".repeat(64) });
  t.after(async () => {
    await server.stop();
    store.close();
    rmSync(sandbox, { recursive: true, force: true });
  });

  const alice = store.createAccount({ username: "alice", passwordHash: await hashPassword("synthetic-passphrase") });
  store.initializeOwner("alice");
  const issued = store.projectRequest({ accountId: alice.id }, 1, "issue_connection", {
    request_key: "k1",
    label: "repair-e2e",
    document_ids: [],
    decision_ids: [],
    expires_at: new Date(Date.now() + 3600000).toISOString(),
  });
  const runtime = join(sandbox, "runtime.json");
  writeFileSync(runtime, JSON.stringify({ base_url: `http://127.0.0.1:${server.address().port}`, verifier: "b".repeat(64) }), { mode: 0o600 });

  const tokenFile = join(sandbox, "project-1.token");
  writeFileSync(tokenFile, "stale-corrupt-content\n", { mode: 0o644 });

  const mcpPath = fileURLToPath(new URL("../src/team-mcp.js", import.meta.url));
  const stored = new Map();
  let initialName;
  const mockExec = (_bin, args, _opts, cb) => {
    if (args[1] === "get") {
      initialName = args[2];
      const entry = stored.get(initialName) ?? {
        name: initialName,
        enabled: true,
        transport: { type: "stdio", command: "/old/node", args: [mcpPath], env: { LINKER_PROJECT_ID: "1" } },
      };
      cb(null, JSON.stringify(entry), "");
    } else if (args[1] === "remove") {
      stored.delete(args[2]);
      cb(null, "", "");
    } else if (args[1] === "add") {
      const env = {};
      for (let i = 0; i < args.length; i++) {
        if (args[i] === "--env") {
          const [k, ...rest] = args[++i].split("=");
          env[k] = rest.join("=");
        }
      }
      const sep = args.indexOf("--");
      stored.set(args[2], {
        name: args[2],
        enabled: true,
        transport: { type: "stdio", command: args[sep + 1], args: args.slice(sep + 2), env },
      });
      cb(null, "", "");
    }
  };

  const stdout = bufferStream();
  const res = await runConnectCli([
    "--runtime-file", runtime,
    "--project", "1",
    "--client", "codex",
    "--token-file", tokenFile,
    "--force",
    "--repair",
    "--lang", "en",
  ], {
    home: sandbox,
    env: {},
    stdin: stdinWith(issued.token + "\n"),
    stdout,
    execFile: mockExec,
  });
  assert.equal(res.registrations[0].status, "repaired");
  assert.match(stdout.text(), /Repaired MCP server/);
  assert.equal(readFileSync(tokenFile, "utf8").trim(), issued.token);
  if (process.platform !== "win32") {
    assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
  }

  // Symlink token target must still be refused even with --force --repair
  if (process.platform !== "win32") {
    const symToken = join(sandbox, "sym.token");
    symlinkSync(tokenFile, symToken);
    await assert.rejects(runConnectCli([
      "--runtime-file", runtime,
      "--project", "1",
      "--client", "codex",
      "--token-file", symToken,
      "--force",
      "--repair",
    ], { home: sandbox, env: {}, stdin: stdinWith(issued.token + "\n"), stdout: bufferStream(), execFile: mockExec }), {
      code: "SYMLINK_FORBIDDEN",
    });
  }
});

function makeSandbox(t) {
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeFs.realpathSync(nodeOs.tmpdir()), "linker-mcp5-"));
  t.after(() => nodeFs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeStdin(text) {
  const stream = new nodeStream.PassThrough();
  stream.end(text);
  return stream;
}

function makeOut() {
  let out = "";
  const stream = new nodeStream.Writable({
    write(chunk, _enc, cb) {
      out += String(chunk);
      cb();
    },
  });
  return Object.assign(stream, { text: () => out });
}

async function startTestConnectServer(t, sandbox, label = "e2e") {
  const store = openStore(nodePath.join(sandbox, `${label}.db`), undefined, { mode: "team" });
  const server = await startWeb({ store, port: 0, runtimeVerifier: "b".repeat(64) });
  t.after(async () => {
    await server.stop();
    store.close();
  });
  const alice = store.createAccount({ username: "alice", passwordHash: await hashPassword("synthetic-passphrase") });
  store.initializeOwner("alice");
  const issued = store.projectRequest({ accountId: alice.id }, 1, "issue_connection", {
    request_key: `req-${label}`,
    label,
    document_ids: [],
    decision_ids: [],
    expires_at: new Date(Date.now() + 3600000).toISOString(),
  });
  const runtime = nodePath.join(sandbox, `${label}-runtime.json`);
  nodeFs.writeFileSync(runtime, JSON.stringify({
    base_url: `http://127.0.0.1:${server.address().port}`,
    verifier: "b".repeat(64),
  }), { mode: 0o600 });
  const mcpPath = fileURLToPath(new URL("../src/team-mcp.js", import.meta.url));
  return { runtime, issued, mcpPath };
}

test("cursor config preserves unrelated entries, inspects states, repairs drift, and rejects symlinks", async (t) => {
  const sandbox = makeSandbox(t);
  const { runtime, issued, mcpPath } = await startTestConnectServer(t, sandbox, "cursor");
  const cursorDir = nodePath.join(sandbox, "custom-cursor");
  const env = { CURSOR_CONFIG_DIR: cursorDir };
  assert.equal(cursorConfigPath({ home: sandbox, env }), nodePath.join(cursorDir, "mcp.json"));

  const tokenFile = nodePath.join(sandbox, "cursor-token.txt");
  const cmd = buildClientCommands({
    client: "cursor",
    name: "linker-project-1-custom",
    runtimeFile: runtime,
    projectId: 1,
    tokenFile,
    nodePath: process.execPath,
    mcpPath,
  }).cursor;

  nodeFs.mkdirSync(cursorDir, { recursive: true });
  nodeFs.writeFileSync(
    nodePath.join(cursorDir, "mcp.json"),
    JSON.stringify({ mcpServers: { other: { command: "node", args: ["other.js"] } } }, null, 2),
  );
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "absent");

  const written = await writeClientConfig(cmd, { home: sandbox, env });
  assert.equal(written.file, nodePath.join(cursorDir, "mcp.json"));
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "same");

  const parsed = JSON.parse(nodeFs.readFileSync(written.file, "utf8"));
  assert.deepEqual(parsed.mcpServers.other, { command: "node", args: ["other.js"] });
  assert.equal(parsed.mcpServers["linker-project-1-custom"].command, process.execPath);

  parsed.mcpServers["linker-project-1-custom"].disabled = true;
  nodeFs.writeFileSync(written.file, JSON.stringify(parsed, null, 2));
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "disabled");

  delete parsed.mcpServers["linker-project-1-custom"].disabled;
  parsed.mcpServers["linker-project-1-custom"].args = ["/old/src/team-mcp.js"];
  nodeFs.writeFileSync(written.file, JSON.stringify(parsed, null, 2));
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "drifted");

  await runConnectCli([
    "--runtime-file", runtime,
    "--project", "1",
    "--name", "linker-project-1-custom",
    "--client", "cursor",
    "--token-file", tokenFile,
    "--force",
    "--repair",
  ], {
    home: sandbox,
    env,
    nodePath: process.execPath,
    mcpPath,
    stdin: makeStdin(issued.token + "\n"),
    stdout: makeOut(),
  });
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "same");

  const repaired = JSON.parse(nodeFs.readFileSync(written.file, "utf8"));
  assert.deepEqual(repaired.mcpServers.other, { command: "node", args: ["other.js"] });

  // Unrelated same-name server -> conflict; malformed JSON -> unknown & CONFIG_CONFLICT on write
  repaired.mcpServers["linker-project-1-custom"] = { command: "npx", args: ["other-mcp"] };
  nodeFs.writeFileSync(written.file, JSON.stringify(repaired, null, 2));
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "conflict");

  nodeFs.writeFileSync(written.file, "{bad json");
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "unknown");
  await assert.rejects(() => writeClientConfig(cmd, { home: sandbox, env }), { code: "CONFIG_CONFLICT" });

  if (process.platform !== "win32") {
    const symSandbox = makeSandbox(t);
    const symCursorDir = nodePath.join(symSandbox, ".cursor");
    nodeFs.mkdirSync(symCursorDir, { recursive: true });
    const target = nodePath.join(symSandbox, "target.json");
    nodeFs.writeFileSync(target, "{}");
    nodeFs.symlinkSync(target, nodePath.join(symCursorDir, "mcp.json"));
    await assert.rejects(() => writeClientConfig(cmd, { home: symSandbox, env: {} }), { code: "SYMLINK_FORBIDDEN" });
  }
});

test("gemini settings preserve security/hooks, handle mcp.excluded on inspect/repair, and flag conflict", async (t) => {
  const sandbox = makeSandbox(t);
  const { runtime, issued, mcpPath } = await startTestConnectServer(t, sandbox, "gemini");
  const geminiHome = nodePath.join(sandbox, "gem-home");
  const env = { GEMINI_CLI_HOME: geminiHome };
  const settingsFile = geminiConfigPath({ home: sandbox, env });
  assert.equal(settingsFile, nodePath.join(geminiHome, ".gemini", "settings.json"));

  const tokenFile = nodePath.join(sandbox, "gemini-token.txt");
  const cmd = buildClientCommands({
    client: "gemini",
    name: "linker-project-1-gemini",
    runtimeFile: runtime,
    projectId: 1,
    tokenFile,
    nodePath: process.execPath,
    mcpPath,
  }).gemini;

  nodeFs.mkdirSync(nodePath.dirname(settingsFile), { recursive: true });
  nodeFs.writeFileSync(settingsFile, JSON.stringify({
    security: { auth: { selectedType: "oauth" } },
    hooks: { enabled: true },
    mcp: { excluded: ["linker-project-1-gemini", "noisy-other"] },
    mcpServers: {
      "linker-project-1-gemini": {
        command: cmd.expected.command,
        args: cmd.expected.args,
        env: cmd.expected.env,
      },
    },
  }, null, 2));

  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "disabled");

  await runConnectCli([
    "--runtime-file", runtime,
    "--project", "1",
    "--name", "linker-project-1-gemini",
    "--client", "gemini",
    "--token-file", tokenFile,
    "--repair",
  ], {
    home: sandbox,
    env,
    nodePath: process.execPath,
    mcpPath,
    stdin: makeStdin(issued.token + "\n"),
    stdout: makeOut(),
  });

  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "same");
  const updated = JSON.parse(nodeFs.readFileSync(settingsFile, "utf8"));
  assert.deepEqual(updated.security, { auth: { selectedType: "oauth" } });
  assert.deepEqual(updated.hooks, { enabled: true });
  assert.deepEqual(updated.mcp.excluded, ["noisy-other"]);

  updated.mcpServers["linker-project-1-gemini"] = { command: "npx", args: ["unrelated-mcp"] };
  nodeFs.writeFileSync(settingsFile, JSON.stringify(updated, null, 2));
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "conflict");

  nodeFs.writeFileSync(settingsFile, "not json at all");
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "unknown");
  await assert.rejects(() => writeClientConfig(cmd, { home: sandbox, env }), { code: "CONFIG_CONFLICT" });
});

test("opencode handles OPENCODE_CONFIG_DIR/XDG_CONFIG_HOME, v1/v2 schemas, and jsonc comment safety", async (t) => {
  const sandbox = makeSandbox(t);
  const xdgEnv = { XDG_CONFIG_HOME: nodePath.join(sandbox, "xdg") };
  assert.equal(opencodeConfigDir({ home: sandbox, env: xdgEnv }), nodePath.join(sandbox, "xdg", "opencode"));

  const cfgDir = nodePath.join(sandbox, "oc-dir");
  const env = { OPENCODE_CONFIG_DIR: cfgDir };
  assert.equal(opencodeConfigDir({ home: sandbox, env }), cfgDir);
  nodeFs.mkdirSync(cfgDir, { recursive: true });

  const mcpPath = fileURLToPath(new URL("../src/team-mcp.js", import.meta.url));
  const cmd = buildClientCommands({
    client: "opencode",
    name: "linker-project-11",
    url: "https://linker.example.test:8443",
    projectId: 11,
    tokenFile: nodePath.join(sandbox, "token.txt"),
    nodePath: process.execPath,
    mcpPath,
  }).opencode;
  const fullCommand = [cmd.expected.command, ...cmd.expected.args];

  // Empty dir resolves default opencode.json
  assert.equal(await resolveOpencodeConfigPath({ home: sandbox, env }), nodePath.join(cfgDir, "opencode.json"));

  // JSONC with comments & trailing comma
  const jsoncText = `{
    // user comment
    "mcp": {
      "linker-project-11": {
        "type": "local",
        "command": ${JSON.stringify(fullCommand)},
        "environment": ${JSON.stringify(cmd.expected.env)},
      },
    },
  }`;
  const parsedJsonc = parseJsonc(jsoncText);
  assert.equal(parsedJsonc.hasComments, true);
  assert.equal(parsedJsonc.data.mcp["linker-project-11"].type, "local");

  const jsoncPath = nodePath.join(cfgDir, "opencode.jsonc");
  nodeFs.writeFileSync(jsoncPath, jsoncText);
  assert.equal(await resolveOpencodeConfigPath({ home: sandbox, env }), jsoncPath);
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "same");

  // Disabled via enabled: false on v2 mcp.servers
  nodeFs.writeFileSync(
    jsoncPath,
    `{\n// keep me\n"mcp":{"servers":{"linker-project-11":{"type":"local","command":${JSON.stringify(fullCommand)},"environment":${JSON.stringify(cmd.expected.env)},"enabled":false}}}}`,
  );
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "disabled");

  // Drifted v2 with comments -> writeClientConfig must refuse with CONFIG_CONFLICT instead of stripping comments
  nodeFs.writeFileSync(
    jsoncPath,
    `{\n/* comment */\n"mcp":{"servers":{"linker-project-11":{"type":"local","command":["node","/old/team-mcp.js"],"environment":{"LINKER_PROJECT_ID":"11"}}}}}`,
  );
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "drifted");
  await assert.rejects(() => writeClientConfig(cmd, { home: sandbox, env }), { code: "CONFIG_CONFLICT" });

  // Non-commented .jsonc with trailing comma can be safely repaired
  nodeFs.writeFileSync(
    jsoncPath,
    `{\n  "mcp": {\n    "linker-project-11": {\n      "type": "local",\n      "command": ["node", "/old/team-mcp.js"],\n      "environment": {"LINKER_PROJECT_ID": "11"},\n    },\n  },\n}`,
  );
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "drifted");
  await writeClientConfig(cmd, { home: sandbox, env });
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "same");

  // Disabled via disabled: true on v1 opencode.json
  const jsonPath = nodePath.join(cfgDir, "opencode.json");
  nodeFs.writeFileSync(jsonPath, JSON.stringify({
    mcp: {
      "linker-project-11": { type: "local", command: fullCommand, environment: cmd.expected.env, disabled: true },
    },
  }));
  assert.equal(await resolveOpencodeConfigPath({ home: sandbox, env }), jsonPath);
  assert.equal(await inspectProjectRegistration(cmd, null, { home: sandbox, env }), "disabled");
});

test("runConnectCli registers comma-separated and all 5 clients while diagnoseProjectMcp reports partial and mixed health", async (t) => {
  const sandbox = makeSandbox(t);
  const { runtime, issued, mcpPath } = await startTestConnectServer(t, sandbox, "multi");
  const env = {
    CURSOR_CONFIG_DIR: nodePath.join(sandbox, ".cursor"),
    GEMINI_CLI_HOME: nodePath.join(sandbox, ".gemini"),
    OPENCODE_CONFIG_DIR: nodePath.join(sandbox, ".opencode"),
  };

  // Register cursor,gemini,opencode (pure file clients)
  const fileRun = await runConnectCli([
    "--runtime-file", runtime,
    "--project", "1",
    "--client", "cursor,gemini,opencode",
  ], {
    home: sandbox,
    env,
    nodePath: process.execPath,
    mcpPath,
    stdin: makeStdin(issued.token + "\n"),
    stdout: makeOut(),
  });
  assert.equal(fileRun.code, 0);
  assert.equal(fileRun.registrations.length, 3);
  assert.equal(nodeFs.existsSync(nodePath.join(env.CURSOR_CONFIG_DIR, "mcp.json")), true);
  assert.equal(nodeFs.existsSync(nodePath.join(env.GEMINI_CLI_HOME, ".gemini", "settings.json")), true);
  assert.equal(nodeFs.existsSync(nodePath.join(env.OPENCODE_CONFIG_DIR, "opencode.json")), true);

  // Mock codex & claude CLI registrations for --client all on separate sandbox
  const sandboxAll = makeSandbox(t);
  const claudeConfigDir = nodePath.join(sandboxAll, ".claude-cfg");
  nodeFs.mkdirSync(claudeConfigDir, { recursive: true });
  const envAll = {
    CURSOR_CONFIG_DIR: nodePath.join(sandboxAll, ".cursor"),
    GEMINI_CLI_HOME: nodePath.join(sandboxAll, ".gemini"),
    OPENCODE_CONFIG_DIR: nodePath.join(sandboxAll, ".opencode"),
    CLAUDE_CONFIG_DIR: claudeConfigDir,
  };
  const codexStored = new Map();
  const mockExecAll = (bin, args, _opts, cb) => {
    const base = nodePath.basename(bin);
    if (base.startsWith("codex")) {
      if (args[0] === "mcp" && args[1] === "get") {
        const key = args[2];
        if (!codexStored.has(key)) {
          const err = Object.assign(new Error("missing"), { code: 1 });
          cb(err, "", `Error: No MCP server named '${key}' found.\n`);
          return;
        }
        cb(null, JSON.stringify({ name: key, enabled: true, transport: codexStored.get(key) }), "");
        return;
      }
      if (args[0] === "mcp" && args[1] === "add") {
        const envObj = {};
        for (let i = 3; i < args.length; i += 1) {
          if (args[i] === "--env") {
            const [k, ...rest] = args[++i].split("=");
            envObj[k] = rest.join("=");
          } else if (args[i] === "--") {
            const cmdArgs = args.slice(i + 1);
            codexStored.set(args[2], { type: "stdio", command: cmdArgs[0], args: cmdArgs.slice(1), env: envObj });
            break;
          }
        }
        cb(null, "", "");
        return;
      }
    }
    if (base.startsWith("claude")) {
      if (args[0] === "mcp" && args[1] === "add") {
        const nameIdx = args.indexOf("--scope") >= 0 ? args.indexOf("--scope") + 2 : 2;
        const srvName = args[nameIdx];
        const envObj = {};
        let cmdArgs = [];
        for (let i = nameIdx + 1; i < args.length; i += 1) {
          if (args[i] === "--env") {
            const [k, ...rest] = args[++i].split("=");
            envObj[k] = rest.join("=");
          } else if (args[i] === "--") {
            cmdArgs = args.slice(i + 1);
            break;
          }
        }
        const srvCfg = { type: "stdio", command: cmdArgs[0], args: cmdArgs.slice(1), env: envObj };
        const claudeJson = nodePath.join(claudeConfigDir, ".claude.json");
        const existing = nodeFs.existsSync(claudeJson) ? JSON.parse(nodeFs.readFileSync(claudeJson, "utf8")) : {};
        existing.projects ??= {};
        existing.projects[sandboxAll] ??= {};
        existing.projects[sandboxAll].mcpServers ??= {};
        existing.projects[sandboxAll].mcpServers[srvName] = srvCfg;
        nodeFs.writeFileSync(claudeJson, JSON.stringify(existing, null, 2));
        cb(null, "", "");
        return;
      }
    }
    cb(null, "", "");
  };

  const allRun = await runConnectCli([
    "--runtime-file", runtime,
    "--project", "1",
    "--client", "all",
  ], {
    home: sandboxAll,
    cwd: sandboxAll,
    env: envAll,
    nodePath: process.execPath,
    mcpPath,
    stdin: makeStdin(issued.token + "\n"),
    stdout: makeOut(),
    execFile: mockExecAll,
  });
  assert.equal(allRun.code, 0);
  assert.equal(allRun.registrations.length, 5);

  const serverName = Object.keys(JSON.parse(nodeFs.readFileSync(nodePath.join(envAll.CURSOR_CONFIG_DIR, "mcp.json"), "utf8")).mcpServers)[0];

  // Diagnose partial installs on sandboxAll when claude/gemini/opencode binaries are absent
  const partialReport = await diagnoseProjectMcp({
    projectId: 1,
    runtimeFile: runtime,
    cwd: sandboxAll,
    nodePath: process.execPath,
    nodeVersion: process.versions.node,
    mcpPath,
    home: sandboxAll,
    env: envAll,
    execFile: mockExecAll,
    findBin: (bin) => (bin === "codex" || bin === "cursor" ? `/usr/local/bin/${bin}` : null),
    checkApp: () => false,
  });
  assert.equal(partialReport.overall, "connected");
  assert.equal(partialReport.clients.find((c) => c.id === "codex").status, "same");
  assert.equal(partialReport.clients.find((c) => c.id === "cursor").status, "same");
  assert.equal(partialReport.clients.find((c) => c.id === "gemini").installed, false);
  assert.equal(partialReport.clients.find((c) => c.id === "opencode").installed, false);

  // Mixed connected + drifted + disabled -> needs_repair
  const cursorFile = nodePath.join(envAll.CURSOR_CONFIG_DIR, "mcp.json");
  const cursorParsed = JSON.parse(nodeFs.readFileSync(cursorFile, "utf8"));
  cursorParsed.mcpServers[serverName].args = ["/old/team-mcp.js"];
  nodeFs.writeFileSync(cursorFile, JSON.stringify(cursorParsed));

  const geminiFile = nodePath.join(envAll.GEMINI_CLI_HOME, ".gemini", "settings.json");
  const geminiParsed = JSON.parse(nodeFs.readFileSync(geminiFile, "utf8"));
  geminiParsed.mcp = { excluded: [serverName] };
  nodeFs.writeFileSync(geminiFile, JSON.stringify(geminiParsed));

  const driftReport = await diagnoseProjectMcp({
    projectId: 1,
    runtimeFile: runtime,
    cwd: sandboxAll,
    nodePath: process.execPath,
    nodeVersion: process.versions.node,
    mcpPath,
    home: sandboxAll,
    env: envAll,
    execFile: mockExecAll,
    findBin: (bin) => `/usr/local/bin/${bin}`,
    checkApp: () => false,
  });
  assert.equal(driftReport.overall, "needs_repair");
  assert.equal(driftReport.repairable, true);
  assert.equal(driftReport.clients.find((c) => c.id === "codex").status, "same");
  assert.equal(driftReport.clients.find((c) => c.id === "claude").status, "same");
  assert.equal(driftReport.clients.find((c) => c.id === "cursor").status, "drifted");
  assert.equal(driftReport.clients.find((c) => c.id === "gemini").status, "disabled");
  assert.equal(driftReport.clients.find((c) => c.id === "opencode").status, "same");

  // Unrelated same-name entry in OpenCode -> overall conflict, repairable false
  nodeFs.writeFileSync(nodePath.join(envAll.OPENCODE_CONFIG_DIR, "opencode.json"), JSON.stringify({
    mcp: { [serverName]: { type: "local", command: ["npx", "other-mcp"], environment: {} } },
  }));
  const conflictReport = await diagnoseProjectMcp({
    projectId: 1,
    runtimeFile: runtime,
    cwd: sandboxAll,
    nodePath: process.execPath,
    nodeVersion: process.versions.node,
    mcpPath,
    home: sandboxAll,
    env: envAll,
    execFile: mockExecAll,
    findBin: (bin) => `/usr/local/bin/${bin}`,
    checkApp: () => false,
  });
  assert.equal(conflictReport.overall, "conflict");
  assert.equal(conflictReport.repairable, false);
  assert.equal(conflictReport.clients.find((c) => c.id === "opencode").status, "conflict");
});
