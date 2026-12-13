const { spawn } = require("node:child_process");
const { mkdirSync, existsSync, realpathSync, writeFileSync } = require("node:fs");
const path = require("node:path");

const flags = process.argv.slice(2);
if (flags.length !== 1 || !["--dir", "--mac", "--win"].includes(flags[0])) throw new Error("desktop:pack, desktop:mac, desktop:win 중 하나를 사용하세요.");
let root = process.env.LINKER_BUILD_ROOT || path.join(__dirname, "..", "dist", "desktop");
if (!path.isAbsolute(root)) throw new Error("LINKER_BUILD_ROOT에 절대 경로를 지정하세요.");
let ancestor = root; const missing = [];
while (!existsSync(ancestor)) { missing.unshift(path.basename(ancestor)); ancestor = path.dirname(ancestor); }
root = path.join(realpathSync(ancestor), ...missing);
const output = path.join(root, "artifacts");
mkdirSync(output, { recursive: true });
// Tools downloaded by electron-builder use CommonJS. The default cache under
// dist/ would otherwise inherit the repository's ESM package type.
const builderCache = path.join(root, "cache", "builder");
mkdirSync(builderCache, { recursive: true });
try {
  writeFileSync(path.join(builderCache, "package.json"), '{"private":true,"type":"commonjs"}\n', { flag: "wx" });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}
const runner = require.resolve("electron-builder/cli.js");
const env = { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false", ELECTRON_CACHE: path.join(root, "cache", "electron"),
  electron_config_cache: path.join(root, "cache", "electron"),
  ELECTRON_BUILDER_CACHE: builderCache, npm_config_cache: path.join(root, "cache", "npm") };
for (const key of ["CSC_LINK", "CSC_KEY_PASSWORD", "WIN_CSC_LINK", "WIN_CSC_KEY_PASSWORD", "APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"]) delete env[key];
const child = spawn(process.execPath, [runner, flags[0], "--config", path.join(__dirname, "builder.cjs"), `--config.directories.output=${output}`, "--publish", "never"], {
  cwd: path.join(__dirname, ".."), stdio: "inherit", shell: false,
  env
});
child.on("error", () => { console.error("패키징 도구를 실행하지 못했습니다."); process.exitCode = 1; });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
