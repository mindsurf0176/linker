import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { readGit } from "./git-scope.js";

export const MEMORY_CATEGORIES = Object.freeze([
  "architecture",
  "decision_rule",
  "issue_fix",
  "recurring",
  "feature_status",
  "commit_reason",
  "open_issue",
]);

const SECRET_PATTERNS = [
  /\b[a-f0-9]{64,}\b/i,
  /\b(?:gh[pous]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._-]{12,}/i,
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*["']?[^\s"']{6,}/i,
];

const CONTROL_RE = /[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu;
const ARCH_RULE_RE = /(?:architecture|stack|convention|rule|guideline|design|spec|runbook|아키텍처|스택|규칙|원칙|설계|가이드|컨벤션)/i;
const RULE_RE = /(?:rule|convention|guideline|policy|규칙|원칙|가이드|컨벤션)/i;
const FIX_RE = /\b(?:fix(?:es|ed)?|bug|hotfix|patch)\b|오류|버그|수정|해결/i;
const FEAT_RE = /\b(?:feat(?:ure)?|implement(?:ed)?|add(?:ed)?|support)\b|기능|추가|구현|지원/i;
const WHY_RE = /\b(?:why|because|reason|trade-off|tradeoff|avoid|prevent)\b|이유|근거|대신|위해|방지/i;

export function containsSecret(text) {
  if (typeof text !== "string" || !text) return false;
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

function cleanText(text, maxLen = 2000) {
  if (typeof text !== "string") return "";
  return text.replace(/\r\n?/g, "\n").replace(CONTROL_RE, "").trim().slice(0, maxLen);
}

function cleanInline(text, maxLen = 200) {
  return cleanText(text, maxLen * 2).replace(/\s+/g, " ").trim().slice(0, maxLen);
}

const norm = (text) => cleanInline(text, 200).toLowerCase();

export function fingerprintCandidate({ category, title, source }) {
  return createHash("sha256")
    .update(JSON.stringify([String(category || ""), norm(source), norm(title)]))
    .digest("hex");
}

function makeCandidate({ category, source, title, body }) {
  if (!MEMORY_CATEGORIES.includes(category)) return null;
  const cleanSource = cleanInline(source, 200);
  const cleanTitle = cleanInline(title, 200);
  const cleanBody = cleanText(body, 2000);
  if (!cleanSource || !cleanTitle || !cleanBody) return null;
  if (containsSecret(cleanSource) || containsSecret(cleanTitle) || containsSecret(cleanBody)) return null;
  return {
    category,
    source: cleanSource,
    title: cleanTitle,
    body: cleanBody,
    fingerprint: fingerprintCandidate({ category, source: cleanSource, title: cleanTitle }),
  };
}

export function extractProjectCandidates({
  tasks = [],
  documents = [],
  decisions = [],
  pinnedDocIds = [],
  lang = "ko",
} = {}) {
  const say = (ko, en) => (lang === "en" ? en : ko);
  const pinnedSet = new Set(pinnedDocIds);
  const knownTitles = new Set([
    ...documents.filter((d) => pinnedSet.has(d.id)).map((d) => norm(d.title)),
    ...decisions.filter((d) => d.status === "approved").map((d) => norm(d.title)),
  ]);
  const seen = new Set();
  const candidates = [];

  function push(raw) {
    if (candidates.length >= 12) return;
    const item = makeCandidate(raw);
    if (!item || seen.has(item.fingerprint) || knownTitles.has(norm(item.title))) return;
    seen.add(item.fingerprint);
    candidates.push(item);
  }

  for (const doc of documents) {
    if (pinnedSet.has(doc.id)) continue;
    const combined = `${doc.title}\n${doc.body}`;
    if (!ARCH_RULE_RE.test(combined)) continue;
    push({
      category: RULE_RE.test(combined) ? "decision_rule" : "architecture",
      source: `document:${doc.id}`,
      title: doc.title,
      body: doc.body,
    });
  }

  const followed = new Set(
    tasks.filter((t) => t.status !== "cancelled" && t.source_handoff_id != null).map((t) => t.source_handoff_id),
  );
  const pathTasks = new Map();

  for (const task of tasks) {
    const entries = Array.isArray(task.entries) ? task.entries : [];
    const pathRefs = new Set();
    for (const r of task.resources ?? []) {
      if (r?.repo_id && r?.path) pathRefs.add(`${r.repo_id}:${r.path}`);
    }
    if (task.git_scope?.repo_id && Array.isArray(task.git_scope.paths)) {
      for (const p of task.git_scope.paths) {
        if (p) pathRefs.add(`${task.git_scope.repo_id}:${p}`);
      }
    }
    for (const ref of pathRefs) {
      if (!pathTasks.has(ref)) pathTasks.set(ref, new Map());
      pathTasks.get(ref).set(task.id, task);
    }

    if (task.status === "blocked") {
      push({
        category: "open_issue",
        source: `task:${task.id}`,
        title: `${say("미해결: ", "Open issue: ")}${task.title}`,
        body: task.blocked_reason || task.description || task.title,
      });
    }

    for (const entry of entries) {
      if (entry?.handoff && !followed.has(entry.id) && (entry.handoff.blocked_points || entry.handoff.remaining_work)) {
        const parts = [
          entry.handoff.remaining_work && `${say("남은 일: ", "Remaining: ")}${entry.handoff.remaining_work}`,
          entry.handoff.blocked_points && `${say("막힌 점: ", "Blockers: ")}${entry.handoff.blocked_points}`,
        ].filter(Boolean);
        push({
          category: "open_issue",
          source: `handoff:${entry.id}`,
          title: `${say("미해결 인계: ", "Open handoff: ")}${task.title}`,
          body: parts.join("\n"),
        });
      }
    }

    if (task.status === "done") {
      const latest = [...entries].reverse().find((e) => e.handoff?.result || (e.kind === "result" && e.body));
      const summary = latest?.handoff?.result || latest?.body || task.description || task.title;
      const category = FIX_RE.test(`${task.title} ${summary}`) ? "issue_fix" : "feature_status";
      const scopeLine = pathRefs.size ? `${say("관련 경로: ", "Paths: ")}${[...pathRefs].slice(0, 6).join(", ")}` : "";
      push({
        category,
        source: `task:${task.id}`,
        title: task.title,
        body: [summary, scopeLine].filter(Boolean).join("\n"),
      });
    }
  }

  for (const [key, map] of pathTasks) {
    if (map.size < 3) continue;
    const colon = key.indexOf(":");
    const repo = key.slice(0, colon);
    const path = key.slice(colon + 1);
    const sample = [...map.values()].slice(0, 5).map((t) => `#${t.id} ${t.title}`).join(", ");
    push({
      category: "recurring",
      source: `path:${key}`,
      title: `${say("반복 수정 경로: ", "Recurring path: ")}${repo} · ${path}`,
      body: `${say(`작업 ${map.size}건에서 반복 변경됨: `, `Modified across ${map.size} tasks: `)}${sample}`,
    });
  }

  return candidates;
}

async function readSafeFile(file, maxBytes, tail = false) {
  let handle;
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) return null;
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.ino !== info.ino || stat.dev !== info.dev) return null;
    const size = Math.min(stat.size, maxBytes);
    const offset = tail ? stat.size - size : 0;
    const buf = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buf, 0, size, offset);
    const text = buf.toString("utf8", 0, bytesRead).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    if (tail && stat.size > maxBytes) {
      const nl = text.indexOf("\n");
      return nl >= 0 ? text.slice(nl + 1) : text;
    }
    return text;
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

async function extractManifestCandidates(root, say) {
  const results = [];
  const pkgRaw = await readSafeFile(join(root, "package.json"), 32 * 1024);
  if (pkgRaw && !containsSecret(pkgRaw)) {
    try {
      const pkg = JSON.parse(pkgRaw);
      const deps = [
        ...Object.keys(pkg.dependencies || {}),
        ...Object.keys(pkg.devDependencies || {}),
      ].slice(0, 20);
      const scripts = Object.keys(pkg.scripts || {}).slice(0, 12);
      const lines = [
        pkg.name && `${say("패키지: ", "Package: ")}${pkg.name}`,
        pkg.engines?.node && `Node: ${pkg.engines.node}`,
        pkg.type && `Module: ${pkg.type}`,
        scripts.length && `${say("스크립트: ", "Scripts: ")}${scripts.join(", ")}`,
        deps.length && `${say("주요 의존성: ", "Dependencies: ")}${deps.join(", ")}`,
      ].filter(Boolean);
      if (lines.length) {
        results.push({
          category: "architecture",
          source: "manifest:package.json",
          title: say("기술 스택 및 스크립트 (package.json)", "Tech stack & scripts (package.json)"),
          body: lines.join("\n"),
        });
      }
    } catch { /* Ignore invalid package.json */ }
  }

  const pyRaw = await readSafeFile(join(root, "pyproject.toml"), 32 * 1024);
  if (pyRaw && !containsSecret(pyRaw)) {
    const name = /^\s*name\s*=\s*["']([^"'\n]+)["']/m.exec(pyRaw)?.[1];
    const pyVer = /^\s*requires-python\s*=\s*["']([^"'\n]+)["']/m.exec(pyRaw)?.[1];
    const lines = [
      name && `${say("프로젝트: ", "Project: ")}${name}`,
      pyVer && `Python: ${pyVer}`,
    ].filter(Boolean);
    if (lines.length) {
      results.push({
        category: "architecture",
        source: "manifest:pyproject.toml",
        title: say("Python 프로젝트 구성 (pyproject.toml)", "Python configuration (pyproject.toml)"),
        body: lines.join("\n"),
      });
    }
  }

  const cargoRaw = await readSafeFile(join(root, "Cargo.toml"), 32 * 1024);
  if (cargoRaw && !containsSecret(cargoRaw)) {
    const name = /^\s*name\s*=\s*["']([^"'\n]+)["']/m.exec(cargoRaw)?.[1];
    const edition = /^\s*edition\s*=\s*["']([^"'\n]+)["']/m.exec(cargoRaw)?.[1];
    const lines = [
      name && `Crate: ${name}`,
      edition && `Edition: ${edition}`,
    ].filter(Boolean);
    if (lines.length) {
      results.push({
        category: "architecture",
        source: "manifest:Cargo.toml",
        title: say("Rust 프로젝트 구성 (Cargo.toml)", "Rust configuration (Cargo.toml)"),
        body: lines.join("\n"),
      });
    }
  }

  const goRaw = await readSafeFile(join(root, "go.mod"), 32 * 1024);
  if (goRaw && !containsSecret(goRaw)) {
    const mod = /^module\s+(\S+)/m.exec(goRaw)?.[1];
    const goVer = /^go\s+(\S+)/m.exec(goRaw)?.[1];
    const lines = [
      mod && `Module: ${mod}`,
      goVer && `Go: ${goVer}`,
    ].filter(Boolean);
    if (lines.length) {
      results.push({
        category: "architecture",
        source: "manifest:go.mod",
        title: say("Go 모듈 구성 (go.mod)", "Go module configuration (go.mod)"),
        body: lines.join("\n"),
      });
    }
  }
  return results;
}

async function extractRuleFileCandidates(root, say) {
  const results = [];
  for (const name of ["AGENTS.md", "CLAUDE.md"]) {
    const raw = await readSafeFile(join(root, name), 32 * 1024);
    if (!raw || containsSecret(raw)) continue;
    const lines = raw
      .split("\n")
      .map((line) => cleanText(line, 240))
      .filter((line) => line && !/^<!--/.test(line))
      .slice(0, 18);
    if (!lines.length) continue;
    results.push({
      category: "decision_rule",
      source: `file:${name}`,
      title: say(`저장소 개발 규칙 (${name})`, `Repository conventions (${name})`),
      body: lines.join("\n"),
    });
  }
  return results;
}

async function extractWorklogCandidates(root, say) {
  const raw = await readSafeFile(join(root, "WORKLOG.md"), 128 * 1024, true);
  if (!raw) return [];
  const sections = [];
  let fence;
  for (const line of raw.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) fence = marker;
    else if (marker && fence && marker.startsWith(fence)) fence = undefined;
    else if (!fence && /^##\s+\S/.test(line)) sections.push({ title: cleanInline(line.slice(2), 180), body: "" });
    else if (!fence && sections.length && sections.at(-1).body.length < 3000) sections.at(-1).body += line + "\n";
  }
  const results = [];
  for (const sec of sections.slice(-5).reverse()) {
    if (results.length >= 4) break;
    if (containsSecret(sec.title) || containsSecret(sec.body)) continue;
    const plainBody = sec.body.replace(/\*\*/g, "");
    const remaining = /^\s*(?:[-*]\s*)?(?:남은 일|미해결|블로커|Remaining work|Next steps?|Open issues?)\s*[:：-]?\s*([^\n]+)/im.exec(plainBody)?.[1]?.trim();
    if (remaining && !/^(?:없음|none|n\/a|-)$/i.test(remaining)) {
      results.push({
        category: "open_issue",
        source: `worklog:${sec.title}`,
        title: `${say("남은 일: ", "Remaining: ")}${sec.title}`,
        body: remaining,
      });
    }
    const decision = /^\s*(?:[-*]\s*)?(?:에이전트 판단|결정|설계 결정|Decision)\s*[:：-]?\s*([^\n]+)/im.exec(plainBody)?.[1]?.trim();
    if (decision) {
      results.push({
        category: "decision_rule",
        source: `worklog:${sec.title}`,
        title: `${say("판단 기록: ", "Decision note: ")}${sec.title}`,
        body: decision,
      });
    } else if (FIX_RE.test(sec.title)) {
      results.push({
        category: "issue_fix",
        source: `worklog:${sec.title}`,
        title: sec.title,
        body: cleanText(plainBody, 800) || sec.title,
      });
    }
  }
  return results;
}

async function extractGitCommitCandidates(root, say) {
  let raw = "";
  try {
    raw = await readGit(root, (git) =>
      git("log", "-n", "20", "--no-show-signature", "--no-merges", "--format=%H%x1f%s%x1f%b%x1e"));
  } catch {
    return [];
  }
  const results = [];
  for (const record of raw.split("\x1e")) {
    if (results.length >= 4) break;
    if (!record.trim()) continue;
    const [sha = "", subject = "", body = ""] = record.split("\x1f");
    const shortSha = sha.trim().slice(0, 8);
    const cleanSubject = cleanInline(subject, 180);
    const cleanBody = cleanText(body, 1000);
    if (!shortSha || !cleanSubject || containsSecret(cleanSubject) || containsSecret(cleanBody)) continue;

    let category = null;
    if (FIX_RE.test(cleanSubject)) category = "issue_fix";
    else if (cleanBody.length >= 20 && WHY_RE.test(cleanBody)) category = "commit_reason";
    else if (FEAT_RE.test(cleanSubject)) category = "feature_status";
    if (!category) continue;

    results.push({
      category,
      source: `commit:${shortSha}`,
      title: cleanSubject,
      body: cleanBody ? `${cleanBody}\n(${say("커밋 ", "Commit ")}${shortSha})` : `${say("커밋 ", "Commit ")}${shortSha} · ${cleanSubject}`,
    });
  }
  return results;
}

export async function extractFolderCandidates(root, { lang = "ko" } = {}) {
  if (typeof root !== "string" || !isAbsolute(root)) return [];
  try {
    const info = await lstat(root);
    if (info.isSymbolicLink() || !info.isDirectory()) return [];
    if (await realpath(root) !== root) return [];
  } catch {
    return [];
  }

  const say = (ko, en) => (lang === "en" ? en : ko);
  const [manifests, rules, worklog, commits] = await Promise.all([
    extractManifestCandidates(root, say),
    extractRuleFileCandidates(root, say),
    extractWorklogCandidates(root, say),
    extractGitCommitCandidates(root, say),
  ]);

  const seen = new Set();
  const candidates = [];
  for (const raw of [...manifests, ...rules, ...worklog, ...commits]) {
    if (candidates.length >= 12) break;
    const item = makeCandidate(raw);
    if (!item || seen.has(item.fingerprint)) continue;
    seen.add(item.fingerprint);
    candidates.push(item);
  }
  return candidates;
}
