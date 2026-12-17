import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { devNull } from "node:os";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";
import { resourceSchema } from "./handoff.js";

const execute = promisify(execFile);
const sensitive = [
  /^(?:\.git|\.ssh|\.aws|\.azure|\.kube|\.gnupg|\.docker|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.htpasswd)$/i,
  /(?:^|\.)env(?:rc)?(?:[._-]|$)/i,
  /(?:^|[._-])(?:credentials?|secrets?|tokens?|passwords?|private[-_]?key|service[-_]?account)(?:[._-]|$)/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:[._-]|$)/i,
  /\.(?:pem|key|p12|pfx|der|jks|keystore|gpg|db[0-9]*|sqlite[0-9]*)(?:[._-]|$)/i,
];

export function shareable(path) {
  if (/[\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffd]/u.test(path)) return false;
  if (!resourceSchema.shape.path.safeParse(path).success) return false;
  return !path.split("/").some(part => sensitive.some(pattern => pattern.test(part)));
}

// A status refresh can run configured clean/process filters. Disable external
// drivers for this probe only. Read key names, never configuration values.
export function disableFilters(names) {
  const drivers = new Set();
  for (const name of names.split("\0")) {
    const match = /^filter\.(.*)\.(?:clean|process|smudge)$/is.exec(name);
    if (!match) continue;
    if (!/^[a-z0-9_.-]{1,128}$/i.test(match[1])) throw new Error();
    drivers.add(match[1]);
  }
  return [...drivers].flatMap(id => ["-c", `filter.${id}.process=`, "-c", `filter.${id}.clean=`, "-c", `filter.${id}.required=false`]);
}

export async function readGit(root, inspect) {
  try {
    if (!isAbsolute(root)) throw new Error();
    const cwd = await realpath(root);
    const env = Object.fromEntries(["PATH", "HOME", "USERPROFILE", "XDG_CONFIG_HOME", "SystemRoot", "WINDIR", "TEMP", "TMP"]
      .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
    Object.assign(env, { GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" });
    const git = async (...args) => {
      const { stdout } = await execute("git", ["--no-optional-locks", "-C", cwd, "-c", "core.fsmonitor=false",
        "-c", `core.hooksPath=${devNull}`, ...args], {
        env, shell: false, windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024,
      });
      return stdout;
    };
    const top = (await git("rev-parse", "--show-toplevel")).replace(/\r?\n$/, "");
    if (!isAbsolute(top) || await realpath(top) !== cwd) throw new Error();
    return await inspect(git);
  } catch {
    // Child process errors include command arguments and local filesystem data.
    throw new Error("GIT_SCOPE_UNAVAILABLE");
  }
}

export async function inspectWorktree(git) {
  const filters = disableFilters(await git("config", "--null", "--name-only", "--list"));
  // Read branch, HEAD and changed paths together. No rename collapsing: a
  // move contributes both the deleted and added path.
  const output = await git(...filters, "status", "--porcelain=v2", "--branch", "--no-ahead-behind",
    "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=all");
  const paths = new Set();
  let branch, oid;
  for (const record of output.split("\0")) {
    if (!record) continue;
    if (record.startsWith("# ")) {
      if (record.startsWith("# branch.head ")) branch = record.slice("# branch.head ".length);
      if (record.startsWith("# branch.oid ")) oid = record.slice("# branch.oid ".length);
      continue;
    }
    // Porcelain v2 has 8 fixed fields for tracked paths, 10 for unmerged
    // ones. Consume exactly one separator to preserve spaces in names.
    const match = /^(?:\? |1 (?:[^ ]+ ){7}|u (?:[^ ]+ ){9})(.*)$/s.exec(record);
    if (!match) throw new Error();
    if (shareable(match[1])) paths.add(match[1]);
  }
  if (!branch || !oid || (oid !== "(initial)" && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid))) throw new Error();
  return {
    branch: branch !== "(detached)" && branch.length <= 128 && shareable(branch) ? branch : null,
    head_sha: oid === "(initial)" ? null : oid,
    dirty: [...paths].sort(),
  };
}

export async function changedPaths(root) {
  return (await readGit(root, inspectWorktree)).dirty;
}
