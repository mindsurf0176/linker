const { createHash } = require("node:crypto");

const { serverOrigin } = require("../src/connection-policy.cjs");

function parseSharedOrigin(input) {
  return serverOrigin(input, { local: false });
}

function isSharedURL(value, origin) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === origin && !url.username && !url.password;
  } catch { return false; }
}

function sharedPartition(origin) {
  return `linker-shared-${createHash("sha256").update(parseSharedOrigin(origin)).digest("hex")}`;
}

function isDecisionDownload(urlChain, mimeType, origin) {
  if (urlChain.length !== 1 || !isSharedURL(urlChain[0], origin)) return false;
  const url = new URL(urlChain[0]);
  const match = /^\/api\/projects\/[1-9]\d*\/decisions\/export\.(md|json)$/.exec(url.pathname);
  if (!match || url.search || url.hash) return false;
  const mime = mimeType.split(";", 1)[0].trim().toLowerCase();
  return mime === (match[1] === "md" ? "text/markdown" : "application/json");
}

module.exports = { parseSharedOrigin, isSharedURL, sharedPartition, isDecisionDownload };
