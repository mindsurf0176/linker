// Run separately from the Node-only suite. No user profile, persistent DB or real CLI registration.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { existsSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: pause } = require("node:timers/promises");

if (!process.versions.electron) {
  const profile = mkdtempSync(join(process.env.LINKER_QA_ROOT || tmpdir(), "linker-ui-"));
  try {
    for (const mode of ["selection", "connect", "verify"]) {
      const child = spawnSync(require("electron"), [`--user-data-dir=${profile}`, __filename, mode], {
        env: { ...process.env, LINKER_QA_ROOT: profile, LINKER_RUNTIME_FILE: join(profile, "Linker QA", "runtime.json") },
        timeout: 30000, stdio: "inherit",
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
        }).then(result => {
          assert.equal(result.summary.access.connection_id, 1);
          console.log("Desktop", result.mode, "passed");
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
    const demo = await startDemo();
    const win = new BrowserWindow({ show: false, width: 1280, height: 840 });
    const run = code => win.webContents.executeJavaScript(code);
    const waitFor = async (selector) => {
      const deadline = Date.now() + 8000;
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
      console.log("Electron connection selection, review reset and desktop quick command passed");
    } finally {
      win.destroy();
      await demo.stop();
    }
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
}
