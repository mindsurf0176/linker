module.exports = {
  appId: "io.linker.desktop",
  productName: "Linker",
  electronVersion: "45.5.0",
  // External Node reads the packaged MCP modules directly; no Electron-as-Node mode.
  asar: false,
  npmRebuild: false,
  allowMissingDependencies: false,
  files: ["desktop/main.cjs", "desktop/i18n.cjs", "desktop/shared.cjs", "desktop/preload.cjs", "desktop/setup.*", "desktop/package.json", "src/**", "public/**", "package.json", "!**/*.db*", "!**/*.token"],
  mac: { target: ["dmg", "zip"], category: "public.app-category.productivity", identity: null, notarize: false },
  win: { target: [{ target: "nsis", arch: ["x64"] }], signAndEditExecutable: false },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false },
  publish: null
};
