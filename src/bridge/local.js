import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { key } from "../handoff.js";
import { markerSchema, schemas } from "./schema.js";
import { changes, matchesOrigin, snapshot } from "./git.js";

const ttl = 120000;
const maxBytes = 2 * 1024 * 1024;
const hash = value => createHash("sha256").update(value).digest("hex").slice(0, 32);
const unavailable = () => Object.assign(new Error("LOCAL_STATE_UNAVAILABLE"), { code: "LOCAL_STATE_UNAVAILABLE" });
const claimSchema = z.object({
  request_key: key,
  target: markerSchema.shape.target,
  resources: z.array(schemas.check_scope_overlap.shape.paths.element).max(100),
  baseline: markerSchema.shape.git.omit({ base_sha: true }).extend({
    dirty: z.array(markerSchema.shape.files.shape.paths.element).max(100000),
  }).nullable(),
  started_at: z.string().datetime(),
  seen: z.number().int().nonnegative(),
}).strict();

function privateEntry(stat) {
  return process.platform === "win32" || (stat.uid === process.getuid() && (stat.mode & 0o077) === 0);
}

async function readClaim(path, now) {
  let handle;
  try {
    const named = await lstat(path);
    if (!named.isFile() || !privateEntry(named) || named.size > maxBytes) throw unavailable();
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = await handle.stat();
    // Another adapter can atomically replace its own file between lstat and open.
    if (!stat.isFile() || stat.size > maxBytes || !privateEntry(stat)) throw unavailable();
    const data = claimSchema.parse(JSON.parse(await handle.readFile("utf8")));
    return Math.abs(now() - data.seen) < ttl ? data : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw unavailable();
  } finally { await handle?.close(); }
}

async function save(path, value) {
  const data = JSON.stringify(value);
  if (Buffer.byteLength(data) > maxBytes) throw unavailable();
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, data, { mode: 0o600, flag: "wx" });
    await rename(temp, path);
  } finally { await unlink(temp).catch(() => {}); }
}

// Each adapter owns a distinct file per worktree and target. No shared
// read-modify-write registry, and no absolute paths or tokens in the record.
export function createLocal({ root = process.cwd(), dir = join(homedir(), ".local", "share", "linker", "bridge"),
  sessionId = randomUUID(), now = Date.now } = {}) {
  if (!isAbsolute(dir) || !isAbsolute(root)) throw unavailable();
  const owner = hash(JSON.stringify([resolve(root), sessionId]));
  const prefix = repo => hash(repo.toLowerCase()) + "-";
  const file = (repo, target) => join(dir, prefix(repo) + owner + "-" + hash(JSON.stringify([target.kind, target.number])) + ".json");
  const owned = new Set();
  let timer, closed = false, queue = Promise.resolve();

  // A heartbeat already in flight must never recreate a released claim.
  function run(operation, create = false) {
    const next = queue.then(async () => {
      if (create) await mkdir(dir, { recursive: true, mode: 0o700 });
      const stat = await lstat(dir).catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      if (stat && (!stat.isDirectory() || !privateEntry(stat))) throw unavailable();
      return operation();
    }).catch(() => { throw unavailable(); });
    queue = next.catch(() => {});
    return next;
  }

  function unwatch(path) {
    owned.delete(path);
    if (!owned.size) { clearInterval(timer); timer = undefined; }
  }
  function watch(path) {
    owned.add(path);
    timer ??= setInterval(() => {
      for (const name of owned) {
        run(async () => {
          if (closed || !owned.has(name)) return;
          const claim = await readClaim(name, now);
          if (!claim) return unwatch(name);
          await save(name, { ...claim, seen: now() });
        }).catch(() => unwatch(name));
      }
    }, ttl / 3);
    timer.unref();
  }

  return {
    snapshot: () => snapshot(root),
    changes: base => changes(root, base),
    matchesOrigin: repo => matchesOrigin(root, repo),
    current: (repo, target) => run(() => readClaim(file(repo, target), now)),
    claim: (repo, target, resources, baseline, request_key) => run(async () => {
      if (closed) throw unavailable();
      const path = file(repo, target);
      const seen = now();
      const previous = await readClaim(path, now);
      const data = claimSchema.parse({
        request_key: request_key ?? previous?.request_key ?? randomUUID(), target, resources,
        baseline: previous ? previous.baseline : baseline,
        started_at: previous?.started_at ?? new Date(seen).toISOString(), seen,
      });
      await save(path, data);
      if (!closed) watch(path);
      return data;
    }, true),
    release: (repo, target, expectedKey) => run(async () => {
      const path = file(repo, target);
      if (expectedKey && (await readClaim(path, now))?.request_key !== expectedKey) return false;
      unwatch(path);
      await unlink(path).catch(error => { if (error.code !== "ENOENT") throw error; });
      return true;
    }),
    others: repo => run(async () => {
      const claims = [];
      const scope = prefix(repo);
      const names = await readdir(dir).catch(error => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
      for (const name of names.sort()) {
        if (!name.startsWith(scope) || name.startsWith(scope + owner + "-") || !name.endsWith(".json")) continue;
        const data = await readClaim(join(dir, name), now);
        if (!data) continue;
        const { target, request_key, resources, started_at } = data;
        claims.push({ target, request_key, resources, started_at });
      }
      return claims;
    }),
    close() {
      closed = true;
      clearInterval(timer);
      owned.clear();
      return queue;
    },
  };
}
