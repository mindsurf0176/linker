const $ = (id) => document.getElementById(id);
const messages = {
  ko: {
    title: "링커 연결 설정",
    language: "언어",
    korean: "한국어",
    english: "English",
    connectionHeading: "팀 서버 연결",
    connectionHelp: "관리자에게 받은 HTTPS 주소를 입력하세요. 앱을 다시 열면 서버 로그인 화면이 표시됩니다. 로컬 계정과 대화는 서버로 옮기지 않습니다.",
    sharedAddress: "팀 서버 HTTPS 주소",
    sharedPlaceholder: "https://team.example.com",
    saveAddress: "팀 서버 주소 저장",
    testConnection: "연결 테스트",
    restartApp: "지금 다시 시작",
    useLocal: "다시 열 때 로컬 팀 사용",
    localHelp: "이 앱의 로컬 팀 DB를 사용합니다. 기존 DB는 자동으로 가져오지 않습니다.",
    createAccount: "계정 만들기",
    accountName: "계정 이름",
    password: "비밀번호",
    makeOwner: "이 계정을 최초 소유자로 직접 지정합니다.",
    ownerHeading: "기존 계정에서 최초 소유자 지정",
    activeAccount: "활성 계정",
    assignOwner: "선택한 계정을 최초 소유자로 지정",
    nodeHeading: "AI 연결용 Node",
    nodeHelp: "팀 앱은 Electron의 Node를 사용합니다. MCP는 별도 Node 24.22.3 이상(24 계열) 또는 26 계열을 직접 선택합니다. Electron 실행 파일은 받지 않습니다.",
    chooseNode: "Node 실행 파일 직접 선택",
    detectNode: "Node 자동 찾기",
    aiHeading: "AI 도구 연결",
    aiTarget: "{team} · Node를 선택하지 않으면 자동으로 찾습니다.",
    aiUnavailable: "팀을 먼저 연 뒤 앱 메뉴에서 연결 설정을 다시 열어 주세요.",
    aiClient: "AI 도구",
    aiClientAll: "설치된 MCP 도구 모두",
    aiProject: "프로젝트 번호",
    chooseProject: "프로젝트 폴더 선택",
    folderHint: "Claude Code 또는 Git 공유에 필요합니다.",
    autoDetect: "작업 등록 전에도 자동 감지 · MCP 실행 중 새로 변경된 상대 경로를 팀에 표시합니다. 다른 사람의 변경도 포함될 수 있습니다.",
    aiSync: "Git 변경 파일 경로 공유",
    gitHelp: "Git 저장소의 최상위 폴더를 선택하세요. MCP에서 start_work를 호출하면 최대 2시간 동안 새로 변경된 파일의 상대 경로를 팀과 공유합니다. 다른 작업에서 만든 파일도 포함될 수 있습니다. 파일 내용은 보내지 않습니다.",
    aiRepo: "팀에서 정한 저장소 ID",
    aiToken: "내 AI 연결에서 발급한 토큰",
    aiRotate: "같은 프로젝트의 기존 토큰 교체",
    aiRepair: "기존 링커 설정이 달라졌으면 자동 복구",
    aiDetectedLabel: "감지된 AI 도구:",
    aiDetectedEmpty: "설치된 MCP 도구(Codex / Claude Code / Cursor / Gemini CLI / OpenCode)가 감지되지 않았습니다.",
    secretsHelp: "이 컴퓨터에 토큰을 별도 파일로 저장하고 선택한 AI 도구에 MCP를 등록합니다.",
    registerAI: "AI 도구 연결",
    aiWorking: "팀 서버에서 권한을 확인하고 MCP를 등록하고 있습니다.",
    aiRegistered: "MCP 등록을 마쳤습니다. AI 도구를 다시 열어 연결을 확인하세요.",
    finish: "로컬 팀 열기",
    invalidAddress: "저장된 연결 주소를 읽지 못했습니다. 주소를 다시 저장하거나 로컬 팀을 선택하세요.",
    unreachableServer: "팀 서버에 연결할 수 없습니다: {origin}\n네트워크, 주소, 인증서를 확인하세요. 로컬 팀으로 자동 전환하지 않습니다.",
    sharedConnection: "현재 연결: {origin}",
    localConnection: "현재 연결: 로컬 팀",
    dataPath: "앱 데이터 폴더: {path}",
    noNode: "Node를 고르지 않았습니다. 팀 앱은 사용할 수 있으며 MCP 연결은 설정 후 사용할 수 있습니다.",
    connectionSaved: "연결 설정을 저장했습니다. 앱을 완전히 종료한 뒤 다시 여세요.",
    testSuccess: "서버 응답을 확인했습니다.",
    nodeDetected: "지원하는 Node 실행 파일을 찾아 저장했습니다.",
    setupError: "설정을 마치지 못했습니다. 앱을 다시 실행한 뒤 다시 시도해 주세요."
  },
  en: {
    title: "Linker Connection Setup",
    language: "Language",
    korean: "한국어",
    english: "English",
    connectionHeading: "Team server connection",
    connectionHelp: "Enter the HTTPS address from your administrator. The server sign-in screen opens the next time you start Linker. Local accounts and conversations stay on this device.",
    sharedAddress: "Team server HTTPS address",
    sharedPlaceholder: "https://team.example.com",
    saveAddress: "Save team server address",
    testConnection: "Test connection",
    restartApp: "Restart now",
    useLocal: "Use the local team on next launch",
    localHelp: "This app uses a local team database. Linker does not automatically import existing databases.",
    createAccount: "Create an account",
    accountName: "Account name",
    password: "Password",
    makeOwner: "Assign this account as the first owner.",
    ownerHeading: "Assign an existing account as the first owner",
    activeAccount: "Active account",
    assignOwner: "Assign selected account as first owner",
    nodeHeading: "Node for AI connections",
    nodeHelp: "The team app uses Electron’s built-in Node. To use MCP, select a separate Node executable from the 24.x series (24.22.3 or later) or the 26.x series. Electron executables are unsupported.",
    chooseNode: "Choose Node executable",
    detectNode: "Find Node automatically",
    aiHeading: "Connect AI tools",
    aiTarget: "{team} · Linker will look for Node if you have not selected it.",
    aiUnavailable: "Open your team first, then return to setup from the app menu.",
    aiClient: "AI tool",
    aiClientAll: "All installed MCP tools",
    aiProject: "Project ID",
    chooseProject: "Choose project folder",
    folderHint: "Required for Claude Code or Git sharing.",
    autoDetect: "Auto-detect before task registration. Show newly changed paths to the team while MCP runs. May include edits by others.",
    aiSync: "Share changed Git file paths",
    gitHelp: "Choose the Git repository root. After MCP calls start_work, share relative paths of newly changed files for up to two hours. This can include files from other tasks. File contents stay local.",
    aiRepo: "Repository ID agreed with your team",
    aiToken: "Token from My AI connections",
    aiRotate: "Replace the existing token for this project",
    aiRepair: "Automatically repair drifted Linker MCP config",
    aiDetectedLabel: "Detected AI tools:",
    aiDetectedEmpty: "No supported MCP tool (Codex / Claude Code / Cursor / Gemini CLI / OpenCode) was detected on this device.",
    secretsHelp: "This saves the token in a separate file on this computer and registers MCP with the selected tools.",
    registerAI: "Connect AI tools",
    aiWorking: "Checking access and registering MCP…",
    aiRegistered: "MCP registered. Reopen your AI tool to check the connection.",
    finish: "Open local team",
    invalidAddress: "Linker couldn’t read the saved server address. Save the address again or choose the local team.",
    unreachableServer: "Couldn’t connect to the team server at {origin}.\nCheck the network, address, and certificate. Choose the local team below if you want to use it.",
    sharedConnection: "Current connection: {origin}",
    localConnection: "Current connection: local team",
    dataPath: "App data folder: {path}",
    noNode: "No Node executable selected. The team app is available. Choose Node to enable MCP connections.",
    connectionSaved: "Connection settings saved. Quit Linker completely, then open it again.",
    testSuccess: "Verified connection to the team server.",
    nodeDetected: "Found and saved a supported Node executable.",
    setupError: "Couldn’t complete setup. Restart Linker and try again."
  }
};

let busy = false;
let currentLang = "ko";
let latestState;
let statusKey;
let statusTone = "";
let detectedTools = null;
const t = (key, vars = {}) => messages[currentLang][key].replace(/\{(\w+)\}/g, (_, name) => vars[name]);

function renderDetectedTools() {
  const box = $("ai-detected");
  if (!box) return;
  if (!Array.isArray(detectedTools)) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const installed = detectedTools.filter((item) => item.installed);
  if (!installed.length) {
    box.hidden = false;
    const empty = document.createElement("span");
    empty.textContent = t("aiDetectedEmpty");
    box.replaceChildren(empty);
    return;
  }
  box.hidden = false;
  const heading = document.createElement("span");
  heading.textContent = t("aiDetectedLabel");
  const nodes = [heading];
  const activeClient = $("ai-client")?.value;
  for (const tool of installed) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "ai-detected-pill";
    pill.textContent = tool.name;
    if (tool.mcpSupported) {
      const pressed = activeClient === tool.id || activeClient === "all" || (activeClient === "both" && ["codex", "claude"].includes(tool.id));
      pill.setAttribute("aria-pressed", String(pressed));
      pill.addEventListener("click", () => {
        if ($("ai-client")) {
          $("ai-client").value = tool.id;
          renderDetectedTools();
        }
      });
    } else {
      pill.disabled = true;
    }
    nodes.push(pill);
  }
  box.replaceChildren(...nodes);
}

function setStatus(key, text, tone = "") {
  statusKey = key;
  statusTone = tone;
  const el = $("status");
  if (tone) el.dataset.tone = tone;
  else delete el.dataset.tone;
  el.textContent = text;
}

function renderLanguage(lang) {
  currentLang = lang === "en" ? "en" : "ko";
  document.documentElement.lang = currentLang;
  document.querySelectorAll("[data-i18n]").forEach((element) => {
    element.textContent = t(element.dataset.i18n);
  });
  $("lang-switch").setAttribute("aria-label", t($("lang-switch").dataset.i18nLabel));
  $("shared-origin").placeholder = t($("shared-origin").dataset.i18nPlaceholder);
  $("lang-ko").setAttribute("aria-pressed", currentLang === "ko");
  $("lang-en").setAttribute("aria-pressed", currentLang === "en");
  if (statusKey) $("status").textContent = t(statusKey);
  if (!latestState) return;

  const { activeSharedOrigin, savedOriginInvalid, sharedUnavailable, userData, nodePath } = latestState;
  let connection = "localConnection";
  if (savedOriginInvalid) connection = "invalidAddress";
  else if (sharedUnavailable) connection = "unreachableServer";
  else if (activeSharedOrigin) connection = "sharedConnection";
  $("connection-state").textContent = t(connection, { origin: activeSharedOrigin });
  $("ai-target").textContent = latestState.canRegisterAI ? t("aiTarget", { team: $("connection-state").textContent }) : t("aiUnavailable");
  $("project-path").textContent = latestState.projectFolder || t("folderHint");
  $("data-path").textContent = t("dataPath", { path: userData });
  $("node-path").textContent = nodePath || t("noNode");
  renderDetectedTools();
}

function render(state, languageOnly) {
  latestState = state;
  renderLanguage(state.lang);
  if (languageOnly) return;
  $("shared-origin").value = state.sharedOrigin;
  $("use-local").hidden = !(state.activeSharedOrigin || state.sharedOrigin || state.savedOriginInvalid);
  $("ai-settings").hidden = !state.localAvailable && !state.activeSharedOrigin;
  $("ai-form").hidden = !state.canRegisterAI;
  if (!state.canRegisterAI) $("ai-token").value = "";
  $("local-settings").hidden = !state.localAvailable || Boolean(state.personal);
  $("owner-section").hidden = !state.needs_owner;
  $("make-owner").disabled = !state.needs_owner;
  $("make-owner").checked = false;
  $("finish").disabled = state.needs_owner;
  $("owner-name").replaceChildren(...state.accounts.filter((account) => account.is_member).map((account) => {
    const option = document.createElement("option"); option.value = account.username; option.textContent = account.username; return option;
  }));
  $("owner").querySelector("button").disabled = !state.accounts.some((account) => account.is_member);
}
async function act(callback, { languageOnly = false } = {}) {
  if (busy) return;
  busy = true;
  if (!languageOnly) {
    setStatus(undefined, "", "");
  }
  const controls = [...document.querySelectorAll("button,input,select")];
  const disabled = controls.map((control) => control.disabled);
  controls.forEach((control) => { control.disabled = true; });
  try {
    const state = await callback();
    controls.forEach((control, index) => { control.disabled = disabled[index]; });
    if (state.error) {
      setStatus(undefined, state.error, "error");
      $("status").focus();
      return;
    }
    if (state.ok && state.origin) {
      setStatus("testSuccess", t("testSuccess"), "ok");
      $("status").focus();
      return;
    }
    if (!state.ok) render(state, languageOnly);
    if (state.aiRegistered) {
      $("ai-rotate").checked = false;
      setStatus("aiRegistered", t("aiRegistered"), "ok");
      $("status").focus();
    } else if (state.connectionSaved) {
      setStatus("connectionSaved", t("connectionSaved"), "ok");
      $("restart-app").hidden = false;
      $("status").focus();
    } else if (state.nodeDetected) {
      setStatus("nodeDetected", t("nodeDetected"), "ok");
      $("status").focus();
    }
  } catch {
    controls.forEach((control, index) => { control.disabled = disabled[index]; });
    setStatus("setupError", t("setupError"), "error");
  } finally { busy = false; }
}
for (const lang of ["ko", "en"]) {
  const button = $("lang-" + lang);
  button.addEventListener("click", async () => {
    await act(() => window.linkerSetup.setLang(lang), { languageOnly: Boolean(latestState) });
    if (document.activeElement === document.body) button.focus();
  });
}
$("shared-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const origin = $("shared-origin").value;
  act(() => window.linkerSetup.saveConnection(origin));
});
$("test-connection").addEventListener("click", () => {
  const origin = $("shared-origin").value;
  act(() => window.linkerSetup.testConnection(origin));
});
$("restart-app").addEventListener("click", () => {
  act(() => window.linkerSetup.relaunch());
});
$("use-local").addEventListener("click", () => act(() => window.linkerSetup.saveConnection(null)));
$("register").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget; const data = Object.fromEntries(new FormData(form));
  const makeOwner = $("make-owner").checked;
  form.elements.password.value = "";
  act(() => window.linkerSetup.register({ username: data.username, password: data.password, makeOwner }));
});
$("owner").addEventListener("submit", (event) => { event.preventDefault(); const name = $("owner-name").value; act(() => window.linkerSetup.initializeOwner(name)); });
$("choose-node").addEventListener("click", () => act(() => window.linkerSetup.chooseNode()));
$("detect-node").addEventListener("click", () => act(() => window.linkerSetup.detectNode()));
$("choose-project").addEventListener("click", () => act(() => window.linkerSetup.chooseProject()));
$("ai-sync").addEventListener("change", () => {
  $("git-settings").hidden = !$("ai-sync").checked;
  $("ai-repo").required = $("ai-sync").checked;
  if (!$("ai-sync").checked) $("ai-detect").checked = false;
  if (!$("ai-sync").checked) $("ai-repo").value = "";
});
$("ai-form").addEventListener("submit", event => {
  event.preventDefault();
  if (busy) return;
  const input = {
    project: Number($("ai-project").value), client: $("ai-client").value, token: $("ai-token").value,
    detect: $("ai-sync").checked && $("ai-detect").checked, sync: $("ai-sync").checked, repo: $("ai-repo").value,
    rotate: $("ai-rotate").checked, repair: Boolean($("ai-repair")?.checked),
  };
  $("ai-token").value = "";
  act(() => {
    setStatus("aiWorking", t("aiWorking"), "ok");
    $("status").focus();
    return window.linkerSetup.registerAI(input);
  });
});
$("ai-client")?.addEventListener("change", () => renderDetectedTools());
$("finish").addEventListener("click", () => act(() => window.linkerSetup.finish()));
window.linkerSetup.onLangChanged(renderLanguage);
act(() => window.linkerSetup.status());
if (typeof window.linkerSetup.detectAiTools === "function") {
  window.linkerSetup.detectAiTools().then((res) => {
    if (Array.isArray(res?.tools)) {
      detectedTools = res.tools;
      renderDetectedTools();
    }
  }).catch(() => {});
}
