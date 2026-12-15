import { markerSchema, schemas } from "./schema.js";
import { checkMarker, checkText } from "./redact.js";
import { renderLegacySummary, renderSummary } from "./render.js";

const prefix = "<!-- linker:handoff ";
const suffix = " -->";
const maxMarker = 8000;
const maxBody = 65536;
const length = text => Array.from(text).length;

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

function validated(input) {
  const parsed = markerSchema.safeParse(input);
  if (!parsed.success) fail("MARKER_INVALID");
  checkMarker(parsed.data);
  return parsed.data;
}

export function renderComment(input, tests = [], lang = "ko", attribution = "", existingBody) {
  // Validate *before* discarding paths. Previews and real posts use the same body.
  const marker = validated(input);
  const results = schemas.handoff_push.shape.tests.safeParse(tests);
  if (!results.success) fail("MARKER_INVALID");
  results.data.forEach(checkText);
  marker.files.paths = [...new Set(marker.files.paths)].sort();
  let json = JSON.stringify(marker);
  if (length(json) > maxMarker) {
    const files = marker.files;
    files.truncated = true;
    const candidates = files.paths;
    files.paths = [];
    let remaining = maxMarker - length(JSON.stringify(marker));
    if (remaining < 0) fail("MARKER_TOO_LARGE");
    for (const path of candidates) {
      remaining -= length(JSON.stringify(path)) + (files.paths.length ? 1 : 0);
      if (remaining < 0) break;
      files.paths.push(path);
    }
    json = JSON.stringify(marker);
  }
  const byline = attribution ? attribution + "\n\n" : "";
  const tail = "\n\n" + prefix + json + suffix;
  let summary = byline + renderSummary(marker, results.data, lang);
  // Tests and attribution are visible only. Never infer equality from the marker alone.
  if (existingBody) {
    const prior = existingBody.replaceAll("\r\n", "\n");
    if (prior !== summary + tail && prior.endsWith(tail)) {
      const legacy = byline + renderLegacySummary(marker, results.data, lang);
      if (prior === legacy + tail) summary = legacy;
    }
  }
  checkText(summary);
  const body = summary + tail;
  if (length(body) > maxBody) fail("MARKER_TOO_LARGE");
  return { body, marker };
}

// JSON.parse silently keeps the last member of a duplicate pair. Every
// discarded member also discards at least its string key, even for nested
// duplicates or differently escaped spellings of the same key.
function stringCount(json) {
  return json.match(/"(?:[^"\\]|\\.)*"/g)?.length ?? 0;
}

function summaryMatches(summary, marker) {
  // Attribution and tests have no marker counterpart. Allow only the supported
  // byline and the renderer's test slot; compare every other visible field.
  const visible = summary.replace(/^\[AI:[\p{L}\p{N} ._-]{1,32} for [\p{L}\p{N} ._-]{1,48}\]\n\n/u, "");
  const normalized = visible.replace(/<summary>Tests \((?:[1-9]|10)\)/, "<summary>Tests (1)")
    .replace(/<summary>검증 (?:[1-9]|10)건/, "<summary>검증 1건");
  for (const lang of ["ko", "en"]) {
    for (const render of [renderSummary, renderLegacySummary]) {
      const canonical = tests => render(marker, tests, lang).replaceAll("\r\n", "\n").trimEnd();
      if (visible === canonical([])) return true;
      // NUL is forbidden in marker fields. Use it to locate the test slot
      // without turning untrusted comment text into a regular expression.
      const [before, after] = canonical(["\0"]).split("\0");
      if (!normalized.startsWith(before) || !normalized.endsWith(after)) continue;
      const tests = normalized.slice(before.length, normalized.length - after.length);
      if (tests && !tests.includes("**") && !tests.includes("</details>")) return true;
    }
  }
  return false;
}

export function parseComment(comment, repo, target) {
  try {
    const body = comment.body;
    if (typeof body !== "string" || body.length > maxBody * 2 || length(body) > maxBody) return null;
    const trimmed = body.trimEnd();
    if (/[^ \r\n]/.test(body.slice(trimmed.length))) return null;
    const start = trimmed.lastIndexOf("\n") + 1;
    const line = trimmed.slice(start);
    if (!line.startsWith(prefix) || !line.endsWith(suffix)) return null;
    const summary = trimmed.slice(0, start).replaceAll("\r\n", "\n");
    checkText(summary);
    const visible_summary = summary.trimEnd();
    if (!visible_summary.trim() || /<!--\s*linker:handoff/i.test(visible_summary)) return null;
    const json = line.slice(prefix.length, -suffix.length);
    if (length(json) > maxMarker || /<!--|--!?>|[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(json)) return null;
    const data = JSON.parse(json);
    const marker = validated(data);
    if (stringCount(json) !== stringCount(JSON.stringify(data))) return null;
    if (marker.repo.toLowerCase() !== repo.toLowerCase() || marker.target.kind !== target.kind ||
      marker.target.number !== target.number || marker.from.toLowerCase() !== comment.user.login.toLowerCase()) return null;
    return { marker, visible_summary, author_verified: true, summary_matches: summaryMatches(visible_summary, marker) };
  } catch {
    // A malformed comment must not prevent reading other valid handoffs.
    return null;
  }
}
