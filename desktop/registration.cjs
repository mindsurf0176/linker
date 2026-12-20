// Run only in external Node. Return a fixed result code, never server or CLI output.
const errors = new Map([
  ["MISSING_CLIENT", "aiMissing"], ["CONFIG_CONFLICT", "aiConflict"], ["ALREADY_CONFIGURED", "aiExisting"],
  ["TOKEN_FILE_EXISTS", "aiExisting"], ["GIT_ERROR", "aiGit"],
]);
const sink = { write() {} };
async function main() {
  const { runConnectCli } = await import("../src/team-connect.js");
  const { registrations } = await runConnectCli(process.argv.slice(2), {
    requireClients: true, stdout: sink, stderr: sink,
  });
  if (!registrations?.length || registrations.some(r => !["registered", "reused", "repaired"].includes(r.status))) throw new Error();
  process.stdout.write("registered");
}
main().catch(error => {
  process.stdout.write(errors.get(error.code) || (/^(PROBE_|RUNTIME_ERROR)/.test(error.code) ? "aiConnection" : "aiFailed"));
  process.exitCode = 1;
});
