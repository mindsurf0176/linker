// Only use the Windows PowerShell installation. Keep user modules and credentials out.
export function aclEnvironment(path, policy, env = process.env) {
  const { SystemRoot } = env;
  const psHome = SystemRoot + "\\System32\\WindowsPowerShell\\v1.0";
  return { SystemRoot, WINDIR: SystemRoot, PATH: SystemRoot + "\\System32;" + psHome,
    PSModulePath: psHome + "\\Modules", LINKER_ACL_FILE: path, LINKER_ACL_POLICY: policy };
}
