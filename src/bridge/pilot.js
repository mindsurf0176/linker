import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { originRepo } from "./git.js";

const criteria = {
  team: ["다른 계정·기기에서 양방향 인계", "Round trip across accounts and devices"],
  agents: ["Codex와 Claude Code의 인계 결과 일치", "Codex and Claude Code agree on the handoff"],
  overlap: ["양쪽 PR의 경로 겹침 확인", "Both PRs report the path overlap"],
  "slack-failure": ["Slack 실패 후 GitHub 게시 상태 확인", "GitHub delivery checked after Slack failure"],
  "lost-response": ["응답 유실 후 게시 여부 확인", "Publication checked after a lost response"],
  duplicate: ["같은 요청을 재시도해도 중복 댓글 없음", "No duplicate comment after a retry"],
};
const count = z.number().int().nonnegative().safe();
const hash = value => createHash("sha256").update(value).digest("hex").slice(0, 32);
const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("record"), at: count, target: z.string().regex(/^[a-f0-9]{32}$/),
    copies: count, secrets: count, readable: z.boolean(), complete: z.boolean(), partial: z.boolean() }).strict(),
  z.object({ type: z.literal("setup"), at: count, seconds: count.positive() }).strict(),
  z.object({ type: z.literal("check"), at: count, item: z.enum(Object.keys(criteria)), passed: z.boolean() }).strict(),
]);
const day = 86400000;

function parse(args) {
  const [action = "status", a, b, ...rest] = args;
  const positive = v => /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v));
  if (action === "status" && args.length <= 2 && (!a || a === "--json")) return { type: action, json: !!a };
  if (action === "setup" && args.length === 2 && positive(a)) return { type: action, seconds: Number(a) };
  if (action === "check" && args.length === 3 && Object.hasOwn(criteria, a) && ["pass", "fail"].includes(b)) {
    return { type: action, item: a, passed: b === "pass" };
  }
  if (action !== "record" || !["pr", "issue"].includes(a) || !positive(b)) return null;
  const options = Object.fromEntries(["copies", "secrets", "complete", "readable"].map(k => [k, { type: "string", multiple: true }]));
  const { values } = parseArgs({ args: rest, options });
  if (!Object.keys(options).every(k => values[k]?.length === 1)) return null;
  const { copies: [copies], secrets: [secrets], complete: [complete], readable: [readable] } = values;
  if (![copies, secrets].every(n => n === "0" || positive(n)) || ![complete, readable].every(x => ["yes", "no"].includes(x))) return null;
  return { type: action, target: { kind: a === "pr" ? "pull" : "issue", number: Number(b) },
    copies: Number(copies), secrets: Number(secrets), complete: complete === "yes", readable: readable === "yes" };
}

function requirePrivate(stat) {
  if (process.platform !== "win32" && (stat.uid !== process.getuid() || stat.mode & 0o077)) throw new Error();
}

// One immutable event per file. A simultaneous writer cannot overwrite another observation.
async function journal(dir, event) {
  if (event) await mkdir(dir, { recursive: true, mode: 0o700 });
  const dirStat = await lstat(dir).catch(e => { if (e.code !== "ENOENT") throw e; });
  if (!dirStat) return [];
  if (!dirStat.isDirectory()) throw new Error();
  requirePrivate(dirStat);
  const events = [];
  for (const name of (await readdir(dir)).sort()) {
    if (!name.endsWith(".json")) continue;
    const path = join(dir, name);
    if (!(await lstat(path)).isFile()) throw new Error();
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 2048) throw new Error();
      requirePrivate(stat);
      events.push(eventSchema.parse(JSON.parse(await file.readFile("utf8"))));
    } finally { await file.close(); }
  }
  if (event) {
    const path = join(dir, randomUUID());
    try {
      await writeFile(path + ".tmp", JSON.stringify(eventSchema.parse(event)), { mode: 0o600, flag: "wx" });
      await rename(path + ".tmp", path + ".json");
    } finally { await unlink(path + ".tmp").catch(() => {}); }
    events.push(event);
  }
  return events.sort((a, b) => a.at - b.at);
}

export function summarizePilot(events) {
  const records = events.filter(e => e.type === "record");
  const latest = [...new Map(records.map(e => [e.target, e])).values()];
  const passed = latest.filter(e => e.complete && e.readable && !e.secrets && !e.copies && !e.partial);
  const seconds = events.findLast(e => e.type === "setup")?.seconds ?? null;
  const checks = Object.fromEntries(Object.keys(criteria).map(key =>
    [key, events.findLast(e => e.type === "check" && e.item === key)?.passed ?? null]));
  const days = records.length ? Math.floor((records.at(-1).at - records[0].at) / day) : 0;
  const samples = latest.map(({ target, at, ...fields }) => ({
    ...fields, id: target.slice(0, 8), date: new Date(at).toISOString(),
  }));
  return {
    observations: records.length, unique_targets: latest.length, passed_targets: passed.length,
    elapsed_days: days, setup_seconds: seconds, manual_checks: checks, samples,
    checklist_complete: passed.length >= 5 && passed.length === latest.length && days >= 14 &&
      seconds !== null && seconds <= 180 && Object.values(checks).every(Boolean),
  };
}

function report(summary, en) {
  const { observations, unique_targets, passed_targets, elapsed_days, setup_seconds, manual_checks, samples } = summary;
  const state = v => v === null ? (en ? "pending" : "미확인") : v ? (en ? "pass" : "통과") : (en ? "fail" : "미통과");
  const lines = [
    en ? "Local pilot checklist (includes self-reported results)" : "로컬 실사용 체크리스트 (직접 평가한 항목 포함)",
    en ? `Observations ${observations} · distinct PRs/issues ${unique_targets} · passed ${passed_targets}/5 · span ${elapsed_days}/14 days`
      : `기록 ${observations}회 · PR·이슈 ${unique_targets}건 · 통과 ${passed_targets}/5건 · 사용 기간 ${elapsed_days}/14일`,
    (en ? "Install to first pull" : "설치부터 첫 인수까지") + " " + (setup_seconds ?? "–") + "/180s",
  ];
  for (const sample of samples) {
    const flags = ["copies", "secrets", "partial", "complete", "readable"]
      .filter(k => ["complete", "readable"].includes(k) ? !sample[k] : sample[k]);
    if (flags.length) lines.push(sample.id + " · " + flags.map(k => k + "=" + sample[k]).join(", "));
  }
  for (const [key, label] of Object.entries(criteria)) lines.push(`[${state(manual_checks[key])}] ${key} · ${label[en ? 1 : 0]}`);
  lines.push(summary.checklist_complete ? (en ? "Checklist complete" : "체크리스트 완료")
    : (en ? "Checklist incomplete · linker-bridge pilot --help" : "확인할 항목이 남았습니다 · linker-bridge pilot --help"));
  return lines.join("\n");
}

export async function runPilot(args, lang, {
  root = process.env.LINKER_BRIDGE_ROOT || process.cwd(), home = homedir(), now = Date.now,
  connect, log = console.log, error = console.error,
} = {}) {
  const en = lang === "en";
  const help = [
    "linker-bridge pilot status [--json]",
    "linker-bridge pilot setup <seconds>",
    "linker-bridge pilot record <pr|issue> <number> --copies <n> --complete yes|no --readable yes|no --secrets <n>",
    "linker-bridge pilot check <" + Object.keys(criteria).join("|") + "> pass|fail",
    en ? "Run from the repository root. Only record reads GitHub. Results stay on this device."
      : "저장소 루트에서 실행하세요. record만 GitHub를 조회하며 기록은 이 기기에만 저장합니다.",
  ].join("\n");
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) { log(help); return 0; }
  let input;
  try { input = parse(args); } catch { /* Avoid echoing arbitrary arguments. */ }
  if (!input) { error(help); return 2; }
  const repo = await originRepo(root);
  if (!repo) {
    error(en ? "Run from a Git worktree with one github.com origin." : "github.com origin이 하나인 Git 작업 폴더의 루트에서 실행하세요.");
    return 1;
  }
  const dir = join(home, ".local", "share", "linker", "pilot", hash(repo));
  let event = input.type === "status" ? null : input;
  if (input.type === "record") {
    const bridge = (connect ?? (await import("./service.js")).createBridge)({ root, lang });
    try {
      const result = await bridge.invoke("handoff_pull", { repo, target: input.target, claim: false, announce: false });
      if (!result.handoff?.author_verified) {
        error(en ? "No verified handoff found. Nothing recorded." : "작성자가 확인된 인계가 없어 기록하지 않았습니다.");
        return 1;
      }
      event = { ...input, target: hash(repo + "#" + input.target.number), partial: result.partial };
    } finally { await bridge.close(); }
  }
  let events;
  try { events = await journal(dir, event && { ...event, at: now() }); }
  catch {
    error(en ? "Check local pilot record permissions and format." : "로컬 실사용 기록의 권한과 형식을 확인하세요.");
    return 1;
  }
  const summary = summarizePilot(events);
  if (input.type === "record") log((en ? "Recorded " : "기록한 대상 ") + event.target.slice(0, 8));
  log(input.json ? JSON.stringify(summary) : report(summary, en));
  return 0;
}
