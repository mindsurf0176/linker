// Exercise the actual Windows PowerShell command with synthetic files only.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { aclEnvironment } from "../src/windows-acl-env.js";

const SystemRoot = process.env.SystemRoot;
const directory = mkdtempSync(join(process.env.LOCALAPPDATA, "linker permissions "));
const command = readFileSync(new URL("../src/windows-token-acl.ps1", import.meta.url), "utf8");
function check(path, policy) {
  const start = Date.now();
  const result = spawnSync(join(SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command], {
      env: aclEnvironment(path, policy), stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8", timeout: 5000,
    });
  console.log(policy, Date.now() - start, result.status, result.stdout.trim(), result.error?.code);
  if (result.stderr) console.log("PowerShell diagnostic bytes", result.stderr.length);
  if (result.error) throw new Error(result.error.code);
  return result.status === 0 && JSON.parse(result.stdout).ok;
}
try {
  const runtime = join(directory, "runtime.json");
  const token = join(directory, ".test.1234567890abcdef12345678.tmp");
  writeFileSync(runtime, "{}");
  writeFileSync(token, "");
  assert.equal(check(runtime, "new-token"), false, "existing runtime must not be modified");
  const restricted = check(token, "new-token");
  const readable = check(token, "token");
  assert.equal(check(runtime, "token"), false, "inherited ACL accepted for a token");
  assert.ok(restricted && readable, "restricted token ACL not usable");
  assert.equal(check(token, "runtime"), true, "restricted runtime ACL not usable");
  writeFileSync(token, "synthetic");
  assert.equal(check(token, "new-token"), false, "nonempty file must not be modified");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
