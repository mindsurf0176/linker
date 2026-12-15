#!/usr/bin/env node
import policy from "../src/connection-policy.cjs";
import { normalizeLang } from "../src/i18n.js";
import metadata from "../src/bridge/metadata.json" with { type: "json" };

const lang = normalizeLang(process.env.LINKER_LANG);
const [command, ...extra] = process.argv.slice(2);
const help = ["--help", "-h"];
const commands = ["mcp", "init", "doctor", "pilot"];
const usage = [
  "linker-bridge " + metadata.version,
  "  linker-bridge init [--client codex|claude|both] [--dry-run | --yes]",
  "  linker-bridge doctor",
  "  linker-bridge mcp",
  "  linker-bridge pilot --help",
  lang === "en" ? "Use --yes only with an explicit --client. --dry-run never registers a server."
    : "--yes는 --client와 함께 사용하세요. --dry-run은 서버를 등록하지 않습니다.",
].join("\n");

if (!policy.isSupportedNodeVersion()) {
  console.error(lang === "en" ? "Requires Node.js ^24.22.3 or ^26.0.0." : "Node.js ^24.22.3 또는 ^26.0.0이 필요합니다.");
  process.exitCode = 1;
} else if (command === "--version" && !extra.length) {
  console.log(metadata.version);
} else if (!command || (help.includes(command) && !extra.length)
    || (commands.includes(command) && command !== "pilot" && extra.length === 1 && help.includes(extra[0]))) {
  console.log(usage);
} else if (!commands.includes(command) || (extra.length && (command === "mcp" || command === "doctor"))) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    if (command === "pilot") {
      const { runPilot } = await import("../src/bridge/pilot.js");
      process.exitCode = await runPilot(extra, lang);
    } else if (command === "mcp") {
      const { createBridgeServer } = await import("../src/bridge/tool.js");
      if (process.env.LINKER_BRIDGE_BOUND_PROJECT === "1") {
        await (await import("../src/bridge/setup.js")).checkBoundProject();
      }
      const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
      await createBridgeServer({ lang }).connect(new StdioServerTransport());
    } else {
      const { runSetup } = await import("../src/bridge/setup.js");
      process.exitCode = await runSetup(command, extra, lang);
    }
  } catch (error) {
    const { diagnostic } = await import("../src/bridge/tool.js");
    console.error(JSON.stringify(diagnostic(error, lang)));
    process.exitCode = 1;
  }
}
