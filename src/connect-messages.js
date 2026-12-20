const messages = {
  ko: {
    gitError: "Git 공유에는 --git-root로 저장소 루트 절대 경로와 --repo-id를 지정하세요. Git 설치를 확인하고 Claude local 또는 user 범위를 사용하세요.",
    usage:
      "사용법:\n" +
      "  npm run team:connect -- (--url <서버 주소> | --runtime-file <절대 경로>) --project <번호> [--transport stdio|http]\n" +
      "                          [--client codex|claude|cursor|gemini|opencode|both|all|print]\n" +
      "                          [--name <이름>] [--token-file <절대 경로>] [--ca <인증서 경로>]\n" +
      "                          [--claude-scope local|user|project] [--cwd <폴더>] [--lang ko|en]\n" +
      "                          [--git-root <path> --repo-id <id> [--auto-detect]] [--force] [--repair] [--print-only]\n" +
      "  npm run team:connect -- verify (--url <서버 주소> | --runtime-file <절대 경로>) --project <번호> --token-file <절대 경로>\n" +
      "                                 [--ca <인증서 경로>] [--lang ko|en]\n\n" +
      "보안상 --token 인수는 받지 않습니다. 연결 토큰(64자리 16진수)은 프롬프트나 표준 입력으로 전달하세요.",
    invalidTransport: "--transport는 stdio 또는 http여야 하며, http는 공유/로컬 --url과 함께만 사용할 수 있습니다(Git 경로 공유 및 --runtime-file 제외).",
    tokenArgForbidden:
      "보안상 명령줄(--token)으로 토큰 원문을 전달할 수 없습니다. --token을 빼고 실행한 뒤 숨김 입력 또는 표준 입력(stdin)으로 전달하세요.",
    invalidLang: "언어는 ko 또는 en만 지정할 수 있습니다.",
    invalidFlagValue: "{flag} 옵션의 값이 필요합니다.",
    unknownOption: "알 수 없는 옵션입니다: {arg}",
    unexpectedPositional: "예상하지 못한 인수입니다: {arg}",
    runtimeError: "실행 중인 데스크톱 앱의 런타임 파일을 확인하세요. --runtime-file은 절대 경로이며 --url, --ca와 함께 쓸 수 없습니다.",
    conflict: "{client}의 기존 설정을 유지했습니다. 다른 --name과 --token-file을 지정하세요.",
    rollback: "{client} 신규 등록 취소 결과: {status}",
    reused: "{client}: 기존 MCP 서버 '{name}' 설정 유지",
    missingUrl: "--url에 로컬 HTTP(http://127.0.0.1:...) 또는 공유 HTTPS(https://...) 주소를 지정하세요.",
    invalidUrl: "로컬 HTTP(http://127.0.0.1[:포트]) 또는 공유 HTTPS(https://호스트[:포트])의 정확한 origin만 지정하세요. 경로·쿼리·자격증명은 넣지 않습니다.",
    missingProject: "--project에 양의 정수 프로젝트 번호를 지정하세요.",
    invalidProject: "프로젝트 번호는 양의 정수여야 합니다.",
    invalidClient: "--client는 codex, claude, cursor, gemini, opencode(쉼표 구분 가능), both, all, print 중 하나여야 합니다.",
    invalidName: "--name은 1~64자의 영문, 숫자, -, _만 사용할 수 있습니다.",
    invalidClaudeScope: "--claude-scope는 local, user, project 중 하나여야 합니다.",
    missingTokenFile: "verify 명령에는 --token-file <절대 경로>가 필요합니다.",
    tokenFileNotAbsolute: "--token-file에는 절대 경로를 지정해야 합니다.",
    caNotFound: "CA 인증서 파일을 읽을 수 없습니다: {path}",
    caSymlink: "심볼릭 링크 CA 인증서 파일은 허용하지 않습니다: {path}",
    nodeUnsupported: "현재 Node 버전({version})은 지원하지 않습니다. Node ^24.22.3 또는 ^26.0.0을 사용하세요.",
    promptToken: "연결 토큰(64자리 16진수, 화면에 표시 안 됨): ",
    aborted: "입력을 취소했습니다.",
    invalidTokenInput: "토큰은 공백 없는 한 줄의 64자리 16진수(0-9, a-f)여야 합니다.",
    probeTlsError: "TLS 인증서 검증에 실패했습니다. 사설 인증서를 사용 중이면 --ca <cert.pem> 또는 NODE_EXTRA_CA_CERTS를 지정하세요.",
    probeNetworkError: "서버에 연결할 수 없습니다({origin}). 서버 실행 상태와 주소·포트를 확인하세요.",
    probeRedirect: "서버가 예상치 못한 리다이렉트를 반환했습니다. 공유 origin 설정을 확인하세요.",
    probeRejected: "연결 확인에 실패했습니다(HTTP {status})",
    probeInvalidResponse: "서버 응답이 올바른 링커 프로젝트 맥락 형식이 아닙니다.",
    symlinkForbidden: "심볼릭 링크 경로는 토큰 파일이나 대상 폴더로 사용할 수 없습니다: {path}",
    tokenFileNotRegular: "토큰 대상 경로가 일반 파일이 아닙니다: {path}",
    tokenFileExists: "토큰 파일이 이미 있습니다({path}). 덮어쓰려면 --force를 지정하세요.",
    tokenFileAclFailed: "저장한 토큰 파일을 검증하지 못했습니다({detail}). Windows에서는 현재 사용자 소유·상속 차단·현재 사용자만 허용하도록 ACL을 설정한 뒤 다시 확인하세요.",
    missingCliHint: "{cli} 명령을 찾지 못했습니다(PATH 미포함). CLI를 설치한 뒤 아래 명령을 직접 실행하세요:",
    alreadyConfiguredHint: "{client}에 '{name}' 서버가 이미 등록되어 있습니다. 토큰을 교체하려면 --force를 사용하세요.",
    registerFailed: "{client} MCP 등록에 실패했습니다({detail}). 기존 토큰은 유지됩니다.",
    verifySuccess: "연결 확인 완료 · 프로젝트 #{projectId} ({projectName}) · 계정 #{accountId} · 연결 #{connectionId} · 허가 문서 {documents}건 · 결정 {decisions}건",
    connectSuccessTitle: "링커 AI 연결 준비를 마쳤습니다.",
    connectProjectLine: "프로젝트: #{projectId} ({projectName}) · 계정 #{accountId} · 연결 #{connectionId}",
    connectScopeLine: "허가 범위: 문서 {documents}건 · 결정 {decisions}건 (원채팅·개인 초안 제외)",
    connectTokenFileLine: "토큰 파일(0600): {tokenFile}",
    connectClientRegistered: "{client}: MCP 서버 '{name}' 등록 완료",
    connectClientRepaired: "{client}: MCP 서버 '{name}' 자동 복구 완료",
    connectManualHeading: "{client} 수동 등록 명령:",
    connectVerifyHint: "언제든 다시 확인하려면 실행: {command}",
  },
  en: {
    gitError: "Git sharing requires Git, an absolute repository root (--git-root), a --repo-id, and local or user scope for Claude.",
    usage:
      "Usage:\n" +
      "  npm run team:connect -- (--url <server-origin> | --runtime-file <abs-path>) --project <id> [--transport stdio|http]\n" +
      "                          [--client codex|claude|cursor|gemini|opencode|both|all|print]\n" +
      "                          [--name <server-name>] [--token-file <abs-path>] [--ca <cert-path>]\n" +
      "                          [--claude-scope local|user|project] [--cwd <dir>] [--lang ko|en]\n" +
      "                          [--git-root <path> --repo-id <id> [--auto-detect]] [--force] [--repair] [--print-only]\n" +
      "  npm run team:connect -- verify (--url <server-origin> | --runtime-file <abs-path>) --project <id> --token-file <abs-path>\n" +
      "                                 [--ca <cert-path>] [--lang ko|en]\n\n" +
      "For security, --token is rejected on the command line. Provide the 64-hex secret via the hidden prompt or stdin.",
    invalidTransport: "--transport must be stdio or http. http requires --url and cannot be combined with --runtime-file or Git path sharing.",
    tokenArgForbidden:
      "Passing --token on the command line is not allowed. Omit --token and provide it through the hidden prompt or stdin.",
    invalidLang: "Language must be ko or en.",
    invalidFlagValue: "Option {flag} requires a value.",
    unknownOption: "Unknown option: {arg}",
    unexpectedPositional: "Unexpected argument: {arg}",
    runtimeError: "Check the running desktop app and its absolute --runtime-file path. Do not combine it with --url or --ca.",
    conflict: "Kept the existing {client} configuration. Choose another --name and --token-file.",
    rollback: "{client} rollback of new registration: {status}",
    reused: "{client}: Kept existing MCP server '{name}'",
    missingUrl: "Specify --url with a local HTTP (http://127.0.0.1:...) or shared HTTPS (https://...) origin.",
    invalidUrl: "Specify an exact local HTTP (http://127.0.0.1[:port]) or shared HTTPS (https://host[:port]) origin without path, query, fragment, or credentials.",
    missingProject: "Specify a positive integer project ID with --project.",
    invalidProject: "Project ID must be a positive integer.",
    invalidClient: "--client must be codex, claude, cursor, gemini, opencode (comma-separated allowed), both, all, or print.",
    invalidName: "--name must be 1 to 64 characters of letters, numbers, -, or _.",
    invalidClaudeScope: "--claude-scope must be one of local, user, or project.",
    missingTokenFile: "The verify command requires --token-file <absolute-path>.",
    tokenFileNotAbsolute: "--token-file must be an absolute path.",
    caNotFound: "Could not read CA certificate file: {path}",
    caSymlink: "Symbolic link CA certificate files are not allowed: {path}",
    nodeUnsupported: "Current Node version ({version}) is unsupported. Use Node ^24.22.3 or ^26.0.0.",
    promptToken: "Connection token (64 hex characters, hidden): ",
    aborted: "Input aborted.",
    invalidTokenInput: "Token must be a single line of 64 hexadecimal characters (0-9, a-f).",
    probeTlsError: "TLS certificate verification failed. For self-signed certificates, pass --ca <cert.pem> or set NODE_EXTRA_CA_CERTS.",
    probeNetworkError: "Could not reach server ({origin}). Check that the server is running and verify the host and port.",
    probeRedirect: "Server returned an unexpected redirect. Check the shared origin configuration.",
    probeRejected: "Connection verification failed (HTTP {status})",
    probeInvalidResponse: "Server response did not match Linker project context.",
    symlinkForbidden: "Symbolic links are not permitted for the token file or parent directory: {path}",
    tokenFileNotRegular: "Token target path exists and is not a regular file: {path}",
    tokenFileExists: "Token file already exists ({path}). Pass --force to overwrite it safely.",
    tokenFileAclFailed: "Saved token file failed runtime verification ({detail}). On Windows, restrict ACL access to the current user only and re-verify.",
    missingCliHint: "Could not find '{cli}' on PATH. Install the CLI and run:",
    alreadyConfiguredHint: "{client} already has an MCP server named '{name}'. Use --force to rotate the token.",
    registerFailed: "Failed to register {client} MCP server ({detail}). The original token was kept.",
    verifySuccess: "Connection verified · Project #{projectId} ({projectName}) · Account #{accountId} · Connection #{connectionId} · Allowed documents: {documents} · Decisions: {decisions}",
    connectSuccessTitle: "Linker AI connection setup complete.",
    connectProjectLine: "Project: #{projectId} ({projectName}) · Account #{accountId} · Connection #{connectionId}",
    connectScopeLine: "Scope: {documents} documents · {decisions} decisions (raw chat and private drafts excluded)",
    connectTokenFileLine: "Token file (0600): {tokenFile}",
    connectClientRegistered: "{client}: Registered MCP server '{name}'",
    connectClientRepaired: "{client}: Repaired MCP server '{name}'",
    connectManualHeading: "Manual command for {client}:",
    connectVerifyHint: "Re-verify anytime with: {command}",
  },
};

export function msg(lang, key, vars = {}) {
  const dict = messages[lang === "en" ? "en" : "ko"];
  const template = dict[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (_, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : `{${k}}`));
}
