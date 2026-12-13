// Give Windows PowerShell its local profile and cache paths without passing
// credentials, user module search paths or shell initialization settings.
export function aclEnvironment(path, policy, env = process.env) {
  const { SystemRoot } = env;
  const psHome = SystemRoot + "\\System32\\WindowsPowerShell\\v1.0";
  const paths = {};
  for (const name of ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "ProgramData", "ProgramFiles",
    "SystemDrive", "HOMEDRIVE", "HOMEPATH", "ALLUSERSPROFILE", "PUBLIC", "CommonProgramFiles",
    "USERNAME", "USERDOMAIN", "COMPUTERNAME", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS"]) {
    if (env[name]) paths[name] = env[name];
  }
  return { ...paths, SystemRoot, WINDIR: SystemRoot, OS: "Windows_NT", ComSpec: SystemRoot + "\\System32\\cmd.exe",
    PATH: SystemRoot + "\\System32;" + psHome, PSModulePath: psHome + "\\Modules",
    LINKER_ACL_FILE: path, LINKER_ACL_POLICY: policy };
}
