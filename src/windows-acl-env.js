// Give Windows PowerShell its local profile and cache paths without passing
// credentials, user module search paths or shell initialization settings.
export function aclEnvironment(path, policy, env = process.env) {
  const { SystemRoot } = env;
  const psHome = SystemRoot + "\\System32\\WindowsPowerShell\\v1.0";
  const paths = {};
  for (const name of ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ProgramData", "ProgramFiles"]) {
    if (env[name]) paths[name] = env[name];
  }
  return { ...paths, SystemRoot, WINDIR: SystemRoot,
    PATH: SystemRoot + "\\System32;" + psHome, PSModulePath: psHome + "\\Modules",
    LINKER_ACL_FILE: path, LINKER_ACL_POLICY: policy };
}
