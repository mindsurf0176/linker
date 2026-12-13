// Run separately from the Node-only suite. No user profile, persistent DB or real CLI registration.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { existsSync, mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: pause } = require("node:timers/promises");

async function testRegistration(profile, token) {
  const { BrowserWindow, Menu, dialog } = require("electron");
  const folder = join(profile, "project folder");
  const bin = join(profile, "bin");
  mkdirSync(bin);
  // Isolate the client lookup and token file, including the fallback config directory.
  writeFileSync(join(bin, "codex"), [
    "#!/bin/sh",
    'if [ "$2" = get ]; then',
    "  echo \"Error: No MCP server named '$3' found.\" >&2",
    '  exit 1',
    'fi',
    'test "$2" = add || exit 1',
    'printf "%s\\n" "$@" > "$CODEX_HOME/args"',
  ].join("\n"), { mode: 0o700 });
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  const entries = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items ?? []);
  const setup = entries.find(item => ["Connection & Local Account Setup", "연결 · 로컬 계정 설정"].includes(item.label));
  assert.ok(setup);
  let openError;
  dialog.showErrorBox = title => { openError = new Error(title); };
  setup.click();
  const setupURL = require("node:url").pathToFileURL(join(__dirname, "../desktop/setup.html")).href;
  const deadline = Date.now() + 45000;
  let win;
  while (!(win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === setupURL && w.isVisible()))) {
    if (openError) throw openError;
    if (Date.now() > deadline) {
      const states = BrowserWindow.getAllWindows().map(w => ({
        setup: w.webContents.getURL() === setupURL, loading: w.webContents.isLoading(), visible: w.isVisible(),
      }));
      throw new Error("Desktop setup did not open " + JSON.stringify(states));
    }
    await pause(50);
  }
  console.log("Desktop setup loaded");
  const run = code => win.webContents.executeJavaScript(code);
  const waitUntil = async condition => {
    const deadline = Date.now() + 25000;
    while (!await run(condition)) {
      if (Date.now() > deadline) throw new Error("Desktop AI setup timed out");
      await pause(50);
    }
  };
  await waitUntil('!document.getElementById("ai-form").hidden');
  await run('document.getElementById("choose-project").click()');
  await waitUntil('document.getElementById("project-path").textContent.endsWith("project folder")');
  // Spawn the sandboxed setup renderer in the same environment as the main
  // renderer. Change HOME and PATH only for the CLI registration below.
  process.env.HOME = process.env.XDG_DATA_HOME = process.env.CODEX_HOME = profile;
  process.env.PATH = [bin, process.env.PATH].join(":");
  console.log("Project directory selected");
  const code = [
    'document.getElementById("ai-sync").click()',
    'document.getElementById("ai-repo").value = "shop"',
    'document.getElementById("ai-token").value = ' + JSON.stringify(token),
    'document.getElementById("register-ai").click()',
    'document.getElementById("ai-token").value.length',
  ].join(";");
  assert.equal(await run(code), 0);
  await waitUntil('!document.getElementById("register-ai").disabled');
  assert.match(await run('document.getElementById("status").textContent'), /MCP registered|MCP 등록을 마쳤습니다/);
  const args = readFileSync(join(profile, "args"), "utf8").split("\n");
  assert.ok(args.includes("LINKER_GIT_ROOT=" + folder));
  assert.ok(args.includes("LINKER_REPO_ID=shop"));
  assert.ok(args.includes("LINKER_RUNTIME_FILE=" + join(profile, "runtime.json")));
  assert.ok(!args.join("").includes(token));
  assert.ok(!readFileSync(join(profile, "desktop-settings.json"), "utf8").includes(token));
  console.log("Desktop setup registration with Git paths and isolated Codex stub passed");
}

if (!process.versions.electron) {
  const profile = mkdtempSync(join(process.env.LINKER_QA_ROOT || tmpdir(), "linker-ui-"));
  try {
    if (process.platform !== "win32") {
      assert.equal(spawnSync("git", ["init", "-q", join(profile, "project folder")]).status, 0);
    }
    for (const mode of ["selection", "connect", "verify"]) {
      const child = spawnSync(require("electron"), [`--user-data-dir=${profile}`, __filename, mode], {
        env: { ...process.env, LINKER_QA_ROOT: profile, LINKER_RUNTIME_FILE: join(profile, "Linker QA", "runtime.json") },
        timeout: 90000, killSignal: "SIGKILL", stdio: "inherit",
      });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, mode);
      assert.ok(!existsSync(join(profile, "runtime.json")), "desktop left a stale runtime file");
    }
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
} else if (process.argv.at(-1) !== "selection") {
  const { app } = require("electron");
  // Boot the actual desktop main process twice with the same isolated team DB.
  const profile = process.env.LINKER_QA_ROOT;
  assert.ok(profile && app.commandLine.getSwitchValue("user-data-dir") === profile);
  app.setPath("userData", profile);
  const fail = error => { console.error(error); app.exit(1); };
  (async () => {
    const { runConnectCli } = await import("../src/team-connect.js");
    const { Readable } = require("node:stream");
    const first = process.argv.at(-1) === "connect";
    let token;
    if (first) {
      const { openStore } = await import("../src/store.js");
      const { hashPassword } = await import("../src/team-auth.js");
      const store = openStore(join(profile, "team.db"), undefined, { mode: "team" });
      try {
        const { id } = store.createAccount({ username: "qa", passwordHash: await hashPassword("qa-local-passphrase") });
        store.initializeOwner("qa");
        token = store.projectRequest({ accountId: id }, 1, "issue_connection", {
          request_key: "desktop-qa", label: "QA", document_ids: [], decision_ids: [],
          expires_at: new Date(Date.now() + 3600000).toISOString(),
        }).token;
      } finally { store.close(); }
    }
    app.once("browser-window-created", (_, win) => {
      win.webContents.once("did-finish-load", () => {
        const args = ["--runtime-file", join(profile, "runtime.json"), "--project", "1",
          "--token-file", join(profile, "qa.token")];
        runConnectCli(first ? [...args, "--print-only"] : ["verify", ...args], {
          stdin: Readable.from(first ? [token] : []), stdout: { write() {} },
        }).then(async result => {
          assert.equal(result.summary.access.connection_id, 1);
          console.log("Desktop", result.mode, "passed");
          if (first && process.platform !== "win32") await testRegistration(profile, token);
          app.quit();
        }).catch(fail);
      });
    });
    require("../desktop/main.cjs");
  })().catch(fail);
} else {
  const { app, BrowserWindow } = require("electron");
  // Wait for server teardown and let assertion failures set the exit code on all platforms.
  app.on("window-all-closed", () => {});
  app.whenReady().then(async () => {
    const { startDemo } = await import("../src/team-demo.js");
    let lookups = 0;
    const demo = await startDemo({ githubFetch: async endpoint => {
      assert.equal(endpoint, "https://api.github.com/repos/example/shop/pulls/42");
      lookups++;
      return Response.json({ number: 42, html_url: "https://github.com/example/shop/pull/42",
        title: "<b>Shipping</b>", state: "closed", merged: true });
    } });
    const win = new BrowserWindow({ show: false, width: 1280, height: 840 });
    const run = code => win.webContents.executeJavaScript(code);
    const waitFor = async (selector) => {
      const deadline = Date.now() + 15000;
      while (!await run(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${selector}`);
        await pause(50);
      }
    };
    try {
      await win.loadURL(demo.url);
      await waitFor("#login:not([hidden])");
      await run(`
        document.querySelector("#username").value = ${JSON.stringify(demo.accounts.sender.username)};
        document.querySelector("#password").value = ${JSON.stringify(demo.accounts.sender.password)};
        document.querySelector("#login-form").requestSubmit();
      `);
      await waitFor("[data-select-all]");
      // Publish an overlap from another account through HTTP while the first account watches the board.
      const origin = new URL(demo.url).origin;
      const send = async (endpoint, body, headers = {}) => {
        const response = await fetch(origin + "/api/" + endpoint, { method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin, ...headers }, body: JSON.stringify(body) });
        assert.equal(response.status, 200, endpoint);
        return response;
      };
      const { username, password } = demo.accounts.receiver;
      const login = await send("login", { username, password });
      const session = { Cookie: login.headers.get("set-cookie").split(";")[0] };
      const { token } = await (await send("projects/1/connections", { request_key: "live-qa", label: "QA",
        document_ids: [], decision_ids: [], expires_at: new Date(Date.now() + 3600000).toISOString() }, session)).json();
      const auth = { Authorization: "Bearer " + token };
      const work = async path => (await send("projects/1/tasks/start", { request_key: "live-" + path, title: path,
        resources: [{ repo_id: "shop", kind: "file", path }] }, auth)).json();
      await work("planned");
      const { task } = await work("outside");
      await send("projects/1/tasks/" + task.id + "/scope", { expected_revision: task.revision, repo_id: "shop",
        paths: ["planned"], truncated: false }, auth);
      await waitFor("#project-team-status .task-blocked");
      assert.match(await run('document.querySelector("#project-team-status .task-blocked").innerText'), /planned/);
      console.log("Live Git overlap rendered without reload");
      await run('document.querySelector("#nav-settings").click()');
      const states = await run(`(() => {
        const form = document.querySelector(".connection-form");
        const all = form.querySelector("[data-select-all]");
        const decision = form.querySelector("[name=decision]");
        const review = form.querySelector("input[type=checkbox]:required");
        if (!all.getClientRects().length) throw new Error("Connection controls are hidden");
        const read = () => [all.checked, decision.checked, review.checked];
        const states = [read()];
        all.click();
        review.click();
        states.push(read());
        all.click();
        states.push(read());
        decision.click();
        states.push(read());
        form.elements.label.value = "Electron QA";
        review.click();
        form.requestSubmit();
        return states;
      })()`);
      assert.deepEqual(states, [
        [false, false, false], [true, true, true], [false, false, false], [true, true, false],
      ]);
      await waitFor(".secret-card");
      const command = await run(`(() => {
        document.querySelector('[data-client-option="codex"]').click();
        return document.querySelector(".secret-card pre").textContent;
      })()`);
      assert.match(command, /--runtime-file '.+' --project 1 --client codex$/);
      assert.ok(command.includes("Linker QA"));
      assert.doesNotMatch(command, /--url|127\.0\.0\.1|[0-9a-f]{64}/);
      await send("projects/1/tasks/" + task.id + "/finish", {
        request_key: "live-done", expected_revision: task.revision, status: "done", result: "verified",
      }, auth);
      await waitFor("#project-status:not(:empty)");
      await run('document.querySelector("#nav-overview").click()');
      await waitFor("#project-team-status:not(:has(.task-blocked))");
      assert.equal(await run('Boolean(document.querySelector(".secret-card"))'), true);
      console.log("Deferred refresh clears the overlap and preserves the one-time connection card");

      await run('document.querySelector("#nav-tasks").click()');
      await waitFor('#project-panel[data-active-view="tasks"]');
      await run(`(() => {
        document.querySelector("#request-create summary").click();
        const form = document.querySelector("#request-create form");
        form.elements.recipient_account_id.value = ${demo.accounts.receiver.id};
        form.elements.title.value = "Review checkout";
        form.elements.review_task_id.value = ${task.id};
        form.requestSubmit();
      })()`);
      await waitFor(".request-card[open] .request-actions");
      const list = async () => (await fetch(origin + "/api/projects/1/tasks", { headers: auth })).json();
      const [review] = (await list()).work_requests;
      assert.equal(review.review_task_id, task.id);
      assert.deepEqual(review.resources, task.resources);
      await run('document.querySelector("#nav-overview").click()');
      await send("projects/1/work-requests/" + review.id + "/respond", {
        request_key: "qa-decline", expected_revision: 1, decision: "decline", note: "Later",
      }, auth);
      const incoming = await (await send("projects/1/work-requests", {
        request_key: "qa-work", title: "Check order API", review_task_id: task.id, recipient_account_id: demo.accounts.sender.id,
        depends_on_task_id: task.id, resources: [{ repo_id: "shop", kind: "file", path: "src/order.js" }],
      }, auth)).json();
      const id = "work-request-" + incoming.request.id;
      const link = '#project-incoming a[href="#' + id + '"]';
      await waitFor(link);
      await run("document.querySelector(" + JSON.stringify(link) + ").click()");
      await waitFor("#" + id + "[open] .request-actions form + form");
      assert.ok(await run('document.querySelector(".request-card[open] button").getClientRects().length'));
      await run('document.querySelector(".request-card[open] button").click()');
      await waitFor('.task[open][id^="project-task-"]');
      const final = await list();
      const accepted = final.work_requests.find(row => row.id === incoming.request.id);
      assert.equal(accepted.status, "accepted");
      assert.equal(final.tasks.find(row => row.id === accepted.task_id).owner_account_id, demo.accounts.sender.id);
      assert.equal(final.work_requests[0].status, "declined");
      const reviewForm = '.task[open] form[data-draft-target="review:' + accepted.task_id + '"]';
      await waitFor(reviewForm);
      await run(`(() => {
        const form = document.querySelector('${reviewForm}');
        form.closest("details").open = true;
        form.elements.result.value = "Checkout tests passed.";
        form.requestSubmit();
      })()`);
      await waitFor("#project-task-" + accepted.task_id + "[open] .status-done");
      const original = await run('document.querySelector("#project-task-' + task.id + '").textContent');
      assert.match(original, /Checkout tests passed/);
      assert.equal((await list()).tasks.find(row => row.id === accepted.task_id).status, "done");
      console.log("Board request, live inbox, acceptance, review feedback and original task link passed");
      const owner = { Cookie: (await send("login", { username: demo.accounts.sender.username,
        password: demo.accounts.sender.password })).headers.get("set-cookie").split(";")[0] };
      const seed = async (path, body) => (await send("projects/1/" + path,
        { request_key: "knowledge-" + path.replaceAll("/", "-"), ...body }, owner)).json();
      const doc = await seed("documents", { title: "Checkout rules", body: "Run the checkout tests." });
      const { decisions: [decision] } = await (await fetch(origin + "/api/projects/1/context", { headers: owner })).json();
      const { task: shipping } = await seed("tasks", { title: "Shipping estimate", resources: [
        { repo_id: "shop", path: "src/shipping.js", kind: "file" }],
        evidence: [{ kind: "decision", id: decision.id }], links: ["https://github.com/example/shop/pull/42"] });
      const proposal = await seed("proposals", { title: "Shipping estimate after payment", body: "Use the confirmed date.",
        kind: "decision", target_id: decision.id, expected_revision: decision.revision });
      await seed("proposals/" + proposal.id + "/resolve", { expected_revision: 1, status: "approved", reason: "QA" });
      const click = async selector => {
        assert.ok(await run("Boolean(document.querySelector(" + JSON.stringify(selector) + "))"), selector);
        await run("document.querySelector(" + JSON.stringify(selector) + ").click()");
      };
      await click("#nav-context");
      await click("#project-refresh");
      const card = "#project-document-" + doc.id;
      await waitFor(card);
      await click(card + " summary");
      await click(card + " .rule-controls button");
      await waitFor(card + "[open] summary .status-active");
      await seed("documents/" + doc.id, { title: doc.title, body: "Run shipping tests too.", expected_revision: 1 });
      await click("#project-refresh");
      await waitFor(card + " summary .status-pending");
      await click('#project-context .knowledge-section a[href="' + card + '"]');
      await click(card + "[open] .rule-controls button");
      await waitFor(card + "[open] summary .status-active");
      await click("#nav-overview");
      const shippingCard = "#project-task-" + shipping.id;
      const taskLink = ' a[href="' + shippingCard + '"]';
      await click("#project-current-decisions .knowledge-section" + taskLink);
      await waitFor(shippingCard + "[open] .knowledge-alert");
      await click(shippingCard + " .knowledge-alert a:last-child");
      await waitFor('#project-panel[data-active-view="decisions"]');
      assert.match(await run("document.activeElement.textContent"), /Shipping estimate after payment/);
      const activeDecision = await run("document.activeElement.id");
      assert.match(activeDecision, /^project-decision-/);
      await click("#" + activeDecision + " .knowledge-section" + taskLink);
      await waitFor('#project-panel[data-active-view="tasks"]');
      assert.equal(lookups, 0);
      await click(shippingCard + " .knowledge-section button");
      await waitFor(shippingCard + " .github-status .status-done");
      assert.equal(lookups, 1);
      assert.match(await run('document.querySelector(".github-status").textContent'), /<b>Shipping<\/b>/);
      assert.equal(await run('document.querySelector(".github-status b")'), null);
      assert.equal((await list()).tasks.find(row => row.id === shipping.id).github[0].snapshot.state, "merged");
      console.log("Rule approval, edit, renewal, decision impact navigation and manual public PR lookup passed");
    } finally {
      win.destroy();
      await demo.stop();
    }
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
}
