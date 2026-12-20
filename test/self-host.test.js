import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { openStore } from "../src/store.js";
import { hashPassword, createSessions } from "../src/team-auth.js";
import { startWeb } from "../src/web.js";
import {
  cursorConfigPath,
  geminiConfigPath,
  inspectProjectRegistration,
  opencodeConfigDir,
} from "../src/client-registration.js";
import { buildClientCommands, parseConnectArgs, runConnectCli } from "../src/team-connect.js";
import { detectTailscaleOrigin, parseEnvFile, runTeamInit } from "../src/team-init.js";
import { tempDbPath } from "./helpers.js";

function httpCall(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({
      hostname: "127.0.0.1",
      port,
      path,
      method,
      agent: false,
      headers: {
        ...(payload !== undefined ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        ...headers,
      },
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, json, text });
      });
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(payload);
  });
}

function makeStdin(text) {
  const s = new PassThrough();
  s.end(text);
  return s;
}

function makeOut() {
  let buf = "";
  const w = new Writable({ write(chunk, _enc, cb) { buf += String(chunk); cb(); } });
  return Object.assign(w, { text: () => buf });
}

test("proxy shared mode enforces Host/Origin/__Host- cookies, serves /healthz, runs web bootstrap once, and streams HTTP MCP", async (t) => {
  const { dbPath, cleanup } = tempDbPath();
  let store = openStore(dbPath, undefined, { mode: "team" });
  const origin = "https://team.example.test";
  const bootstrapToken = "b".repeat(40);

  // Mixed proxy + key/cert must fail closed
  assert.throws(() => startWeb({ port: 0, store, shared: { origin, proxy: true, key: "k", cert: "c" } }));

  let server = await startWeb({ port: 0, store, shared: { origin, proxy: true }, bootstrapToken });
  let port = server.address().port;
  t.after(async () => {
    try { await server?.stop(); } finally { store?.close(); cleanup(); }
  });

  // /healthz bypasses Host check and never leaks DB details
  const health = await httpCall(port, "/healthz", { headers: { Host: "127.0.0.1:4177" } });
  assert.equal(health.status, 200);
  assert.deepEqual(health.json, { ok: true });

  // Strict Host / X-Forwarded-Host / Origin invariants still hold
  assert.equal((await httpCall(port, "/api/bootstrap-status", { headers: { Host: "evil.example", "X-Forwarded-Host": "team.example.test" } })).status, 403);
  const statusBefore = await httpCall(port, "/api/bootstrap-status", { headers: { Host: "team.example.test" } });
  assert.equal(statusBefore.status, 200);
  assert.deepEqual(statusBefore.json, { required: true });

  const baseHeaders = { Host: "team.example.test", Origin: origin };
  assert.equal((await httpCall(port, "/api/bootstrap", {
    method: "POST",
    headers: { Host: "team.example.test", Origin: "https://evil.example" },
    body: { token: bootstrapToken, username: "owner", password: "strong-password-123" },
  })).status, 403);
  assert.equal((await httpCall(port, "/api/bootstrap", {
    method: "POST",
    headers: baseHeaders,
    body: { token: "wrong-token-value-1234", username: "owner", password: "strong-password-123" },
  })).status, 403);
  assert.equal((await httpCall(port, "/api/bootstrap", {
    method: "POST",
    headers: baseHeaders,
    body: { token: bootstrapToken, username: "owner", password: "short" },
  })).status, 400);

  // Race two bootstrap requests: exactly one creates the owner
  const race = await Promise.all([
    httpCall(port, "/api/bootstrap", {
      method: "POST", headers: baseHeaders,
      body: { token: bootstrapToken, username: "owner1", password: "strong-password-123" },
    }),
    httpCall(port, "/api/bootstrap", {
      method: "POST", headers: baseHeaders,
      body: { token: bootstrapToken, username: "owner2", password: "strong-password-123" },
    }),
  ]);
  const winners = race.filter((r) => r.status === 200);
  const losers = race.filter((r) => r.status === 409);
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal(winners[0].json.role, "owner");
  assert.match(winners[0].headers["set-cookie"][0], /^__Host-linker_session=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
  const cookie = winners[0].headers["set-cookie"][0].split(";")[0];

  const statusAfter = await httpCall(port, "/api/bootstrap-status", { headers: { Host: "team.example.test" } });
  assert.deepEqual(statusAfter.json, { required: false });

  // Issue token and test live StreamableHTTPClientTransport over proxy HTTP
  const conn = await httpCall(port, "/api/projects/1/connections", {
    method: "POST",
    headers: { ...baseHeaders, Cookie: cookie },
    body: { request_key: "mcp-http-1", label: "remote-qa", document_ids: [], decision_ids: [], expires_at: new Date(Date.now() + 3600000).toISOString() },
  });
  assert.equal(conn.status, 200);
  const mcpClient = new Client({ name: "proxy-http-test", version: "1.0.0" });
  t.after(() => mcpClient.close());
  const proxyFetch = (input, init = {}) => {
    const u = new URL(input);
    const hdrs = Object.fromEntries(new Headers(init.headers));
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: "127.0.0.1", port, path: u.pathname, method: init.method, agent: false,
        headers: { ...hdrs, Host: "team.example.test" },
      }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers })));
        res.on("error", reject);
      });
      req.on("error", reject);
      req.end(init.body || undefined);
    });
  };
  await mcpClient.connect(new StreamableHTTPClientTransport(new URL("/mcp/projects/1", origin), {
    fetch: proxyFetch,
    requestInit: { headers: { Authorization: `Bearer ${conn.json.token}` } },
  }));
  assert.ok((await mcpClient.listTools()).tools.some((tool) => tool.name === "get_project_context"));

  // Persistent session survives full server & DB restart
  await server.stop();
  store.close();
  store = openStore(dbPath, undefined, { mode: "team" });
  server = await startWeb({ port: 0, store, shared: { origin, proxy: true } });
  port = server.address().port;

  const afterRestart = await httpCall(port, "/api/session", { headers: { Host: "team.example.test", Cookie: cookie } });
  assert.equal(afterRestart.status, 200);
  assert.equal(afterRestart.json.username, winners[0].json.username);

  // Logout revokes session across restart
  assert.equal((await httpCall(port, "/api/logout", {
    method: "POST", headers: { ...baseHeaders, Cookie: cookie }, body: {},
  })).status, 200);
  assert.equal((await httpCall(port, "/api/session", { headers: { Host: "team.example.test", Cookie: cookie } })).status, 401);

  // Re-login then deactivate member -> sessions immediately invalidated
  const relogin = await httpCall(port, "/api/login", {
    method: "POST", headers: baseHeaders,
    body: { username: winners[0].json.username, password: "strong-password-123" },
  });
  const cookie2 = relogin.headers["set-cookie"][0].split(";")[0];
  const bob = store.createAccount({ username: "bob", passwordHash: await hashPassword("bob-password-1234") });
  const bobLogin = await httpCall(port, "/api/login", {
    method: "POST", headers: baseHeaders,
    body: { username: "bob", password: "bob-password-1234" },
  });
  const bobCookie = bobLogin.headers["set-cookie"][0].split(";")[0];
  assert.equal((await httpCall(port, "/api/session", { headers: { Host: "team.example.test", Cookie: bobCookie } })).status, 200);
  const bobDeact = await httpCall(port, `/api/team/accounts/${bob.id}`, {
    method: "POST",
    headers: { ...baseHeaders, Cookie: cookie2 },
    body: { request_key: "deact-bob", expected_revision: 1, role: "member", is_member: false },
  });
  assert.equal(bobDeact.status, 200);
  // Deactivated member retains 403 contract; re-activation clears pre-removal sessions (401).
  assert.equal((await httpCall(port, "/api/session", { headers: { Host: "team.example.test", Cookie: bobCookie } })).status, 403);
  const bobReact = await httpCall(port, `/api/team/accounts/${bob.id}`, {
    method: "POST",
    headers: { ...baseHeaders, Cookie: cookie2 },
    body: { request_key: "react-bob", expected_revision: 2, role: "member", is_member: true },
  });
  assert.equal(bobReact.status, 200);
  assert.equal((await httpCall(port, "/api/session", { headers: { Host: "team.example.test", Cookie: bobCookie } })).status, 401);

  // Personal sessions stay in-memory only and never persist in team_sessions
  let now = 1000;
  const memSessions = createSessions(() => now, store);
  const personalToken = memSessions.create(winners[0].json.account_id ?? 1, { personal: true });
  const restartedSessions = createSessions(() => now, store);
  assert.ok(memSessions.get(personalToken));
  assert.equal(restartedSessions.get(personalToken), null);
  const persistedToken = memSessions.create(1);
  assert.ok(restartedSessions.get(persistedToken));
  now += 9 * 60 * 60 * 1000;
  assert.equal(restartedSessions.get(persistedToken), null);
});

test("team-connect --transport http registers, inspects, repairs, rolls back, and keeps manual snippets secret-free across all 5 clients", async (t) => {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "linker-http-mcp-")));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const origin = "https://linker-http.example.test";
  // Reject invalid combinations
  assert.throws(() => parseConnectArgs(["--runtime-file", join(sandbox, "r.json"), "--project", "1", "--transport", "http"]), { code: "INVALID_ARGS" });
  assert.throws(() => parseConnectArgs(["--url", origin, "--project", "1", "--transport", "http", "--git-root", sandbox, "--repo-id", "app"]), { code: "INVALID_ARGS" });

  // Build secret-free HTTP commands for all 5 clients
  const secretToken = "a1b2c3d4".repeat(8);
  const commands = buildClientCommands({
    client: "all",
    name: "linker-project-1-deadbeefdeadbeef",
    url: origin,
    projectId: 1,
    transport: "http",
  });
  assert.deepEqual(Object.keys(commands).sort(), ["claude", "codex", "cursor", "gemini", "opencode"]);
  for (const spec of Object.values(commands)) {
    assert.equal(spec.expected.transport, "http");
    assert.equal(spec.expected.url, `${origin}/mcp/projects/1`);
    assert.ok(!JSON.stringify(spec).includes(secretToken));
  }
  assert.ok(commands.codex.manual.includes("--url https://linker-http.example.test/mcp/projects/1"));
  assert.ok(commands.codex.manual.includes("--bearer-token-env-var"));
  assert.ok(commands.claude.manual.includes("--transport http"));
  assert.ok(commands.gemini.manual.includes("--transport http"));
  assert.ok(commands.opencode.manual.includes('"type":"remote"'));

  // Test file client HTTP write/inspect/repair/conflict + 0600 mode
  const claudeCfg = join(sandbox, ".claude-cfg");
  const env = {
    CURSOR_CONFIG_DIR: join(sandbox, ".cursor"),
    GEMINI_CLI_HOME: join(sandbox, ".gemhome"),
    OPENCODE_CONFIG_DIR: join(sandbox, ".oc"),
    CLAUDE_CONFIG_DIR: claudeCfg,
  };
  mkdirSync(claudeCfg, { recursive: true });
  const server = http.createServer((req, res) => {
    if (req.url === "/api/projects/1/connection-summary") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        project: { id: 1, name: "demo" },
        access: { account_id: 1, connection_id: 7 },
        documentCount: 0,
        decisionCount: 0,
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  // Actually test writeClientConfig + inspectProjectRegistration directly for HTTP without needing TLS mock
  const { writeClientConfig, removeClientConfig } = await import("../src/client-registration.js");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const localOrigin = `http://127.0.0.1:${server.address().port}`;
  const httpCmds = buildClientCommands({
    client: "all",
    name: "linker-project-1-testhttp",
    url: localOrigin,
    projectId: 1,
    transport: "http",
  });

  // Cursor, Gemini (under GEMINI_CLI_HOME/.gemini/settings.json), OpenCode
  for (const id of ["cursor", "gemini", "opencode"]) {
    const written = await writeClientConfig(httpCmds[id], { home: sandbox, env, token: secretToken });
    if (process.platform !== "win32") {
      assert.equal(statSync(written.file).mode & 0o777, 0o600);
    }
    assert.equal(await inspectProjectRegistration(httpCmds[id], null, { home: sandbox, env, token: secretToken }), "same");
    // Different token -> drifted
    assert.equal(await inspectProjectRegistration(httpCmds[id], null, { home: sandbox, env, token: "f".repeat(64) }), "drifted");
    // Rollback removes cleanly
    assert.equal(await removeClientConfig(httpCmds[id], { home: sandbox, env, previous: written.previous }), true);
    assert.equal(await inspectProjectRegistration(httpCmds[id], null, { home: sandbox, env, token: secretToken }), "absent");
  }
  assert.equal(geminiConfigPath({ home: sandbox, env }), join(env.GEMINI_CLI_HOME, ".gemini", "settings.json"));
  assert.equal(cursorConfigPath({ home: sandbox, env }), join(env.CURSOR_CONFIG_DIR, "mcp.json"));
  assert.equal(opencodeConfigDir({ home: sandbox, env }), env.OPENCODE_CONFIG_DIR);

  // Full runConnectCli --transport http --client all with mocked codex + claude CLIs
  const codexStore = new Map();
  const mockExec = (bin, args, _opts, cb) => {
    if (bin === "codex" && args[1] === "get") {
      const k = args[2];
      if (!codexStore.has(k)) return cb(Object.assign(new Error("missing"), { code: 1 }), "", `Error: No MCP server named '${k}' found.\n`);
      return cb(null, JSON.stringify({ name: k, enabled: true, transport: codexStore.get(k) }), "");
    }
    if (bin === "codex" && args[1] === "add") {
      const urlIdx = args.indexOf("--url");
      const envIdx = args.indexOf("--bearer-token-env-var");
      codexStore.set(args[2], { type: "streamable_http", url: args[urlIdx + 1], bearer_token_env_var: args[envIdx + 1] });
      return cb(null, "", "");
    }
    if (bin === "claude" && args[1] === "add") {
      const scopeIdx = args.indexOf("--scope");
      const srvName = args[scopeIdx + 2];
      const srvUrl = args[scopeIdx + 3];
      const hdrIdx = args.indexOf("--header");
      const [hk, ...hv] = args[hdrIdx + 1].split(":");
      const cj = join(claudeCfg, ".claude.json");
      const data = { projects: { [sandbox]: { mcpServers: { [srvName]: { type: "http", url: srvUrl, headers: { [hk.trim()]: hv.join(":").trim() } } } } } };
      writeFileSync(cj, JSON.stringify(data));
      return cb(null, "", "");
    }
    return cb(null, "", "");
  };
  const stdout = makeOut();
  const res = await runConnectCli([
    "--url", localOrigin,
    "--project", "1",
    "--name", "linker-project-1-testhttp",
    "--client", "all",
    "--transport", "http",
    "--token-file", join(sandbox, "t.token"),
  ], {
    home: sandbox,
    cwd: sandbox,
    env,
    stdin: makeStdin(secretToken + "\n"),
    stdout,
    stderr: makeOut(),
    execFile: mockExec,
  });
  assert.equal(res.code, 0);
  assert.equal(res.registrations.length, 5);
  assert.ok(!stdout.text().includes(secretToken));
  assert.equal(await inspectProjectRegistration(httpCmds.claude, null, { home: sandbox, cwd: sandbox, env, token: secretToken }), "same");
  const codexCheck = await inspectProjectRegistration(httpCmds.codex, (a) => new Promise((resolve) => {
    mockExec("codex", a, {}, (err, so, se) => resolve({ code: err ? 1 : 0, stdout: so, stderr: se }));
  }), { home: sandbox, cwd: sandbox, env });
  assert.equal(codexCheck, "same");

  // Confirm Gemini excluded repair & Cursor conflict detection in HTTP mode
  const gemFile = geminiConfigPath({ home: sandbox, env });
  const gemData = JSON.parse(readFileSync(gemFile, "utf8"));
  gemData.mcp = { excluded: ["linker-project-1-testhttp", "keep-excluded"] };
  writeFileSync(gemFile, JSON.stringify(gemData));
  assert.equal(await inspectProjectRegistration(httpCmds.gemini, null, { home: sandbox, env, token: secretToken }), "disabled");
  await runConnectCli([
    "--url", localOrigin, "--project", "1", "--name", "linker-project-1-testhttp",
    "--client", "gemini", "--transport", "http", "--repair", "--token-file", join(sandbox, "t2.token"),
  ], { home: sandbox, cwd: sandbox, env, stdin: makeStdin(secretToken + "\n"), stdout: makeOut(), stderr: makeOut() });
  assert.equal(await inspectProjectRegistration(httpCmds.gemini, null, { home: sandbox, env, token: secretToken }), "same");
  assert.deepEqual(JSON.parse(readFileSync(gemFile, "utf8")).mcp.excluded, ["keep-excluded"]);

  const curFile = cursorConfigPath({ home: sandbox, env });
  const curData = JSON.parse(readFileSync(curFile, "utf8"));
  curData.mcpServers["linker-project-1-testhttp"] = { url: "https://other.example/mcp", headers: { Authorization: "Bearer other" } };
  writeFileSync(curFile, JSON.stringify(curData));
  assert.equal(await inspectProjectRegistration(httpCmds.cursor, null, { home: sandbox, env, token: secretToken }), "conflict");
});

test("team-init parses .env, detects Tailscale DNS, writes 0600 env safely, refuses symlinks/overwrite, and prints bootstrap_url", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "linker-init-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  assert.deepEqual(parseEnvFile('# comment\nFOO="bar"\nBAZ=\'qux\'\nEMPTY=\nNUM=42\n'), {
    FOO: "bar",
    BAZ: "qux",
    EMPTY: "",
    NUM: "42",
  });

  const tsMock = () => JSON.stringify({ Self: { DNSName: "devbox.tail1234.ts.net." } });
  assert.equal(detectTailscaleOrigin({ execFileSync: tsMock }), "https://devbox.tail1234.ts.net");
  assert.equal(detectTailscaleOrigin({ execFileSync: () => { throw new Error("missing"); } }), null);

  const envPath = join(dir, ".env");
  const outTs = makeOut();
  const tsRes = await runTeamInit(["--env", envPath, "--db", join(dir, "nested", "team.db"), "--yes"], {
    cwd: dir, stdout: outTs, execFileSync: tsMock,
  });
  assert.equal(tsRes.mode, "tailscale");
  assert.equal(tsRes.origin, "https://devbox.tail1234.ts.net");
  assert.match(outTs.text(), /bootstrap_url: https:\/\/devbox\.tail1234\.ts\.net\/#bootstrap=[a-f0-9]{64}/);
  assert.match(outTs.text(), /tailscale serve --bg http:\/\/127\.0\.0\.1:4177/);
  if (process.platform !== "win32") {
    assert.equal(statSync(envPath).mode & 0o777, 0o600);
  }
  const saved = parseEnvFile(readFileSync(envPath, "utf8"));
  assert.equal(saved.LINKER_SHARED_ORIGIN, "https://devbox.tail1234.ts.net");
  assert.equal(saved.LINKER_TRUST_PROXY, "1");
  assert.equal(saved.LINKER_BOOTSTRAP_TOKEN, tsRes.bootstrapToken);

  // Overwrite refused without --force
  await assert.rejects(() => runTeamInit(["--mode", "proxy", "--origin", "https://p.example.test", "--env", envPath, "--yes"], {
    cwd: dir, stdout: makeOut(), execFileSync: () => { throw new Error("no ts"); },
  }), { code: "EEXIST" });

  // --mode caddy with --force writes LINKER_DOMAIN
  const caddyOut = makeOut();
  const caddyRes = await runTeamInit(["--mode", "caddy", "--origin", "https://team.example.test", "--env", envPath, "--force", "--yes", "--lang", "en"], {
    cwd: dir, stdout: caddyOut, execFileSync: () => { throw new Error("no ts"); },
  });
  assert.equal(caddyRes.mode, "caddy");
  assert.equal(parseEnvFile(readFileSync(envPath, "utf8")).LINKER_DOMAIN, "team.example.test");
  assert.match(caddyOut.text(), /docker compose --profile caddy up -d --build/);

  // Symlink target refused
  if (process.platform !== "win32") {
    const symEnv = join(dir, ".env.sym");
    symlinkSync(envPath, symEnv);
    await assert.rejects(() => runTeamInit(["--mode", "proxy", "--origin", "https://p.example.test", "--env", symEnv, "--force", "--yes"], {
      cwd: dir, stdout: makeOut(), execFileSync: () => { throw new Error("no ts"); },
    }), { code: "SYMLINK_FORBIDDEN" });
  }
});
