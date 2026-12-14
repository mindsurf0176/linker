const labels = {
  ko: {
    heading: "인계", status: "상태", next: "다음 담당", from: "작성자", files: "범위", partial: "일부만 표시",
    result: "결과", tests: "검증", remaining: "남은 일", blocked: "막힌 점", evidence: "근거",
    done: "완료", cancelled: "취소", none: "없음", pending: "진행 불가",
  },
  en: {
    heading: "Handoff", status: "Status", next: "Next", from: "From", files: "Scope", partial: "Partial list",
    result: "Result", tests: "Tests", remaining: "Remaining work", blocked: "Blockers", evidence: "Evidence",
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

export function renderSummary(marker, tests, lang) {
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
