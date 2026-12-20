import { t } from "./i18n.js";
import { el, field, localizedNode, setLocalizedText } from "./dom.js";

function isWindows(guide) {
  return guide.platform ? guide.platform === "win32" : /^win/i.test(globalThis.navigator?.platform ?? "");
}

function quote(value, windows = false) {
  return "'" + value.replaceAll("'", windows ? "''" : "'\"'\"'") + "'";
}

function localOrigin() {
  const address = new URL(location.href);
  address.hostname = "127.0.0.1";
  return address.origin;
}

function shellOrigin(guide) {
  const origin = guide.shared_origin || localOrigin();
  return /^[a-z0-9.:/-]+$/i.test(origin) ? origin : quote(origin, isWindows(guide));
}

function remoteClientSnippet(guide, project, client) {
  const windows = isWindows(guide);
  const key = guide.server_key;
  const serverName = `linker-project-${project}-${key}`;
  const endpoint = `${guide.shared_origin}/mcp/projects/${project}`;
  const tokenEnvVar = `LINKER_TOKEN_${serverName.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
  if (client === "codex") {
    return {
      titleKey: "connection.codex",
      labelKey: "connection.copyCommand",
      text: (windows ? `$env:${tokenEnvVar}="<YOUR_TOKEN>"; ` : `export ${tokenEnvVar}="<YOUR_TOKEN>" && `)
        + `codex mcp add ${serverName} --url ${endpoint} --bearer-token-env-var ${tokenEnvVar}`,
    };
  }
  if (client === "claude") {
    return {
      titleKey: "connection.claude",
      labelKey: "connection.copyCommand",
      text: `claude mcp add --transport http --scope local ${serverName} ${endpoint} --header "Authorization: Bearer <YOUR_TOKEN>"`,
    };
  }
  if (client === "cursor") {
    return {
      titleKey: "connection.cursor",
      labelKey: "connection.copy",
      pathHint: () => t("connection.cursorPath", { path: windows ? "%USERPROFILE%\\.cursor\\mcp.json" : "~/.cursor/mcp.json" }),
      text: JSON.stringify({ mcpServers: { [serverName]: { url: endpoint, headers: { Authorization: "Bearer <YOUR_TOKEN>" } } } }, null, 2),
    };
  }
  if (client === "gemini") {
    return {
      titleKey: "connection.gemini",
      labelKey: "connection.copyCommand",
      pathHint: () => t("connection.geminiPath", { path: windows ? "%USERPROFILE%\\.gemini\\settings.json" : "~/.gemini/settings.json" }),
      text: `gemini mcp add --scope user --transport http -H "Authorization: Bearer <YOUR_TOKEN>" ${serverName} ${endpoint}`,
    };
  }
  if (client === "opencode") {
    return {
      titleKey: "connection.opencode",
      labelKey: "connection.copy",
      pathHint: () => t("connection.opencodePath", { path: windows ? "%USERPROFILE%\\.config\\opencode\\opencode.json" : "~/.config/opencode/opencode.json" }),
      text: JSON.stringify({ mcp: { [serverName]: { type: "remote", url: endpoint, headers: { Authorization: "Bearer <YOUR_TOKEN>" }, oauth: false } } }, null, 2),
    };
  }
  return {
    titleKey: "connection.streamableHeading",
    labelKey: "connection.copy",
    text: endpoint,
  };
}

function buildConnectCommand(guide, projectId, client = "both", transport = "stdio") {
  const activeClient = ["codex", "claude", "cursor", "gemini", "opencode", "both", "all"].includes(client) ? client : "both";
  const target = guide.runtime_file ? `--runtime-file ${quote(guide.runtime_file, isWindows(guide))}` : `--url ${shellOrigin(guide)}`;
  const transportFlag = guide.shared_origin && transport === "http" ? " --transport http" : "";
  return `npm run team:connect -- ${target} --project ${projectId} --client ${activeClient}${transportFlag}`;
}

function copyActionButton(labelKey, getText, onError) {
  let copyTimer;
  let copied = false;
  const button = localizedNode("button", () => t(copied ? "connection.copied" : labelKey));
  button.type = "button";
  button.className = "copy-btn";
  button.addEventListener("click", async () => {
    try {
      const writer = globalThis.navigator?.clipboard?.writeText;
      if (typeof writer !== "function") throw new Error("clipboard");
      await writer.call(globalThis.navigator.clipboard, getText());
      copied = true;
      button.dataset.copied = "true";
      setLocalizedText(button, () => t("connection.copied"));
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copied = false;
        delete button.dataset.copied;
        setLocalizedText(button, () => t(labelKey));
      }, 2000);
    } catch {
      if (typeof onError === "function") onError(t("connection.copyFailed"));
    }
  });
  return button;
}

function copyCodeBlock(titleKey, getText, { labelKey = "connection.copy", onError } = {}) {
  const pre = el("pre", { text: getText() });
  const button = copyActionButton(labelKey, () => pre.textContent, onError);
  const head = el("div", { className: "code-block-head" }, [
    localizedNode("span", () => t(titleKey), { className: "code-block-title" }),
    button,
  ]);
  const block = el("div", { className: "code-block" }, [head, pre]);
  return {
    block,
    refresh() { pre.textContent = getText(); },
  };
}

export function connectionInstructions(context, project, onCopyError) {
  const guide = context.connection_guide;
  const windows = isWindows(guide);
  const key = guide.server_key;
  const serverName = `linker-project-${project}-${key}`;
  const quickCliNode = copyCodeBlock("connection.quickCliHeading", () => buildConnectCommand(guide, project), {
    labelKey: "connection.copyCommand", onError: onCopyError,
  }).block;
  if (guide.shared_origin) {
    const tokenPath = windows
      ? `"$env:LOCALAPPDATA\\Linker\\${key}\\project-${project}.token"`
      : `"\${XDG_DATA_HOME:-$HOME/.local/share}/linker/${key}/project-${project}.token"`;
    const adapter = windows ? '"$PWD\\src\\team-mcp.js"' : '"$PWD/src/team-mcp.js"';
    const rawAdapter = windows ? "$PWD\\src\\team-mcp.js" : "$PWD/src/team-mcp.js";
    const rawTokenPath = windows
      ? `%LOCALAPPDATA%\\Linker\\${key}\\project-${project}.token`
      : `~/.local/share/linker/${key}/project-${project}.token`;
    const sharedEnv = { LINKER_TEAM_URL: guide.shared_origin, LINKER_PROJECT_ID: String(project), LINKER_TOKEN_FILE: rawTokenPath };
    const args = `${serverName} --env LINKER_TEAM_URL=${shellOrigin(guide)} --env LINKER_PROJECT_ID=${project} --env LINKER_TOKEN_FILE=${tokenPath} -- node ${adapter}`;
    const codexCli = `codex mcp add ${args}`;
    const claudeCli = `claude mcp add --transport stdio --scope local ${args}`;
    const cursorConfig = JSON.stringify({ mcpServers: { [serverName]: { command: "node", args: [rawAdapter], env: sharedEnv } } }, null, 2);
    const geminiCli = `gemini mcp add --scope user --transport stdio -e LINKER_TEAM_URL=${shellOrigin(guide)} -e LINKER_PROJECT_ID=${project} -e LINKER_TOKEN_FILE=${tokenPath} ${serverName} node ${adapter}`;
    const opencodeCli = `opencode mcp add ${serverName} --env LINKER_TEAM_URL=${shellOrigin(guide)} --env LINKER_PROJECT_ID=${project} --env LINKER_TOKEN_FILE=${tokenPath} -- node ${adapter}`;
    const endpoint = `${guide.shared_origin}/mcp/projects/${project}`;
    const remoteQuickCli = buildConnectCommand(guide, project, "all", "http");
    const remoteCodexCli = remoteClientSnippet(guide, project, "codex").text;
    const remoteClaudeCli = remoteClientSnippet(guide, project, "claude").text;
    const remoteCursorConfig = remoteClientSnippet(guide, project, "cursor").text;
    const remoteGeminiCli = remoteClientSnippet(guide, project, "gemini").text;
    const remoteOpencodeConfig = remoteClientSnippet(guide, project, "opencode").text;
    const verifyCli = `npm run team:connect -- verify --url ${shellOrigin(guide)} --project ${project} --token-file ${tokenPath}`;
    return el("div", {}, [
      localizedNode("p", () => t("connection.sharedOrigin", { origin: guide.shared_origin, project })),
      el("details", { className: "connection-guide" }, [
        localizedNode("summary", () => t("connection.guide")),
        localizedNode("h3", () => t("connection.remoteHttpHeading")),
        localizedNode("p", () => t("connection.streamableNote")),
        copyCodeBlock("connection.streamableHeading", () => endpoint, { onError: onCopyError }).block,
        copyCodeBlock("connection.remoteQuickCliHeading", () => remoteQuickCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.codex")),
        copyCodeBlock("connection.remoteCliHeading", () => remoteCodexCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.claude")),
        copyCodeBlock("connection.remoteCliHeading", () => remoteClaudeCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.cursor")),
        localizedNode("p", () => t("connection.cursorPath", { path: windows ? "%USERPROFILE%\\.cursor\\mcp.json" : "~/.cursor/mcp.json" })),
        copyCodeBlock("connection.cursor", () => remoteCursorConfig, { onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.gemini")),
        localizedNode("p", () => t("connection.geminiPath", { path: windows ? "%USERPROFILE%\\.gemini\\settings.json" : "~/.gemini/settings.json" })),
        copyCodeBlock("connection.remoteCliHeading", () => remoteGeminiCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.opencode")),
        localizedNode("p", () => t("connection.opencodePath", { path: windows ? "%USERPROFILE%\\.config\\opencode\\opencode.json" : "~/.config/opencode/opencode.json" })),
        copyCodeBlock("connection.opencode", () => remoteOpencodeConfig, { onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.stdioFallbackHeading")),
        quickCliNode,
        copyCodeBlock("connection.verifyHint", () => verifyCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.codex")),
        copyCodeBlock("connection.manualCliHeading", () => codexCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.claude")),
        copyCodeBlock("connection.manualCliHeading", () => claudeCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.cursor")),
        localizedNode("p", () => t("connection.cursorPath", { path: windows ? "%USERPROFILE%\\.cursor\\mcp.json" : "~/.cursor/mcp.json" })),
        copyCodeBlock("connection.cursor", () => cursorConfig, { onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.gemini")),
        localizedNode("p", () => t("connection.geminiPath", { path: windows ? "%USERPROFILE%\\.gemini\\settings.json" : "~/.gemini/settings.json" })),
        copyCodeBlock("connection.manualCliHeading", () => geminiCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("h3", () => t("connection.opencode")),
        localizedNode("p", () => t("connection.opencodePath", { path: windows ? "%USERPROFILE%\\.config\\opencode\\opencode.json" : "~/.config/opencode/opencode.json" })),
        copyCodeBlock("connection.manualCliHeading", () => opencodeCli, { labelKey: "connection.copyCommand", onError: onCopyError }).block,
        localizedNode("p", () => t("connection.merge")),
        localizedNode("p", () => t("connection.handoffs")),
      ]),
    ]);
  }
  if (!guide.node_path) return el("div", {}, [quickCliNode, localizedNode("p", () => t("connection.nodeSetup"))]);
  const env = { ...(guide.runtime_file ? { LINKER_RUNTIME_FILE: guide.runtime_file } : { LINKER_TEAM_URL: localOrigin() }), LINKER_PROJECT_ID: String(project), LINKER_TOKEN_FILE: guide.token_file_example };
  const codex = `[mcp_servers.${serverName}]\ncommand = ${JSON.stringify(guide.node_path)}\nargs = [${JSON.stringify(guide.adapter_path)}]\n\n[mcp_servers.${serverName}.env]\n${Object.entries(env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join("\n")}`;
  const claude = JSON.stringify({ mcpServers: { [serverName]: { command: guide.node_path, args: [guide.adapter_path], env } } }, null, 2);
  const cursor = claude;
  const gemini = claude;
  const opencode = JSON.stringify({ mcp: { [serverName]: { type: "local", command: [guide.node_path, guide.adapter_path], environment: env } } }, null, 2);
  const cursorPath = windows ? "%USERPROFILE%\\.cursor\\mcp.json" : "~/.cursor/mcp.json";
  const geminiPath = windows ? "%USERPROFILE%\\.gemini\\settings.json" : "~/.gemini/settings.json";
  const opencodePath = windows ? "%USERPROFILE%\\.config\\opencode\\opencode.json" : "~/.config/opencode/opencode.json";
  const fileExample = () => windows ? t("connection.windowsExample", { path: guide.token_file_example })
    : t("connection.unixExample", { directory: quote(guide.token_directory_example), path: quote(guide.token_file_example) });
  const filePre = localizedNode("pre", fileExample);
  const fileCopy = copyActionButton("connection.copy", () => filePre.textContent, onCopyError);
  const fileBlock = el("div", { className: "code-block" }, [
    el("div", { className: "code-block-head" }, [
      localizedNode("span", () => t(windows ? "connection.windowsAcl" : "connection.unixMode"), { className: "code-block-title" }),
      fileCopy,
    ]),
    filePre,
  ]);
  return el("details", { className: "connection-guide" }, [localizedNode("summary", () => t("connection.guide")),
    quickCliNode,
    localizedNode("p", () => t("connection.paths", { project, node: guide.node_path, adapter: guide.adapter_path, path: guide.token_file_example })),
    localizedNode("p", () => t("connection.fileNotice", { permissions: t(windows ? "connection.windowsAcl" : "connection.unixMode") })),
    fileBlock,
    localizedNode("h3", () => t("connection.codex")), localizedNode("p", () => t("connection.codexPath", { path: guide.codex_config_example })),
    copyCodeBlock("connection.codex", () => codex, { onError: onCopyError }).block,
    localizedNode("h3", () => t("connection.claude")), localizedNode("p", () => t("connection.claudePath", { path: guide.claude_config_example })),
    copyCodeBlock("connection.claude", () => claude, { onError: onCopyError }).block,
    localizedNode("h3", () => t("connection.cursor")), localizedNode("p", () => t("connection.cursorPath", { path: cursorPath })),
    copyCodeBlock("connection.cursor", () => cursor, { onError: onCopyError }).block,
    localizedNode("h3", () => t("connection.gemini")), localizedNode("p", () => t("connection.geminiPath", { path: geminiPath })),
    copyCodeBlock("connection.gemini", () => gemini, { onError: onCopyError }).block,
    localizedNode("h3", () => t("connection.opencode")), localizedNode("p", () => t("connection.opencodePath", { path: opencodePath })),
    copyCodeBlock("connection.opencode", () => opencode, { onError: onCopyError }).block,
    localizedNode("p", () => t("connection.merge")),
    localizedNode("p", () => t("connection.handoffs"))]);
}

export function secretCard(guide, project, token, onClose) {
  const notice = localizedNode("p", () => t("connection.secretNote", { file: t(isWindows(guide) ? "connection.windowsFile" : "connection.unixFile") }));
  const secret = field(() => t("connection.secret"), token, { multiline: true }); secret.lastChild.readOnly = true; secret.lastChild.autocomplete = "off";
  const copyFeedback = el("p", { className: "form-error" }); copyFeedback.setAttribute("role", "status");
  const showCopyError = (text) => { copyFeedback.textContent = text; };
  const copyTokenBtn = copyActionButton("connection.copyToken", () => secret.lastChild.value, showCopyError);
  const close = localizedNode("button", () => t("connection.closeSecret")); close.type = "button";
  close.addEventListener("click", () => { secret.lastChild.value = ""; onClose(); });

  let selectedClient = "both";
  let selectedTransport = guide.shared_origin ? "http" : "stdio";
  const clientButtons = new Map();
  const transportButtons = new Map();
  const cmdBlock = copyCodeBlock("connection.quickCliHeading", () => buildConnectCommand(guide, project, selectedClient, selectedTransport), {
    labelKey: "connection.copyCommand",
    onError: showCopyError,
  });
  let directWrap = null;
  let directPath = null;
  let directBlock = null;
  const syncDirectSnippet = () => {
    if (!directWrap || !directBlock) return;
    directWrap.hidden = selectedTransport !== "http";
    if (selectedTransport !== "http") return;
    const snippet = remoteClientSnippet(guide, project, selectedClient);
    if (directPath) {
      directPath.hidden = !snippet.pathHint;
      if (snippet.pathHint) setLocalizedText(directPath, snippet.pathHint);
      else directPath.textContent = "";
    }
    directBlock.block.dataset.directClient = selectedClient;
    directBlock.refresh();
  };
  const selectClient = (clientKey) => {
    selectedClient = clientKey;
    for (const [k, btn] of clientButtons) btn.setAttribute("aria-pressed", String(k === selectedClient));
    cmdBlock.refresh();
    syncDirectSnippet();
  };
  const selectTransport = (transportKey) => {
    selectedTransport = transportKey;
    for (const [k, btn] of transportButtons) btn.setAttribute("aria-pressed", String(k === selectedTransport));
    cmdBlock.refresh();
    syncDirectSnippet();
  };
  for (const [key, i18nKey] of [
    ["both", "connection.clientBoth"],
    ["all", "connection.clientAll"],
    ["codex", "connection.clientCodex"],
    ["claude", "connection.clientClaude"],
    ["cursor", "connection.clientCursor"],
    ["gemini", "connection.clientGemini"],
    ["opencode", "connection.clientOpencode"],
  ]) {
    const btn = localizedNode("button", () => t(i18nKey));
    btn.type = "button";
    btn.dataset.clientOption = key;
    btn.setAttribute("aria-pressed", String(key === selectedClient));
    btn.addEventListener("click", () => selectClient(key));
    clientButtons.set(key, btn);
  }
  const clientTabs = el("div", { className: "client-tabs" }, [...clientButtons.values()]);
  clientTabs.setAttribute("role", "group");
  const quickChildren = [
    localizedNode("h3", () => t("connection.quickSetupTitle")),
    localizedNode("p", () => t("connection.quickStep1")),
    localizedNode("p", () => t("connection.quickStep2")),
  ];
  if (guide.shared_origin) {
    for (const [key, i18nKey] of [
      ["http", "connection.transportHttp"],
      ["stdio", "connection.transportStdio"],
    ]) {
      const btn = localizedNode("button", () => t(i18nKey));
      btn.type = "button";
      btn.dataset.transportOption = key;
      btn.setAttribute("aria-pressed", String(key === selectedTransport));
      btn.addEventListener("click", () => selectTransport(key));
      transportButtons.set(key, btn);
    }
    const transportTabs = el("div", { className: "client-tabs" }, [...transportButtons.values()]);
    transportTabs.setAttribute("role", "group");
    quickChildren.push(transportTabs);
  }
  quickChildren.push(clientTabs);
  if (guide.shared_origin) {
    directBlock = copyCodeBlock("connection.directNoCloneHeading", () => remoteClientSnippet(guide, project, selectedClient).text, {
      labelKey: "connection.copyCommand",
      onError: showCopyError,
    });
    directPath = el("p", { className: "meta" });
    directPath.hidden = true;
    directWrap = el("div", { className: "direct-connect-wrap" }, [
      localizedNode("p", () => t("connection.directNoCloneNote"), { className: "meta" }),
      directPath,
      directBlock.block,
    ]);
    syncDirectSnippet();
    quickChildren.push(directWrap);
  }
  quickChildren.push(
    cmdBlock.block,
    localizedNode("p", () => t(guide.runtime_file ? "connection.localRuntimeCliNote" : "connection.quickHint")),
  );
  const quickSteps = el("section", { className: "quick-steps" }, quickChildren);
  const card = el("div", { className: "secret-card" }, [
    notice,
    secret,
    el("div", { className: "actions" }, [copyTokenBtn, close]),
    copyFeedback,
    quickSteps,
  ]);
  return card;
}
