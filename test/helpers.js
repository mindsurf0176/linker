import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openStore } from "../src/store.js";
import { startWeb } from "../src/web.js";

export function tempDbPath() {
  const dir = mkdtempSync(path.join(process.env.LINKER_TEST_TMPDIR || tmpdir(), "board-test-"));
  return { dbPath: path.join(dir, "board.db"), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export async function startTestWeb(dbPath) {
  const store = openStore(dbPath);
  const server = await startWeb({ port: 0, store });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    store,
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      store.close();
    },
  };
}

export const postJson = (url, body, headers = {}) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
