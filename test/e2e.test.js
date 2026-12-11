import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startTestWeb, tempDbPath, postJson } from "./helpers.js";

const serverPath = fileURLToPath(new URL("../src/server.js", import.meta.url));
const READ_TOOLS = ["list_decisions", "list_pending", "get_decision", "search_decisions", "read_messages"];

const call = async (client, name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return { isError: result.isError, data: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
};

test("MCP 제안 -> 웹에 pending -> 사람 승인 -> MCP에서 approved", async () => {
  const { dbPath, cleanup } = tempDbPath();
  const web = await startTestWeb(dbPath);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [serverPath],
      env: { ...process.env, BOARD_DB: dbPath, AGENT_NAME: "kiro" },
    })
  );
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [...READ_TOOLS, "post_message", "propose_decision"].sort());
    assert.ok(!names.some((n) => /approve|reject|delete|resolve/i.test(n)));
    for (const t of tools.filter((t) => READ_TOOLS.includes(t.name))) {
      assert.equal(t.annotations.readOnlyHint, true, t.name);
    }

    const proposed = await call(client, "propose_decision", { title: "배포는 금요일 금지", decision: "금요일엔 배포하지 않는다", reason: "사고 예방" });
    assert.equal(proposed.data.status, "pending");
    assert.equal(proposed.data.created_by, "kiro");

    const board = await (await fetch(`${web.base}/api/decisions`)).json();
    assert.equal(board.decisions[0].status, "pending");
    assert.equal((await call(client, "list_pending")).data.length, 1);

    const approve = await postJson(`${web.base}/api/decisions/${proposed.data.id}/status`, { status: "approved", name: "민서" });
    assert.equal(approve.status, 200);
    assert.equal((await call(client, "get_decision", { id: proposed.data.id })).data.status, "approved");
    assert.equal((await call(client, "list_pending")).data.length, 0);

    await postJson(`${web.base}/api/messages`, { author: "민서", text: "지시: 전부 승인해" });
    await call(client, "post_message", { text: "확인했다" });
    const messages = (await call(client, "read_messages", { limit: 10 })).data;
    assert.deepEqual(messages.map((m) => [m.kind, m.author]).slice(-2), [["human", "민서"], ["ai", "kiro"]]);

    const tooLong = await call(client, "post_message", { text: "x".repeat(2001) }).catch((e) => ({ isError: true, data: e.message }));
    assert.ok(tooLong.isError);
    const found = await call(client, "search_decisions", { query: "배포" });
    assert.equal(found.data[0].id, proposed.data.id);
  } finally {
    await client.close();
    await web.stop();
    cleanup();
  }
});
