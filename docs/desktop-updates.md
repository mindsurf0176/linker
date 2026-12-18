# Desktop updates

[한국어](desktop-updates.ko.md)

The public v0.4.2 build predates this feature. Install a build with the updater once. On macOS, put Linker.app in Applications before starting it. The app needs write access to the containing folder. On Windows use the x64 installer.

Packaged Apple Silicon and Windows x64 builds check GitHub's latest stable desktop release 30 seconds after launch and every 12 hours. Disable **Linker → Automatically Check for and Download Updates** to stop background checks and downloads. **Check for Updates** works on demand. GitHub receives public release and asset requests without project contents or account credentials.

Linker verifies an Ed25519 signature, the target version, file size and SHA-256 before offering **Install and Restart**. Save your work first. Choose **Later** to install from the Linker menu during this session. Direct CLI jobs and running queues defer installation. Linker does not stop external Orca sessions. The macOS helper swaps the app after exit and restores the old bundle if the swap or open command fails. Windows runs the NSIS installer after exit. If permissions prevent installation, download the installer manually.

## Publishing a stable update

1. Build the version in package.json, test both packages, and put the Apple Silicon ZIP and Windows installer in the release directory with their public filenames. Create SHA256SUMS.txt with the same filenames using shasum -a 256.
2. On the trusted signing machine run `npm run desktop:sign-update -- <release-directory>`. Check the hashes against the tested builds first. The signer reads the owner's private key from `~/.config/linker-release/desktop-ed25519.pem` and verifies its output against desktop/update-public.pem. Keep a protected offline backup. Never ship the private key.
3. Upload **linker-update.json** alongside the ZIP, EXE, DMG and checksums in the draft release. Publish as the latest stable tag matching the package version (for example v0.4.3). Verify the public assets and upgrade from the previous build. Without a valid signed manifest the app will refuse the upgrade.

The manifest signature does not provide Apple notarization or Windows Authenticode signing. A lost signing key requires a manual upgrade to trust a replacement key.
