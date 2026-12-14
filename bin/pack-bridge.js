import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import bridge from "../src/bridge/metadata.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };

// npm implicitly packs the root Electron main even with a files allowlist.
// Stage only the CLI and its runtime imports, leaving desktop metadata intact.
const out = resolve(process.argv[2] ?? "dist");
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(out, "bridge-pack-"));
const files = [
  "LICENSE", "bin/linker-bridge.js", "src/bridge/metadata.json", "docs/v0.5-handoff-bridge.md",
  "src/connection-policy.cjs", "src/git-scope.js", "src/github-links.js", "src/handoff.js", "src/i18n.js",
  ...["comment", "gh", "git", "local", "publish", "redact", "render", "schema", "service", "tool"]
    .map(name => "src/bridge/" + name + ".js"),
];
try {
  for (const file of files) {
    const dest = join(stage, file);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file, dest);
  }
  for (const name of ["README.md", "README.ko.md"]) {
    const text = readFileSync(name, "utf8");
    const start = text.indexOf('<a id="bridge">');
    const end = text.indexOf("## v0.4.0", start);
    if (start < 0 || end < 0) throw new Error("Missing bridge setup instructions in " + name);
    writeFileSync(join(stage, name), text.slice(start, end).trimEnd() + "\n");
  }
  const { type, bin, dependencies, engines, license, repository } = pkg;
  const metadata = { ...bridge, private: true,
    type, bin, dependencies, engines, license, repository, files };
  writeFileSync(join(stage, "package.json"), JSON.stringify(metadata, null, 2) + "\n");
  execFileSync(process.execPath, [process.env.npm_execpath, "pack", "--ignore-scripts", "--pack-destination", out],
    { cwd: stage, stdio: "inherit" });
} finally { rmSync(stage, { recursive: true, force: true }); }
