import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deriveRepoId, discoverGitProjects } from "../src/project-discovery.js";

function initGitRepo(dir, { branch = "main", remote, dirty = [], commitMessage, worklog } = {}) {
  mkdirSync(dir, { recursive: true });
  assert.equal(spawnSync("git", ["init", "-q", "-b", branch, dir]).status, 0);
  assert.equal(spawnSync("git", ["-C", dir, "config", "user.email", "dev@example.com"]).status, 0);
  assert.equal(spawnSync("git", ["-C", dir, "config", "user.name", "Dev"]).status, 0);
  if (remote) {
    assert.equal(spawnSync("git", ["-C", dir, "remote", "add", "origin", remote]).status, 0);
  }
  if (commitMessage) {
    writeFileSync(join(dir, "README.md"), "hello\n");
    assert.equal(spawnSync("git", ["-C", dir, "add", "README.md"]).status, 0);
    assert.equal(spawnSync("git", ["-C", dir, "commit", "-q", "-m", commitMessage]).status, 0);
  }
  for (const rel of dirty) writeFileSync(join(dir, rel), "change\n");
  if (worklog) writeFileSync(join(dir, "WORKLOG.md"), worklog);
}

test("deriveRepoId extracts valid IDs from remote slugs or folder names", () => {
  assert.equal(deriveRepoId("mindsurf0176/linker", "decision-mcp"), "linker");
  assert.equal(deriveRepoId(null, "My App (v2)"), "My-App-v2");
  assert.equal(deriveRepoId(null, ".."), "repo");
  assert.equal(deriveRepoId(null, "!!!"), "repo");
  assert.ok(deriveRepoId(null, "a".repeat(120)).length <= 80);
});

test("discoverGitProjects finds unlinked repos, prioritizes Orca and dirty work, and skips symlinks/node_modules", async (t) => {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "linker-discovery-")));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const projectsRoot = join(sandbox, "Projects");
  const linkedRepo = join(sandbox, "External", "already-linked");
  const siblingRepo = join(sandbox, "External", "sibling-repo");
  const dirtyRepo = join(projectsRoot, "dirty-repo");
  const cleanRepo = join(projectsRoot, "nested", "clean-repo");
  const orcaRepo = join(projectsRoot, "orca-repo");
  const ignoredHidden = join(projectsRoot, ".hidden-repo");
  const ignoredNodeModules = join(projectsRoot, "node_modules", "pkg-repo");
  const symlinkTarget = join(sandbox, "symlink-target-repo");

  initGitRepo(linkedRepo, { commitMessage: "init linked" });
  initGitRepo(siblingRepo, { branch: "feat/api", commitMessage: "init sibling", remote: "https://github.com/org/sibling-app.git" });
  initGitRepo(dirtyRepo, { branch: "main", commitMessage: "init dirty", dirty: ["index.js"], worklog: "## Today\n" });
  initGitRepo(cleanRepo, { branch: "main", commitMessage: "init clean" });
  initGitRepo(orcaRepo, { branch: "main", commitMessage: "init orca" });
  initGitRepo(ignoredHidden, { commitMessage: "hidden" });
  initGitRepo(ignoredNodeModules, { commitMessage: "nm" });
  initGitRepo(symlinkTarget, { commitMessage: "sym" });

  // Make cleanRepo slightly older than dirtyRepo
  const past = new Date("2026-01-01T00:00:00Z");
  utimesSync(join(cleanRepo, ".git"), past, past);

  if (process.platform !== "win32") {
    symlinkSync(symlinkTarget, join(projectsRoot, "linked-sym-repo"));
    symlinkSync(join(orcaRepo, "README.md"), join(orcaRepo, "WORKLOG.md"));
  }

  const found = await discoverGitProjects({
    linkedPaths: [linkedRepo],
    roots: [projectsRoot],
    home: sandbox,
    orcaWorktrees: async () => [orcaRepo],
  });

  const names = found.map((item) => item.name);
  assert.ok(!names.includes("already-linked"));
  assert.ok(!names.includes(".hidden-repo"));
  assert.ok(!names.includes("pkg-repo"));
  assert.ok(!names.includes("linked-sym-repo"));

  assert.equal(found[0].name, "orca-repo");
  assert.equal(found[0].fromOrca, true);
  assert.equal(found[0].hasWorklog, false);
  assert.equal(found[1].name, "dirty-repo");
  assert.equal(found[1].dirtyCount, 2);
  assert.equal(found[1].hasWorklog, true);
  assert.equal(found[1].branch, "main");
  assert.ok(names.includes("sibling-repo"));
  assert.ok(names.includes("clean-repo"));

  const sibling = found.find((item) => item.name === "sibling-repo");
  assert.equal(sibling.repo, "org/sibling-app");
  assert.equal(sibling.repoId, "sibling-app");
  assert.equal(sibling.parentHint, "External");

  const clean = found.find((item) => item.name === "clean-repo");
  assert.equal(clean.dirtyCount, 0);
  assert.equal(clean.hasWorklog, false);

  const limited = await discoverGitProjects({
    linkedPaths: [linkedRepo],
    roots: [projectsRoot],
    home: sandbox,
    orcaWorktrees: async () => [orcaRepo],
    maxResults: 2,
  });
  assert.equal(limited.length, 2);
});
