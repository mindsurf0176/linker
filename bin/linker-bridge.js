#!/usr/bin/env node
import policy from "../src/connection-policy.cjs";
import { normalizeLang } from "../src/i18n.js";

const lang = normalizeLang(process.env.LINKER_LANG);
const [command, ...extra] = process.argv.slice(2);
if (!policy.isSupportedNodeVersion()) {
  console.error(lang === "en" ? "Requires Node.js ^24.22.3 or ^26.0.0." : "Node.js ^24.22.3 또는 ^26.0.0이 필요합니다.");
  process.exitCode = 1;
} else if (extra.length || !["mcp", "doctor"].includes(command)) {
  console.log("linker-bridge mcp | doctor");
  if (extra.length || (command && !["--help", "-h"].includes(command))) process.exitCode = 2;
} else {
  const { createBridgeServer, diagnostic } = await import("../src/bridge/tool.js");
  try {
    if (command === "doctor") {
      const { createBridge } = await import("../src/bridge/service.js");
      const bridge = createBridge({ lang });
      try { console.log(JSON.stringify(await bridge.doctor())); }
      finally { await bridge.close(); }
    } else {
      const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
      await createBridgeServer({ lang }).connect(new StdioServerTransport());
    }
  } catch (error) {
    console.error(JSON.stringify(diagnostic(error, lang)));
    process.exitCode = 1;
  }
}
