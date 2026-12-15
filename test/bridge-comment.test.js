import assert from "node:assert/strict";
import { test } from "node:test";
import { renderComment, parseComment } from "../src/bridge/comment.js";
import { checkText } from "../src/bridge/redact.js";
import { renderLegacySummary } from "../src/bridge/render.js";

const repo = "demo/shop";
const target = { kind: "pull", number: 17 };
const login = "sample-user";
const marker = {
  v: 1, request_key: "checkout-total", repo, target, from: login, agent: "codex", next: "receiver",
  task: "배송비 계산", status: "blocked", result: "Added new totals.\nRun the regression test.",
  remaining_work: "재검토", blocked_points: "배송료 기준 확인", evidence: ["https://github.com/demo/shop/issues/1"],
  git: { branch: "feat/cart", head_sha: "a".repeat(40), base_sha: "b".repeat(64) },
  previous_handoff_id: 7, created_at: "2026-12-14T00:00:00Z",
  files: { paths: ["src/결제.js"], truncated: false },
};
const comment = (body, author = login) => ({ id: 25, user: { login: author }, body });
const parse = body => parseComment(comment(body), repo, target);
const wrap = json => "Summary\n\n<!-- linker:handoff " + json + " -->";
const payload = body => body.split("\n").at(-1).slice("<!-- linker:handoff ".length, -" -->".length);

test("handoff comments round-trip structured results with visible-only tests in both languages", () => {
  for (const lang of ["ko", "en"]) {
    const { body } = renderComment(marker, ["npm test passed"], lang);
    assert.deepEqual(JSON.parse(payload(body)), marker);
    assert.ok(!payload(body).includes("npm test"));
    const handoff = parseComment(comment(body + "\n ", login.toUpperCase()), repo.toUpperCase(), target);
    assert.deepEqual(handoff.marker, marker);
    assert.equal(handoff.author_verified, true);
    assert.equal(handoff.summary_matches, true);
    const [summary, details] = handoff.visible_summary.split("<details>");
    assert.ok(summary.startsWith(lang === "en" ? "## Blocked · 배송비 계산" : "## 진행 불가 · 배송비 계산"));
    assert.match(summary, /Added new totals[\s\S]*배송료 기준 확인[\s\S]*@receiver[\s\S]*- 재검토/);
    assert.doesNotMatch(summary, /npm test|결제.js|https:/);
    assert.match(details, /<summary>[^<]+<\/summary>\n\n[\s\S]+npm test passed[\s\S]+결제.js[\s\S]+https:[\s\S]+<\/details>$/);
    assert.match(handoff.visible_summary, /npm test passed/);
    assert.match(handoff.visible_summary, /배송료 기준 확인/);
    assert.doesNotMatch(handoff.visible_summary, /linker:handoff/);
    assert.deepEqual(parse(body.replaceAll("\n", "\r\n")), handoff);
  }
});

test("handoff actions stay visible and unsafe list text cannot close the disclosure", () => {
  const data = { ...marker, status: "done", next: null, agent: null,
    remaining_work: "1. 접수 여부 확인\n2. 마감 시각 확인", blocked_points: "승인 후 변경",
    files: { paths: ["a.js", "a.js"], truncated: true } };
  const { visible_summary: view } = parse(renderComment(data, ["</details> @extra"]).body);
  assert.match(view, /^## 완료 · 배송비 계산/);
  assert.match(view, /주의할 점\*\*\n\n승인 후 변경\n\n\*\*다음 할 일\*\*\n\n1. 접수 여부 확인\n2. 마감 시각 확인/);
  assert.ok(view.indexOf("일부만 표시") >= 0 && view.indexOf("일부만 표시") < view.indexOf("<details>"));
  assert.match(view, /<summary>검증 1건 · 파일 경로 1개 · 근거 1건<\/summary>/);
  assert.match(view, /&lt;\/details&gt; &#64;extra/);
  assert.equal(view.match(/<\/details>/g).length, 1);
  assert.doesNotMatch(view, /다음 담당|없음/);
  const empty = { ...data, files: { paths: [], truncated: false }, evidence: [], blocked_points: "", remaining_work: "" };
  const simple = parse(renderComment(empty).body).visible_summary;
  assert.doesNotMatch(simple, /<details>|막힌 점|주의할 점/);
  assert.match(simple, /다음 할 일\*\*\n\n없음/);
  const actions = parse(renderComment({ ...empty, remaining_work: "- 검토\n* 확인\n@extra <summary>" }).body);
  assert.match(actions.visible_summary, /- 검토\n- 확인\n- &#64;extra &lt;summary&gt;/);
  const prose = renderComment({ ...empty, remaining_work: "버전 1.2를 확인하세요. 승인이 필요합니다. seed 실행은 보류하세요." });
  assert.match(prose.body, /- 버전 1.2를 확인하세요\.\n- 승인이 필요합니다\.\n- seed 실행은 보류하세요\./);
  assert.equal(parse(prose.body).marker.remaining_work, prose.marker.remaining_work);
});

test("markers require a matching author and destination, one terminal JSON line and a strict schema", () => {
  const json = JSON.stringify(marker);
  const body = wrap(json);
  assert.ok(parse(body));
  assert.equal(parseComment(comment(body, "different"), repo, target), null);
  assert.equal(parseComment(comment(body), "demo/other", target), null);
  assert.equal(parseComment(comment(body), repo, { ...target, number: 18 }), null);
  assert.equal(parseComment(comment(body), repo, { ...target, kind: "issue" }), null);
  for (const invalid of [
    body + "\nmore", body + "\n" + body, body + "\u0000", body.replace("<!--", "  <!--"),
    "<!-- linker:handoff {} -->\n" + body, wrap("{"), wrap(json.replace(",", ",\n")),
    wrap(json.replace(",", ",\t")), wrap(json.replace("{", '{"v":0,')),
    wrap(json.replace('"number":17', '"number":0,"\\u006eumber":17')),
    wrap(json.replace("재검토", "\\u002d\\u002d\\u003e")), wrap(json.replace("재검토", "\\u0001")),
    wrap(" ".repeat(8000) + json), "ghp_example\n" + body,
  ]) assert.equal(parse(invalid), null);
  for (const invalid of [
    { v: 2 }, { result: undefined }, { tests: [] }, { git: { ...marker.git, head_sha: "short" } },
    { files: { paths: [".env"], truncated: false } }, { evidence: ["https://example.org"] },
    { result: "bad -->" }, { result: "bad <!--" }, { result: "bad --!>" }, { remaining_work: "x\u202ey" },
  ]) {
    assert.equal(parse(wrap(JSON.stringify({ ...marker, ...invalid }))), null);
    assert.throws(() => renderComment({ ...marker, ...invalid }), { code: "MARKER_INVALID" });
  }
});

test("secret checks cover both surfaces, give a line number and never echo the match", () => {
  for (const secret of [
    "ghp" + "_example", "github_pat" + "_example", "sk-" + "example", "AKIA" + "EXAMPLE",
    "-----BEGIN RSA PRIVATE KEY-----", "https://hooks.slack.com/services/EXAMPLE",
    "Bearer synthetic_credential", "api_key=demo", "f".repeat(40),
  ]) {
    const value = "First line\n" + secret;
    const predicate = error => error.code === "SECRET_DETECTED" && error.line === 2 &&
      !error.message.includes(secret) && !JSON.stringify(error).includes(secret);
    assert.throws(() => checkText(value), predicate);
    assert.throws(() => renderComment({ ...marker, result: value }), predicate);
    assert.throws(() => renderComment(marker, [value]), predicate);
    assert.equal(parse(wrap(JSON.stringify({ ...marker, remaining_work: value }))), null);
  }
  assert.throws(() => renderComment({ ...marker, git: { ...marker.git, branch: "a".repeat(40) } }),
    { code: "SECRET_DETECTED" });
  assert.throws(() => renderComment(marker, Array(10).fill("&".repeat(1000)).map(s => s + "x")),
    { code: "MARKER_INVALID" });
});

test("prune only sorted paths to fit 8,000 code points, check even dropped paths, preserve input", () => {
  const paths = Array.from({ length: 100 }, (_, index) => String(index).padStart(3, "0") + "🐈".repeat(120)).reverse();
  const large = { ...marker, files: { paths, truncated: false } };
  const { body, marker: saved } = renderComment(large);
  assert.ok(Array.from(payload(body)).length <= 8000);
  assert.ok(payload(body).length > 8000);
  assert.equal(saved.files.truncated, true);
  assert.ok(saved.files.paths.length > 0 && saved.files.paths.length < 100);
  assert.deepEqual(saved.files.paths, [...paths].sort().slice(0, saved.files.paths.length));
  assert.deepEqual(parse(body).marker, saved);
  assert.equal(parse(body).summary_matches, true);
  assert.equal(paths.length, 100);
  assert.equal(large.files.truncated, false);
  paths[0] = "z-" + "a".repeat(40);
  assert.throws(() => renderComment(large), { code: "SECRET_DETECTED" });
  assert.throws(() => renderComment({ ...marker, result: "X".repeat(4000), remaining_work: "Y".repeat(4000) }),
    { code: "MARKER_TOO_LARGE" });
});

test("untrusted markdown cannot add mentions, markup or headings to the generated template", () => {
  const result = "# @extra <img src=x> [link](https://example.org) &lt;";
  const { body } = renderComment({ ...marker, result, next: null });
  const handoff = parse(body);
  assert.equal(handoff.marker.result, result);
  assert.doesNotMatch(handoff.visible_summary, /@extra|<img|\[link\]/);
  assert.match(handoff.visible_summary, /&#64;extra &lt;img/);
  assert.equal(handoff.summary_matches, true);
});

test("summary matching accepts v1 layouts, attribution, visible-only tests and CRLF", () => {
  const tests = ["npm test passed\nSecond line\n\n**Result** @someone </details>", "Next steps checked"];
  for (const lang of ["ko", "en"]) {
    for (const data of [marker, { ...marker, status: "done", agent: null, next: null,
      remaining_work: "", blocked_points: "", files: { paths: [], truncated: false }, evidence: [] },
    { ...marker, status: "cancelled", files: { paths: ["a`b.js", "src/view.js"], truncated: true } },
    { ...marker, result: "LINKERVISIBLETESTPLACEHOLDER\nMultiline result",
      blocked_points: "Check\nAgain", remaining_work: "Check\nThen verify" }]) {
      for (const results of [[], tests, Array(10).fill("passed")]) {
        for (const attribution of ["", "[AI:Codex for 예시]"]) {
          const current = renderComment(data, results, lang, attribution).body;
          const legacy = (attribution ? attribution + "\n\n" : "") +
            renderLegacySummary(data, results, lang) + "\n\n<!-- linker:handoff " + JSON.stringify(data) + " -->";
          for (const body of [current, legacy]) {
            assert.equal(parse(body).summary_matches, true, body);
            assert.equal(parse(body.replaceAll("\n", "\r\n")).summary_matches, true);
            const editedTests = body.replace("npm test passed", "npm test failed");
            assert.equal(parse(editedTests).summary_matches, true);
          }
        }
      }
    }
  }
  // Valid v1 markers remain readable even when the visible format is unknown.
  const unknown = parse(wrap(JSON.stringify(marker)));
  assert.equal(unknown.summary_matches, false);
  assert.equal(unknown.visible_summary, "Summary");
  assert.deepEqual(unknown.marker, marker);
});

test("visible edits and marker-only edits flag drift without discarding either surface", () => {
  for (const lang of ["ko", "en"]) {
    const modern = renderComment(marker, ["passed"], lang, "[AI:Codex for 예시]").body;
    const legacy = renderLegacySummary(marker, ["passed"], lang) +
      "\n\n<!-- linker:handoff " + JSON.stringify(marker) + " -->";
    for (const body of [modern, legacy]) {
      const end = body.lastIndexOf("\n\n<!-- linker:handoff ");
      const visible = body.slice(0, end), tail = body.slice(end);
      const edits = [
        visible.replace("Added new totals.", "Added wrong totals."),
        visible.replace("재검토", "배포"),
        visible.replace("배송료 기준 확인", "문제 해결"),
        visible.replace(lang === "ko" ? "진행 불가" : "Blocked", lang === "ko" ? "완료" : "Done"),
        visible.replace("@receiver", "@another"),
        visible.replace("배송비 계산", "결제 계산"),
        visible + "\n\nAdditional result",
      ];
      for (const changed of edits) {
        const parsed = parse(changed + tail);
        assert.equal(parsed.summary_matches, false, changed);
        assert.equal(parsed.author_verified, true);
        assert.deepEqual(parsed.marker, marker);
        assert.equal(parsed.visible_summary, changed);
      }
      for (const patch of [{ result: "Different result" }, { status: "done" },
        { remaining_work: "배포" }, { blocked_points: "" }, { next: null },
        { files: { paths: [], truncated: true } }, { evidence: [] }]) {
        const changed = visible + "\n\n<!-- linker:handoff " + JSON.stringify({ ...marker, ...patch }) + " -->";
        const parsed = parse(changed);
        assert.equal(parsed.summary_matches, false, JSON.stringify(patch));
        assert.deepEqual(parsed.marker, { ...marker, ...patch });
        assert.equal(parsed.visible_summary, visible);
      }
    }
  }
});
