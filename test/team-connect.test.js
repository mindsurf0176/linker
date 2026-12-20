import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { openStore } from "../src/store.js";
import { hashPassword } from "../src/team-auth.js";
import { startWeb } from "../src/web.js";
import * as nodeFs from "node:fs";
import * as nodeOs from "node:os";
import * as nodePath from "node:path";
import * as nodeStream from "node:stream";
import * as nodeUrl from "node:url";
import {
  buildClientCommands,
  ConnectError,
  defaultTokenFile,
  parseClientSelection,
  parseConnectArgs,
  registerClient,
  runConnectCli,
  validateServerUrl,
  writeTokenFile,
} from "../src/team-connect.js";
import { tempDbPath } from "./helpers.js";

function bufferStream() {
  let out = "";
  return {
    write(chunk) { out += String(chunk); },
    text() { return out; },
  };
}

function stdinWith(content) {
  const s = new PassThrough();
  queueMicrotask(() => s.end(content));
  return s;
}

test("team-connect rejects --token arguments, invalid URLs, and relative token paths", () => {
  assert.throws(
    () => parseConnectArgs(["--url", "https://team.example.test", "--project", "1", "--token", "deadbeef"]),
    (err) => err instanceof ConnectError && err.code === "TOKEN_ARG_FORBIDDEN",
  );
  assert.throws(
    () => parseConnectArgs(["--url", "https://team.example.test", "--project", "1", "--token=deadbeef", "--lang", "en"]),
    (err) => err instanceof ConnectError && err.code === "TOKEN_ARG_FORBIDDEN" && /Command line/i.test(err.message),
  );
  for (const badUrl of [
    "http://team.example.test",
    "https://user:pass@team.example.test",
    "https://team.example.test/subpath",
    "https://team.example.test?a=1",
    "https://team.example.test#frag",
    "ftp://127.0.0.1:4177",
  ]) {
    assert.throws(() => validateServerUrl(badUrl, "en"), (err) => err.code === "INVALID_URL");
  }
  assert.equal(validateServerUrl("http://127.0.0.1:4177/"), "http://127.0.0.1:4177");
  assert.equal(validateServerUrl("HTTPS://TEAM.example.test:8443/"), "https://team.example.test:8443");

  assert.throws(
    () => parseConnectArgs(["--url", "https://team.example.test", "--project", "1", "--token-file", "relative.token"]),
    (err) => err.code === "INVALID_ARGS",
  );
  const winDefault = defaultTokenFile(3, { key: "example", platform: "win32", env: { LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" }, home: "C:\\Users\\alice" });
  assert.match(winDefault, /Linker[\\/]example[\\/]project-3\.token$/);
});

test("writeTokenFile refuses symlinks and overwrites only with --force using 0600 mode", async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const dir = `${dbPath}-connect`;
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, 0o755);
  const tokA = "a".repeat(64);
  const tokB = "b".repeat(64);
  const target = join(dir, "project-1.token");

  await writeTokenFile(target, tokA, { force: false, lang: "en" });
  assert.equal(statSync(dir).mode & 0o777, 0o755);
  assert.equal(readFileSync(target, "utf8"), `${tokA}\n`);
  assert.equal(statSync(target).mode & 0o777, 0o600);

  await assert.rejects(
    () => writeTokenFile(target, tokB, { force: false, lang: "en" }),
    (err) => err.code === "TOKEN_FILE_EXISTS",
  );
  assert.equal(statSync(dir).mode & 0o777, 0o755);
  assert.equal(readFileSync(target, "utf8"), `${tokA}\n`);

  await writeTokenFile(target, tokB, { force: true, lang: "en" });
  assert.equal(readFileSync(target, "utf8"), `${tokB}\n`);
  assert.equal(statSync(target).mode & 0o777, 0o600);

  const symFile = join(dir, "sym.token");
  symlinkSync(target, symFile);
  await assert.rejects(
    () => writeTokenFile(symFile, tokA, { force: true, lang: "en" }),
    (err) => err.code === "SYMLINK_FORBIDDEN",
  );

  const symDir = join(dir, "symdir");
  symlinkSync(dir, symDir);
  await assert.rejects(
    () => writeTokenFile(join(symDir, "nested", "x.token"), tokA, { force: true, lang: "en" }),
    (err) => err.code === "SYMLINK_FORBIDDEN",
  );
});

test("buildClientCommands never embeds the secret value in CLI args or env", () => {
  const cmds = buildClientCommands({
    client: "both",
    name: "linker-project-2",
    claudeScope: "user",
    nodePath: "/opt/node/bin/node",
    mcpPath: "/app/src/team-mcp.js",
    url: "https://team.example.test:8443",
    projectId: 2,
    tokenFile: "/home/alice/.local/share/linker/project-2.token",
    lang: "en",
    langExplicit: true,
    caPath: "/etc/ssl/team-ca.pem",
  });
  assert.deepEqual(cmds.codex.addArgs, [
    "mcp", "add", "linker-project-2",
    "--env", "LINKER_TEAM_URL=https://team.example.test:8443",
    "--env", "LINKER_PROJECT_ID=2",
    "--env", "LINKER_TOKEN_FILE=/home/alice/.local/share/linker/project-2.token",
    "--env", "LINKER_LANG=en",
    "--env", "NODE_EXTRA_CA_CERTS=/etc/ssl/team-ca.pem",
    "--", "/opt/node/bin/node", "/app/src/team-mcp.js",
  ]);
  assert.ok(cmds.claude.addArgs.includes("--scope"));
  assert.ok(cmds.claude.addArgs.includes("user"));
});

test("team-connect live TLS probe, atomic save, mocked codex/claude registration, verify, and revocation", async (t) => {
  const cmd = spawnSync("openssl", ["version"], { timeout: 2000 });
  if (cmd.error?.code === "ENOENT") return t.skip("TLS 시험용 openssl이 필요합니다");
  const { dbPath, cleanup } = tempDbPath();
  const certPath = `${dbPath}.cert.pem`;
  const keyPath = `${dbPath}.key.pem`;
  let store;
  let server;
  t.after(async () => {
    try { await server?.stop(); } finally { store?.close(); cleanup(); }
  });
  const cert = spawnSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "-out", certPath, "-keyout", keyPath,
  ], { timeout: 5000 });
  assert.equal(cert.status, 0, cert.stderr?.toString());

  store = openStore(dbPath, undefined, { mode: "team" });
  const passwordHash = await hashPassword("synthetic-connect-pass-2026");
  const alice = store.createAccount({ username: "alice", passwordHash });
  store.initializeOwner("alice");
  store.projectRequest({ accountId: alice.id }, 1, "save_goal", {
    request_key: "connect-goal",
    expected_revision: 0,
    body: "Connect flow goal",
  });
  const doc = store.projectRequest({ accountId: alice.id }, 1, "save_document", {
    request_key: "connect-doc",
    title: "API",
    body: "Contract",
  });
  const issued = store.projectRequest({ accountId: alice.id }, 1, "issue_connection", {
    request_key: "connect-issue",
    label: "cli-test",
    document_ids: [doc.id],
    decision_ids: [],
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
  });

  server = await startWeb({
    port: 0,
    store,
    shared: { origin: "https://localhost", cert: readFileSync(certPath), key: readFileSync(keyPath), bind: "127.0.0.1" },
  });
  const port = server.address().port;
  await server.stop();
  const origin = `https://localhost:${port}`;
  server = await startWeb({
    port,
    store,
    shared: { origin, cert: readFileSync(certPath), key: readFileSync(keyPath), bind: "127.0.0.1" },
  });

  const tokenFile = `${dbPath}.saved.token`;
  const stdout = bufferStream();
  const stderr = bufferStream();
  const calls = [];
  const mockExec = (bin, args, _opts, cb) => {
    calls.push({ bin, args });
    if (args[1] === "get") return cb({ code: 1 }, "", "Error: No MCP server named '" + args[2] + "' found.");
    cb(null, "added", "");
  };

  // Invalid token input never writes tokenFile or prints raw bad token
  await assert.rejects(
    () => runConnectCli(["--url", origin, "--project", "1", "--token-file", tokenFile, "--ca", certPath], {
      stdin: stdinWith("not-a-valid-token\n"),
      stdout: bufferStream(),
      stderr: bufferStream(),
      execFile: mockExec, env: {}, home: dirname(dbPath),
    }),
    (err) => err.code === "INVALID_TOKEN",
  );
  assert.throws(() => statSync(tokenFile));

  // Valid connect with --force registers both clients and never leaks token in logs/args
  const res = await runConnectCli(
    ["--url", origin, "--project", "1", "--token-file", tokenFile, "--ca", certPath, "--lang", "en", "--force"],
    {
      stdin: stdinWith(`${issued.token}\n`),
      stdout,
      stderr,
      execFile: mockExec, env: {}, home: dirname(dbPath),
      nodeVersion: "26.5.1",
    },
  );
  assert.equal(res.code, 0);
  assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
  assert.deepEqual(calls.map(({ bin, args }) => [bin, args[1]]), [["codex", "get"], ["codex", "add"], ["claude", "add"]]);
  assert.match(calls[0].args[2], /^linker-project-1-[0-9a-f]{16}$/);
  assert.ok(calls[2].args.includes(calls[0].args[2]));
  assert.ok(!calls.some((c) => JSON.stringify(c.args).includes(issued.token)), "token leaked into exec args");
  assert.ok(!stdout.text().includes(issued.token), "token leaked into stdout");
  assert.ok(!stderr.text().includes(issued.token), "token leaked into stderr");
  assert.match(stdout.text(), /Linker AI connection setup complete/);
  assert.match(stdout.text(), /Codex: Registered MCP server 'linker-project-1-[0-9a-f]{16}'/);
  assert.match(stdout.text(), /Claude Code: Registered MCP server 'linker-project-1-[0-9a-f]{16}'/);

  // ENOENT fallback prints manual command
  const enoentOut = bufferStream();
  await runConnectCli(
    ["--url", origin, "--project", "1", "--token-file", `${dbPath}.enoent.token`, "--ca", certPath, "--client", "codex"],
    {
      stdin: stdinWith(`${issued.token}\n`),
      stdout: enoentOut,
      stderr: bufferStream(),
      execFile: (_bin, _args, _opts, cb) => cb(Object.assign(new Error("missing"), { code: "ENOENT" })),
      nodeVersion: "26.5.1",
    },
  );
  assert.match(enoentOut.text(), /codex mcp add linker-project-1/);

  // verify subcommand succeeds in Korean and English
  const verifyOut = bufferStream();
  const verifyRes = await runConnectCli(
    ["verify", "--url", origin, "--project", "1", "--token-file", tokenFile, "--ca", certPath],
    { stdout: verifyOut, stderr: bufferStream(), env: { LINKER_LANG: "ko" } },
  );
  assert.equal(verifyRes.code, 0);
  assert.match(verifyOut.text(), /연결 확인 완료 · 프로젝트 #1 \(general\) · 계정 #1 · 연결 #1 · 허가 문서 1건/);

  // Permissive mode fails verify
  chmodSync(tokenFile, 0o644);
  await assert.rejects(
    () => runConnectCli(["verify", "--url", origin, "--project", "1", "--token-file", tokenFile, "--ca", certPath]),
    /0600/,
  );
  chmodSync(tokenFile, 0o600);

  // A failed second client must leave the original token untouched and only
  // remove the newly added, still-matching first client.
  const original = "c".repeat(64);
  await writeTokenFile(tokenFile, original, { force: true });
  const opts = ["--url", origin, "--project", "1", "--token-file", tokenFile, "--ca", certPath, "--force", "--lang", "en"];
  const spec = buildClientCommands(parseConnectArgs(opts)).codex;
  const registered = JSON.stringify({ name: spec.expected.name, enabled: true, transport: { type: "stdio", ...spec.expected } });
  const order = [];
  const failures = bufferStream();
  await assert.rejects(runConnectCli(opts, {
    stdin: stdinWith(issued.token), stdout: bufferStream(), stderr: failures, home: dirname(dbPath), env: {},
    execFile(bin, args, _opts, cb) {
      assert.equal(readFileSync(tokenFile, "utf8").trim(), original);
      order.push([bin, args[1]]);
      if (bin === "claude") return cb({ code: 1 }, "", "invalid option");
      if (order.length === 1) return cb({ code: 1 }, "", "Error: No MCP server named '" + args[2] + "' found.");
      cb(null, registered, "");
    },
  }), { code: "REGISTER_FAILED" });
  assert.deepEqual(order.map(c => c.join(" ")), ["codex get", "codex add", "claude add", "codex get", "codex remove"]);
  assert.match(failures.text(), /Codex rollback.*OK/);
  assert.equal(readFileSync(tokenFile, "utf8").trim(), original);

  // A token rotation does not remove/re-add an existing matching registration.
  const rotated = await runConnectCli([...opts, "--client", "codex"], {
    stdin: stdinWith(issued.token), stdout: bufferStream(), stderr: bufferStream(),
    execFile(bin, args, _opts, cb) {
      assert.equal(args[1], "get");
      cb(null, registered, "");
    },
  });
  assert.equal(rotated.registrations[0].status, "reused");
  assert.equal(readFileSync(tokenFile, "utf8").trim(), issued.token);

  // Revocation causes verify to fail cleanly
  store.projectRequest({ accountId: alice.id }, 1, "revoke_connection", {
    request_key: "connect-revoke",
    id: issued.id,
    expected_revision: issued.revision,
  });
  await assert.rejects(
    () => runConnectCli(["verify", "--url", origin, "--project", "1", "--token-file", tokenFile, "--ca", certPath, "--lang", "en"]),
    (err) => err.code === "PROBE_REJECTED" && /HTTP 403/.test(err.message),
  );
});

test("server identities separate default names and files across origins, normalize aliases, and reject mixed targets", () => {
  const parse = url => parseConnectArgs(["--project", "1", "--url", url]);
  const a = parse("https://a.example");
  assert.equal(parse("https://A.example:443/").tokenFile, a.tokenFile);
  for (const url of ["https://b.example", "https://a.example:8443", "http://127.0.0.1:4177"]) {
    assert.notEqual(a.tokenFile, parse(url).tokenFile);
    assert.notEqual(a.name, parse(url).name);
  }
  assert.throws(() => parseConnectArgs(["--project", "1", "--url", a.url, "--runtime-file", "/tmp/r"]));
  assert.throws(() => parseConnectArgs(["--project", "1", "--runtime-file", "relative"]));
});

test("force refuses unrelated or unreadable registrations without running remove", async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  t.after(cleanup);
  const { codex, claude } = buildClientCommands(parseConnectArgs(["--url", "https://a.example", "--project", "1", "--claude-scope", "user"]));
  for (const response of ["invalid", JSON.stringify({ name: codex.expected.name, enabled: true, transport: { type: "stdio", command: "other" } })]) {
    const calls = [];
    await assert.rejects(registerClient(codex, { force: true, execFile(bin, args, opts, cb) {
      calls.push(args[1]); cb(null, response);
    } }), { code: "CONFIG_CONFLICT" });
    assert.deepEqual(calls, ["get"]);
  }
  const options = { home: dirname(dbPath), env: {}, force: true, execFile: () => assert.fail("unexpected registration") };
  const config = join(options.home, ".claude.json");
  writeFileSync(config, JSON.stringify({ mcpServers: { [claude.expected.name]: { type: "stdio", command: "other" } } }));
  await assert.rejects(registerClient(claude, options), { code: "CONFIG_CONFLICT" });
  writeFileSync(config, JSON.stringify({ mcpServers: { [claude.expected.name]: { type: "stdio", ...claude.expected } } }));
  assert.equal((await registerClient(claude, options)).status, "reused");
});

test("desktop quick setup and verify follow protected runtime across port changes and reject invalid proof", async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  const store = openStore(dbPath, undefined, { mode: "team" });
  const runtime = dbPath + " runtime.json";
  const servers = [];
  t.after(async () => {
    for (const s of servers) await s.stop();
    store.close();
    cleanup();
  });
  const user = store.createAccount({ username: "alice", passwordHash: await hashPassword("synthetic-passphrase") });
  store.initializeOwner(user.username ?? "alice");
  const request = (action, args) => store.projectRequest({ accountId: user.id }, 1, action, args);
  const ids = Array.from({ length: 100 }, (_, i) => request("save_document", {
    request_key: "doc-" + i, title: "doc" + i, body: "문".repeat(4000),
  }).id);
  const issued = request("issue_connection", {
    request_key: "issue", label: "desktop", document_ids: ids, decision_ids: [],
    expires_at: new Date(Date.now() + 3600000).toISOString(),
  });
  const start = async verifier => {
    const server = await startWeb({ port: 0, store, runtimeVerifier: verifier });
    servers.push(server);
    writeFileSync(runtime, JSON.stringify({ base_url: "http://127.0.0.1:" + server.address().port, verifier }), { mode: 0o600 });
  };
  await start("a".repeat(64));
  const args = ["--runtime-file", runtime, "--project", "1", "--lang", "en"];
  const stdout = bufferStream();
  const result = await runConnectCli([...args, "--print-only"], {
    env: {}, home: dirname(dbPath), stdin: stdinWith(issued.token), stdout,
  });
  assert.equal(result.summary.documentCount, 100);
  assert.match(stdout.text(), /LINKER_RUNTIME_FILE=/);
  assert.doesNotMatch(stdout.text(), /LINKER_TEAM_URL|127\.0\.0\.1/);
  assert.ok(!stdout.text().includes(issued.token));
  await start("b".repeat(64));
  await servers.shift().stop();
  const verify = () => runConnectCli(["verify", ...args, "--token-file", result.tokenFile], { stdout: bufferStream() });
  assert.equal((await verify()).summary.documentCount, 100);
  const record = JSON.parse(readFileSync(runtime, "utf8"));
  writeFileSync(runtime, JSON.stringify({ ...record, verifier: "c".repeat(64) }));
  await assert.rejects(verify(), { code: "RUNTIME_ERROR" });
});

test("Git observation needs an explicit root and repo ID and stays out of project-scoped config", () => {
  const args = ["--url", "https://team.example.test", "--project", "1"];
  const pair = ["--git-root", process.cwd(), "--repo-id", "app"];
  for (const extra of [pair.slice(0, 2), pair.slice(2), ["--git-root", ".", "--repo-id", "app"], [...pair, "--claude-scope", "project"]]) {
    assert.throws(() => parseConnectArgs([...args, ...extra]), ConnectError);
  }
  assert.ok(!buildClientCommands(parseConnectArgs(args)).codex.expected.env.LINKER_GIT_ROOT);
  assert.throws(() => parseConnectArgs([...args, "--auto-detect"]), ConnectError);
  const enabled = buildClientCommands(parseConnectArgs([...args, ...pair, "--auto-detect"]));
  for (const command of Object.values(enabled)) assert.equal(command.expected.env.LINKER_AUTO_DETECT, "1");
  const commands = buildClientCommands(parseConnectArgs([...args, ...pair]));
  for (const command of Object.values(commands)) {
    assert.equal(command.expected.env.LINKER_AUTO_DETECT, undefined);
    assert.equal(command.expected.env.LINKER_GIT_ROOT, process.cwd());
    assert.equal(command.expected.env.LINKER_REPO_ID, "app");
  }
});

test("parseClientSelection supports single, comma-separated, both, all, print, and rejects invalid values", () => {
  assert.deepEqual(parseClientSelection("codex"), ["codex"]);
  assert.deepEqual(parseClientSelection("claude"), ["claude"]);
  assert.deepEqual(parseClientSelection("cursor"), ["cursor"]);
  assert.deepEqual(parseClientSelection("gemini"), ["gemini"]);
  assert.deepEqual(parseClientSelection("opencode"), ["opencode"]);
  assert.deepEqual(parseClientSelection("both"), ["codex", "claude"]);
  assert.deepEqual(parseClientSelection("all"), ["codex", "claude", "cursor", "gemini", "opencode"]);
  assert.deepEqual(parseClientSelection("print"), ["codex", "claude", "cursor", "gemini", "opencode"]);
  assert.deepEqual(parseClientSelection("cursor,gemini,opencode"), ["cursor", "gemini", "opencode"]);
  assert.deepEqual(parseClientSelection(" codex , cursor , codex "), ["codex", "cursor"]);
  assert.equal(parseClientSelection(""), null);
  assert.equal(parseClientSelection(null), null);
  assert.equal(parseClientSelection(undefined), null);
  assert.equal(parseClientSelection("unknown"), null);
  assert.equal(parseClientSelection("codex,unknown"), null);
  assert.equal(parseClientSelection(","), null);
});

test("runConnectCli rolls back new and repaired file client configs when a subsequent client fails", async (t) => {
  const sandbox = nodeFs.mkdtempSync(nodePath.join(nodeFs.realpathSync(nodeOs.tmpdir()), "linker-tc-rollback-"));
  const store = openStore(nodePath.join(sandbox, "rb.db"), undefined, { mode: "team" });
  const server = await startWeb({ store, port: 0, runtimeVerifier: "f".repeat(64) });
  t.after(async () => {
    await server.stop();
    store.close();
    nodeFs.rmSync(sandbox, { recursive: true, force: true });
  });

  const alice = store.createAccount({ username: "alice", passwordHash: await hashPassword("synthetic-passphrase") });
  store.initializeOwner("alice");
  const issued = store.projectRequest({ accountId: alice.id }, 1, "issue_connection", {
    request_key: "rb-k1",
    label: "rollback-e2e",
    document_ids: [],
    decision_ids: [],
    expires_at: new Date(Date.now() + 3600000).toISOString(),
  });
  const runtime = nodePath.join(sandbox, "runtime.json");
  nodeFs.writeFileSync(runtime, JSON.stringify({
    base_url: `http://127.0.0.1:${server.address().port}`,
    verifier: "f".repeat(64),
  }), { mode: 0o600 });
  const mcpPath = nodeUrl.fileURLToPath(new URL("../src/team-mcp.js", import.meta.url));

  const cursorDir = nodePath.join(sandbox, ".cursor");
  nodeFs.mkdirSync(cursorDir, { recursive: true });
  const mcpJsonPath = nodePath.join(cursorDir, "mcp.json");
  nodeFs.writeFileSync(mcpJsonPath, JSON.stringify({ mcpServers: { keepMe: { command: "node", args: ["keep.js"] } } }, null, 2));

  const env = { CURSOR_CONFIG_DIR: cursorDir };
  const failingCodexExec = (bin, args, _opts, cb) => {
    if (nodePath.basename(bin).startsWith("codex") && args[0] === "mcp" && args[1] === "get") {
      cb(Object.assign(new Error("absent"), { code: 1 }), "", `Error: No MCP server named '${args[2]}' found.\n`);
      return;
    }
    if (nodePath.basename(bin).startsWith("codex") && args[0] === "mcp" && args[1] === "add") {
      cb(Object.assign(new Error("codex add boom"), { code: 1 }), "", "codex add failed\n");
      return;
    }
    cb(null, "", "");
  };
  const makeStdin = (s) => {
    const stream = new nodeStream.PassThrough();
    stream.end(s);
    return stream;
  };
  const makeOut = () => new nodeStream.Writable({ write(_c, _e, cb) { cb(); } });

  await assert.rejects(() => runConnectCli([
    "--runtime-file", runtime,
    "--project", "1",
    "--client", "cursor,codex",
    "--token-file", nodePath.join(sandbox, "t1.txt"),
  ], {
    home: sandbox,
    env,
    nodePath: process.execPath,
    mcpPath,
    stdin: makeStdin(issued.token + "\n"),
    stdout: makeOut(),
    stderr: makeOut(),
    execFile: failingCodexExec,
  }), { code: "REGISTER_FAILED" });

  const afterFreshRollback = JSON.parse(nodeFs.readFileSync(mcpJsonPath, "utf8"));
  assert.deepEqual(afterFreshRollback, { mcpServers: { keepMe: { command: "node", args: ["keep.js"] } } });

  // Now put a drifted default-named entry, run --repair on cursor,codex, and verify rollback restores prior drifted entry
  const tokenFile2 = nodePath.join(sandbox, "t2.txt");
  const expectedName = buildClientCommands({
    client: "cursor",
    runtimeFile: runtime,
    projectId: 1,
    tokenFile: tokenFile2,
    nodePath: process.execPath,
    mcpPath,
  }).cursor.expected.name;
  const driftedEntry = {
    command: "/old/node",
    args: [mcpPath],
    env: { LINKER_PROJECT_ID: "1", OLD: "1" },
  };
  nodeFs.writeFileSync(mcpJsonPath, JSON.stringify({
    mcpServers: {
      keepMe: { command: "node", args: ["keep.js"] },
      [expectedName]: driftedEntry,
    },
  }, null, 2));

  await assert.rejects(() => runConnectCli([
    "--runtime-file", runtime,
    "--project", "1",
    "--client", "cursor,codex",
    "--repair",
    "--token-file", tokenFile2,
  ], {
    home: sandbox,
    env,
    nodePath: process.execPath,
    mcpPath,
    stdin: makeStdin(issued.token + "\n"),
    stdout: makeOut(),
    stderr: makeOut(),
    execFile: failingCodexExec,
  }), { code: "REGISTER_FAILED" });

  const afterRepairRollback = JSON.parse(nodeFs.readFileSync(mcpJsonPath, "utf8"));
  assert.deepEqual(afterRepairRollback.mcpServers.keepMe, { command: "node", args: ["keep.js"] });
  assert.deepEqual(afterRepairRollback.mcpServers[expectedName], driftedEntry);
});
