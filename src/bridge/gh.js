import { execFile } from "node:child_process";
import { commitSha, repoSchema } from "./schema.js";

const fields = "changedFiles files(first:100){ nodes{path} pageInfo{hasNextPage} }";
const openQuery = "query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){" +
  "nameWithOwner pullRequests(first:20,states:OPEN,after:$after){nodes{number url " + fields + "} pageInfo{hasNextPage endCursor}}}}";
const filesQuery = "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){" +
  "nameWithOwner pullRequest(number:$number){number url headRefOid " + fields + "}}}";

function fail(code = "GH_FAILED", reset) {
  const error = Object.assign(new Error(code), { code });
  if (reset && Number.isFinite(new Date(reset).getTime())) error.reset_at = new Date(reset).toISOString();
  throw error;
}

// Never expose stderr, response bodies or child process arguments in diagnostics.
function decode({ error, stdout, stderr }) {
  if (error?.code === "ENOENT") fail("GH_UNAVAILABLE");
  const head = /^HTTP\/[\d.]+ (\d{3})[^\n]*\n([\s\S]*?)\r?\n\r?\n/.exec(stdout);
  const status = Number(head?.[1]);
  const headers = new Map(head?.[2].split(/\r?\n/).map(line => {
    const i = line.indexOf(":");
    return [line.slice(0, i).toLowerCase(), line.slice(i + 1).trim()];
  }));
  let data;
  if (head) {
    try { data = JSON.parse(stdout.slice(head[0].length)); } catch { /* classify HTTP failures below */ }
  }
  const errors = Array.isArray(data?.errors) ? data.errors : [];
  if (error || !head || status < 200 || status >= 300 || !data || errors.length) {
    const codes = errors.map(item => item?.type);
    if (status === 429 || codes.includes("RATE_LIMITED") || (status === 403 &&
      (headers.get("x-ratelimit-remaining") === "0" || headers.has("retry-after") || /rate limit/i.test(data?.message)))) {
      const retry = headers.get("retry-after");
      const reset = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000
        : Date.parse(retry) || Number(headers.get("x-ratelimit-reset")) * 1000;
      fail("GH_RATE_LIMIT", reset);
    }
    if (status === 401 || error?.code === 4 || (!head && /gh auth login|not logged in|bad credentials|token (?:has )?expired/i.test(stderr))) fail("GH_AUTH");
    if (status === 403 || codes.includes("FORBIDDEN")) fail("GH_PERMISSION");
    if (status === 404 || codes.includes("NOT_FOUND")) fail("GH_NOT_FOUND");
    if (status >= 500 && status < 600) fail("GH_SERVER");
    if (status === 408 || (!head && (error?.killed || /timed? ?out|deadline exceeded|dial tcp|connection (?:refused|reset)|no such host|network is unreachable|error connecting/i.test(stderr)))) fail("GH_NETWORK");
    fail();
  }
  return { data, headers };
}

const validId = value => Number.isSafeInteger(value) && value > 0;
const same = (actual, expected) => typeof actual === "string" && actual.toLowerCase() === expected.toLowerCase();
const webUrl = (repo, kind, number) => "https://github.com/" + repo + "/" + (kind === "pull" ? "pull" : "issues") + "/" + number;

function issuesPath(repo) {
  if (!repoSchema.safeParse(repo).success) fail("GH_TARGET_MISMATCH");
  return "repos/" + repo + "/issues";
}

function route(repo, target) {
  if (!["issue", "pull"].includes(target?.kind) || !validId(target.number)) fail("GH_TARGET_MISMATCH");
  return issuesPath(repo) + "/" + target.number;
}

function pullFiles(repo, pull) {
  if (!validId(pull?.number) || !same(pull.url, webUrl(repo, "pull", pull.number))) fail("GH_TARGET_MISMATCH");
  const files = pull.files;
  if (!Array.isArray(files?.nodes) || files.nodes.some(node => typeof node?.path !== "string")) fail();
  return {
    paths: files.nodes.map(node => node.path),
    truncated: files.pageInfo?.hasNextPage !== false || files.nodes.length !== pull.changedFiles,
  };
}

// The CLI draws credentials from its own login. Do not pass through token,
// webhook, debug or host overrides inherited from an MCP client.
export function createGh({ executable = "gh", env = process.env, run = execFile } = {}) {
  const safeEnv = Object.fromEntries(["PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "WINDIR",
    "TEMP", "TMP", "XDG_CONFIG_HOME", "GH_CONFIG_DIR", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"]
    .filter(key => env[key] !== undefined).map(key => [key, env[key]]));
  Object.assign(safeEnv, { GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1", GH_PAGER: "cat" });

  async function api(endpoint, method = "GET", payload) {
    const args = ["api", "--hostname", "github.com", "--include", "--method", method, endpoint];
    if (payload) args.push("--input", "-");
    const response = await new Promise(resolve => {
      const child = run(executable, args, { shell: false, windowsHide: true, env: safeEnv,
        timeout: 15000, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }));
      child.stdin?.on("error", () => {}); // Early CLI exit can close stdin before the payload is written.
      child.stdin?.end(payload ? JSON.stringify(payload) : undefined);
    }).catch(() => fail());
    return decode(response);
  }

  async function queryRepo(repo, query, variables) {
    const [owner, name] = repo.split("/");
    const { data } = await api("graphql", "POST", { query, variables: { owner, name, ...variables } });
    const repository = data.data?.repository;
    if (!repository) fail("GH_NOT_FOUND");
    if (!same(repository.nameWithOwner, repo)) fail("GH_TARGET_MISMATCH");
    return repository;
  }

  async function write(repo, path, method, body, target, id) {
    if (typeof body !== "string" || !body || [...body].length > 65536) fail();
    const { data } = await api(path, method, { body });
    if (!validId(data.id) || (id && data.id !== id) || typeof data.body !== "string") fail();
    if (target && !same(data.html_url, webUrl(repo, target.kind, target.number) + "#issuecomment-" + data.id)) fail("GH_TARGET_MISMATCH");
    return data;
  }

  return {
    async repository(repo) {
      if (!repoSchema.safeParse(repo).success) fail("GH_TARGET_MISMATCH");
      const { data } = await api("repos/" + repo);
      if (!same(data.full_name, repo)) fail("GH_TARGET_MISMATCH");
      return { full_name: data.full_name };
    },
    async login() {
      const { data } = await api("user");
      if (typeof data.login !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(data.login)) fail("GH_AUTH");
      return data.login;
    },
    async target(repo, target) {
      const { data } = await api(route(repo, target));
      const { kind, number } = target;
      const url = webUrl(repo, kind, number);
      if (data.number !== number || Boolean(data.pull_request) !== (kind === "pull") || !same(data.html_url, url)) fail("GH_TARGET_MISMATCH");
      if (typeof data.title !== "string" || !["open", "closed"].includes(data.state)) fail();
      return { repo, kind, number, title: data.title, state: data.pull_request?.merged_at ? "merged" : data.state, url };
    },
    async comments(repo, target) {
      const issue = route(repo, target);
      const path = issue + "/comments?per_page=50&page=";
      const items = [];
      let partial = false, page = 1;
      for (let n = 0; n < 5; n++) {
        const { data, headers } = await api(path + page);
        if (!Array.isArray(data)) fail();
        for (const comment of data) {
          if (!validId(comment?.id) || typeof comment.body !== "string" ||
            !same(comment.issue_url, "https://api.github.com/" + issue)) fail("GH_TARGET_MISMATCH");
          const { id, body, user, html_url, created_at, updated_at } = comment;
          items.push({ id, body, user: { login: user?.login }, html_url, created_at, updated_at });
        }
        const link = headers.get("link") ?? "";
        if (!link.includes('rel="next"')) return { items, partial };
        // Never follow a URL returned by the API. Extract only the page index.
        const last = Number(/<[^>]*[?&]page=(\d+)(?:&[^>]*)?>;\s*rel="last"/.exec(link)?.[1]);
        if (n === 0 && Number.isSafeInteger(last) && last > 5) {
          page = last - 3;
          partial = true;
        } else page++;
      }
      return { items, partial: true };
    },
    async files(repo, number) {
      route(repo, { kind: "pull", number });
      const { pullRequest } = await queryRepo(repo, filesQuery, { number });
      if (!pullRequest) fail("GH_NOT_FOUND");
      if (pullRequest.number !== number) fail("GH_TARGET_MISMATCH");
      if (!commitSha.safeParse(pullRequest.headRefOid).success) fail();
      return { ...pullFiles(repo, pullRequest), head_sha: pullRequest.headRefOid };
    },
    async openPulls(repo) {
      issuesPath(repo);
      const items = [];
      let after = null, partial = false;
      for (let n = 0; n < 5; n++) {
        const { pullRequests } = await queryRepo(repo, openQuery, { after });
        if (!Array.isArray(pullRequests?.nodes)) fail();
        for (const pull of pullRequests.nodes) {
          const files = pullFiles(repo, pull);
          items.push({ number: pull.number, url: pull.url, ...files });
          partial ||= files.truncated;
        }
        const info = pullRequests.pageInfo;
        if (info?.hasNextPage === false) return { items, partial };
        if (!info?.hasNextPage || typeof info.endCursor !== "string" || !info.endCursor || info.endCursor === after) break;
        after = info.endCursor;
      }
      return { items, partial: true };
    },
    async post(repo, target, body) {
      return write(repo, route(repo, target) + "/comments", "POST", body, target);
    },
    async patch(repo, commentId, body) {
      if (!validId(commentId)) fail("GH_TARGET_MISMATCH");
      return write(repo, issuesPath(repo) + "/comments/" + commentId, "PATCH", body, null, commentId);
    },
  };
}
