import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const FILE_RE = /^(\d{4})-.+\.md$/;

// "- 상태: 승인됨" 같은 줄을 읽는다.
function field(text, label) {
  const m = text.match(new RegExp(`^- ${label}:\\s*(.+)$`, "m"));
  return m ? m[1].trim() : "";
}

function section(text, name) {
  const m = text.match(new RegExp(`^## ${name}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m"));
  return m ? m[1].trim() : "";
}

export function parseDecision(fileName, text) {
  const id = fileName.slice(0, 4);
  const title = (text.match(/^#\s+\d{4}\.\s*(.+)$/m) || [, fileName])[1].trim();
  return {
    id,
    title,
    status: field(text, "상태"),
    date: field(text, "날짜"),
    owner: field(text, "결정자"),
    decision: section(text, "결정"),
    reason: section(text, "이유"),
    sources: section(text, "근거[^\\n]*"),
    actions: section(text, "후속 할 일"),
    file: fileName,
  };
}

export async function loadDecisions(dir) {
  let names;
  try {
    names = await readdir(dir);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  const out = [];
  for (const name of names.filter((n) => FILE_RE.test(n)).sort()) {
    // 파일 이름은 readdir 결과만 쓴다. 사용자 입력으로 경로를 만들지 않는다.
    const text = await readFile(path.join(dir, name), "utf8");
    out.push(parseDecision(name, text));
  }
  return out;
}

export function listDecisions(all, { status, owner, limit = 20 } = {}) {
  return all
    .filter((d) => (!status || d.status.includes(status)) && (!owner || d.owner.includes(owner)))
    .sort((a, b) => b.id.localeCompare(a.id))
    .slice(0, limit)
    .map(({ id, title, status, date, owner }) => ({ id, title, status, date, owner }));
}

export function getDecision(all, id) {
  return all.find((d) => d.id === String(id).padStart(4, "0")) || null;
}

export function searchDecisions(all, query, limit = 10) {
  const q = query.toLowerCase();
  return all
    .map((d) => {
      const hay = `${d.title}\n${d.decision}\n${d.reason}`.toLowerCase();
      const score = (d.title.toLowerCase().includes(q) ? 2 : 0) + (hay.includes(q) ? 1 : 0);
      return { d, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.d.id.localeCompare(a.d.id))
    .slice(0, limit)
    .map(({ d }) => ({ id: d.id, title: d.title, status: d.status, decision: d.decision }));
}
