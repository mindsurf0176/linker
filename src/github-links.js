// Parse only canonical web URLs. Never request an address supplied by a task.
export function githubTarget(url) {
  const match = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})\/(issues|pull)\/([1-9]\d{0,9})\/?$/.exec(url);
  if (!match || [".", ".."].includes(match[2])) return null;
  const [, owner, repo, kind, number] = match;
  const path = owner + "/" + repo;
  return { url: "https://github.com/" + path + "/" + kind + "/" + number,
    slug: path + "#" + number, kind, number: Number(number),
    endpoint: "https://api.github.com/repos/" + path + "/" + (kind === "pull" ? "pulls" : "issues") + "/" + number };
}

export function taskTargets(task, entries) {
  const targets = new Map();
  function collect(links, evidence = []) {
    for (const url of [...links, ...evidence.filter(ref => ref.kind === "pr").map(ref => ref.url)]) {
      const target = githubTarget(url);
      if (target) targets.set(target.url, target);
    }
  }
  collect(task.links, task.evidence);
  for (const entry of entries) collect(entry.links, entry.handoff?.evidence);
  return [...targets.values()];
}

export async function publicGithub(target, request = fetch) {
  const response = await request(target.endpoint, { signal: AbortSignal.timeout(6000), redirect: "error",
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Linker-Board" } });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("GitHub unavailable");
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) throw new Error("Oversized response");
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (data.number !== target.number || !["open", "closed"].includes(data.state) ||
      typeof data.title !== "string" || !data.title.trim() || data.title.length > 512 ||
      typeof data.html_url !== "string" || data.html_url.toLowerCase() !== target.url.toLowerCase() ||
      (target.kind === "issues" ? data.pull_request : typeof data.merged !== "boolean")) throw new Error("Invalid GitHub response");
  return { title: data.title, state: target.kind === "pull" && data.merged ? "merged" : data.state };
}
