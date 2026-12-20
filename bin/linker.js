#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeLang } from "../src/i18n.js";
import { loadEnvIntoProcess, runTeamInit } from "../src/team-init.js";
import { runConnectCli } from "../src/team-connect.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const lang = normalizeLang(process.env.LINKER_LANG, "ko");
const [command, ...rest] = process.argv.slice(2);

const usage = lang === "en"
  ? [
      "linker — Team collaboration CLI",
      "  linker init [--mode tailscale|caddy|proxy] [--origin https://host] [--env .env] [--yes]",
      "  linker up [--env .env]",
      "  linker connect [options...]",
      "  linker verify [options...]",
      "  linker backup <create|verify|restore> ...",
      "  linker demo [--lang en|ko]",
    ].join("\n")
  : [
      "linker — 팀 협업 통합 CLI",
      "  linker init [--mode tailscale|caddy|proxy] [--origin https://호스트] [--env .env] [--yes]",
      "  linker up [--env .env]",
      "  linker connect [옵션...]",
      "  linker verify [옵션...]",
      "  linker backup <create|verify|restore> ...",
      "  linker demo [--lang ko|en]",
    ].join("\n");

function runChild(scriptRelPath, args, env) {
  return new Promise((resolveExit) => {
    const child = spawn(process.execPath, [resolve(ROOT, scriptRelPath), ...args], {
      stdio: "inherit",
      env,
    });
    const forward = (signal) => {
      if (!child.killed) child.kill(signal);
    };
    const onInt = () => forward("SIGINT");
    const onTerm = () => forward("SIGTERM");
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    child.once("exit", (code, signal) => {
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
      resolveExit(code ?? (signal ? 1 : 0));
    });
  });
}

async function runUp(args) {
  let envFile = ".env";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      console.log(lang === "en" ? "Usage: linker up [--env .env]" : "사용법: linker up [--env .env]");
      return 0;
    }
    if (arg === "--env") envFile = args[++i];
    else if (arg.startsWith("--env=")) envFile = arg.slice(6);
    else throw new Error(lang === "en" ? `Unknown option: ${arg}` : `알 수 없는 옵션: ${arg}`);
  }
  const env = { ...process.env };
  loadEnvIntoProcess(resolve(process.cwd(), envFile), env);
  const dbPath = env.TEAM_DB || "./data/team.db";
  if (dbPath !== ":memory:") mkdirSync(dirname(resolve(process.cwd(), dbPath)), { recursive: true });
  return runChild("src/web.js", [], env);
}

try {
  if (!command || command === "-h" || command === "--help") {
    console.log(usage);
  } else if (command === "init") {
    await runTeamInit(rest);
  } else if (command === "up") {
    process.exitCode = await runUp(rest);
  } else if (command === "connect") {
    await runConnectCli(rest);
  } else if (command === "verify") {
    await runConnectCli(["verify", ...rest]);
  } else if (command === "backup") {
    process.exitCode = await runChild("src/team-backup.js", rest, process.env);
  } else if (command === "demo") {
    process.exitCode = await runChild("src/team-demo.js", rest, process.env);
  } else {
    console.error(usage);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error?.message || String(error));
  process.exitCode = 1;
}
