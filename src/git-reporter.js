import { changedPaths } from "./git-scope.js";

// One explicit start_work per stdio session. A new start or a task edit
// cancels the previous observation. Never infer task completion from inactivity.
export function gitReporter({ root, repoId, report, scan = changedPaths, interval = 5000 }) {
  let current;
  function stop() {
    if (current) clearInterval(current.timer);
    current = undefined;
  }
  async function refresh(session) {
    if (current !== session) return;
    if (Date.now() >= session.deadline) return stop();
    if (session.pending) return session.pending;
    session.pending = (async () => {
      const changed = await scan(root);
      if (current !== session) return;
      const paths = [];
      let bytes = 0;
      let truncated = false;
      for (const path of changed) {
        if (session.baseline.has(path)) continue;
        bytes += Buffer.byteLength(JSON.stringify(path)) + 1;
        if (paths.length >= 100 || bytes > 14000) { truncated = true; break; }
        paths.push(path);
      }
      const snapshot = JSON.stringify({ paths, truncated });
      if (snapshot === session.last) return;
      const response = await report({
        id: session.id, expected_revision: session.revision, repo_id: repoId, paths, truncated,
      }, session.token);
      if (response.isError) throw new Error();
      session.last = snapshot;
    })().catch(() => {
      if (current === session) stop();
    }).finally(() => { session.pending = null; });
    return session.pending;
  }
  return {
    stop,
    get watching() { return Boolean(current); },
    async before(name, args) {
      if (name === "start_work") {
        if (!args.resources.some(r => r.repo_id === repoId)) return null;
        try { return new Set(await scan(root)); } catch { return null; }
      }
      if (name === "finish_work" && current?.id === args.id) {
        const session = current;
        await session.pending;
        await refresh(session);
      }
    },
    after(name, args, result, token, baseline) {
      // An acceptance starts separate work. Never attribute its edits to the previous task.
      if (name === "respond_work_request" && result.task) {
        stop();
        return "inactive";
      }
      if (name === "start_work") {
        if (current?.id === result.task.id && current.token === token) return "watching";
        stop();
        if (!baseline) return "inactive";
        const session = { id: result.task.id, revision: result.task.revision, token, baseline,
          deadline: Date.now() + 2 * 60 * 60 * 1000, last: JSON.stringify({ paths: [], truncated: false }) };
        current = session;
        session.timer = setInterval(() => refresh(session), interval);
        session.timer.unref();
        return "watching";
      }
      if (current && current.id === args.id && ["finish_work", "update_task", "append_task_entry"].includes(name)) stop();
    },
  };
}
