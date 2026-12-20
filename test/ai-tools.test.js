import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AI_TOOLS, MCP_CLIENT_IDS, discoverAiTools, findExecutable, resolveToolInstall, searchDirs } from "../src/ai-tools.js";

test("discoverAiTools returns all 8 tools with safe metadata only", async () => {
  const existing = new Set(["/opt/homebrew/bin/codex", "/Users/dev/.local/bin/claude"]);
  const apps = new Set(["/Applications/Orca.app", "/Applications/Cursor.app"]);
  const tools = await discoverAiTools({
    platform: "darwin",
    home: "/Users/dev",
    env: { PATH: "/usr/bin:/bin" },
    checkPath: async (file) => existing.has(file),
    checkApp: async (appPath) => apps.has(appPath),
  });
  assert.equal(tools.length, AI_TOOLS.length);
  assert.equal(tools.length, 8);
  assert.deepEqual([...MCP_CLIENT_IDS], ["codex", "claude", "cursor", "gemini", "opencode"]);
  for (const item of tools) {
    assert.deepEqual(Object.keys(item).sort(), ["id", "installed", "kind", "mcpSupported", "name"]);
    assert.equal(typeof item.installed, "boolean");
  }
  const byId = new Map(tools.map((t) => [t.id, t]));
  for (const id of ["codex", "claude", "cursor", "gemini", "opencode"]) {
    assert.equal(byId.get(id).mcpSupported, true, `${id} should support MCP`);
  }
  for (const id of ["orca", "kiro", "copilot"]) {
    assert.equal(byId.get(id).mcpSupported, false, `${id} should not claim MCP support`);
  }
  assert.equal(byId.get("codex").installed, true);
  assert.equal(byId.get("claude").installed, true);
  assert.equal(byId.get("orca").installed, true);
  assert.equal(byId.get("orca").kind, "app");
  assert.equal(byId.get("cursor").installed, true);
  assert.equal(byId.get("gemini").installed, false);
  assert.equal(byId.get("opencode").installed, false);

  // resolveToolInstall checks binaries, macOS app fallback, and custom findBin isolation
  assert.deepEqual(await resolveToolInstall("cursor", {
    platform: "darwin",
    home: "/Users/dev",
    env: {},
    checkPath: async () => false,
    checkApp: async (p) => p === "/Applications/Cursor.app",
  }), { installed: true, binPath: null });
  assert.deepEqual(await resolveToolInstall("cursor", {
    platform: "darwin",
    home: "/Users/dev",
    env: {},
    findBin: async () => null,
  }), { installed: false, binPath: null });
  assert.deepEqual(await resolveToolInstall("gemini", {
    platform: "darwin",
    home: "/Users/dev",
    env: {},
    findBin: async (bin) => bin === "gemini" ? "/opt/homebrew/bin/gemini" : null,
  }), { installed: true, binPath: "/opt/homebrew/bin/gemini" });
});

test("searchDirs deduplicates platform paths, filters relative entries and excludes node_modules", () => {
  const unixDirs = searchDirs({
    platform: "darwin",
    home: "/Users/alice",
    env: { PATH: "relative/bin:/Users/alice/.local/bin:/tmp/app/node_modules/.bin:/tmp/app/node_modules:/opt/custom/bin" },
  });
  assert.ok(unixDirs.includes("/Users/alice/.local/bin"));
  assert.ok(unixDirs.includes("/opt/custom/bin"));
  assert.ok(!unixDirs.some((d) => d.includes("node_modules")));
  assert.ok(!unixDirs.includes("relative/bin"));
  assert.equal(new Set(unixDirs).size, unixDirs.length);

  const winDirs = searchDirs({
    platform: "win32",
    home: "C:\\Users\\alice",
    env: {
      APPDATA: "C:\\Users\\alice\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
      PATH: "C:\\repo\\node_modules\\.bin;C:\\Tools\\bin;C:\\Users\\alice\\AppData\\Roaming\\npm",
    },
  });
  assert.ok(winDirs.includes("C:\\Users\\alice\\AppData\\Roaming\\npm"));
  assert.ok(winDirs.includes("C:\\Users\\alice\\AppData\\Local\\Programs"));
  assert.ok(winDirs.includes("C:\\Tools\\bin"));
  assert.ok(!winDirs.some((d) => /node_modules/i.test(d)));
});

test("findExecutable verifies real executable files and supports Windows extensions", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "linker-ai-tools-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const binDir = join(dir, "bin");
  mkdirSync(binDir, { recursive: true });
  const execFile = join(binDir, "linker-test-exec");
  const nonExecFile = join(binDir, "linker-test-nonexec");
  const subDir = join(binDir, "linker-test-dir");
  writeFileSync(execFile, "#!/bin/sh\n");
  chmodSync(execFile, 0o755);
  writeFileSync(nonExecFile, "#!/bin/sh\n");
  chmodSync(nonExecFile, 0o644);
  mkdirSync(subDir);

  assert.equal(await findExecutable("linker-test-exec", { platform: "darwin", home: dir, env: { PATH: binDir } }), execFile);
  if (process.platform !== "win32") {
    assert.equal(await findExecutable("linker-test-nonexec", { platform: "darwin", home: dir, env: { PATH: binDir } }), null);
  }
  assert.equal(await findExecutable("linker-test-dir", { platform: "darwin", home: dir, env: { PATH: binDir } }), null);
  assert.equal(await findExecutable("../linker-test-exec", { platform: "darwin", home: dir, env: { PATH: binDir } }), null);

  const winMatched = await findExecutable("codex", {
    platform: "win32",
    home: "C:\\Users\\alice",
    env: { APPDATA: "C:\\Users\\alice\\AppData\\Roaming", PATH: "" },
    checkPath: async (file) => file === "C:\\Users\\alice\\AppData\\Roaming\\npm\\codex.cmd",
  });
  assert.equal(winMatched, "C:\\Users\\alice\\AppData\\Roaming\\npm\\codex.cmd");
});
