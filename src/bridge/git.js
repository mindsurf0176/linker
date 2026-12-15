import { inspectWorktree, readGit, shareable } from "../git-scope.js";
import { repoSchema } from "./schema.js";

const objectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const incomplete = () => ({ paths: [], truncated: false, partial: true, commit_count: null });

export function snapshot(root) {
  return readGit(root, inspectWorktree).catch(() => null);
}

export async function originRepo(root) {
  return readGit(root, async git => {
    // Reject credentials, alternate hosts, path escapes and ambiguous multiple
    // origins. Never include the local URL in an error or a handoff.
    const url = (await git("remote", "get-url", "--all", "origin")).replace(/\r?\n$/, "").toLowerCase();
    const match = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([a-z0-9-]+\/[a-z0-9_.-]+)\/?$/.exec(url);
    const slug = match?.[1].replace(/\.git$/, "");
    return repoSchema.safeParse(slug).success ? slug : null;
  }).catch(() => null);
}

export async function matchesOrigin(root, repo) {
  return repoSchema.safeParse(repo).success && await originRepo(root) === repo.toLowerCase();
}

// Verify every parent before gathering names. Rewrites, merges, shallow
// boundaries and a missing base must not turn a comparison into a repo dump.
async function committed(git, from, to) {
  if (from === to) return { names: [], count: 0 };
  if (!to || (!from && (await git("rev-parse", "--is-shallow-repository")).trim() !== "false")) return null;
  const range = from ? [to, "^" + from] : [to];
  const lines = (await git("rev-list", "--first-parent", "--parents", "--max-count=101", ...range)).trim().split("\n");
  if (lines.length > 100) return null;
  let expected = to;
  for (const line of lines) {
    const [sha, parent, extra] = line.split(" ");
    if (sha !== expected || extra || (parent && !objectId.test(parent))) return null;
    expected = parent ?? null;
  }
  if (expected !== from) return null;
  // Include paths changed and reverted between snapshots. Never read commit
  // subjects, file contents, external diff output or text conversion results.
  const names = await git("log", "--format=", "--no-show-signature", "--no-notes", "--no-renames", "--no-ext-diff", "--no-textconv",
    "--ignore-submodules=all", "--name-only", "-z", "--root", "--first-parent", ...range);
  return { names: names.split("\0").filter(path => path && shareable(path)), count: lines.length };
}

export async function changes(root, base) {
  if (!base || !Array.isArray(base.dirty)) return incomplete();
  const local = Object.hasOwn(base, "branch");
  if (!(local && base.head_sha === null) &&
      (typeof base.head_sha !== "string" || !objectId.test(base.head_sha))) return incomplete();
  return readGit(root, async git => {
    const current = await inspectWorktree(git);
    // Detached checkouts and redacted branch names both have a null branch.
    // A different HEAD could be unrelated work on a different checkout.
    if (local && (current.branch !== base.branch ||
        (current.branch === null && current.head_sha !== base.head_sha))) return incomplete();
    const history = await committed(git, base.head_sha, current.head_sha);
    if (!history) return incomplete();
    // A marker from GitHub has no trustworthy baseline for local dirty files.
    const paths = new Set(history.names);
    if (local) for (const path of current.dirty) paths.add(path);
    for (const path of base.dirty) paths.delete(path);
    return { paths: [...paths].sort().slice(0, 100), truncated: paths.size > 100,
      partial: false, commit_count: history.count };
  }).catch(incomplete);
}
