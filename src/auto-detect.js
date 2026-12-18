import { randomUUID } from "node:crypto";
import { changedPaths, shareable } from "./git-scope.js";

// Observe new dirty paths, never contents. Rebaseline after explicit task
// tracking, so its edits cannot surface again as unrelated new work.
export function autoDetect({ root, repoId, readToken, report, tracking, scan = changedPaths, now = Date.now, interval = 5000 }) {
  const session = randomUUID();
  let token, baseline, pending, timer, last = "", sent = 0, suspended = false, stopped = false, generation = 0;
  function stop() {
    stopped = true;
    clearInterval(timer);
  }
  async function tick() {
    const turn = generation;
    if (suspended && !last) return;
    const current = await readToken();
    token ??= current;
    if (!current || token !== current) return stop();
    const dirty = suspended ? [] : await scan(root);
    if (stopped || turn !== generation) return;
    if (!baseline && !suspended) baseline = new Set(dirty);
    const fresh = dirty.filter(path => !baseline.has(path) && shareable(path));
    const paths = [];
    let size = 0;
    for (const path of fresh) {
      size += Buffer.byteLength(JSON.stringify(path)) + 1;
      if (paths.length === 20 || size > 14000) break;
      paths.push(path);
    }
    const truncated = paths.length < fresh.length;
    const snapshot = paths.length ? JSON.stringify({ paths, truncated }) : "";
    if (snapshot === last && (!snapshot || now() - sent < 30000)) return;
    const response = await report({ session, repo_id: repoId, paths, truncated }, token);
    if (response.isError) return stop();
    last = snapshot;
    sent = now();
  }
  function refresh() {
    if (stopped) return;
    const watching = Boolean(tracking?.());
    if (suspended !== watching) {
      suspended = watching;
      generation++;
      baseline = undefined;
      if (pending) return pending.then(refresh);
    }
    if (!pending) pending = tick().catch(() => {
      // Retry transient Git/network failures. The server expires old reports.
    }).finally(() => { pending = null; });
    return pending;
  }
  timer = setInterval(refresh, interval);
  timer.unref();
  return {
    ready: refresh(), refresh, stop,
    syncTracking() {
      if (suspended !== Boolean(tracking?.())) return refresh();
    },
  };
}
