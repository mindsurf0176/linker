import assert from "node:assert/strict";
import { test } from "node:test";
import { createGh } from "../src/bridge/gh.js";

const repo = "Example/demo";
const target = { kind: "pull", number: 7 };
const url = "https://github.com/example/demo/pull/7";
const issue = { number: 7, html_url: url, pull_request: {}, title: "Demo", state: "open" };
const comment = (id, body = "Example") => ({ id, body, user: { login: "alice" }, html_url: url + "#issuecomment-" + id,
  issue_url: "https://api.github.com/repos/example/demo/issues/7", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" });
const pull = { number: 7, url, headRefOid: "a".repeat(40), changedFiles: 1, files: { nodes: [{ path: "src/demo.js" }], pageInfo: { hasNextPage: false } } };
const graphql = fields => ({ data: { repository: { nameWithOwner: repo, ...fields } } });
const denied = code => error => error.code === code && error.message === code;

function fixture(...responses) {
  const calls = [];
  const env = { PATH: "example", HOME: "home", GH_CONFIG_DIR: "config", GH_TOKEN: "private", GITHUB_TOKEN: "private",
    LINKER_SLACK_WEBHOOK: "private", GH_DEBUG: "api", GH_HOST: "example.invalid", GH_ENTERPRISE_TOKEN: "private" };
  const gh = createGh({ env, run(file, args, options, callback) {
    return { stdin: { on() {}, end(input) {
      calls.push({ file, args, options, input });
      const { status = 200, data = {}, headers = "", error = null, stderr = "", stdout } = responses.shift() ?? {};
      callback(error, stdout ?? "HTTP/2.0 " + status + " Test\nContent-Type: application/json\r\n" + headers + "\r\n" + JSON.stringify(data), stderr);
    } } };
  } });
  return { gh, calls };
}

test("gh pins GitHub, isolates the login and sends Unicode comments only via stdin", async () => {
  const body = "결과\n@body.md '$(echo data)'";
  const { gh, calls } = fixture({ data: { login: "alice" } }, { data: issue },
    { data: comment(21, body), status: 201 }, { data: comment(21, body) });
  assert.equal(await gh.login(), "alice");
  assert.deepEqual(await gh.target(repo, target), { repo, ...target, title: issue.title, state: "open", url: issue.html_url.replace("example", "Example") });
  assert.equal((await gh.post(repo, target, body)).id, 21);
  assert.equal((await gh.patch(repo, 21, body)).body, body);
  assert.deepEqual(calls.map(({ args }) => args.slice(5, 7)), [
    ["GET", "user"], ["GET", "repos/Example/demo/issues/7"],
    ["POST", "repos/Example/demo/issues/7/comments"], ["PATCH", "repos/Example/demo/issues/comments/21"],
  ]);
  for (const { file, args, options, input } of calls) {
    assert.equal(file, "gh");
    assert.deepEqual(args.slice(0, 5), ["api", "--hostname", "github.com", "--include", "--method"]);
    assert.equal(options.shell, false);
    assert.ok(options.timeout && options.maxBuffer);
    assert.equal(options.env.GH_PROMPT_DISABLED, "1");
    assert.equal(options.env.GH_CONFIG_DIR, "config");
    assert.doesNotMatch(JSON.stringify(options.env), /private|invalid|GH_DEBUG/);
    assert.ok(!args.join(" ").includes(body));
    if (args[5] === "GET") assert.equal(input, undefined);
    else {
      assert.deepEqual(args.slice(-2), ["--input", "-"]);
      assert.deepEqual(JSON.parse(input), { body });
    }
  }
});

test("repository discovery checks canonical identity and returns only its name", async () => {
  const { gh, calls } = fixture({ data: { full_name: "example/Demo", secret: "hidden" } }, { data: { full_name: "elsewhere/demo" } });
  await assert.rejects(gh.repository("owner/.."), denied("GH_TARGET_MISMATCH"));
  assert.deepEqual(await gh.repository(repo), { full_name: "example/Demo" });
  await assert.rejects(gh.repository(repo), denied("GH_TARGET_MISMATCH"));
  assert.deepEqual(calls.map(call => call.args.slice(5)), Array(2).fill(["GET", "repos/" + repo]));
});

test("gh validates repository, target kind and comment origin before accepting results", async () => {
  const { gh, calls } = fixture({ data: issue }, { data: { ...issue, html_url: "https://github.com/unrelated/demo/pull/7" } },
    { data: [{ ...comment(2), issue_url: "https://api.github.com/repos/example/demo/issues/4" }] },
    { data: graphql({ nameWithOwner: "wrong/repo", pullRequest: pull }) });
  for (const invalid of ["example/..", "../demo", "https://api.github.com/repos/owner/name", "owner/name?query"]) {
    await assert.rejects(gh.openPulls(invalid), denied("GH_TARGET_MISMATCH"));
  }
  await assert.rejects(gh.target(repo, { ...target, number: 0 }), denied("GH_TARGET_MISMATCH"));
  await assert.rejects(gh.post(repo, undefined, "feedback"), denied("GH_TARGET_MISMATCH"));
  await assert.rejects(gh.comments(repo, { kind: "review", number: 7 }), denied("GH_TARGET_MISMATCH"));
  await assert.rejects(gh.patch(repo, "../7", "feedback"), denied("GH_TARGET_MISMATCH"));
  assert.equal(calls.length, 0);
  await assert.rejects(gh.target(repo, { ...target, kind: "issue" }), denied("GH_TARGET_MISMATCH"));
  await assert.rejects(gh.target(repo, target), denied("GH_TARGET_MISMATCH"));
  await assert.rejects(gh.comments(repo, target), denied("GH_TARGET_MISMATCH"));
  await assert.rejects(gh.files(repo, target.number), denied("GH_TARGET_MISMATCH"));
});

test("comments keep first and latest pages, never follow a Link host and flag missing pages", async () => {
  function page(n, last) {
    return { data: [comment(n)], headers: n === last ? "" :
      'Link: <https://example.invalid/?page=' + (n + 1) + '>; rel="next", <https://example.invalid/?per_page=50&page=' + last + '>; rel="last"\r\n' };
  }
  const { gh, calls } = fixture(page(1, 2), page(2, 2), ...[1, 6, 7, 8, 9].map(n => page(n, 9)));
  const short = await gh.comments(repo, target);
  assert.equal(short.partial, false);
  assert.deepEqual(short.items.map(item => item.id), [1, 2]);
  const long = await gh.comments(repo, target);
  assert.equal(long.partial, true);
  assert.deepEqual(long.items.map(item => item.id), [1, 6, 7, 8, 9]);
  assert.deepEqual(calls.map(call => call.args[6]), [1, 2, 1, 6, 7, 8, 9].map(n => "repos/" + repo + "/issues/7/comments?per_page=50&page=" + n));
});

test("GraphQL queries use stdin variables and expose paginated or truncated PR file sets", async () => {
  const page = (cursor, nodes) => ({ data: graphql({ pullRequests: { nodes, pageInfo: { hasNextPage: !!cursor, endCursor: cursor } } }) });
  const { gh, calls } = fixture({ data: graphql({ pullRequest: pull }) },
    page("next", [pull]), page(null, [{ ...pull, number: 8, url: url.replace("/7", "/8"), changedFiles: 101 }]),
    ...[1, 2, 3, 4, 5].map(n => page(String(n), [])));
  assert.deepEqual(await gh.files(repo, 7), { paths: ["src/demo.js"], truncated: false, head_sha: pull.headRefOid });
  assert.match(JSON.parse(calls[0].input).query, /headRefOid/);
  const result = await gh.openPulls(repo);
  assert.equal(result.partial, true);
  assert.deepEqual(result.items.map(item => [item.number, item.truncated]), [[7, false], [8, true]]);
  assert.deepEqual(JSON.parse(calls[2].input).variables, { owner: "Example", name: "demo", after: "next" });
  assert.deepEqual(await gh.openPulls(repo), { items: [], partial: true });
  assert.equal(calls.length, 8);
});

test("PR head must be a commit id", async () => {
  const { gh } = fixture({ data: graphql({ pullRequest: { ...pull, headRefOid: "invalid" } }) });
  await assert.rejects(gh.files(repo, 7), denied("GH_FAILED"));
});

test("GitHub errors return a fixed error code and reset time without retrying or echoing CLI data", async () => {
  const cases = [
    [{ stdout: "", error: { code: "ENOENT" } }, "GH_UNAVAILABLE"],
    [{ stdout: "", error: { code: 4 } }, "GH_AUTH"],
    [{ stdout: "", error: { code: 1 }, stderr: "run gh auth login" }, "GH_AUTH"],
    [{ status: 401 }, "GH_AUTH"],
    [{ status: 403, headers: "X-Ratelimit-Remaining: 4900\r\nX-RateLimit-Reset: 1800000000\r\n" }, "GH_PERMISSION"],
    [{ status: 404 }, "GH_NOT_FOUND"],
    [{ status: 429, headers: "X-RateLimit-Reset: 1800000000\r\n" }, "GH_RATE_LIMIT"],
    [{ status: 403, headers: "x-ratelimit-remaining: 0\r\nX-RateLimit-Reset: 1800000000\r\n" }, "GH_RATE_LIMIT"],
    [{ data: { errors: [{ type: "RATE_LIMITED" }] }, headers: "X-RateLimit-Reset: 1800000000\r\n" }, "GH_RATE_LIMIT"],
    [{ stdout: "garbage" }, "GH_FAILED"],
    [{ stdout: "", error: { killed: true } }, "GH_NETWORK"],
    [{ stdout: "", stderr: "sensitive dial tcp: timeout" }, "GH_NETWORK"],
    [{ stdout: "", stderr: "sensitive bad credentials" }, "GH_AUTH"],
    [{ status: 503 }, "GH_SERVER"],
  ];
  for (const [response, code] of cases) {
    const { gh, calls } = fixture({ error: new Error("sensitive"), stderr: "sensitive", data: { message: "sensitive" }, ...response });
    await assert.rejects(gh.post(repo, target, "sensitive"), error => {
      assert.doesNotMatch(JSON.stringify(error), /sensitive/);
      if (code === "GH_RATE_LIMIT") assert.equal(error.reset_at, new Date(1800000000000).toISOString());
      return denied(code)(error);
    });
    assert.equal(calls.length, 1);
  }
});
