import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:https";
import { openStore } from "../src/store.js";
import { hashPassword } from "../src/team-auth.js";
import { teamBackup } from "../src/team-backup.js";
import { startWeb } from "../src/web.js";
import { tempDbPath } from "./helpers.js";

async function setup(t) {
  const { dbPath, cleanup } = tempDbPath();
  let now = Date.now();
  const store = openStore(dbPath, () => new Date(now).toISOString(), { mode: "team" });
  t.after(() => { store.close(); cleanup(); });
  const password = "synthetic-invite-pass";
  const passwordHash = await hashPassword(password);
  const owner = store.createAccount({ username: "alice", passwordHash });
  store.initializeOwner("alice");
  const bob = store.createAccount({ username: "bob", passwordHash });
  const channel = store.createChannel("review");
  return { dbPath, store, owner, bob, password, channel, advance: ms => { now += ms; } };
}

test("shared invite links are owner-only, single-use, secret-free in receipts, and scoped to the chosen channel", async t => {
  const { dbPath, store, owner, password, channel } = await setup(t);
  const key = dbPath + ".key", cert = dbPath + ".cert";
  const openssl = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-out", cert, "-keyout", key]);
  if (openssl.error?.code === "ENOENT") return t.skip("openssl required");
  assert.equal(openssl.status, 0, openssl.stderr?.toString());
  const ca = readFileSync(cert), origin = "https://localhost";
  const server = await startWeb({ port: 0, store, shared: { origin, cert: ca, key: readFileSync(key) } });
  t.after(() => server.stop());
  const call = (path, body, cookie, headers = {}) => new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", servername: "localhost", port: server.address().port,
      path, agent: false, ca, method: body ? "POST" : "GET",
      headers: { Host: "localhost", Origin: origin, "Content-Type": "application/json", "X-Linker-Lang": "en",
        ...(cookie ? { Cookie: cookie } : {}), ...headers } }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks)),
        cookie: res.headers["set-cookie"]?.[0].split(";")[0] }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  const alice = (await call("/api/login", { username: "alice", password })).cookie;
  const bob = (await call("/api/login", { username: "bob", password })).cookie;
  const url = "/api/team/invitations";
  const issue = { channel_id: channel.id, request_key: "invite" };
  assert.equal((await call(url, issue)).status, 401);
  assert.equal((await call(url, issue, bob)).status, 403);
  assert.equal((await call(url, issue, alice, { Authorization: "Bearer fake" })).status, 403);
  assert.equal((await call(url, issue, alice, { Origin: "https://other.example" })).status, 403);
  const { token, id } = (await call(url, issue, alice)).body;
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal((await call(url, issue, alice)).body.token, undefined);
  const admin = (await call("/api/team", undefined, alice)).body;
  assert.deepEqual(admin.invitations.map(row => row.id), [id]);
  assert.ok(!JSON.stringify(admin).includes(token));
  const reader = new DatabaseSync(dbPath, { readOnly: true });
  try {
    for (const table of ["team_invitations", "team_admin_requests", "team_admin_audit"]) {
      assert.ok(!JSON.stringify(reader.prepare(`SELECT * FROM ${table}`).all()).includes(token));
    }
  } finally { reader.close(); }
  const signup = { username: "carol", token, password };
  assert.equal((await call("/api/join", signup, alice)).status, 409);
  assert.equal((await call("/api/join", { ...signup, role: "owner" })).status, 400);
  assert.equal((await call("/api/join", { ...signup, password: "short" })).status, 400);
  assert.equal((await call("/api/join", { ...signup, username: "alice" })).status, 409);
  const attempts = await Promise.all(["carol", "dave"].map(username => call("/api/join", { ...signup, username })));
  assert.deepEqual(attempts.map(a => a.status).sort(), [200, 410]);
  const cookie = attempts.find(a => a.status === 200).cookie;
  assert.equal((await call("/api/session", undefined, cookie)).body.role, "member");
  assert.deepEqual((await call("/api/channels", undefined, cookie)).body.channels, [{ id: channel.id, name: "review" }]);
  assert.equal((await call("/api/projects/1/context", undefined, cookie)).status, 403);
  assert.equal((await call("/api/projects/" + channel.id + "/context", undefined, cookie)).status, 200);
  assert.equal((await call("/api/team", undefined, alice)).body.invitations.length, 0);
  const revoke = (await call(url, { ...issue, request_key: "another" }, alice)).body;
  const revokePath = url + "/" + revoke.id + "/revoke";
  assert.equal((await call(revokePath, { request_key: "no" }, bob)).status, 403);
  assert.equal((await call(revokePath, { request_key: "yes" }, alice)).status, 200);
  const rejected = await call("/api/join", { ...signup, token: revoke.token });
  assert.equal(rejected.status, 410);
  assert.match(rejected.body.error, /invitation/);
  assert.equal(store.findMember(owner.id).role, "owner");
});

test("an invitation expires at 24 hours and cannot revive after owner demotion", async t => {
  const { store, owner, bob, advance } = await setup(t);
  const admin = (action, body) => store.teamAdminRequest(owner.id, action, body);
  const expired = admin("invite", { channel_id: 1, request_key: "first" });
  advance(86400000);
  assert.throws(() => store.checkInvitation(expired.token), { status: 410 });
  const pending = admin("invite", { channel_id: 1, request_key: "second" });
  admin("update_account", { id: bob.id, expected_revision: 1, role: "owner", is_member: true, request_key: "promote" });
  admin("update_account", { id: owner.id, expected_revision: 2, role: "member", is_member: true, request_key: "demote" });
  store.teamAdminRequest(bob.id, "update_account", { id: owner.id, expected_revision: 3, role: "owner", is_member: true, request_key: "restore" });
  assert.throws(() => store.checkInvitation(pending.token), { status: 410 });
});

test("restore invalidates unused invitations", { skip: process.platform === "win32" }, async t => {
  const { store, owner, dbPath } = await setup(t);
  const invite = store.teamAdminRequest(owner.id, "invite", { channel_id: 1, request_key: "invite" });
  await teamBackup("restore", dbPath, dbPath + ".restored");
  const restored = openStore(dbPath + ".restored", undefined, { mode: "team" });
  try { assert.throws(() => restored.checkInvitation(invite.token), { status: 410 }); }
  finally { restored.close(); }
  store.checkInvitation(invite.token);
});
