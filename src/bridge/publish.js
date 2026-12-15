import { createHash, randomBytes } from "node:crypto";
import { mkdir, lstat, open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { parseComment, renderComment } from "./comment.js";

export function fail(code, details = {}) {
  throw Object.assign(new Error(code), { code, ...details });
}
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const sameBody = (actual, expected) => actual?.replaceAll("\r\n", "\n") === expected;
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stamp = row => row && hash([row.id, row.updated_at, row.body]);

export function activityTime(row) {
  const updated = Date.parse(row.updated_at);
  return Number.isFinite(updated) ? updated : Date.parse(row.created_at);
}

// An explicit reply can refer to an older handoff. Track both that revision
// and the most recent handoff so a new reply also invalidates approval.
function discussionStamp(rows, parentId) {
  const parent = rows.find(row => row.comment.id === parentId);
  return hash([stamp(parent?.comment), stamp(rows[0]?.comment)]);
}

// A machine-local lock serializes writes through cooperating adapters. It is
// not a GitHub transaction. Check the remote again after any mutation.
async function locked(dir, scope, operation) {
  const path = join(dir, hash(scope) + ".lock");
  let handle;
  try {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const stat = await lstat(dir);
    if (!stat.isDirectory() || (process.platform !== "win32" && (stat.uid !== process.getuid() || stat.mode & 0o077))) fail("LOCAL_STATE_UNAVAILABLE");
    handle = await open(path, "wx", 0o600);
  } catch (error) {
    fail(error.code === "EEXIST" ? "WRITE_BUSY" : "LOCAL_STATE_UNAVAILABLE");
  }
  try { return await operation(); }
  finally { await handle.close().catch(() => {}); await unlink(path).catch(() => {}); }
}

export function history(page, repo, target) {
  const rows = [];
  for (const comment of page.items) {
    const parsed = parseComment(comment, repo, target);
    if (parsed) rows.push({ ...parsed, comment });
  }
  return rows.sort((a, b) => activityTime(b.comment) - activityTime(a.comment)
    || b.comment.id - a.comment.id);
}

export function inspect(page, args, login) {
  if (page.partial) fail("PARTIAL_COMMENTS");
  const rows = history(page, args.repo, args.target);
  const valid = new Set(rows.map(row => row.comment.id));
  const unsafe = page.items.some(row => same(row.user?.login, login) && !valid.has(row.id)
    && row.body.includes("linker:handoff") && row.body.includes(args.request_key));
  if (unsafe) fail("MARKER_CONFLICT");
  const own = rows.filter(({ marker }) => same(marker.from, login) && marker.request_key === args.request_key);
  if (own.length > 1) fail("DUPLICATE", { comment_ids: own.map(row => row.comment.id) });
  const prior = args.previous_handoff_id;
  if (prior && (prior === own[0]?.comment.id || !valid.has(prior))) fail("INVALID_PARENT");
  return { existing: own[0], rows };
}

async function mutate(operation) {
  try { return await operation(); }
  catch (error) {
    if (["GH_PERMISSION", "GH_AUTH", "GH_RATE_LIMIT", "GH_NOT_FOUND", "GH_UNAVAILABLE"].includes(error.code)) throw error;
    fail("WRITE_UNCERTAIN", { reason: error.code });
  }
}

async function sendSlack(webhook, url, status, request) {
  if (!/^https:\/\/hooks\.slack\.com\/services\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+$/.test(webhook ?? "")) return "unavailable";
  try {
    const response = await request(webhook, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Linker · " + status + " · " + url }),
    });
    return response.ok && (await response.text()).trim() === "ok" ? "sent" : "failed";
  } catch { return "uncertain"; }
}

export function publisher({ gh, local, dir, now, lang, webhook, request, allowed, attribution }) {
  const previews = new Map();
  function requireWrite(repo) {
    if (!allowed.has(repo)) fail("REPO_DENIED");
  }

  async function preview(args, prepare) {
    const { repo, target, request_key, task, result, status, handoff, agent, tests } = args;
    if (args.retry_slack && !args.notify_slack) fail("INVALID_INPUT");
    const login = await gh.login();
    const destination = await gh.target(repo, target);
    const { existing, rows } = inspect(await gh.comments(repo, target), args, login);
    const scope = await prepare(existing?.marker);
    const { files, git, overlaps, parent, claimKey } = scope;
    const previous = existing ? existing.marker.previous_handoff_id
      : parent === undefined ? rows[0]?.comment.id : parent;
    const parentId = args.previous_handoff_id ?? previous ?? null;
    if (parentId) {
      const source = rows.find(row => row.comment.id === parentId);
      if (!source) fail("INVALID_PARENT");
      if (!args.retry_slack && source.summary_matches === false) fail("SUMMARY_MISMATCH");
    }
    const { body, marker } = renderComment({
      v: 1, repo, target, request_key, task, result, status, ...handoff, from: login, agent: agent ?? null, files, git,
      previous_handoff_id: parentId,
      created_at: existing?.marker.created_at ?? new Date(now()).toISOString(),
    }, tests, lang, attribution, existing?.comment.body);
    const preview_id = randomBytes(16).toString("hex");
    const unchanged = sameBody(existing?.comment.body, body);
    if (args.retry_slack && !unchanged) fail("SLACK_RETRY_MISMATCH");
    const action = args.retry_slack ? "retry_slack" : !existing ? "create" : unchanged ? "unchanged" : "update";
    if (previews.size >= 16) previews.delete(previews.keys().next().value);
    previews.set(preview_id, { input: hash(args), body, login, marker, overlaps, url: destination.url,
      claimKey, stamp: stamp(existing?.comment), discussion: discussionStamp(rows, parentId),
      scope: hash(scope), existing: existing?.marker, state: destination.state, expires: now() + 600000 });
    return { dry_run: true, preview_id, action, body, marker, files: marker.files, overlaps,
      pr_head: scope.pr_head, can_publish: allowed.has(repo), notify_slack: args.notify_slack };
  }

  async function push(args, prepare) {
    if (args.dry_run) return preview(args, prepare);
    const { preview_id, repo, target, request_key, notify_slack } = args;
    requireWrite(repo);
    const plan = previews.get(preview_id);
    if (!plan || plan.expires <= now() || plan.input !== hash({ ...args, dry_run: true, preview_id: undefined })) fail("PREVIEW_REQUIRED");
    previews.delete(preview_id);
    const { body, login, marker, overlaps } = plan;
    return locked(dir, [repo, target, login.toLowerCase(), request_key], async () => {
      // Recompute the review inputs but never silently replace the approved body.
      if (!args.retry_slack && hash(await prepare(plan.existing)) !== plan.scope) fail("PREVIEW_CHANGED");
      const destination = await gh.target(repo, target);
      if (destination.url !== plan.url || (!args.retry_slack && destination.state !== plan.state)
        || !same(await gh.login(), login)) fail("PREVIEW_CHANGED");
      const page = await gh.comments(repo, target);
      const { existing, rows } = inspect(page, args, login);
      if (marker.previous_handoff_id && !rows.some(row => row.comment.id === marker.previous_handoff_id)) fail("INVALID_PARENT");
      let row = existing?.comment;
      if (args.retry_slack) {
        // Never POST/PATCH or release a new claim during a Slack retry.
        if (!row || stamp(row) !== plan.stamp || !sameBody(row.body, body)) fail("PREVIEW_CHANGED");
        const url = plan.url + "#issuecomment-" + row.id;
        const slack = await sendSlack(webhook, url, marker.status, request);
        return { dry_run: false, action: "retry_slack", url, comment_id: row.id, released: false, slack };
      }
      if ((await local.current(repo, target))?.request_key !== plan.claimKey) fail("PREVIEW_CHANGED");
      let action = "unchanged";
      let recovered = false;
      if (!sameBody(row?.body, body)) {
        if (plan.stamp !== stamp(row) || plan.discussion !== discussionStamp(rows, marker.previous_handoff_id)) fail("PREVIEW_CHANGED");
        if (plan.expires <= now()) fail("PREVIEW_REQUIRED");
        action = row ? "updated" : "created";
        // One mutation only. Reconcile lost responses against the author,
        // key, full body and (for edits) original comment ID.
        let response, reason;
        try {
          response = await mutate(() => row ? gh.patch(repo, row.id, body) : gh.post(repo, target, body));
        } catch (error) {
          if (error.code !== "WRITE_UNCERTAIN") throw error;
          recovered = true;
          reason = error.reason;
        }
        let confirmed;
        try {
          confirmed = inspect(await gh.comments(repo, target), args, login).existing?.comment;
        } catch (error) {
          if (error.code === "DUPLICATE") throw error;
          fail("WRITE_UNCERTAIN", { reason: error.code, reset_at: error.reset_at });
        }
        if (!confirmed || (response && confirmed.id !== response.id) || (row && confirmed.id !== row.id)
          || !sameBody(confirmed.body, body)) fail("WRITE_UNCERTAIN", { reason });
        row = confirmed;
      }
      const url = plan.url + "#issuecomment-" + row.id;
      const released = Boolean(plan.claimKey) && await local.release(repo, target, plan.claimKey).catch(() => false);
      const slack = notify_slack && action !== "unchanged" ? await sendSlack(webhook, url, marker.status, request) : "skipped";
      return { dry_run: false, action, recovered, url, comment_id: row.id, marker, files: marker.files, overlaps, released, slack };
    });
  }

  async function announce(repo, target, commentId) {
    requireWrite(repo);
    if (!commentId) fail("INVALID_PARENT");
    const body = (attribution ? attribution + "\n\n" : "") + (lang === "en" ? "Linker · Picked up handoff " : "링커 · 인계를 이어받았습니다 ") + "#issuecomment-" + commentId;
    const login = await gh.login();
    return locked(dir, [repo, target, login.toLowerCase(), "announce", commentId], async () => {
      const page = await gh.comments(repo, target);
      if (page.partial) fail("PARTIAL_COMMENTS");
      const selected = history(page, repo, target).find(row => row.comment.id === commentId);
      if (!selected) fail("INVALID_PARENT");
      if (selected.summary_matches === false) fail("SUMMARY_MISMATCH");
      const prior = page.items.find(row => same(row.user?.login, login) && row.body === body);
      if (prior) return prior.id;
      if (!same(await gh.login(), login)) fail("PREVIEW_CHANGED");
      const row = await mutate(() => gh.post(repo, target, body));
      if (!same(row.user?.login, login) || !sameBody(row.body, body)) fail("WRITE_UNCERTAIN");
      return row.id;
    });
  }
  return { push, announce };
}
