function normalizeLang(value, fallback = "ko") {
  if (typeof value !== "string") return fallback;
  if (/^en\b/i.test(value)) return "en";
  if (/^ko\b/i.test(value)) return "ko";
  return fallback;
}

function detectDesktopLang(savedLang, appLike, env = process.env) {
  if (savedLang === "ko" || savedLang === "en") return savedLang;
  let locale = typeof appLike?.getLocale === "function" ? appLike.getLocale() : "";
  locale ||= env?.LC_ALL || env?.LANG || "";
  if (!locale) {
    try { locale = Intl.DateTimeFormat().resolvedOptions().locale; } catch { return "en"; }
  }
  return normalizeLang(locale, "en");
}

const messages = {
  ko: {
    app: "링커",
    orcaAlerts: "Orca 작업 알림",
    orcaInput: "Orca에서 응답이 필요합니다",
    orcaDone: "Orca 작업 턴이 끝났습니다",
    orcaSave: "알림 설정을 저장하지 못했습니다",
    setup: "연결 · 로컬 계정 설정",
    language: "언어",
    korean: "한국어",
    english: "English",
    quit: "종료",
    edit: "편집",
    undo: "실행 취소",
    redo: "다시 실행",
    cut: "잘라내기",
    copy: "복사",
    paste: "붙여넣기",
    selectAll: "모두 선택",
    startupTitle: "링커를 시작하지 못했습니다",
    startupDetail: "앱 데이터 폴더나 DB를 열지 못했습니다. 폴더 권한과 디스크 공간을 확인하세요. 기존 DB는 자동으로 가져오지 않습니다.",
    renderTitle: "화면이 닫혔습니다",
    renderDetail: "링커를 다시 실행해 주세요. 저장된 DB는 앱 데이터 폴더에 남아 있습니다.",
    keepEditing: "계속 편집",
    discardAndQuit: "미저장 입력 버리고 종료",
    unsavedMessage: "아직 서버에 보관하지 못한 입력이 있습니다.",
    unsavedDetail: "계속 편집한 뒤 저장을 마치고 다시 종료할 수 있습니다.",
    openLink: "브라우저에서 이 링크 열기",
    linkErrorTitle: "링크를 열지 못했습니다",
    linkErrorDetail: "기본 브라우저를 확인하세요.",
    setupOpenError: "설정 화면을 열지 못했습니다",
    restart: "앱을 다시 실행해 주세요.",
    nodePathTitle: "Node 경로 확인이 필요합니다",
    nodePathDetail: "AI 연결용 Node 경로를 다시 선택해 주세요. 팀 앱은 계속 사용할 수 있습니다.",
    chooseNode: "AI 연결용 Node 실행 파일 선택",
    saveExport: "결정 내보내기 저장",
    requestDenied: "이 설정 요청은 허용되지 않습니다.",
    setupError: "설정을 마치지 못했습니다. 입력과 폴더 권한을 확인해 주세요.",
    languageErrorTitle: "언어를 저장하지 못했습니다",
    languageErrorDetail: "앱 데이터 폴더의 권한을 확인해 주세요.",
    invalidLanguage: "한국어 또는 English를 선택해 주세요.",
    invalidOrigin: "팀 서버의 HTTPS 주소만 입력하세요. 예: {example}",
    testTlsError: "TLS 인증서를 확인하지 못했습니다. 기기에 팀 서버 인증서(CA)가 신뢰되어 있는지 확인하세요.",
    testNetworkError: "팀 서버({origin})에 연결할 수 없습니다. 주소·포트·네트워크를 확인하세요.",
    testUnexpectedStatus: "팀 서버가 예상하지 못한 응답(HTTP {status})을 반환했습니다. 주소를 확인하세요.",
    detectNodeNotFound: "지원하는 Node 실행 파일(24.22.3 이상 또는 26 계열)을 찾지 못했습니다. 직접 선택해 주세요.",
    chooseProject: "프로젝트 폴더 선택",
    folderRequired: "Claude Code와 Git 경로 공유에는 프로젝트 폴더를 선택해야 합니다.",
    invalidAI: "현재 팀, 프로젝트 번호, 토큰 및 저장소 ID를 확인하세요.",
    aiMissing: "선택한 AI 도구의 CLI를 찾지 못했습니다. 설치와 PATH를 확인하세요.",
    aiConflict: "같은 이름의 설정과 일치하지 않거나 설정을 읽지 못했습니다. 기존 설정을 확인하세요.",
    aiExisting: "이미 등록된 연결입니다. 토큰을 교체하려면 교체 옵션을 선택하고 다시 시도하세요.",
    aiConnection: "서버와 연결을 확인하지 못했습니다. 팀 주소, 인증서, 프로젝트 번호와 토큰 만료를 확인하세요.",
    aiGit: "선택한 폴더와 Git 설치, 저장소 ID를 확인하세요.",
    aiFailed: "MCP 등록을 완료하지 못했습니다. 파일 권한과 AI 도구의 등록 상태를 확인하세요.",
    accountExists: "이미 있는 계정입니다. 기존 계정 지정 영역을 사용하세요.",
    ownerRequired: "계정을 만들고 최초 소유자를 직접 지정해 주세요."
  },
  en: {
    app: "Linker",
    orcaAlerts: "Orca activity notifications",
    orcaInput: "Orca needs your input",
    orcaDone: "Orca turn ended",
    orcaSave: "Could not save notification settings",
    setup: "Connection & Local Account Setup",
    language: "Language",
    korean: "한국어",
    english: "English",
    quit: "Quit",
    edit: "Edit",
    undo: "Undo",
    redo: "Redo",
    cut: "Cut",
    copy: "Copy",
    paste: "Paste",
    selectAll: "Select All",
    startupTitle: "Couldn’t start Linker",
    startupDetail: "Linker couldn’t open the app data folder or database. Check folder permissions and free disk space. Linker does not automatically import existing databases.",
    renderTitle: "The window closed unexpectedly",
    renderDetail: "Restart Linker. Your database is still in the app data folder.",
    keepEditing: "Keep Editing",
    discardAndQuit: "Discard Changes and Quit",
    unsavedMessage: "Some changes haven’t been saved to the server.",
    unsavedDetail: "To keep your changes, return to editing, save them, and then quit.",
    openLink: "Open link in browser",
    linkErrorTitle: "Couldn’t open the link",
    linkErrorDetail: "Check your default browser.",
    setupOpenError: "Couldn’t open setup",
    restart: "Restart Linker.",
    nodePathTitle: "Check the Node path",
    nodePathDetail: "Choose the Node executable for AI connections again. You can still use the team app.",
    chooseNode: "Choose the Node executable for AI connections",
    saveExport: "Save decision export",
    requestDenied: "This setup request isn’t allowed.",
    setupError: "Couldn’t complete setup. Check your input and folder permissions.",
    languageErrorTitle: "Couldn’t save the language",
    languageErrorDetail: "Check the permissions on the app data folder.",
    invalidLanguage: "Select 한국어 or English.",
    invalidOrigin: "Enter your team server’s HTTPS address, such as {example}.",
    testTlsError: "TLS certificate verification failed. Ensure the server CA certificate is trusted on this device.",
    testNetworkError: "Could not reach the team server at {origin}. Check the address, port, and network.",
    testUnexpectedStatus: "The team server returned an unexpected status (HTTP {status}). Verify the URL.",
    detectNodeNotFound: "No supported Node executable (24.22.3+ or 26.x) was found automatically. Choose one manually.",
    chooseProject: "Choose project folder",
    folderRequired: "Choose a project folder for Claude Code or Git path sharing.",
    invalidAI: "Check the current team, project ID, token and repository ID.",
    aiMissing: "Could not find a selected AI tool. Check the CLI installation and PATH.",
    aiConflict: "An existing registration differs or could not be read. Check your client settings.",
    aiExisting: "An entry exists. To replace its token, select the replacement option and retry.",
    aiConnection: "Could not verify the connection. Check the team address, certificate, project ID and token expiry.",
    aiGit: "Check the selected folder, Git installation and repository ID.",
    aiFailed: "Could not complete MCP registration. Check file permissions and your AI tool settings.",
    accountExists: "That account already exists. Use the existing account section.",
    ownerRequired: "Create an account and assign the first owner."
  }
};

function td(lang, key, vars = {}) {
  const dictionary = messages[normalizeLang(lang)];
  const message = Object.hasOwn(dictionary, key) ? dictionary[key] : key;
  return message.replace(/\{(\w+)\}/g, (placeholder, name) => Object.hasOwn(vars, name) ? vars[name] : placeholder);
}

module.exports = { normalizeLang, detectDesktopLang, td };
