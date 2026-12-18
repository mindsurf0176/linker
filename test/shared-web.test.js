import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { fileURLToPath } from "node:url";
import { openStore } from "../src/store.js";
import { hashPassword } from "../src/team-auth.js";
import { createTeamMcp } from "../src/team-mcp.js";
import { startWeb } from "../src/web.js";
import { tempDbPath } from "./helpers.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("공유 HTTPS: 두 세션의 채팅·보드, 비공유 권한, 원격 MCP", { timeout: 15000 }, async (t) => {
  const cmd = spawnSync("openssl", ["version"], { timeout: 2000 });
  if (cmd.error?.code === "ENOENT") return t.skip("TLS 시험용 openssl이 필요합니다");
  assert.equal(cmd.status, 0, cmd.stderr?.toString());
  const { dbPath, cleanup } = tempDbPath();
  const certPath = `${dbPath}.test-cert.pem`, keyPath = `${dbPath}.test-key.pem`;
  let server, store, client;
  t.after(async () => {
    try { await client?.close(); await server?.stop(); }
    finally { store?.close(); cleanup(); }
  });
  const cert = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost", "-out", certPath, "-keyout", keyPath], { timeout: 5000 });
  assert.equal(cert.status, 0, cert.stderr?.toString());
  const origin = "https://localhost";
  const ca = readFileSync(certPath);
  store = openStore(dbPath, undefined, { mode: "team" });
  const password = "synthetic-test-only";
  const passwordHash = await hashPassword(password);
  const alice = store.createAccount({ username: "alice", passwordHash });
  const bob = store.createAccount({ username: "bob", passwordHash });
  store.initializeOwner("alice");
  const privateChannel = store.createChannel("private");
  store.setChannelMembership(privateChannel.id, alice.id, true);
  server = await startWeb({ port: 0, store, shared: { origin, cert: ca, key: readFileSync(keyPath) } });
  const port = server.address().port;
  assert.equal(server.address().address, "127.0.0.1");
  const call = (path, { body, cookie, headers } = {}) => new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", servername: "localhost", port, path, ca,
      method: body === undefined ? "GET" : "POST", agent: false,
      headers: { Host: "localhost", ...(body === undefined ? {} : { Origin: origin, "Content-Type": "application/json" }),
        ...(cookie ? { Cookie: cookie } : {}), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(Buffer.concat(chunks)) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const login = (username, headers) => call("/api/login", { body: { username, password }, headers });
  assert.equal((await login("alice", { Origin: "https://other.example", "X-Forwarded-Host": "localhost" })).status, 403);
  assert.equal((await login("alice", { Origin: null })).status, 403);
  assert.equal((await login("alice", { Host: "other.example", "X-Forwarded-Host": "localhost" })).status, 403);
  const loginA = await login("alice"), loginB = await login("bob");
  assert.equal(loginA.status, 200); assert.equal(loginB.status, 200);
  assert.match(loginA.headers["set-cookie"][0], /^__Host-linker_session=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/);
  const a = loginA.headers["set-cookie"][0].split(";")[0], b = loginB.headers["set-cookie"][0].split(";")[0];
  assert.notEqual(a, b);
  assert.equal((await call("/api/session", { cookie: a.replace("__Host-", "") })).status, 401);
  assert.equal((await call(`/api/projects/${privateChannel.id}/context`, { cookie: b })).status, 403);
  const message = { text: "공유 서버 합성 메시지", requestKey: "tls-chat" };
  assert.equal((await call("/api/messages", { cookie: a, body: message })).status, 201);
  assert.equal((await call("/api/messages", { cookie: b })).body.messages[0].text, message.text);
  const goal = await call("/api/projects/1/goal", { cookie: a, body: { request_key: "shared-goal", expected_revision: 0, body: "공유 목표" } });
  assert.equal(goal.status, 200);
  const context = await call("/api/projects/1/context", { cookie: b });
  assert.equal(context.body.goal.body, "공유 목표");
  assert.equal(context.body.connection_guide.shared_origin, origin);
  assert.match(context.body.connection_guide.server_key, /^[a-f0-9]{16}$/);
  const human = (action, args) => store.projectRequest({ accountId: alice.id }, 1, action, args);
  const decision = (name) => {
    const proposal = human("propose_change", { request_key: `proposal-${name}`, kind: "decision", title: name, body: `합성 결정: ${name}` });
    human("resolve_proposal", { request_key: `approval-${name}`, id: proposal.id, expected_revision: proposal.revision, status: "approved", reason: "합성 검토" });
    return human("get_project_context", {}).decisions.find((row) => row.title === name);
  };
  const permitted = decision("fixture-shared");
  const privateDecision = decision("fixture-private");
  const issue = (accountId, label) => store.projectRequest({ accountId }, 1, "issue_connection", {
    request_key: `shared-token-${label}`, label, document_ids: [], decision_ids: [permitted.id], expires_at: new Date(Date.now() + 3600000).toISOString(),
  });
  const issued = issue(alice.id, "a");
  const receiver = issue(bob.id, "b");
  assert.equal((await call("/api/projects/1/context", { headers: { Authorization: `Bearer ${issued.token}` } })).body.goal.body, "공유 목표");
  assert.throws(() => createTeamMcp({ baseUrl: "http://localhost:4177", projectId: 1, tokenFile: "." }));
  // Actual SDK transport: use the same TLS host rules with an explicit nondefault port.
  await server.stop();
  const mcpOrigin = `https://localhost:${port}`;
  const nativeOrigin = `https://localhost:${port}`;
  const native = new Client({ name: "direct-test", version: "1.0.0" });
  t.after(() => native.close());
  const fetchTls = (input, init = {}) => new Promise((resolve, reject) => {
    const u = new URL(input);
    const req = request(u, { family: 6, servername: "localhost", method: init.method, headers: Object.fromEntries(new Headers(init.headers)), ca,
      signal: init.signal, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve(new Response([204, 205, 304].includes(res.statusCode) ? null : Buffer.concat(chunks), { status: res.statusCode, headers: res.headers })));
    });
    req.on("error", reject); req.end(init.body || undefined);
  });
  server = await startWeb({ port, store, shared: { origin: mcpOrigin, cert: ca, key: readFileSync(keyPath), bind: "::1" } });
  const endpoint = new URL("/mcp/projects/1", nativeOrigin);
  const bearer = { Authorization: `Bearer ${issued.token}` };
  const rpc = { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) };
  const invoke = (headers, url = endpoint, body = rpc.body) => fetchTls(url, { ...rpc, body, headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers } });
  assert.equal((await invoke({ Cookie: a })).status, 403);
  assert.equal((await invoke({ ...bearer, Cookie: a })).status, 401);
  assert.equal((await invoke({ ...bearer, Origin: "https://invalid.example" })).status, 403);
  assert.equal((await invoke({ ...bearer, Host: "invalid.example" })).status, 403);
  assert.equal((await invoke({ Authorization: `Bearer ${"1".repeat(64)}` })).status, 403);
  assert.equal((await invoke(bearer, new URL("/mcp/projects/2", nativeOrigin))).status, 403);
  await native.connect(new StreamableHTTPClientTransport(endpoint, { fetch: fetchTls, requestInit: { headers: bearer } }));
  assert.ok((await native.listTools()).tools.some((tool) => tool.name === "append_task_entry"));
  const remoteContext = await native.callTool({ name: "get_project_context", arguments: {} });
  assert.equal(JSON.parse(remoteContext.content[0].text).goal.body, "공유 목표");
  const rejected = await native.callTool({ name: "resolve_proposal", arguments: {} });
  assert.equal(rejected.isError, true);
  const next = new Client({ name: "receiver-test", version: "1.0.0" });
  t.after(() => next.close());
  await next.connect(new StreamableHTTPClientTransport(endpoint, { fetch: fetchTls, requestInit: { headers: { Authorization: `Bearer ${receiver.token}` } } }));
  const tool = async (sdk, name, args = {}) => {
    const reply = await sdk.callTool({ name, arguments: args });
    assert.notEqual(reply.isError, true, `${name} failed: ${reply.content[0]?.text}`);
    return JSON.parse(reply.content[0].text);
  };
  for (const sdk of [native, next]) {
    assert.equal((await tool(sdk, "get_decision", { id: permitted.id })).body, permitted.body);
    const denied = await sdk.callTool({ name: "get_decision", arguments: { id: privateDecision.id } });
    assert.equal(denied.isError, true);
    const context = await tool(sdk, "get_project_context");
    assert.ok(!JSON.stringify(context).includes(privateDecision.body));
    assert.ok(!JSON.stringify(context).includes(message.text));
  }
  const originalResource = { repo_id: "fixture", kind: "dir", path: "src/ui" };
  const followupResource = { repo_id: "fixture", kind: "file", path: "src/ui/board.js" };
  const { task: original } = await tool(native, "create_task", { request_key: "a-original", title: "원작업", status: "active", resources: [originalResource] });
  const overlap = await tool(next, "check_scope_overlap", { resources: [followupResource] });
  assert.deepEqual(overlap.tasks.map((row) => row.id), [original.id]);
  assert.equal(overlap.warning_only, false);
  assert.equal(overlap.tasks[0].matches[0].other_path, "src/ui");
  const collision = await next.callTool({ name:"start_work", arguments:{
    request_key:"conflicting-start", title:"Parallel change", resources:[followupResource],
  } });
  assert.equal(collision.isError,true);
  const detail = JSON.parse(collision.content[0].text);
  assert.equal(detail.code,"SCOPE_CONFLICT");
  assert.equal(detail.conflicts[0].id,original.id);
  assert.deepEqual((await tool(next, "check_scope_overlap", { resources: [{ ...followupResource, path: "src/ui2/board.js" }] })).tasks, []);
  const { entry } = await tool(native, "append_task_entry", { request_key: "a-handoff", id: original.id, expected_revision: original.revision,
    kind: "handoff", body: "공유 인계", task_status: "done", handoff: {
      result: "보드 구현", remaining_work: "보드 확인", blocked_points: "", next_account_id: bob.id, evidence: [{ kind: "decision", id: permitted.id }],
    } });
  const receiverView = (await tool(next, "list_tasks")).tasks.find((row) => row.id === original.id);
  assert.equal(receiverView.entries[0].id, entry.id);
  assert.equal(receiverView.owner_account_id, alice.id);
  const followupArgs = { request_key: "b-followup", title: "후속 작업", resources: [followupResource], source_handoff_id: entry.id };
  const { task: followup } = await tool(next, "create_task", followupArgs);
  assert.equal(followup.source_handoff_id, entry.id);
  assert.equal(followup.owner_account_id, bob.id);
  assert.equal((await tool(next, "create_task", followupArgs)).task.id, followup.id);
  assert.equal((await tool(next, "list_tasks")).tasks.filter((row) => row.source_handoff_id === entry.id).length, 1);
  const tokenFile = `${dbPath}.token`;
  writeFileSync(tokenFile, issued.token, { mode: 0o600 });
  chmodSync(tokenFile, 0o600);
  if (process.platform !== "win32") {
    client = new Client({ name: "shared-test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../src/team-mcp.js", import.meta.url))],
      env: { LINKER_TEAM_URL: mcpOrigin, LINKER_PROJECT_ID: "1", LINKER_TOKEN_FILE: tokenFile, NODE_EXTRA_CA_CERTS: certPath } }));
    const result = await client.callTool({ name: "get_project_context", arguments: {} });
    assert.equal(result.isError, undefined);
    assert.equal(JSON.parse(result.content[0].text).goal.body, "공유 목표");
  }
  store.projectRequest({ accountId: alice.id }, 1, "revoke_connection", { request_key: "shared-revoke", id: issued.id, expected_revision: issued.revision });
  assert.equal((await invoke(bearer)).status, 403);
  assert.equal((await tool(next, "list_tasks")).tasks.find((row) => row.id === original.id).owner_account_id, alice.id);
  await next.close();
  await native.close();
});
