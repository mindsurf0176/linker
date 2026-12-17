import { readFileSync, writeFileSync } from "node:fs";

function parse(version) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(beta|rc)\.([1-9]\d*))?$/.exec(version);
  if (!match) throw new Error("Use X.Y.Z, X.Y.Z-beta.N or X.Y.Z-rc.N.");
  const [, major, minor, patch, channel = "latest", serial = "0"] = match;
  const parts = [+major, +minor, +patch, ["beta", "rc", "latest"].indexOf(channel), +serial];
  if (!parts.every(Number.isSafeInteger)) throw new Error("Version component too large.");
  return { parts, channel };
}

export function bridgeSection(text, version) {
  const start = text.indexOf('<a id="bridge">');
  const end = text.indexOf('<a id="desktop">', start);
  const section = text.slice(start, end);
  const pins = [...section.matchAll(/linker-bridge@(\d[\w.-]*)/g)];
  if (start < 0 || end < 0 || !pins.length || pins.some(pin => pin[1] !== version) ||
      !section.split(/\r?\n/).some(line => line.startsWith("## ") && line.endsWith(" v" + version))) {
    throw new Error("README bridge instructions and metadata must agree.");
  }
  return section;
}

function updateReadme(text, current, next, channel) {
  const original = bridgeSection(text, current);
  const updated = original
    .replace(/<!-- bridge-warning -->[\s\S]*?<!-- \/bridge-warning -->\s*/g, "")
    .replace(/<!-- \/?bridge-next -->[ \t]*\r?\n/g, "")
    .replaceAll(current, next)
    .replace(/npm install -g linker-bridge(?:@(?:beta|rc))?$/gm,
      "npm install -g linker-bridge" + (channel === "latest" ? "" : "@" + channel))
    .replace(/^\*\*Global install\*\*.*$/m, "**Global install** — Pin this version with `linker-bridge@" + next + "`.")
    .replace(/^\*\*전역 설치하기\*\*.*$/m, "**전역 설치하기** — 버전을 고정하려면 `linker-bridge@" + next + "`를 사용하세요.");
  if (updated.includes("<!-- bridge-")) throw new Error("Check release-only README markers.");
  const result = text.replace(original, () => updated);
  return result.replace(/(<a href="#bridge">[^<]+?)(?: \((?:beta|베타|rc)\))?<\/a>/, (_, label) => {
    const localized = channel === "beta" && label.includes("설치") ? "베타" : channel;
    return label + (channel === "latest" ? "" : " (" + localized + ")") + "</a>";
  });
}

function sections(changelog) {
  const [, pending, ...versions] = changelog.replaceAll("\r\n", "\n").split(/^## /m);
  if (!pending?.startsWith("Unreleased\n")) throw new Error("Missing Unreleased section.");
  return { pending: pending.slice("Unreleased".length).trim(), versions };
}

export function releaseNotes(changelog, version) {
  parse(version);
  const { pending, versions } = sections(changelog);
  const [heading, ...notes] = (versions[0] ?? "").split("\n");
  if (pending || !heading.startsWith(version + " - ") || !notes.join("").trim()) {
    throw new Error("Run npm run bridge:prepare -- <new-version> before release packaging.");
  }
  return notes.join("\n").trim();
}

// Transform all four files in memory before changing any of them.
export function prepareRelease({ metadata, changelog, readmes }, version, date) {
  const previous = parse(metadata.version);
  const { parts, channel } = parse(version);
  const first = parts.findIndex((n, i) => n !== previous.parts[i]);
  if (first === -1 || parts[first] < previous.parts[first]) throw new Error("Version must increase.");
  const { pending, versions } = sections(changelog);
  if (!pending || !versions[0]?.startsWith(metadata.version + " - ")) {
    throw new Error("Check the current version and write Unreleased notes in CHANGELOG.md.");
  }
  const next = changelog.replace(/^## Unreleased\r?\n/m, "## Unreleased\n\n## " + version + " - " + date + "\n");
  releaseNotes(next, version);
  return {
    metadata: { ...metadata, version }, changelog: next,
    readmes: readmes.map(text => updateReadme(text, metadata.version, version, channel)),
  };
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw new Error("Usage: npm run bridge:prepare -- <new-version>");
  const read = file => readFileSync(file, "utf8");
  const metadata = "src/bridge/metadata.json";
  const names = ["README.md", "README.ko.md"];
  const next = prepareRelease({
    metadata: JSON.parse(read(metadata)), changelog: read("CHANGELOG.md"), readmes: names.map(read),
  }, process.argv[2], new Date().toISOString().slice(0, 10));
  writeFileSync(metadata, JSON.stringify(next.metadata, null, 2) + "\n");
  writeFileSync("CHANGELOG.md", next.changelog);
  names.forEach((name, index) => writeFileSync(name, next.readmes[index]));
  console.log("Prepared linker-bridge@" + next.metadata.version + ". Review git diff before committing.");
}
