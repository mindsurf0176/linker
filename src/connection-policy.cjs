const { createHash } = require("node:crypto");
const { homedir } = require("node:os");
const { join, isAbsolute } = require("node:path");

function isSupportedNodeVersion(version = process.versions.node) {
  const [major, minor, patch] = version.split(".").map(Number);
  return (major === 24 && (minor > 22 || (minor === 22 && patch >= 3))) || major === 26;
}

function serverOrigin(input, { local = true, shared = true } = {}) {
  if (typeof input !== "string" || input.length > 512 || !/^https?:\/\/[^\s/\\?#@%]+\/?$/i.test(input.trim())) {
    throw new Error("origin");
  }
  const url = new URL(input.trim());
  if ((shared && url.protocol === "https:") || (local && url.protocol === "http:" && url.hostname === "127.0.0.1")) return url.origin;
  throw new Error("origin");
}

function serverKey(identity) {
  return createHash("sha256").update(identity).digest("hex").slice(0, 16);
}

function defaultTokenFile(projectId, { platform = process.platform, home = homedir(), env = process.env, key } = {}) {
  const data = env.XDG_DATA_HOME && isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : join(home, ".local", "share");
  const dir = platform === "win32" ? join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "Linker") : join(data, "linker");
  return join(dir, key, `project-${projectId}.token`);
}

const tlsCodes = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN",
  "ERR_TLS_CERT_ALTNAME_INVALID", "HOSTNAME_MISMATCH",
]);
function isTlsError(code) {
  return tlsCodes.has(code) || /^ERR_(TLS|SSL)_/.test(code);
}

const MCP_CLIENT_IDS = Object.freeze(["codex", "claude", "cursor", "gemini", "opencode"]);
const MCP_CLIENT_SET = new Set(MCP_CLIENT_IDS);

function parseClientSelection(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;
  if (raw === "both") return ["codex", "claude"];
  if (raw === "all" || raw === "print") return [...MCP_CLIENT_IDS];
  if (!raw.includes(",")) return MCP_CLIENT_SET.has(raw) ? [raw] : null;
  const seen = new Set();
  const list = [];
  for (const part of raw.split(",")) {
    const id = part.trim();
    if (!id || !MCP_CLIENT_SET.has(id)) return null;
    if (!seen.has(id)) {
      seen.add(id);
      list.push(id);
    }
  }
  return list.length ? list : null;
}

module.exports = { serverOrigin, serverKey, defaultTokenFile, isTlsError, isSupportedNodeVersion, MCP_CLIENT_IDS, parseClientSelection };
