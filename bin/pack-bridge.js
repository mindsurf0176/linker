import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import bridge from "../src/bridge/metadata.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };
import { releaseNotes, bridgeSection } from "./bridge-release.js";

// npm implicitly packs the root Electron main even with a files allowlist.
// Stage only the CLI and its runtime imports, leaving desktop metadata intact.
const args = process.argv.slice(2);
const release = args[0] === "--release";
if (release) args.shift();
if (args.length > 1 || args[0]?.startsWith("-")) throw new Error("Expected one output directory.");
const notes = release && releaseNotes(readFileSync("CHANGELOG.md", "utf8"), bridge.version);
const out = resolve(args[0] ?? (release ? "dist/release" : "dist"));
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(out, "bridge-pack-"));
const files = [
  "LICENSE", "bin/linker-bridge.js", "src/bridge/metadata.json", "docs/v0.5-handoff-bridge.md",
  "src/connection-policy.cjs", "src/git-scope.js", "src/github-links.js", "src/handoff.js", "src/i18n.js",
  "src/client-registration.js", "docs/bridge-release.md",
  ...["comment", "gh", "git", "local", "pilot", "publish", "redact", "render", "schema", "service", "setup", "tool"]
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
    const section = bridgeSection(text, bridge.version);
    if (release && section.includes("<!-- bridge-")) throw new Error("Unreleased instructions in " + name);
    writeFileSync(join(stage, name), section.trimEnd() + "\n");
  }
  const { type, bin, dependencies, engines, license, repository } = pkg;
  const metadata = { ...bridge, private: !release,
    type, bin, dependencies, engines, license, repository, files };
  writeFileSync(join(stage, "package.json"), JSON.stringify(metadata, null, 2) + "\n");
  execFileSync(process.execPath, [process.env.npm_execpath, "pack", "--ignore-scripts", "--pack-destination", out],
    { cwd: stage, stdio: "inherit" });
  if (release) {
    const tarball = bridge.name + "-" + bridge.version + ".tgz";
    const digest = createHash("sha256").update(readFileSync(join(out, tarball))).digest("hex");
    writeFileSync(join(out, "SHA256SUMS.txt"), digest + "  " + tarball + "\n");
    writeFileSync(join(out, "release-notes.md"), notes + "\n");
  }
} finally { rmSync(stage, { recursive: true, force: true }); }
