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
  if (result.error) {
    // Isolate startup delays from script/ACL failures on a fresh runner.
    const ps = join(SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
    const env = aclEnvironment(path, policy);
    const probe = (label, candidate, script) => {
      const started = Date.now();
      const run = spawnSync(ps, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
        env: candidate, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 12000,
      });
      console.log(label, Date.now() - started, run.status, run.stdout.trim(), run.error?.code);
    };
    probe("startup", env, "[Console]::WriteLine(42)");
    probe("acl", env, "[Console]::WriteLine(42)\n" + command.replaceAll("\r", ""));
    if (process.env.GITHUB_ACTIONS) {
      probe("runner", { ...process.env, LINKER_ACL_FILE: path, LINKER_ACL_POLICY: policy }, command);
    }
    throw new Error(result.error.code);
  }
  return result.status === 0 && JSON.parse(result.stdout).ok;
}
try {
  const runtime = join(directory, "runtime.json");
  const token = join(directory, ".test.1234567890abcdef12345678.tmp");
  writeFileSync(runtime, "{}");
  writeFileSync(token, "");
  const inherited = check(runtime, "runtime");
  const restricted = check(token, "new-token");
  const readable = check(token, "token");
  assert.equal(check(runtime, "token"), false, "inherited ACL accepted for a token");
  assert.ok(restricted && readable, "restricted token ACL not usable");
  assert.ok(inherited, "default runtime ACL not usable");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
