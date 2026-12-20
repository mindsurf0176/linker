import { execFileSync as nodeExecFileSync } from "node:child_process";
import { constants, closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import policy from "./connection-policy.cjs";
import { normalizeLang } from "./i18n.js";

const VALID_MODES = new Set(["tailscale", "caddy", "proxy"]);

export function parseEnvFile(text) {
  const result = {};
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2)
      || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export function loadEnvIntoProcess(envPath, targetEnv = process.env) {
  let content;
  try {
    const info = lstatSync(envPath);
    if (info.isSymbolicLink() || !info.isFile()) {
      throw new Error(`Refusing non-regular env file: ${envPath}`);
    }
    content = readFileSync(envPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
  const parsed = parseEnvFile(content);
  for (const [key, value] of Object.entries(parsed)) {
    if (targetEnv[key] === undefined) targetEnv[key] = value;
  }
  return true;
}

export function detectTailscaleOrigin({ execFileSync = nodeExecFileSync } = {}) {
  try {
    const raw = execFileSync("tailscale", ["status", "--json"], {
      encoding: "utf8",
      shell: false,
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const data = JSON.parse(raw);
    const dnsName = String(data?.Self?.DNSName ?? "").trim().replace(/\.$/, "");
    if (!dnsName || !/^[a-zA-Z0-9.-]+$/.test(dnsName) || !dnsName.includes(".")) return null;
    return `https://${dnsName}`;
  } catch {
    return null;
  }
}

function writeEnvAtomically(envPath, content, { force = false } = {}) {
  const dir = dirname(envPath);
  try {
    const dirInfo = lstatSync(dir);
    if (dirInfo.isSymbolicLink()) throw Object.assign(new Error(`Symlink directory forbidden: ${dir}`), { code: "SYMLINK_FORBIDDEN" });
  } catch (error) {
    if (error?.code === "ENOENT") mkdirSync(dir, { recursive: true, mode: 0o700 });
    else throw error;
  }
  try {
    const existing = lstatSync(envPath);
    if (existing.isSymbolicLink()) throw Object.assign(new Error(`Symlink env file forbidden: ${envPath}`), { code: "SYMLINK_FORBIDDEN" });
    if (!existing.isFile()) throw Object.assign(new Error(`Not a regular file: ${envPath}`), { code: "INVALID_TARGET" });
    if (!force) throw Object.assign(new Error(`Env file already exists: ${envPath}`), { code: "EEXIST" });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const tmpPath = `${envPath}.${randomBytes(8).toString("hex")}.tmp`;
  const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    writeSync(fd, content, 0, "utf8");
    closeSync(fd);
    renameSync(tmpPath, envPath);
  } catch (error) {
    try { closeSync(fd); } catch {}
    try { unlinkSync(tmpPath); } catch {}
    throw error;
  }
}

function parseInitArgs(argv, env) {
  let lang = normalizeLang(env?.LINKER_LANG, "ko");
  let mode;
  let origin;
  let envFile = ".env";
  let dbPath = "./data/team.db";
  let force = false;
  let yes = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") { help = true; continue; }
    if (arg === "--force") { force = true; continue; }
    if (arg === "--yes" || arg === "-y") { yes = true; continue; }
    const eq = arg.indexOf("=");
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const val = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (!val) throw new Error(lang === "en" ? `Missing value for ${flag}` : `${flag} 값이 필요합니다.`);
    switch (flag) {
      case "--lang": lang = normalizeLang(val, null); if (!lang) throw new Error("lang must be ko or en"); break;
      case "--mode":
        if (!VALID_MODES.has(val)) throw new Error(lang === "en" ? "--mode must be tailscale, caddy, or proxy" : "--mode는 tailscale, caddy, proxy 중 하나여야 합니다.");
        mode = val;
        break;
      case "--origin": origin = val; break;
      case "--env": envFile = val; break;
      case "--db": dbPath = val; break;
      default: throw new Error(lang === "en" ? `Unknown option: ${arg}` : `알 수 없는 옵션: ${arg}`);
    }
  }
  return { lang, mode, origin, envFile, dbPath, force, yes, help };
}

function initUsage(lang) {
  return lang === "en"
    ? "Usage: linker init [--mode tailscale|caddy|proxy] [--origin https://host] [--env .env] [--db ./data/team.db] [--force] [--yes] [--lang ko|en]"
    : "사용법: linker init [--mode tailscale|caddy|proxy] [--origin https://호스트] [--env .env] [--db ./data/team.db] [--force] [--yes] [--lang ko|en]";
}

export async function runTeamInit(argv = [], io = {}) {
  const env = io.env ?? process.env;
  const cwd = io.cwd ?? process.cwd();
  const stdout = io.stdout ?? process.stdout;
  const stdin = io.stdin ?? process.stdin;
  const execFileSync = io.execFileSync ?? nodeExecFileSync;

  const opts = parseInitArgs(argv, env);
  if (opts.help) {
    stdout.write(`${initUsage(opts.lang)}\n`);
    return { code: 0, mode: "help" };
  }

  const detectedOrigin = opts.origin ? null : detectTailscaleOrigin({ execFileSync });
  let mode = opts.mode || (detectedOrigin ? "tailscale" : undefined);
  let rawOrigin = opts.origin || detectedOrigin;

  if (!rawOrigin && !opts.yes && stdin.isTTY) {
    const rl = createInterface({ input: stdin, output: stdout });
    try {
      if (!mode) {
        const picked = (await rl.question(opts.lang === "en" ? "Mode [tailscale/caddy/proxy] (default: proxy): " : "모드 [tailscale/caddy/proxy] (기본: proxy): ")).trim();
        mode = VALID_MODES.has(picked) ? picked : "proxy";
      }
      rawOrigin = (await rl.question(opts.lang === "en" ? "Public HTTPS origin (e.g. https://linker.example.com): " : "공개 HTTPS 주소 (예: https://linker.example.com): ")).trim();
    } finally {
      rl.close();
    }
  }

  if (!rawOrigin) {
    throw new Error(
      opts.lang === "en"
        ? "Could not detect Tailscale MagicDNS. Pass --origin https://<your-host>."
        : "Tailscale MagicDNS 주소를 찾지 못했습니다. --origin https://<주소>를 지정하세요.",
    );
  }
  mode ??= "proxy";

  let normalizedOrigin;
  try {
    normalizedOrigin = policy.serverOrigin(rawOrigin);
  } catch {
    throw new Error(opts.lang === "en" ? "Origin must be an exact HTTPS origin without path or query." : "주소는 경로·쿼리 없는 정확한 HTTPS origin이어야 합니다.");
  }
  const parsedUrl = new URL(normalizedOrigin);
  if (parsedUrl.protocol !== "https:") {
    throw new Error(opts.lang === "en" ? "Team server origin must use https://." : "팀 서버 주소는 https://여야 합니다.");
  }

  const envPath = resolve(cwd, opts.envFile);
  const bootstrapToken = randomBytes(32).toString("hex");
  const lines = [
    `LINKER_SHARED_ORIGIN=${normalizedOrigin}`,
    `LINKER_TRUST_PROXY=1`,
    `LINKER_BIND=0.0.0.0`,
    `PORT=4177`,
    `TEAM_DB=${opts.dbPath}`,
    `LINKER_BOOTSTRAP_TOKEN=${bootstrapToken}`,
  ];
  if (mode === "caddy") {
    lines.push(`LINKER_DOMAIN=${parsedUrl.hostname}`);
  }
  lines.push("");

  writeEnvAtomically(envPath, lines.join("\n"), { force: opts.force });

  const bootstrapUrl = `${normalizedOrigin}/#bootstrap=${bootstrapToken}`;
  const out = opts.lang === "en"
    ? [
        `Saved ${opts.envFile} (mode 0600, mode=${mode})`,
        "",
        "Next steps:",
        mode === "caddy"
          ? "  1. docker compose --profile caddy up -d --build"
          : mode === "tailscale"
            ? "  1. npm run team:up   (or: docker compose up -d --build)\n  2. tailscale serve --bg http://127.0.0.1:4177"
            : "  1. npm run team:up   (or: docker compose up -d --build) behind your HTTPS proxy",
        `  ${mode === "tailscale" ? "3" : "2"}. Open this one-time owner setup URL in your browser:`,
        `     bootstrap_url: ${bootstrapUrl}`,
      ]
    : [
        `${opts.envFile} 파일을 저장했습니다 (권한 0600, mode=${mode})`,
        "",
        "다음 단계:",
        mode === "caddy"
          ? "  1. docker compose --profile caddy up -d --build"
          : mode === "tailscale"
            ? "  1. npm run team:up   (또는 docker compose up -d --build)\n  2. tailscale serve --bg http://127.0.0.1:4177"
            : "  1. HTTPS 프록시 뒤에서 npm run team:up   (또는 docker compose up -d --build)",
        `  ${mode === "tailscale" ? "3" : "2"}. 브라우저에서 아래 최초 소유자 설정 링크를 여세요:`,
        `     bootstrap_url: ${bootstrapUrl}`,
      ];
  stdout.write(`${out.join("\n")}\n`);
  return { code: 0, mode, origin: normalizedOrigin, envPath, bootstrapToken, bootstrapUrl };
}
