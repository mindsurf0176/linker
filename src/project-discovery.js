import { execFile } from "node:child_process";
import { lstat, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { originRepo } from "./bridge/git.js";
import { inspectWorktree, readGit } from "./git-scope.js";

const execFileAsync = promisify(execFile);
const ORCA_CLI = "/Applications/Orca.app/Contents/Resources/bin/orca";
const STANDARD_DEV_ROOTS = [
  "Projects", "projects",
  "Workspace", "workspace",
  "Work", "work",
  "Dev", "dev",
  "Code", "code",
  "src", "repos", "git", "GitHub",
  join("Documents", "GitHub"),
  join("Documents", "Projects"),
  "Desktop",
];
const SKIP_DIRS = new Set([
  "node_modules", "dist", "build", "target", "vendor",
  "Library", "AppData", "venv",
]);

function sanitizeRepoId(value) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9_.-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);
  if (!cleaned || cleaned === "." || cleaned === ".." || !/^[A-Za-z0-9_.-]{1,80}$/.test(cleaned)) return "";
  return cleaned;
}

export function deriveRepoId(repoSlug, folderName) {
  if (typeof repoSlug === "string" && repoSlug.trim()) {
    const tail = repoSlug.trim().split("/").at(-1);
    const fromSlug = sanitizeRepoId(tail);
    if (fromSlug) return fromSlug;
  }
  const fromFolder = sanitizeRepoId(folderName);
  return fromFolder || "repo";
}

async function defaultOrcaWorktrees(platform) {
  if (platform !== "darwin") return [];
  try {
    const { stdout } = await execFileAsync(ORCA_CLI, ["agent", "list", "--environment", "local", "--json"], {
      timeout: 2000,
      maxBuffer: 2 * 1024 * 1024,
      cwd: "/",
      env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin:/usr/local/bin" },
    });
    const parsed = JSON.parse(stdout);
    if (!parsed?.ok || !Array.isArray(parsed?.result?.agents)) return [];
    const paths = [];
    for (const item of parsed.result.agents) {
      if (item?.hostId !== "local") continue;
      const match = /^[^:]+::(\/.*)$/u.exec(item.worktreeId);
      if (match?.[1]) paths.push(match[1]);
    }
    return paths;
  } catch {
    return [];
  }
}

async function defaultInspectGit(root) {
  return readGit(root, async (git) => {
    const wt = await inspectWorktree(git);
    const lastActivityAt = await git("log", "-1", "--no-show-signature", "--format=%cI")
      .then((out) => {
        const iso = out.trim();
        return iso && Number.isFinite(Date.parse(iso)) ? iso : null;
      })
      .catch(() => null);
    return { ...wt, lastActivityAt };
  });
}

async function defaultCheckWorklog(root) {
  try {
    const info = await lstat(join(root, "WORKLOG.md"));
    return !info.isSymbolicLink() && info.isFile();
  } catch {
    return false;
  }
}

function shouldSkipDirName(name) {
  return !name || name.startsWith(".") || SKIP_DIRS.has(name);
}

async function nonSymlinkDir(dir) {
  try {
    const info = await lstat(dir);
    if (info.isSymbolicLink() || !info.isDirectory()) return null;
    return await realpath(dir);
  } catch {
    return null;
  }
}

export async function discoverGitProjects({
  linkedPaths = [],
  roots,
  home = homedir(),
  platform = process.platform,
  maxResults = 12,
  maxDirs = 200,
  orcaWorktrees,
  inspectGit = defaultInspectGit,
  readOrigin = originRepo,
  checkWorklog = defaultCheckWorklog,
} = {}) {
  const linkedSet = new Set(
    await Promise.all(linkedPaths.filter((p) => typeof p === "string" && p).map((p) => realpath(p).catch(() => p))),
  );
  const homeReal = home ? await realpath(home).catch(() => home) : null;

  const orcaRaw = await Promise.resolve((orcaWorktrees ?? (() => defaultOrcaWorktrees(platform)))()).catch(() => []);
  const orcaPaths = new Set();
  for (const raw of Array.isArray(orcaRaw) ? orcaRaw : []) {
    if (typeof raw !== "string" || !raw) continue;
    const real = await nonSymlinkDir(raw);
    if (real) orcaPaths.add(real);
  }

  const seenDirs = new Set();
  const seenRepos = new Set();
  const candidates = [];
  let visited = 0;

  async function inspectCandidate(dir, fromOrca = false) {
    const canonical = await nonSymlinkDir(dir);
    if (!canonical) return false;
    let gitInfo;
    try {
      gitInfo = await lstat(join(canonical, ".git"));
      if (gitInfo.isSymbolicLink() || (!gitInfo.isDirectory() && !gitInfo.isFile())) return false;
    } catch {
      return false;
    }
    if (linkedSet.has(canonical) || seenRepos.has(canonical)) return true;
    seenRepos.add(canonical);

    const wt = await inspectGit(canonical).catch(() => null);
    if (!wt) return true;
    const [repo, hasWorklog] = await Promise.all([
      Promise.resolve(readOrigin(canonical)).catch(() => null),
      Promise.resolve(checkWorklog(canonical)).catch(() => false),
    ]);
    const name = basename(canonical);
    const parent = dirname(canonical);
    const parentHint = parent && parent !== canonical ? basename(parent) : "";
    const lastActivityAt = wt.lastActivityAt || gitInfo.mtime?.toISOString?.() || "";
    candidates.push({
      path: canonical,
      name,
      parentHint,
      repo: repo || null,
      repoId: deriveRepoId(repo, name),
      branch: wt.branch || null,
      dirtyCount: Array.isArray(wt.dirty) ? wt.dirty.length : 0,
      hasWorklog: Boolean(hasWorklog),
      fromOrca: Boolean(fromOrca || orcaPaths.has(canonical)),
      lastActivityAt,
    });
    return true;
  }

  async function scanDir(dir, depth) {
    if (visited >= maxDirs) return;
    const canonical = await nonSymlinkDir(dir);
    if (!canonical || seenDirs.has(canonical)) return;
    seenDirs.add(canonical);
    visited++;

    if (await inspectCandidate(canonical, orcaPaths.has(canonical))) return;
    if (depth <= 0 || visited >= maxDirs) return;

    let entries;
    try {
      entries = await readdir(canonical, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= maxDirs) break;
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      if (shouldSkipDirName(entry.name)) continue;
      await scanDir(join(canonical, entry.name), depth - 1);
    }
  }

  for (const orcaDir of orcaPaths) {
    if (visited >= maxDirs) break;
    visited++;
    await inspectCandidate(orcaDir, true);
  }

  for (const linked of linkedSet) {
    if (visited >= maxDirs) break;
    const parent = dirname(linked);
    const parentReal = parent && parent !== linked ? await nonSymlinkDir(parent) : null;
    if (!parentReal || parentReal === dirname(parentReal) || (homeReal && parentReal === homeReal)) continue;
    await scanDir(parentReal, 1);
  }

  const scanRoots = Array.isArray(roots)
    ? roots
    : home
      ? STANDARD_DEV_ROOTS.map((rel) => join(home, rel))
      : [];
  for (const root of scanRoots) {
    if (visited >= maxDirs) break;
    await scanDir(root, 2);
  }

  candidates.sort((a, b) =>
    Number(b.fromOrca) - Number(a.fromOrca)
    || Number(b.dirtyCount > 0) - Number(a.dirtyCount > 0)
    || String(b.lastActivityAt).localeCompare(String(a.lastActivityAt))
    || a.name.localeCompare(b.name)
  );
  return candidates.slice(0, maxResults);
}
