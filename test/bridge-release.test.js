import test from "node:test";
import assert from "node:assert/strict";
import { prepareRelease, releaseNotes, bridgeSection } from "../bin/bridge-release.js";

const fixture = {
  metadata: { name: "linker-bridge", version: "0.5.0-beta.1" },
  changelog: "# Changes\n\n## Unreleased\n\n- New command\n\n## 0.5.0-beta.1 - 2026-12-14\n\n- Previous\n",
  readmes: ["beta", "베타"].map(label => [
    '<a href="#bridge">Install (' + label + ')</a>',
    '<a id="bridge"></a>',
    '## GitHub v0.5.0-beta.1',
    'npx linker-bridge@0.5.0-beta.1 doctor',
    'npm install -g linker-bridge@beta',
    '<!-- bridge-next -->',
    '<!-- bridge-warning -->',
    'dev build',
    '<!-- /bridge-warning -->',
    'linker-bridge init',
    '<!-- /bridge-next -->',
    '<a id="desktop"></a>',
    '## v0.4.1',
    'Desktop 0.5.0-beta.1',
  ].join("\n")),
};

test("release preparation updates both READMEs, keeps desktop text and extracts notes", () => {
  for (const [version, suffix] of [["0.5.0-beta.2", "@beta"], ["0.5.0-rc.1", "@rc"], ["0.5.0", ""]]) {
    const next = prepareRelease(fixture, version, "2026-12-15");
    assert.equal(next.metadata.version, version);
    assert.equal(releaseNotes(next.changelog, version), "- New command");
    assert(next.changelog.includes("## " + version + " - 2026-12-15"));
    for (const text of next.readmes) {
      const section = bridgeSection(text, version);
      assert(section.includes("npm install -g linker-bridge" + suffix + "\n"));
      assert(section.includes("linker-bridge init"));
      assert.doesNotMatch(section, /id="desktop"|v0\.4\.1/);
      assert.doesNotMatch(section, /beta\.1|dev build|<!--/);
      assert(text.endsWith("Desktop 0.5.0-beta.1"));
    }
  }
});

test("release rejects stale versions, mismatched docs, invalid channels and missing release notes", () => {
  for (const version of ["0.5.0-beta.1", "0.4.9", "0.5.0-next", "0.5.0-rc.01", "v1.0.0", "1.0.0\nBAD"]) {
    assert.throws(() => prepareRelease(fixture, version, "2026-12-15"));
  }
  assert.throws(() => releaseNotes(fixture.changelog, fixture.metadata.version), /prepare/);
  assert.throws(() => prepareRelease({ ...fixture, readmes: ["no bridge"] }, "0.5.0"), /README/);
  assert.throws(() => bridgeSection(fixture.readmes[0], "0.5.0"), /README/);
  const next = prepareRelease(fixture, "0.5.0-rc.1", "2026-12-15");
  assert.throws(() => releaseNotes(next.changelog, "0.5.0"), /prepare/);
  assert.throws(() => prepareRelease(next, "0.5.0-beta.2"), /increase/);
  assert.throws(() => prepareRelease(next, "0.5.0"), /Unreleased/);
});
