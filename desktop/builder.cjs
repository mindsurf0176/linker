module.exports = {
  appId: "io.linker.desktop",
  productName: "Linker",
  icon: "desktop/icon.png",
  electronVersion: "45.5.0",
  // External Node reads the packaged MCP modules directly; no Electron-as-Node mode.
  asar: false,
  npmRebuild: false,
  allowMissingDependencies: false,
  files: ["desktop/main.cjs", "desktop/updater.cjs", "desktop/update.cjs", "desktop/update-public.pem", "desktop/install-update.cjs", "desktop/registration.cjs", "desktop/i18n.cjs", "desktop/shared.cjs", "desktop/preload.cjs", "desktop/folders.cjs", "desktop/tray.cjs", "desktop/icon.png", "desktop/setup.*", "desktop/package.json", "src/**", "public/**", "package.json", "!**/*.db*", "!**/*.token"],
  mac: { target: ["dmg", "zip"], category: "public.app-category.productivity", identity: "-", hardenedRuntime: false, notarize: false },
  win: { target: [{ target: "nsis", arch: ["x64"] }], signAndEditExecutable: process.platform === "win32" },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false },
  publish: null
};
