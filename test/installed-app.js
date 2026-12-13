// Smoke-test the installed resources in an isolated profile without registering a real AI client.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";

if (!process.argv[2]) throw new Error("Supply the installed Linker executable");
const executable = resolve(process.argv[2]);
const resources = process.platform === "darwin" ? join(dirname(executable), "../Resources") : join(dirname(executable), "resources");
const packaged = name => import(pathToFileURL(join(resources, "app/src", name)));
const { openStore } = await packaged("store.js");
const { hashPassword } = await packaged("team-auth.js");
const { runConnectCli } = await packaged("team-connect.js");
const { readConnectionSecret } = await packaged("team-mcp.js");
const profile = mkdtempSync(join(process.env.LINKER_QA_ROOT || tmpdir(), "linker-smoke-"));
const runtime = join(profile, "runtime.json");
const secret = join(profile, "test.token");
try {
  const store = openStore(join(profile, "team.db"), undefined, { mode: "team" });
  let token;
  try {
    const { id } = store.createAccount({ username: "pilot", passwordHash: await hashPassword("temporary-qa-passphrase") });
    store.initializeOwner("pilot");
    token = store.projectRequest({ accountId: id }, 1, "issue_connection", {
      request_key: "smoke", label: "smoke", document_ids: [], decision_ids: [],
      expires_at: new Date(Date.now() + 600000).toISOString(),
    }).token;
  } finally { store.close(); }

  const child = spawn(executable, ["--user-data-dir=" + profile], { stdio: "inherit" });
  const stopped = new Promise(resolve => child.once("exit", resolve));
  try {
    const deadline = Date.now() + 30000;
    while (!existsSync(runtime)) {
      if (child.exitCode !== null || Date.now() > deadline) throw new Error("Packaged desktop did not start");
      await pause(200);
    }
    const args = ["--runtime-file", runtime, "--project", "1", "--token-file", secret];
    const io = { stdin: Readable.from([token]), stdout: { write() {} } };
    const connected = await runConnectCli([...args, "--print-only"], io);
    assert.equal(connected.summary.access.connection_id, 1);
    assert.ok(await readConnectionSecret(secret) === token);
    const verified = await runConnectCli(["verify", ...args], io);
    assert.equal(verified.summary.access.connection_id, 1);
    console.log("Packaged Linker startup, runtime proof, token file and connection verification passed");
  } finally {
    if (child.exitCode === null) child.kill();
    await stopped;
  }
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
