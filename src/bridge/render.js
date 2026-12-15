const labels = {
  ko: {
    heading: "인계", status: "상태", next: "다음 담당", from: "작성자", files: "범위", partial: "일부만 표시",
    result: "결과", tests: "검증", remaining: "남은 일", blocked: "막힌 점", evidence: "근거",
    actions: "다음 할 일", caution: "주의할 점", paths: "파일 경로",
    done: "완료", cancelled: "취소", none: "없음", pending: "진행 불가",
  },
  en: {
    heading: "Handoff", status: "Status", next: "Next", from: "From", files: "Scope", partial: "Partial list",
    result: "Result", tests: "Tests", remaining: "Remaining work", blocked: "Blockers", evidence: "Evidence",
    actions: "Next steps", caution: "Caution", paths: "File paths",
    done: "Done", cancelled: "Cancelled", none: "None", pending: "Blocked",
  },
};

// Only the adapter supplies markup, mentions, and canonical evidence links.
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "@": "&#64;" };
function plain(text) {
  return text.replace(/[\\`*_~[\]#!|]/g, "\\$&")
    .replace(/[&<>@]/g, ch => entities[ch])
    .replace(/^\s*([-+=])/gm, "\\$1");
}

// Use a delimiter longer than any backtick run in the file name.
function pathSpan(path) {
  const delimiter = "`".repeat(1 + Math.max(0, ...(path.match(/`+/g) ?? []).map(run => run.length)));
  return delimiter + " " + path + " " + delimiter;
}

// Reproduce the previous layout only for exact comparisons on retries.
export function renderLegacySummary(marker, tests, lang) {
  const t = labels[lang === "en" ? "en" : "ko"];
  const author = "@" + marker.from + (marker.agent ? " (" + plain(marker.agent) + ")" : "");
  const next = marker.next ? "@" + marker.next : t.none;
  const status = marker.status === "blocked" ? t.pending : t[marker.status];
  const sections = [
    "## " + t.heading + " — " + plain(marker.task.replace(/\s+/g, " ")),
    `**${t.status}** ${status} · **${t.next}** ${next} · **${t.from}** ${author}`,
  ];
  const paths = marker.files.paths.map(pathSpan);
  if (marker.files.truncated) paths.push(t.partial);
  if (paths.length) sections.push("**" + t.files + "** " + paths.join(", "));
  const add = (label, text) => sections.push("**" + label + "**\n\n" + text);
  add(t.result, plain(marker.result));
  if (tests.length) add(t.tests, tests.map(test => "- " + plain(test)).join("\n"));
  add(t.remaining, plain(marker.remaining_work) || t.none);
  if (marker.blocked_points) add(t.blocked, plain(marker.blocked_points));
  if (marker.evidence.length) add(t.evidence, marker.evidence.map(url => "- <" + url + ">").join("\n"));
  return sections.join("\n\n");
}

function steps(text) {
  let lines = text.trim().split(/\n+/).map(line => line.trim()).filter(Boolean);
  // Keep explicit groups together. Older Korean handoffs often put several actions on one line.
  if (lines.length === 1 && !/^(?:\d+[.)]|[-*•])\s/.test(lines[0])) {
    lines = lines[0].split(/(?<=[다요]\.) +/);
  }
  if (lines.every((line, i) => line.startsWith((i + 1) + ". "))) return lines.map(plain).join("\n");
  // Escape literal numeric prefixes so Markdown cannot renumber nonconsecutive steps.
  return lines.map(line => "- " + plain(line.replace(/^[-*•]\s+/, ""))
    .replace(/^(\d{1,9})([.)])(?=\s)/, "$1\\$2")).join("\n");
}

export function renderSummary(marker, tests, lang) {
  const t = lang === "en" ? labels.en : labels.ko;
  const status = marker.status === "blocked" ? t.pending : t[marker.status];
  const sections = [
    `## ${status} · ${plain(marker.task.replace(/\s+/g, " "))}`,
    `**${t.result}**\n\n${plain(marker.result)}`,
  ];
  if (marker.blocked_points.trim()) {
    const label = marker.status === "blocked" ? t.blocked : t.caution;
    sections.push(`**${label}**\n\n${plain(marker.blocked_points.trim())}`);
  }
  const next = marker.next ? " · @" + marker.next : "";
  sections.push(`**${t.actions}**${next}\n\n${steps(marker.remaining_work) || t.none}`);
  const agent = marker.agent ? " (" + plain(marker.agent.replace(/\s+/g, " ")) + ")" : "";
  sections.push(`${t.from} @${marker.from}${agent}`);

  const counts = [], details = [];
  function add(label, items, unit) {
    if (!items.length) return;
    counts.push(t === labels.ko ? label + " " + items.length + unit : label + " (" + items.length + ")");
    details.push(`**${label}**\n\n` + items.map(item => "- " + item).join("\n"));
  }
  add(t.tests, tests.map(plain), "건");
  add(t.paths, marker.files.paths.map(pathSpan), "개");
  add(t.evidence, marker.evidence.map(url => "<" + url + ">"), "건");
  if (marker.files.truncated) sections.push(`**${t.paths} · ${t.partial}**`);
  if (details.length) {
    sections.push("<details>\n<summary>" + counts.join(" · ") + "</summary>\n\n" +
      details.join("\n\n") + "\n\n</details>");
  }
  return sections.join("\n\n");
}
