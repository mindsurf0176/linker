// Reject, rather than rewrite, so a posted handoff never silently changes evidence.
// Do not echo a match, a source line, or the original request in an error.
const suspicious = [
  /gh[pousr]_|github_pat_|(?:^|[^a-z0-9])sk-|xox[baprs]-/i,
  /AKIA|ASIA[A-Z0-9]{16}/,
  /hooks\.slack(?:-gov)?\.com\/(?:services|workflows)\//i,
  /BEGIN [A-Z0-9 ]*PRIVATE KEY/i,
  /\b(?:bearer|basic)\s+[a-z0-9._~+\/-]{12,}/i,
  /\b(?:password|api[_-]?key|access[_-]?token|client[_-]?secret|aws_secret_access_key)["']?\s*[=:]\s*\S+/i,
  /[a-f0-9]{40,}/i,
];

export function checkText(text) {
  if (typeof text !== "string" || !text.isWellFormed() || /[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(text)) {
    throw Object.assign(new Error("MARKER_INVALID"), { code: "MARKER_INVALID" });
  }
  const line = text.split("\n").findIndex(value => suspicious.some(pattern => pattern.test(value)));
  if (line !== -1) throw Object.assign(new Error("SECRET_DETECTED"), { code: "SECRET_DETECTED", line: line + 1 });
}

// Call only on the strict schema's output. These two fields are typed Git object IDs.
export function checkMarker(marker) {
  function visit(value) {
    if (typeof value === "string") {
      checkText(value);
      if (/<!--|--!?>/.test(value)) throw Object.assign(new Error("MARKER_INVALID"), { code: "MARKER_INVALID" });
    }
    else if (value && typeof value === "object") {
      for (const [key, field] of Object.entries(value)) {
        if (value === marker.git && (key === "head_sha" || key === "base_sha")) continue;
        visit(field);
      }
    }
  }
  visit(marker);
}
