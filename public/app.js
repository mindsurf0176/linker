// 사용자 문자열은 전부 textContent로만 넣는다.
import { personalWorkspace } from "./personal.js";
import { drafts } from "./drafts.js";
import { requestViews } from "./work-requests.js";
import { invitationPanel } from "./invitations.js";
import { applyStaticTranslations, getLang, onLangChange, setLang, t } from "./i18n.js";
import { $, el, avatarNode, field, shortDate, setLocalizedText, localizedTextNode, localizedNode, refreshLocalizedText, decisionStatusLabel } from "./dom.js";
import { renderConnections, clearConnections } from "./connections.js";
import { knowledgeViews } from "./knowledge.js";
import { gitReport, renderDashboardCounts, taskState, renderOverview, indexFollowups, handoffFollowups } from "./overview.js";

function boardColumns() {
  return [
    ["pending", t("board.pending")],
    ["approved", t("common.approved")],
    ["rejected", t("common.rejected")],
  ];
}

const CHAT_OPEN_KEY = "linker-chat-open";
function readChatPref() {
  try {
    const saved = localStorage.getItem(CHAT_OPEN_KEY);
    if (saved === "false") return false;
    if (saved === "true") return true;
  } catch {
    // Storage may be disabled for this origin.
  }
  return true;
}
function writeChatPref(open) {
  try {
    localStorage.setItem(CHAT_OPEN_KEY, String(Boolean(open)));
  } catch {
    // Storage may be disabled for this origin.
  }
}
const splitQuery = typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1081px)") : null;
const isWideSplit = () => Boolean(team && (splitQuery ? splitQuery.matches : (globalThis.innerWidth ?? 0) >= 1081));
let name;
let team;
let personal = false;
let hub;
let events;
let lastMessageId = 0;
let pendingMessage;
let channelId;
let availableChannels = [];
let chatChannelId;
let activeChatStreamChannel;
let chatFollowsProject = true;
let chatOpen = readChatPref();
let chatVisible = false;
let searchOpen = false;
let threadId = null;
let viewVersion = 0; // Project bindings
let chatVersion = 0;
let chatIntentVersion = 0;
let accountId;
let role;
let administrationVersion = 0;
let sessionEpoch = 0;
let projectLoadVersion = 0;
let projectMembers = [];
let oldestMessageId;
let olderBusy = false;
let searchVersion = 0;
let navigationVersion = 0;
let channelLoadVersion = 0;

function readName() {
  const saved = (localStorage.getItem("board-name") || "").trim();
  if (saved) return saved;
  const localName = (prompt(t("account.prompt")) || "").trim().slice(0, 40) || t("account.guest");
  localStorage.setItem("board-name", localName);
  return localName;
}

async function request(path, options) {
  const epoch = sessionEpoch;
  const response = await fetch(path, { ...options, headers: { "X-Linker-Lang": getLang(), ...(team && accountId ? { "X-Linker-Account": String(accountId) } : {}), ...options?.headers } });
  const body = await response.json();
  if (response.ok) return body;
  const error = new Error(body.error || t("common.requestFailed"));
  error.status = response.status;
  if (response.status === 409 && body.code === "SCOPE_CONFLICT") error.conflict = body;
  if (epoch === sessionEpoch && response.headers.get("X-Linker-Account-Mismatch") === "1") showLogin("", "account.changed");
  throw error;
}

function postJson(path, body) {
  return request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const accessLost = (error) => error.status === 401 || error.status === 403;

function showLogin(message = "", key) {
  hub?.destroy(); hub = undefined;
  viewVersion++;
  chatVersion++;
  chatIntentVersion++;
  sessionEpoch++;
  searchVersion++;
  navigationVersion++;
  drafts.reset();
  administrationVersion++;
  events?.close();
  events = undefined;
  clearProject();
  activeView = "overview";
  $("app-sidebar").hidden = true;
  channelId = undefined;
  availableChannels = [];
  chatChannelId = undefined;
  activeChatStreamChannel = undefined;
  chatFollowsProject = true;
  chatVisible = false;
  searchOpen = false;
  $("toggle-chat").hidden = true;
  $("toggle-chat").setAttribute("aria-pressed", "false");
  $("chat-channel-bar").hidden = true;
  $("chat-channel-tabs").replaceChildren();
  $("chat-channel-context").hidden = true;
  $("chat-channel-context-text").textContent = "";
  $("chat-channel-badge").hidden = true;
  $("chat-channel-badge").textContent = "";
  delete $("workspace").dataset.chatOpen;
  $("project-status").textContent = "";
  $("team-panel").hidden = true;
  $("team-management").replaceChildren();
  $("team-error").textContent = "";
  $("workspace").hidden = true;
  $("board").replaceChildren();
  $("log").replaceChildren();
  $("search-results").replaceChildren();
  $("message-search-query").value = "";
  $("thread-parent").textContent = "";
  $("thread-actions").replaceChildren();
  $("password").value = "";
  $("input").value = "";
  resizeChatInput();
  $("chat-status").textContent = "";
  $("chat-draft").replaceChildren();
  $("form").privateDraft?.cleanup(); $("form").privateDraft = null;
  pendingMessage = undefined;
  $("who").textContent = "";
  $("account").removeAttribute?.("title");
  $("logout").hidden = true;
  $("page-error").textContent = "";
  if (key) setLocalizedText($("login-error"), () => t(key));
  else $("login-error").textContent = message;
  $("login").hidden = false;
  $("username").focus();
}

function reportBoardError(error) {
  if (team && accessLost(error)) return showLogin(error.message);
  $("page-error").textContent = error.message;
}

function renderCard(decision) {
  const children = [
    el("h3", { text: `#${decision.id} ${decision.title}` }),
    el("p", { text: decision.decision }),
  ];
  if (decision.reason) children.push(el("p", { className: "meta", text: t("board.reason", { reason: decision.reason }) }));
  const owner = decision.owner ? t("board.owner", { owner: decision.owner }) : "";
  children.push(el("div", { className: "meta", text: `${decision.created_by} (${decision.source})${owner}` }));
  if (decision.status === "pending" && (!team || ["owner", "approver"].includes(role))) {
    const approve = el("button", { className: "approve", text: t("common.approved") });
    const reject = el("button", { className: "reject", text: t("common.rejected") });
    const act = (status) => async () => {
      try {
        await postJson(`/api/decisions/${decision.id}/status`, team ? { status } : { status, name });
      } catch (error) {
        return reportBoardError(error);
      }
      loadBoard().catch(reportBoardError);
    };
    approve.addEventListener("click", act("approved"));
    reject.addEventListener("click", act("rejected"));
    children.push(el("div", { className: "actions" }, [approve, reject]));
  }
  return el("div", { className: "card" }, children);
}

async function loadBoard() {
  const epoch = sessionEpoch;
  const { decisions } = await request("/api/decisions");
  if (epoch !== sessionEpoch || $("workspace").hidden) return;
  const columns = boardColumns().map(([status, label]) => {
    const items = decisions.filter((d) => d.status === status);
    const body = items.length ? items.map(renderCard) : [el("div", { className: "empty", text: t("board.empty") })];
    const heading = el("h2", { text: label }, [el("span", { className: "board-count", text: String(items.length) })]);
    return el("div", { className: `col ${status}` }, [heading, ...body]);
  });
  $("board").replaceChildren(...columns);
  $("page-error").textContent = "";
}

function resizeChatInput() {
  const input = $("input");
  if (!input?.style) return;
  input.style.height = "";
  if (!input.value) return;
  const height = input.scrollHeight;
  if (height) input.style.height = `${Math.min(height, 120)}px`;
}

function messageNode(message) {
  const avatar = avatarNode(message.author, "msg-avatar");
  const head = el("div", { className: "head" });
  if (message.kind === "ai") head.append(el("span", { className: "badge", text: t("common.ai") }));
  head.append(el("span", { className: "msg-author", text: message.author }));
  head.append(localizedTextNode(() => ` · ${message.created_at ? new Date(message.created_at).toLocaleTimeString(getLang()) : ""}`));
  const body = [head, el("div", { className: "text", text: message.text })];
  const actions = [];
  if (team && threadId === null) {
    const reply = localizedNode("button", () => t("chat.thread"));
    reply.type = "button";
    reply.addEventListener("click", () => openChat(message.channel_id, message, null, { ensureOpen: true }));
    actions.push(reply);
  }
  if (team) for (const [kind, key] of [["task", "chat.makeTask"], ["decision", "chat.makeDecision"]]) {
    const action = localizedNode("button", () => t(key)); action.type = "button";
    action.addEventListener("click", () => composeFromMessage(message, kind).catch(projectError)); actions.push(action);
  }
  if (actions.length) body.push(el("div", { className: "msg-actions" }, actions));
  const row = el("div", { className: "msg" }, [avatar, el("div", { className: "msg-body" }, body)]);
  row.dataset.messageId = message.id;
  return row;
}

function appendMessage(message) {
  if (team && (message.channel_id !== chatChannelId || message.thread_id !== threadId)) return;
  if (message.id <= lastMessageId) return;
  lastMessageId = message.id;
  oldestMessageId ??= message.id;
  const log = $("log");
  log.querySelector(".chat-empty")?.remove();
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  if (!log.querySelector(`[data-message-id="${message.id}"]`)) log.append(messageNode(message));
  if (nearBottom) log.scrollTop = log.scrollHeight;
}

function renderChatChannelBar() {
  if (!team) {
    $("chat-channel-bar").hidden = true;
    $("chat-channel-tabs").replaceChildren();
    $("chat-channel-context").hidden = true;
    $("chat-channel-context-text").textContent = "";
    $("chat-channel-badge").hidden = true;
    $("chat-channel-badge").textContent = "";
    return;
  }
  const chips = availableChannels.map(({ id, name: channelName }) => {
    const button = el("button", { className: "chat-channel-chip" });
    button.type = "button";
    button.dataset.channelId = String(id);
    button.setAttribute("aria-pressed", String(id === chatChannelId));
    if (id === channelId) {
      const dot = el("span", { className: "chip-dot" });
      dot.setAttribute("aria-hidden", "true");
      button.title = t("chat.currentProjectTag");
      button.append(dot);
    }
    button.append(el("span", { text: `#${channelName}` }));
    button.addEventListener("click", () => switchChatChannel(id));
    return button;
  });
  $("chat-channel-tabs").replaceChildren(...chips);
  $("chat-channel-bar").hidden = availableChannels.length === 0 || channelId === undefined;
  const activeChatChannel = availableChannels.find((c) => c.id === chatChannelId);
  $("chat-channel-badge").textContent = activeChatChannel ? `#${activeChatChannel.name}` : "";
  $("chat-channel-badge").hidden = !activeChatChannel;
  const activeProject = availableChannels.find((c) => c.id === channelId);
  const diverged = Boolean(activeProject && activeChatChannel && activeChatChannel.id !== activeProject.id);
  $("chat-channel-context").hidden = !diverged;
  if (diverged) {
    $("chat-channel-context-text").textContent = t("chat.contextDiff", { project: activeProject.name, chat: activeChatChannel.name });
  } else {
    $("chat-channel-context-text").textContent = "";
  }
}

function syncWorkspaceChrome() {
  if (!team) return;
  const wide = isWideSplit();
  const hasChannels = availableChannels.length > 0 && channelId !== undefined;
  const showChat = !personal && hasChannels && (wide ? chatOpen : chatVisible);
  const showBoard = wide || !showChat;
  $("workspace").dataset.chatOpen = String(Boolean(wide && showChat));
  $("chat").hidden = !showChat;
  $("shared-column").hidden = !showBoard;
  $("toggle-chat").hidden = personal || !hasChannels;
  $("toggle-chat").setAttribute("aria-pressed", String(showChat));
  $("toggle-chat").setAttribute("aria-label", t(showChat ? "chat.hide" : "chat.show"));
  $("nav-chat").disabled = !hasChannels;
  $("chat-close").hidden = !showChat;
  $("chat-search-toggle").hidden = !showChat;
  $("chat-search-toggle").setAttribute("aria-expanded", String(searchOpen));
  $("message-search").hidden = !showChat || !searchOpen;
  $("open-chat").hidden = true;
  $("return-board").hidden = true;
  updateDashboardNavigation(!showBoard ? "chat" : activeView);
  $("work-connections").ontoggle?.();
}

async function start() {
  const epoch = ++sessionEpoch;
  administrationVersion++;
  const session = await request("/api/session");
  if (epoch !== sessionEpoch) return;
  team = session.team;
  personal = session.personal === true;
  accountId = session.account_id;
  drafts.reset(team ? accountId : undefined);
  role = session.role;
  name = team ? session.username : readName();
  const signedInText = t(personal ? "account.personal" : "account.signedIn", { name });
  $("who").textContent = signedInText;
  $("account").title = signedInText;
  $("logout").hidden = !team || personal;
  $("workspace").hidden = false;
  $("workspace").classList.toggle("team-workspace", team);
  $("app-sidebar").hidden = !team;
  $("channel-picker").hidden = !team || personal;
  $("shared-column").hidden = false;
  availableChannels = [];
  chatChannelId = undefined;
  activeChatStreamChannel = undefined;
  chatFollowsProject = true;
  chatOpen = !personal && readChatPref();
  chatVisible = false;
  searchOpen = false;
  if (team) {
    renderChatChannelBar();
    syncWorkspaceChrome();
    setDashboardView("overview");
  } else {
    $("chat").hidden = false;
    $("toggle-chat").hidden = true;
    $("chat-channel-bar").hidden = true;
    $("chat-channel-context").hidden = true;
    $("chat-close").hidden = true;
    $("chat-search-toggle").hidden = true;
    $("chat-channel-badge").hidden = true;
    delete $("workspace").dataset.chatOpen;
    $("legacy-board").hidden = false;
    $("legacy-board").open = true;
  }
  if (personal) {
    hub = personalWorkspace({ accountId, request, postJson, flush: () => drafts.flush(),
      leave() {
        navigationVersion++;
        viewVersion++;
        channelId = undefined;
        clearProject();
        $("project-status").textContent = "";
      },
      focus: id => focusProjectTarget(document.getElementById(id)),
      async open(project, view) {
        if (!await selectProject(project, { syncChat: false })) return false;
        setDashboardView(view);
        return true;
      },
      channels: () => availableChannels,
      updateChannels(channels) { availableChannels = channels; },
    });
  }
  if (team && !personal && role === "owner") loadAdministration().catch(administrationError);
  if (personal) await hub.start(boardUrlFromLocation());
  else if (team) await loadChannels();
  else await openChat();
}

function boardUrl(project) {
  const url = new URL(location.href);
  if (project === undefined) url.searchParams.delete("project");
  else url.searchParams.set("project", String(project));
  return url;
}

async function loadChannels() {
  const load = ++channelLoadVersion;
  const intent = navigationVersion;
  const version = viewVersion;
  const epoch = sessionEpoch;
  const { channels } = await request("/api/channels");
  if (load !== channelLoadVersion || intent !== navigationVersion || epoch !== sessionEpoch || $("workspace").hidden) return;
  availableChannels = channels;
  const requested = boardUrlFromLocation();
  const selected = requested === null ? channels[0] : channels.find((c) => String(c.id) === requested);
  const options = channels.map(({ id, name }) => {
    const option = el("option", { text: name }); option.value = id; return option;
  });
  if (!selected) {
    const option = localizedNode("option", () => t("project.select")); option.disabled = true; option.value = "";
    options.unshift(option);
  }
  $("channel").replaceChildren(...options);
  $("channel").value = selected?.id ?? "";
  $("channel").disabled = channels.length === 0;
  if (!selected) {
    await selectProject(undefined, { preserveUrl: true });
    if (load !== channelLoadVersion || epoch !== sessionEpoch || channelId !== undefined) return;
    setLocalizedText($("project-status"), () => t(requested !== null ? "project.unavailable" : "project.noMembership"));
    return;
  }
  if (chatChannelId !== undefined && !channels.some((c) => c.id === chatChannelId)) {
    chatChannelId = selected.id;
    chatFollowsProject = true;
    if (isWideSplit() ? chatOpen : chatVisible) await openChat(chatChannelId, null, null, { skipFlush: true });
  }
  if (selected.id === channelId && projectReady) {
    renderChatChannelBar();
    syncWorkspaceChrome();
    return loadProject().catch((error) => currentProjectError(error, selected.id, version, epoch));
  }
  await selectProject(selected.id);
}

function boardUrlFromLocation() { return new URL(location.href).searchParams.get("project"); }

async function selectProject(nextProjectId, { preserveUrl = false, syncChat = true } = {}) {
  const intent = ++navigationVersion;
  if (!(await drafts.flush())) {
    if (intent !== navigationVersion) return false;
    $("channel").value = channelId ?? "";
    setLocalizedText($("project-status"), () => t("draft.flushBlocked"));
    return false;
  }
  if (intent !== navigationVersion || $("workspace").hidden) return false;
  const projectChanged = nextProjectId !== channelId;
  if (team && !preserveUrl) history.replaceState(null, "", boardUrl(nextProjectId));
  if (projectChanged) viewVersion++;
  channelId = nextProjectId;
  if (team) {
    if (projectChanged) clearProject();
    setDashboardView(activeView, { restore: true });
    if (nextProjectId !== undefined && !projectReady) setLocalizedText($("project-status"), () => t("project.loading"));
    else $("project-status").textContent = "";
    $("channel").value = channelId ?? "";
  }
  if (nextProjectId === undefined) {
    chatChannelId = undefined;
    chatFollowsProject = true;
    renderChatChannelBar();
    await closeChat({ force: true, updatePref: false });
    return true;
  }
  const shouldSyncChat = syncChat && (chatChannelId === undefined || chatFollowsProject);
  if (shouldSyncChat) {
    chatChannelId = nextProjectId;
    chatFollowsProject = true;
  } else {
    chatFollowsProject = (chatChannelId === channelId);
  }
  if (shouldSyncChat && projectChanged && !(isWideSplit() ? chatOpen : chatVisible)) {
    chatVersion++;
    events?.close();
    events = undefined;
    activeChatStreamChannel = undefined;
    $("form").privateDraft?.cleanup(); $("form").privateDraft = null;
    $("chat-draft").replaceChildren();
    $("log").replaceChildren();
  }
  renderChatChannelBar();
  syncWorkspaceChrome();
  const epoch = sessionEpoch;
  const current = viewVersion;
  const projectPromise = loadProject()
    .then(() => projectReady && channelId === nextProjectId && viewVersion === current && sessionEpoch === epoch)
    .catch((error) => {
      currentProjectError(error, nextProjectId, current, epoch);
      return false;
    });
  if (shouldSyncChat && (isWideSplit() ? chatOpen : chatVisible)) {
    const chatPromise = openChat(nextProjectId, null, null, { skipFlush: true });
    const [loaded] = await Promise.all([projectPromise, chatPromise]);
    return loaded;
  }
  return await projectPromise;
}

async function closeChat({ force = false, updatePref = true } = {}) {
  const chatIntent = ++chatIntentVersion;
  if (!force && !(await drafts.flush())) {
    if (chatIntent !== chatIntentVersion) return false;
    setLocalizedText($("chat-status"), () => t("draft.flushBlocked"));
    return false;
  }
  if (chatIntent !== chatIntentVersion || $("workspace").hidden) return false;
  chatVersion++;
  events?.close();
  events = undefined;
  activeChatStreamChannel = undefined;
  $("form").privateDraft?.cleanup(); $("form").privateDraft = null;
  $("chat-draft").replaceChildren();
  pendingMessage = undefined;
  $("input").value = "";
  resizeChatInput();
  $("chat-status").textContent = "";
  if (team) {
    if (isWideSplit()) {
      if (updatePref) { chatOpen = false; writeChatPref(false); }
    } else {
      chatVisible = false;
    }
    renderChatChannelBar();
    syncWorkspaceChrome();
  }
  return true;
}

async function switchChatChannel(nextId) {
  if (!team || nextId === undefined || !availableChannels.some((c) => c.id === nextId)) return false;
  if (nextId === chatChannelId && threadId === null && !$("chat").hidden && events) return true;
  return openChat(nextId, null, null, { userSelectedChannel: true, ensureOpen: true });
}

async function toggleChat() {
  if (!team || channelId === undefined) return false;
  if (!$("chat").hidden) {
    const closed = await closeChat({ updatePref: isWideSplit() });
    if (closed) {
      if (isWideSplit()) $("toggle-chat").focus();
      else $(`nav-${activeView}`)?.focus();
    }
    return closed;
  }
  return openChat(chatChannelId ?? channelId, null, null, { focusTitle: true, ensureOpen: true });
}

async function openChat(nextChatChannelId, parent = null, focusMessage = null, { focusTitle = false, userSelectedChannel = false, skipFlush = false, ensureOpen = false } = {}) {
  const chatIntent = ++chatIntentVersion;
  if (!skipFlush && !(await drafts.flush())) {
    if (chatIntent !== chatIntentVersion) return false;
    setLocalizedText($("chat-status"), () => t("draft.flushBlocked"));
    return false;
  }
  if (chatIntent !== chatIntentVersion || $("workspace").hidden) return false;
  const targetChannel = team ? (nextChatChannelId ?? channelId) : undefined;
  if (team && targetChannel === undefined) return false;
  const channelChanged = targetChannel !== activeChatStreamChannel;
  const wasHidden = $("chat").hidden;
  if (team) {
    chatChannelId = targetChannel;
    if (ensureOpen) {
      if (isWideSplit()) { chatOpen = true; writeChatPref(true); }
      else chatVisible = true;
    }
    if (userSelectedChannel || ensureOpen) chatFollowsProject = (chatChannelId === channelId);
  }
  if (channelChanged) {
    searchVersion++; searchBefore = null; $("search-results").replaceChildren();
    $("search-more").hidden = true; $("search-status").textContent = "";
  }
  const version = ++chatVersion;
  events?.close();
  events = undefined;
  activeChatStreamChannel = undefined;
  $("form").privateDraft?.cleanup(); $("form").privateDraft = null;
  $("chat-draft").replaceChildren();
  if (team) {
    renderChatChannelBar();
    syncWorkspaceChrome();
  }
  threadId = parent?.id ?? null;
  lastMessageId = 0;
  oldestMessageId = undefined;
  olderBusy = false;
  pendingMessage = undefined;
  $("log").replaceChildren();
  $("input").value = "";
  resizeChatInput();
  $("input").readOnly = true;
  $("form").querySelector("button.send").disabled = true;
  $("thread-back").hidden = parent === null;
  $("thread-parent").textContent = parent ? `${parent.author}\n${parent.text}` : "";
  $("thread-actions").replaceChildren();
  if (parent) for (const [kind, key] of [["task", "chat.threadTask"], ["decision", "chat.threadDecision"]]) {
    const action = localizedNode("button", () => t(key)); action.type = "button";
    action.addEventListener("click", () => composeFromMessage(parent, kind).catch(projectError)); $("thread-actions").append(action);
  }
  $("chat-status").textContent = "";
  $("older-messages").hidden = !team;
  $("older-messages").disabled = false;
  if (!team) $("message-search").hidden = true;
  if (team && focusTitle && (wasHidden || channelChanged)) $("chat-title").focus();
  const query = team ? `channel_id=${chatChannelId}${threadId === null ? "" : `&thread_id=${threadId}`}` : "";
  const path = (endpoint, after = "") => `/api/${endpoint}?${query}${query && after ? "&" : ""}${after}`;
  try {
    const { messages: newest } = await request(path("messages"));
    if (version !== chatVersion) return false;
    const liveCursor = newest.at(-1)?.id ?? 0;
    let messages = newest;
    const historical = focusMessage && !newest.some((r) => r.id === focusMessage.id);
    if (historical) {
      const previous = await request(path("messages", `before_id=${focusMessage.id}`));
      if (version !== chatVersion) return false;
      messages = [...previous.messages, focusMessage];
    }
    if (team) {
      await drafts.load(chatChannelId);
      if (version !== chatVersion) return false;
      $("chat-draft").replaceChildren();
      drafts.bind($("form"), chatChannelId, `chat:${threadId ?? "root"}`);
      // The draft helpers live outside the compact chat composer.
      for (const child of [...$("form").children]) if (!child.classList?.contains("composer-box") && child.tagName !== "TEXTAREA" && child.tagName !== "BUTTON") $("chat-draft").append(child);
    }
    if (messages.length) messages.forEach(appendMessage);
    else {
      const empty = localizedNode("p", () => t("chat.empty"));
      empty.className = "empty chat-empty";
      $("log").replaceChildren(empty);
    }
    $("input").readOnly = false;
    lastMessageId = liveCursor;
    $("log").scrollTop = $("log").scrollHeight;
    $("form").querySelector("button.send").disabled = false;
    $("older-messages").disabled = messages.length < 100;
    $("history-notice").hidden = !historical;
    if (focusMessage) $("log").querySelector(`[data-message-id="${focusMessage.id}"]`)?.scrollIntoView({ block: "center" });
  } catch (error) {
    if (version !== chatVersion) return false;
    if (team && error.status === 401) { showLogin(error.message); return false; }
    $("chat-status").textContent = error.message;
    return false;
  }

  // 첫 연결은 조회한 마지막 ID부터, 재접속은 EventSource의 Last-Event-ID부터 받는다.
  activeChatStreamChannel = team ? chatChannelId : 1;
  events = new EventSource(path("events", `after_id=${lastMessageId}`));
  events.addEventListener("message", (event) => {
    if (version === chatVersion) appendMessage(JSON.parse(event.data));
  });
  const refreshBoard = () => { if ($("legacy-board").open) loadBoard().catch(reportBoardError); };
  events.addEventListener("board", refreshBoard);
  events.addEventListener("open", refreshBoard);
  events.addEventListener("error", async () => {
    if (!team || $("workspace").hidden || version !== chatVersion) return;
    try {
      const current = await request("/api/session");
      if (version !== chatVersion) return;
      if (current.account_id !== accountId) return showLogin("", "account.changed");
      const { channels } = await request("/api/channels");
      if (version !== chatVersion) return;
      availableChannels = channels;
      if (!channels.some((channel) => channel.id === chatChannelId)) await loadChannels();
      else renderChatChannelBar();
    } catch (error) {
      if (version === chatVersion && accessLost(error)) showLogin(error.message);
    }
  });
  refreshBoard();
  return true;
}

$("channel").addEventListener("change", () => selectProject(Number($("channel").value)));
$("toggle-chat").addEventListener("click", () => toggleChat());
$("chat-close").addEventListener("click", () => toggleChat());
$("chat-search-toggle").addEventListener("click", () => {
  if (!team || $("chat").hidden) return;
  searchOpen = !searchOpen;
  syncWorkspaceChrome();
  if (searchOpen) $("message-search-query").focus();
});
$("chat").addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.isComposing && searchOpen) {
    event.preventDefault();
    searchOpen = false;
    syncWorkspaceChrome();
    $("chat-search-toggle").focus();
  }
});
$("chat-sync-project").addEventListener("click", () => {
  if (channelId !== undefined) return switchChatChannel(channelId);
});
$("chat-open-board").addEventListener("click", async () => {
  if (chatChannelId === undefined) return;
  if (await selectProject(chatChannelId, { syncChat: false })) {
    chatFollowsProject = true;
    renderChatChannelBar();
    syncWorkspaceChrome();
  }
});
$("open-chat").addEventListener("click", () => openChat(chatChannelId ?? channelId, null, null, { ensureOpen: true, focusTitle: true }));
$("return-board").addEventListener("click", async () => {
  if (await closeChat({ updatePref: isWideSplit() })) $(`nav-${activeView}`)?.focus();
});
$("legacy-board").addEventListener("toggle", () => {
  if (team && $("legacy-board").open && !$("legacy-board").hidden && !$("workspace").hidden) loadBoard().catch(reportBoardError);
});
$("thread-back").addEventListener("click", () => openChat(chatChannelId));
$("latest-messages").addEventListener("click", async () => {
  const version = chatVersion; const targetChannel = chatChannelId;
  const parent = threadId === null ? null : (await request(`/api/messages/${threadId}`)).parent;
  if (version === chatVersion) await openChat(targetChannel, parent, null, { ensureOpen: true });
});

async function openSourceMessage(id) {
  const epoch = sessionEpoch; const version = chatVersion;
  const { message, parent } = await request(`/api/messages/${id}`);
  if (epoch !== sessionEpoch || version !== chatVersion) return;
  await openChat(message.channel_id, parent, message.thread_id === null ? null : message, {
    ensureOpen: true,
    userSelectedChannel: true,
  });
}

$("older-messages").addEventListener("click", async () => {
  if (olderBusy || !oldestMessageId) return;
  const version = chatVersion; const first = oldestMessageId; const targetChannel = chatChannelId;
  olderBusy = true; $("older-messages").disabled = true;
  try {
    const { messages } = await request(`/api/messages?channel_id=${targetChannel}${threadId === null ? "" : `&thread_id=${threadId}`}&before_id=${first}`);
    if (version !== chatVersion) return;
    const log = $("log"); const height = log.scrollHeight; const top = log.scrollTop;
    const nodes = messages.filter((r) => !log.querySelector(`[data-message-id="${r.id}"]`)).map(messageNode);
    log.prepend(...nodes); oldestMessageId = messages[0]?.id ?? first;
    log.scrollTop = top + log.scrollHeight - height;
    $("older-messages").disabled = messages.length < 100;
  } catch (error) { if (version === chatVersion) { $("chat-status").textContent = error.message; $("older-messages").disabled = false; } }
  finally { if (version === chatVersion) olderBusy = false; }
});

let searchBefore;
async function searchMessages(more = false) {
  const version = ++searchVersion; const view = chatVersion; const targetChannel = chatChannelId;
  const query = $("message-search-query").value.trim();
  if (!query || query.length > 200 || !targetChannel) return;
  const button = $("search-more"); button.disabled = true;
  try {
    const result = await request(`/api/messages/search?channel_id=${targetChannel}&query=${encodeURIComponent(query)}${more && searchBefore ? `&before_id=${searchBefore}` : ""}&limit=30`);
    if (version !== searchVersion || view !== chatVersion || targetChannel !== chatChannelId) return;
    const nodes = result.messages.map((message) => {
      const open = localizedNode("button", () => t("chat.openResult", { id: message.id })); open.type = "button";
      open.addEventListener("click", () => openSourceMessage(message.id).catch(projectError));
      return el("div", { className: "search-result" }, [el("p", { text: `${message.author} · ${message.created_at}\n${message.text}` }), open]);
    });
    if (!more) $("search-results").replaceChildren(...nodes);
    else $("search-results").append(...nodes);
    setLocalizedText($("search-status"), () => t(result.messages.length ? "chat.searchScope" : "chat.searchEmpty"));
    searchBefore = result.next_before_id; button.hidden = !searchBefore;
  } catch (error) { if (version === searchVersion && view === chatVersion) $("search-status").textContent = error.message; }
  finally { if (version === searchVersion) button.disabled = false; }
}
$("message-search").addEventListener("submit", (event) => { event.preventDefault(); searchBefore = null; searchMessages(); });
$("message-search-query").addEventListener("input", () => { searchVersion++; searchBefore = null; $("search-more").hidden = true; });
$("search-more").addEventListener("click", () => searchMessages(true));

let invitation;
let bootstrapMode = false;
let bootstrapHashToken = "";
if (location.hash?.startsWith("#invite=")) {
  // The secret belongs only in memory and in the HTTPS POST body.
  invitation = location.protocol === "https:" ? location.hash.slice(8) : "";
  history.replaceState(null, "", location.pathname);
} else if (location.hash?.startsWith("#bootstrap=")) {
  bootstrapHashToken = location.protocol === "https:" ? location.hash.slice(11) : "";
  history.replaceState(null, "", location.pathname);
}

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button");
  const { username, password, bootstrap_token: bootstrapToken } = Object.fromEntries(new FormData(form));
  button.disabled = true;
  $("login-error").textContent = "";
  try {
    if (bootstrapMode) {
      const tokenValue = bootstrapHashToken || String(bootstrapToken ?? "").trim();
      await postJson("/api/bootstrap", { token: tokenValue, username, password });
    } else if (invitation) await postJson("/api/join", { username, password, token: invitation });
    else await postJson("/api/login", { username, password });
    form.reset();
    location.reload();
  } catch (error) {
    $("login-error").textContent = error.message;
    if (bootstrapMode && bootstrapHashToken && error.status === 403) {
      bootstrapHashToken = "";
      $("bootstrap-info").dataset.i18n = "bootstrap.hint";
      $("bootstrap-token-wrap").hidden = false;
      $("bootstrap-token").required = true;
      applyStaticTranslations(document);
      $("bootstrap-token").focus();
    } else {
      $("password").focus();
    }
  } finally {
    button.disabled = false;
  }
});

$("logout").addEventListener("click", async () => {
  const button = $("logout");
  button.disabled = true;
  try {
    if (!(await drafts.flush())) throw new Error(t("draft.logoutBlocked"));
    await postJson("/api/logout", {});
    showLogin();
  } catch (error) {
    reportBoardError(error);
  } finally {
    button.disabled = false;
  }
});

async function send() {
  const version = chatVersion;
  const input = $("input");
  const button = $("form").querySelector("button.send");
  const text = input.value.trim();
  if (!text || button.disabled) return;

  button.disabled = true;
  input.readOnly = true;
  $("chat-status").textContent = "";
  try {
    const key = team ? await drafts.prepare($("form")) : null;
    if (version !== chatVersion) return;
    if (team && (pendingMessage?.text !== text || pendingMessage?.channelId !== chatChannelId || pendingMessage?.threadId !== threadId)) {
      pendingMessage = { text, channelId: chatChannelId, threadId, requestKey: key ?? crypto.randomUUID() };
    }
    await postJson("/api/messages", team ? pendingMessage : { author: name, text });
    if (version !== chatVersion) return;
    if (team) await drafts.clear($("form"), key);
    if (version !== chatVersion) return;
    pendingMessage = undefined;
    input.value = "";
    resizeChatInput();
  } catch (error) {
    if (version !== chatVersion) return;
    if (team && error.status === 401) return showLogin(error.message);
    $("chat-status").textContent = error.message;
  } finally {
    if (version === chatVersion) {
      input.readOnly = false;
      button.disabled = false;
    }
  }
}

$("form").addEventListener("submit", (event) => {
  event.preventDefault();
  send();
});
$("input").addEventListener("input", resizeChatInput);
$("input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    send();
  }
});

let activeView = "overview";
let projectReady = false;
let taskStatus = "all";
let applyTaskStatus;
const VIEW_KEYS = ["overview", "handoffs", "tasks", "decisions", "context", "settings", "team", "legacy"];
const viewLabel = (view) => t(`view.${view}`);
const VIEW_DETAILS = {
  overview: "work-handoffs", handoffs: "work-handoffs", tasks: "work-tasks",
  decisions: "work-decisions", context: "work-context", settings: "work-settings",
};

function updateDashboardNavigation(view) {
  $("nav-team").hidden = role !== "owner" || $("workspace").dataset.personal === "true";
  for (const key of [...VIEW_KEYS, "chat"]) {
    const button = $(`nav-${key}`);
    if (key === view) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}

function renderDashboardView() {
  const view = activeView;
  $("team-panel").hidden = view !== "team";
  $("legacy-board").hidden = view !== "legacy";
  $("legacy-board").open = view === "legacy";
  $("project-panel").hidden = !projectReady || !VIEW_DETAILS[view];
  if (VIEW_DETAILS[view]) {
    $("project-panel").dataset.activeView = view;
    $("dashboard-view-title").textContent = viewLabel(view);
    $(VIEW_DETAILS[view]).open = true;
  }
  updateDashboardNavigation($("shared-column").hidden ? "chat" : view);
}

function setDashboardView(view, { restore = false } = {}) {
  if (view === "team" && (role !== "owner" || $("workspace").dataset.personal === "true")) return;
  if (!VIEW_KEYS.includes(view)) return;
  if (activeView === "settings" && view !== "settings") $("work-connections").open = false;
  if (view !== "handoffs") $("waiting-only").checked = false;
  activeView = view;
  renderDashboardView();
  if (view === "team") $("team-panel").open = true;
  if (view === "settings" && !restore) $("work-connections").open = true;
  $("work-connections").ontoggle?.();
  if (!restore && ["overview", "handoffs"].includes(view)) resumeTasks?.();
}

let activityStream, resumeTasks;
function canRefreshTasks() {
  return ["overview", "handoffs"].includes(activeView) && !document.activeElement?.closest?.("#project-panel form");
}

function deferTasks() {
  setLocalizedText($("project-status"), () => t("task.refresh"));
}

function watchTasks(project, version, epoch, initial) {
  activityStream?.close();
  activityStream = resumeTasks = undefined;
  if (!initial || typeof EventSource === "undefined") return;
  const stream = new EventSource(`/api/projects/${project}/activity`);
  activityStream = stream;
  let refreshing = false, pending = false;
  resumeTasks = () => {
    if (!pending || refreshing || activityStream !== stream ||
        project !== channelId || version !== viewVersion || epoch !== sessionEpoch) return;
    // Keep open task details and unsaved forms in place until the user returns to the board.
    if (!canRefreshTasks()) return deferTasks();
    refreshing = true;
    loadProject({ background: true })
      .catch(error => currentProjectError(error, project, version, epoch))
      .finally(() => { refreshing = false; });
  };
  stream.addEventListener("tasks", event => {
    if (activityStream !== stream || event.data === initial) return;
    pending = true;
    resumeTasks();
  });
  stream.addEventListener("error", async () => {
    if (activityStream !== stream) return;
    try { await request(`/api/projects/${project}/tasks`); }
    catch (error) { if (activityStream === stream) currentProjectError(error, project, version, epoch); }
  });
}

function clearProject() {
  activityStream?.close();
  activityStream = resumeTasks = undefined;
  projectMembers = [];
  projectReady = false;
  taskStatus = "all";
  $("waiting-only").checked = false;
  applyTaskStatus = undefined;
  clearConnections();
  if ($("nav-handoffs")?.dataset) delete $("nav-handoffs").dataset.emptyPersonal;
  $("project-panel").hidden = true;
  for (const part of ["context", "decisions", "tasks", "connections", "compose", "goal", "current-decisions", "team-status", "next-count", "incoming", "handoffs", "handoff-count"]) $(`project-${part}`).replaceChildren();
  $("project-title").textContent = "";
  renderDashboardCounts(0, 0, 0, 0);
  $("project-audit").textContent = "";
  $("project-error").textContent = "";
}

function projectError(error) {
  const status = $("shared-column").hidden ? "chat-status" : $("project-panel").hidden ? "project-status" : "project-error";
  $(status).textContent = error.message;
}

function currentProjectError(error, project, version, epoch) {
  if (project !== channelId || version !== viewVersion || epoch !== sessionEpoch || $("workspace").hidden) return;
  if (error.status === 401) return showLogin(error.message);
  if (error.status === 403 || error.status === 404) {
    clearProject();
    // Invalidate any successful project response still in flight.
    projectLoadVersion++;
    viewVersion++;
    if (typeof closeChat === "function") {
      if (typeof chatChannelId !== "undefined" && chatChannelId === project) closeChat({ force: true, updatePref: false });
      renderChatChannelBar();
      syncWorkspaceChrome();
    } else {
      $("open-chat").hidden = true;
      $("nav-chat").disabled = true;
      $("chat").hidden = true;
      $("shared-column").hidden = false;
      renderDashboardView();
      $("return-board").hidden = true;
      chatVersion++;
      events?.close();
      $("log").replaceChildren();
    }
    setLocalizedText($("project-status"), () => t("project.accessLost"));
  } else projectError(error);
}

function administrationError(error) {
  $("team-error").textContent = error.message;
}

function adminForm(label, fields, endpoint, build, expectedRevision, account) {
  const error = el("p", { className: "form-error" }); error.setAttribute("role", "status");
  const button = el("button", { text: label }); button.type = "submit";
  const form = el("form", {}, [...fields, button, error]); form.setAttribute("aria-label", label);
  if (account) {
    form.className = "account-editor";
    form.prepend(el("h3", { text: account.username }, [el("span", { className: "meta", text: " #" + account.id })]));
    button.textContent = t("admin.save");
    button.setAttribute("aria-label", label);
  }
  const user = accountId; const version = administrationVersion; let pending;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled || user !== accountId || version !== administrationVersion || $("workspace").hidden) return;
    let controls;
    try {
      button.disabled = true;
      const data = build(Object.fromEntries(new FormData(form)));
      if (expectedRevision !== undefined) data.expected_revision = expectedRevision;
      const signature = JSON.stringify(data);
      if (pending?.signature !== signature) pending = { signature, body: { ...data, request_key: crypto.randomUUID() } };
      controls = [...form.elements]; controls.forEach((node) => { node.disabled = true; });
      await postJson(`/api/team/${endpoint}`, pending.body);
      if (user !== accountId || version !== administrationVersion || $("workspace").hidden) return;
      const session = await request("/api/session"); role = session.role;
      if (role !== "owner") { setDashboardView("overview"); $("team-management").replaceChildren(); }
      else await loadAdministration().catch(administrationError);
      loadBoard().catch(reportBoardError);
    } catch (e) {
      if (e.status === 401 || (e.status === 403 && role === "owner")) return showLogin(e.message);
      if (user === accountId && version === administrationVersion) error.textContent = t("admin.keepInput", { message: e.message });
    } finally { controls?.forEach((node) => { node.disabled = false; }); button.disabled = false; }
  });
  return form;
}

async function loadAdministration() {
  const user = accountId; const version = ++administrationVersion;
  const data = await request("/api/team");
  if (user !== accountId || version !== administrationVersion || $("workspace").hidden) return;
  const roles = [["owner", t("admin.owner")], ["approver", t("admin.approver")], ["member", t("admin.member")]];
  const nodes = [];
  if (data.invitations) nodes.push(invitationPanel(data, {
    postJson, reload: loadAdministration, projectId: channelId,
    current: () => user === accountId && version === administrationVersion && !$("workspace").hidden,
  }));
  nodes.push(el("h2", { text: t("admin.accounts") }));
  for (const account of data.accounts) nodes.push(adminForm(t("admin.saveAccount", { id: account.id, name: account.username }), [
    field(t("admin.role"), account.role, { name: "role", options: roles }),
    field(t("admin.teamMembership"), String(Boolean(account.is_member)), { name: "is_member", options: [["true", t("admin.join")], ["false", t("admin.remove")]] }),
  ], `accounts/${account.id}`, (d) => ({ role: d.role, is_member: d.is_member === "true" }), account.revision, account));
  nodes.push(el("h2", { text: t("admin.channels") }), el("p", { text: t("admin.refreshNote") }),
    adminForm(t("admin.createChannel"), [field(t("admin.channelName"), "", { name: "name" })], "channels", (d) => d));
  for (const channel of data.channels) {
    const members = data.memberships.filter((m) => m.channel_id === channel.id).map((m) => m.account_id);
    const box = el("details", {}, [el("summary", { text: `#${channel.id} ${channel.name} · r${channel.revision}` }),
      el("p", { text: t("admin.members", { members: members.map((id) => data.accounts.find((a) => a.id === id)?.username ?? id).join(", ") || t("common.none") }) })]);
    const accounts = data.accounts.map((a) => [String(a.id), `${a.username}${a.is_member ? "" : t("admin.removed")}`]);
    if (accounts.length) box.append(adminForm(t("admin.saveChannel"), [
      field(t("admin.account"), accounts[0][0], { name: "account_id", options: accounts }),
      field(t("admin.channelMembership"), "true", { name: "member", options: [["true", t("admin.join")], ["false", t("admin.remove")]] }),
    ], `channels/${channel.id}/members`, (d) => ({ account_id: Number(d.account_id), member: d.member === "true" }), channel.revision));
    nodes.push(box);
  }
  nodes.push(el("details", {}, [el("summary", { text: t("admin.audit") }), el("pre", { text: data.audit.map((r) => t("admin.auditLine", { date: r.created_at, action: r.action, actor: r.actor_id, target: r.target_id })).join("\n") })]));
  $("team-management").replaceChildren(...nodes);
  $("team-error").textContent = "";
}

$("team-refresh").addEventListener("click", () => loadAdministration().catch(administrationError));
$("channels-refresh").addEventListener("click", () => loadChannels().catch(reportBoardError));

function showScopeWarning(panel, tasks, hidden, retry, detected = []) {
  panel.replaceChildren();
  if (!tasks.length && !hidden && !detected.length) return;
  panel.append(el("strong", { text:t(retry ? "scope.stopped" : "scope.check") }));
  for (const row of tasks) {
    const owner = row.owner || t("task.formerOwner", {id:row.owner_account_id});
    panel.append(el("div", {text:`#${row.id} · ${owner} · ${t("status."+row.status)} · ${row.title}`}));
    for (const match of row.matches) {
      const other = match.path === match.other_path ? "" : " ↔ "+match.other_path;
      panel.append(el("code",{text:match.repo_id+" · "+match.path+other+" · "+t("scope."+match.source)}));
    }
  }
  for (const row of detected) {
    panel.append(el("div", { text: t("detect.label") + " · " + row.username }));
    for (const path of row.paths) panel.append(el("code", { text: row.repo_id + " · " + path }));
  }
  if (hidden) panel.append(el("div",{text:t("scope.hidden")}));
  if (retry) {
    panel.append(el("p",{text:t("scope.hint")}));
    const proceed=el("button",{text:t("scope.proceed")});
    proceed.type="button";
    proceed.addEventListener("click",retry);
    panel.append(proceed);
    panel.scrollIntoView?.({block:"nearest"});
  }
}

function projectForm(label, fields, endpoint, build, revisionValue, draftTarget) {
  const error = el("p", { className: "form-error" }); error.setAttribute("role", "status");
  const button = typeof label === "function" ? localizedNode("button", label) : el("button", { text: label });
  button.type = "submit";
  const scope = el("div",{className:"scope-notice"});
  scope.setAttribute("role","status");
  const resourceIndex = fields.findIndex(field=>field.lastChild?.name==="resources");
  const content = [...fields, button, error];
  if (resourceIndex>=0) content.splice(resourceIndex+1,0,scope);
  else if (/^(work-requests|tasks)\//.test(endpoint)) content.push(scope);
  const form = el("form", {}, content);
  form.setAttribute("aria-label", typeof label === "function" ? label() : label);
  const project = channelId; const version = viewVersion;
  if (draftTarget === undefined) {
    draftTarget = endpoint === "goal" ? "goal" : endpoint === "documents" ? "document:new" : /^documents\/\d+$/.test(endpoint) ? `document:${endpoint.split("/")[1]}`
      : endpoint === "tasks" ? "task:new" : /^tasks\/\d+$/.test(endpoint) ? `task:${endpoint.split("/")[1]}`
        : /^tasks\/\d+\/entries$/.test(endpoint) ? `task-entry:${endpoint.split("/")[1]}` : endpoint === "proposals" ? "decision:new" : null;
  }
  if (draftTarget) { form.dataset.draftTarget = draftTarget; drafts.bind(form, project, draftTarget, revisionValue); }
  let pending, approval, timer, sequence=0;
  const resourceField = fields[resourceIndex]?.lastChild;
  function invalidate() {
    clearTimeout(timer);
    sequence++;
    approval=undefined;
    scope.replaceChildren();
  }
  form.addEventListener("input", event=>{
    invalidate();
    if (!resourceField || event.target!==resourceField || !resourceField.value.trim()) return;
    const token=sequence;
    const valid=()=>token===sequence && project===channelId && version===viewVersion && form.isConnected;
    timer=setTimeout(async()=>{
      if (!valid()) return;
      let resources;
      try { resources=parseResources(resourceField.value); } catch { return; }
      const id=/^tasks\/(\d+)$/.exec(endpoint)?.[1];
      try {
        const data=await postJson(`/api/projects/${project}/overlaps`,{resources,...(id?{exclude_task_id:Number(id)}:{})});
        if (valid()) showScopeWarning(scope,data.tasks,data.hidden_overlap,undefined,data.detected);
      } catch {
        if (valid()) scope.textContent=t("scope.unavailable");
      }
    },400);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled || project !== channelId || version !== viewVersion) return;
    const approved=approval;
    invalidate();
    let controls;
    try {
      button.disabled = true;
      const data = Object.fromEntries(new FormData(form));
      controls = [...form.elements]; controls.forEach((n) => { n.disabled = true; });
      const submissionKey = await drafts.prepare(form);
      if (project !== channelId || version !== viewVersion) return;
      const expected = form.privateDraft?.state.payload.base_revision ?? revisionValue;
      const body = { ...build(data), ...(revisionValue !== undefined ? { expected_revision: expected } : {}) };
      const signature = JSON.stringify(body);
      if (pending?.signature !== signature) pending = { signature, body: { ...body, request_key: submissionKey ?? crypto.randomUUID() } };
      error.textContent = "";
      const result = await postJson(`/api/projects/${project}/${endpoint}`,
        approved?.signature===signature ? {...pending.body,confirm_overlap:approved.token} : pending.body);
      if (project === channelId && version === viewVersion) {
        await drafts.clear(form, submissionKey);
        if (project !== channelId || version !== viewVersion) return;
        await loadProject();
        if (project !== channelId || version !== viewVersion) return;
        if (["rule", "memory"].includes(result.context_ref?.kind)) {
          focusProjectTarget(document.getElementById("project-document-" + result.document_id));
        }
        if (result.entry && draftTarget?.startsWith("review:")) {
          focusProjectTarget(document.getElementById("project-task-" + result.entry.task_id));
        }
        if (result.request) {
          const targetId = result.task ? "project-task-" + result.task.id : "work-request-" + result.request.id;
          focusProjectTarget(document.getElementById(targetId));
        }
        if (result.overlaps && (result.overlaps.tasks.length || result.overlaps.hidden_overlap)) {
          $("project-error").textContent = t("task.overlap", {
            tasks: result.overlaps.tasks.map((r) => `#${r.id} ${r.title}`).join(", "),
            hidden: result.overlaps.hidden_overlap ? t("task.overlapHidden") : "",
          });
        }
      }
    } catch (e) {
      if (project === channelId && version === viewVersion) {
        if (e.conflict) {
          const signature=pending.signature;
          showScopeWarning(scope,e.conflict.conflicts,false,()=>{
            approval={signature,token:e.conflict.confirm_overlap};
            form.requestSubmit();
          });
          return;
        }
        error.textContent = e.status === 409 && draftTarget ? t("draft.preserved", { message: e.message }) : e.message;
        if (e.status === 409 && !form.querySelector("[data-read-latest]")) {
          const latest = el("button", { text: t("draft.readLatest") }); latest.type = "button"; latest.dataset.readLatest = "true";
          latest.addEventListener("click", () => { if (project === channelId && version === viewVersion) loadProject().catch(projectError); }); form.append(latest);
        }
      }
    } finally { controls?.forEach((n) => { n.disabled = false; }); button.disabled = false; }
  });
  return form;
}

function taskFields(task = {}, members = projectMembers) {
  const solo = $("workspace").dataset.personal === "true";
  return [field(t("task.title"), task.title, { name: "title" }), field(t("task.description"), task.description, { name: "description", multiline: true }),
    field(t("task.owner"), task.owner_account_id ?? accountId, { name: "owner_account_id", options: [
      ...members.map((member) => [String(member.id), member.username]),
      ...(task.owner_account_id && !members.some((m) => m.id === task.owner_account_id) ? [[String(task.owner_account_id), t("task.formerOwner", { id: task.owner_account_id })]] : []),
    ] }),
    field(t(solo ? "personal.resources" : "task.resources"), task.resources?.map((r) => `${r.repo_id} ${r.kind} ${r.path}`).join("\n") ?? "", { name: "resources", multiline: true }),
    field(t("common.status"), task.status ?? "planned", { name: "status", options: [["planned", t("task.plan")], ["active", t("status.active")], ["blocked", t("status.blocked")], ["done", t("status.done")], ["cancelled", t("status.cancelled")]] }),
    field(t("task.links"), task.links?.join("\n"), { name: "links", multiline: true })].map((label) => {
      if (label.lastChild.name === "resources" && !solo) label.lastChild.placeholder = "app file src/example.js";
      if (["description", "links"].includes(label.lastChild.name) || (solo && label.lastChild.name === "resources")) label.lastChild.required = false;
      return label;
    }).concat(provenanceFields(task));
}
const taskBody = (d) => ({ ...projectBody(d), owner_account_id: Number(d.owner_account_id), links: d.links.split("\n").map((s) => s.trim()).filter(Boolean),
  resources: parseResources(d.resources) });

function parseResources(value) {
  return value.split("\n").filter((s) => s.trim()).map((s) => {
    const match = s.trim().match(/^(\S+)\s+(file|dir)\s+(.+)$/);
    if (!match) throw new Error(t("task.resourceFormat"));
    return { repo_id: match[1], kind: match[2], path: match[3] };
  });
}

function provenanceFields(row = {}) {
  return [field(t("source.channelInput"), row.origin_channel_id ?? "", { name: "origin_channel_id", type: "number" }),
    field(t("source.messageInput"), row.origin_message_id ?? "", { name: "origin_message_id", type: "number" }),
    field(t("source.threadInput"), row.origin_thread_id ?? "", { name: "origin_thread_id", type: "number" }),
    field(t("source.evidenceInput"), row.evidence?.map((r) => `${r.kind} ${r.id ?? r.url}`).join("\n") ?? "", { name: "evidence", multiline: true }),
    field(t("source.blockedInput"), row.blocked_reason ?? "", { name: "blocked_reason", multiline: true })]
    .map((label) => { label.lastChild.required = false; return label; });
}

function projectBody(d) {
  const { origin_channel_id, origin_message_id, origin_thread_id, evidence, blocked_reason, ...rest } = d;
  return { ...rest, origin_channel_id: origin_channel_id ? Number(origin_channel_id) : null,
    origin_message_id: origin_message_id ? Number(origin_message_id) : null, origin_thread_id: origin_thread_id ? Number(origin_thread_id) : null,
    blocked_reason: blocked_reason ?? "", evidence: (evidence ?? "").split("\n").filter((line) => line.trim()).map((line) => {
      const match = line.trim().match(/^(document|decision|thread|pr)\s+(.+)$/);
      if (!match) throw new Error(t("source.evidenceFormat"));
      return match[1] === "pr" ? { kind: "pr", url: match[2] } : { kind: match[1], id: Number(match[2]) };
    }) };
}

function disclosure(label, children, create = false) {
  return el("details", { className: create ? "create-disclosure" : "inline-disclosure" }, [
    el("summary", { className: create ? "primary-toggle" : undefined, text: label }), ...children,
  ]);
}

function provenanceNode(row) {
  const evidenceLabel = (kind) => {
    const key = { document: "kind.document", decision: "kind.decision", thread: "source.thread", pr: "source.pr" }[kind];
    return key ? t(key) : kind;
  };
  const source = [[t("source.channel"), row.origin_channel_id], [t("source.message"), row.origin_message_id], [t("source.thread"), row.origin_thread_id]]
    .filter(([, id]) => id != null).map(([label, id]) => `${label} ${id}`).join(" · ");
  const meta = [];
  if (row.updated_at) meta.push(document.createTextNode(t("source.updated")), shortDate(row.updated_at));
  if (source) meta.push(document.createTextNode(`${meta.length ? " · " : ""}${source}`));
  const box = el("div", { className: "meta shared-text" }, [
    ...(meta.length ? [el("p", {}, meta)] : []),
    ...(row.blocked_reason ? [el("p", { text: t("source.blocked", { reason: row.blocked_reason }) })] : []),
  ]);
  for (const ref of row.evidence ?? []) box.append(el("p", { text: `${evidenceLabel(ref.kind)} ${ref.id ?? ""}` }), ...(ref.url ? [linkNode(ref.url)] : []));
  if (row.origin_message_id || row.origin_thread_id) {
    const back = el("button", { text: t("source.back") }); back.type = "button";
    back.addEventListener("click", () => openSourceMessage(row.origin_message_id ?? row.origin_thread_id).catch(projectError)); box.append(back);
  }
  for (const ref of row.evidence ?? []) if (["document", "decision", "thread"].includes(ref.kind)) {
    const open = el("button", { text: t("source.open", { kind: evidenceLabel(ref.kind), id: ref.id }) }); open.type = "button";
    open.addEventListener("click", () => {
      if (ref.kind === "thread") openSourceMessage(ref.id).catch(projectError);
      else {
        if (!focusProjectTarget(document.getElementById(`project-${ref.kind}-${ref.id}`))) {
          projectError(new Error(t("source.openError")));
        }
      }
    }); box.append(open);
  }
  return box;
}

function documentHistory(doc) {
  const button = el("button", { text: t("document.readHistory", { id: doc.id }) }); button.type = "button";
  const body = el("div"); const error = el("p"); error.setAttribute("role", "status");
  const details = el("details", {}, [el("summary", { text: t("document.history") }), button, error, body]);
  const project = channelId; const version = viewVersion;
  button.addEventListener("click", async () => {
    if (button.disabled || project !== channelId || version !== viewVersion) return;
    button.disabled = true;
    try {
      const result = await request(`/api/projects/${project}/documents/${doc.id}/history`);
      if (project !== channelId || version !== viewVersion) return;
      body.replaceChildren(...result.versions.map((r) => el("details", {}, [
        el("summary", {}, [document.createTextNode(`r${r.revision} · `), shortDate(r.updated_at), document.createTextNode(t("document.editor", { id: r.updated_by }))]),
        el("h3", { text: r.title }), el("pre", { text: t("document.compare", { revision: r.revision, body: r.body, currentRevision: doc.revision, currentBody: doc.body }) }), provenanceNode(r),
        el("p", { text: t("document.restoreSource", { revision: r.restored_from_revision ?? "-", reason: r.change_reason }) }),
        projectForm(t("document.restore", { revision: r.revision }), [field(t("document.restoreReason"), "", { name: "reason", multiline: true })],
          `documents/${doc.id}/restore`, (d) => ({ ...d, source_revision: r.revision }), doc.revision, `restore:${doc.id}:${r.revision}`),
      ])));
      error.textContent = "";
    } catch (e) { error.textContent = e.message; }
    finally { button.disabled = false; }
  });
  return details;
}

function messageComposer(message, kind) {
  const originChannel = message.channel_id ?? channelId;
  const target = `${kind}-from:${message.id}`;
  const origin = { origin_channel_id: originChannel, origin_message_id: message.id, origin_thread_id: message.thread_id ?? message.id,
    evidence: [{ kind: "thread", id: message.thread_id ?? message.id }] };
  const source = el("p", { text: t(kind === "task" ? "chat.prepareTask" : "chat.prepareDecision", { id: message.id }) });
  const title = message.text?.slice(0, 60) ?? "";
  const form = kind === "task" ? projectForm(t("chat.registerTask"), taskFields({ ...origin, title, description: message.text ?? "" }), "tasks", taskBody, undefined, target)
    : projectForm(t("chat.registerDecision"), [field(t("decision.title"), title, { name: "title" }), field(t("proposal.body"), message.text ?? "", { name: "body", multiline: true }),
      ...provenanceFields(origin)], "proposals", (d) => ({ ...projectBody(d), kind: "decision" }), undefined, target);
  return el("div", { className: "message-composer" }, [source, form]);
}

async function composeFromMessage(message, kind) {
  const epoch = sessionEpoch;
  if (message.channel_id !== channelId) {
    if (typeof selectProject !== "function") return;
    const switched = await selectProject(message.channel_id, { syncChat: false });
    if (!switched || epoch !== sessionEpoch || message.channel_id !== channelId) return;
  }
  const version = viewVersion;
  if (!projectMembers.some((member) => member.id === accountId)) await loadProject();
  if (epoch !== sessionEpoch || version !== viewVersion) return;
  if (!(await drafts.flush()) || epoch !== sessionEpoch || version !== viewVersion) return;
  const wide = typeof isWideSplit === "function" && isWideSplit();
  if (!wide && !$("chat").hidden && typeof closeChat === "function") await closeChat({ updatePref: false });
  if (epoch !== sessionEpoch || version !== viewVersion || (!wide && !$("chat").hidden)) return;
  setDashboardView(kind === "task" ? "tasks" : "decisions");
  const target = `${kind}-from:${message.id}`;
  let form = $("project-compose").querySelector(`[data-draft-target="${target}"]`);
  if (!form) { $("project-compose").append(messageComposer(message, kind)); form = $("project-compose").querySelector(`[data-draft-target="${target}"]`); }
  await drafts.prepare(form);
  if (epoch !== sessionEpoch || version !== viewVersion) return;
  form.scrollIntoView({ block: "center" });
  form.querySelector("input")?.focus();
}

function handoffFields(task) {
  const optional = (label) => { label.lastChild.required = false; return label; };
  return [field(t("handoff.resultInput"), "", { name: "result", multiline: true }),
    optional(field(t("handoff.remainingInput"), "", { name: "remaining_work", multiline: true })),
    optional(field(t("handoff.blockedInput"), "", { name: "blocked_points", multiline: true })),
    field(t("handoff.next"), accountId, { name: "next_account_id", options: projectMembers.map((member) => [String(member.id), member.username]) }),
    optional(field(t("handoff.evidenceInput"), "", { name: "evidence", multiline: true })),
    field(t("handoff.taskStatus"), task.status, { name: "task_status", options: [["planned", t("task.plan")], ["active", t("status.active")], ["blocked", t("status.blocked")], ["done", t("status.done")], ["cancelled", t("status.cancelled")]] })];
}

function handoffBody(data) {
  return { kind: "handoff", body: t("handoff.structured"), links: [], task_status: data.task_status,
    handoff: { result: data.result, remaining_work: data.remaining_work, blocked_points: data.blocked_points,
      next_account_id: Number(data.next_account_id), evidence: projectBody({ evidence: data.evidence }).evidence } };
}

function followupForm(entry, task) {
  const prepared = { title: t("handoff.followupTitle", { title: task.title }), description: t("handoff.followupBody", { id: entry.id, remaining: entry.handoff.remaining_work, blockers: entry.handoff.blocked_points }),
    owner_account_id: accountId, resources: task.resources, evidence: entry.handoff.evidence };
  return projectForm(t("handoff.createFollowup", { id: entry.id }), taskFields(prepared, projectMembers.filter((member) => member.id === accountId)), "tasks",
    (data) => ({ ...taskBody(data), source_handoff_id: entry.id }), undefined, `task-handoff:${entry.id}`);
}

function linkNode(url) {
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error();
    const link = el("a", { text: url }); link.href = parsed.href; link.rel = "noreferrer noopener"; return link;
  } catch { return el("span", { text: url }); }
}

function decisionAssigneeField(members, value) {
  const label = field(t("decision.assignee"), members.some((m) => m.id === value) ? String(value) : "", { name: "assignee_account_id",
    options: [["", t("common.unassigned")], ...members.map((m) => [String(m.id), m.username])] });
  label.lastChild.required = false;
  return label;
}

function decisionProposalBody({ assignee_account_id, ...data }) {
  return { ...projectBody(data), kind: "decision", assignee_account_id: assignee_account_id ? Number(assignee_account_id) : null };
}

function decisionFilters(cards, assignees) {
  const keyword = field(t("decision.search"), "", { name: "decision-keyword", type: "search" });
  const status = field(t("common.status"), "all", { name: "decision-status", options: [["all", t("common.all")], ["approved", t("common.approved")], ["superseded", t("decision.superseded")]] });
  const owner = field(t("decision.owner"), "all", { name: "decision-owner", options: [["all", t("common.all")], ["none", t("common.unassigned")], ...assignees] });
  keyword.lastChild.id = "decision-keyword";
  status.lastChild.id = "decision-status";
  owner.lastChild.id = "decision-owner";
  const count = el("p", { className: "meta" }); count.setAttribute("role", "status");
  const apply = () => {
    const words = keyword.lastChild.value.trim().normalize("NFC").toLocaleLowerCase(getLang()).split(/\s+/).filter(Boolean);
    let visible = 0;
    for (const { node, row, search } of cards) {
      node.hidden = (status.lastChild.value !== "all" && status.lastChild.value !== row.status) ||
        (owner.lastChild.value !== "all" && owner.lastChild.value !== String(row.assignee_account_id ?? "none")) ||
        !words.every((word) => search.includes(word));
      if (!node.hidden) visible++;
    }
    count.className = visible ? "meta" : "view-empty";
    count.textContent = visible ? t("decision.count", { visible, total: cards.length }) : cards.length ? t("decision.noMatch") : t("decision.noFinal");
  };
  keyword.lastChild.addEventListener("input", apply);
  status.lastChild.addEventListener("change", apply); owner.lastChild.addEventListener("change", apply);
  apply();
  return el("div", { className: "decision-filters" }, [keyword, status, owner, count]);
}

function focusTaskTitle(container) {
  container.querySelector('input[name="title"]').focus({ preventScroll: true });
  container.scrollIntoView({ block: "start" });
}

function focusProjectTarget(target) {
  if (!target) return false;
  const id = target.id;
  if (id.startsWith("project-task-") || id.startsWith("handoff-") || id.startsWith("work-request-")) setDashboardView("tasks");
  else if (id.startsWith("project-decision-") || id.startsWith("project-proposal-") || id === "work-decisions") setDashboardView("decisions");
  else if (id.startsWith("project-document-") || id === "work-context") setDashboardView("context");
  else if (id === "work-connections" || id === "work-settings") setDashboardView("settings");
  else if (id === "work-handoffs") setDashboardView("handoffs");
  if (target.hidden && target.id.startsWith("project-decision-")) {
    $("decision-keyword").value = "";
    $("decision-status").value = "all";
    $("decision-owner").value = "all";
    $("decision-keyword").dispatchEvent(new Event("input"));
  }
  for (let node = target; node; node = node.parentElement) {
    if (node.hidden && node.id?.startsWith("project-task-")) applyTaskStatus?.("all");
    if (node.tagName === "DETAILS") node.open = true;
  }
  if (id.startsWith("handoff-followup-")) {
    focusTaskTitle(target);
    return true;
  }
  const focus = Object.values(VIEW_DETAILS).includes(id) ? $("dashboard-view-title")
    : target.tagName === "DETAILS" ? target.firstElementChild : target;
  if (!focus) return false;
  if (focus === target || focus === $("dashboard-view-title")) focus.setAttribute("tabindex", "-1");
  focus.focus();
  focus.scrollIntoView({ block: "nearest" });
  return true;
}

function boardLink(id, text) {
  const link = el("a", { className: "overview-link", text });
  link.href = `#${id}`;
  link.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (focusProjectTarget(document.getElementById(id))) event.preventDefault();
  });
  return link;
}

function detectionViews(rows, create) {
  if (!rows.length) return [];
  return [el("section", { className: "knowledge-section git-detections" }, [
    el("h3", { text: t("detect.heading") }),
    el("p", { className: "meta", text: t("detect.hint") }),
    ...rows.map(row => {
      const use = el("button", { text: t("detect.use") });
      use.type = "button";
      use.addEventListener("click", () => {
        create.open = true;
        const form = create.querySelector("form");
        const paths = form.elements.namedItem("resources");
        if (paths.disabled || paths.readOnly) return;
        const previous = paths.value.split("\n").filter(Boolean);
        const merged = [...new Set([...previous, ...row.paths.map(path => row.repo_id + " file " + path)])];
        if (merged.length > 20) {
          form.querySelector(".form-error").textContent = t("detect.limit");
          paths.focus();
          return;
        }
        paths.value = merged.join("\n");
        paths.dispatchEvent(new Event("input", { bubbles: true }));
        form.elements.namedItem("title").focus();
      });
      return el("div", { className: "work-line" }, [
        el("strong", { text: row.username + " · " + row.repo_id }),
        el("code", { text: row.paths.join(", ") }),
        ...(row.truncated ? [el("span", { className: "meta", text: t("detect.more") })] : []),
        ...(row.account_id === accountId ? [use] : []),
      ]);
    }),
  ])];
}

function renderTasks(rows, requestUI, detections) {
  const create = disclosure(t("task.new"), [
    projectForm(t("task.create"), taskFields(), "tasks", taskBody),
    el("p", { className: "meta", text: t("task.overlapNote") }),
  ], true);
  create.id = "task-create-disclosure";
  const empty = el("p", { className: "empty view-empty" });
  empty.setAttribute("role", "status");
  const filters = Object.entries({ all: t("common.all"), active: t("status.active"), blocked: t("status.blocked"), planned: t("status.planned"), done: t("status.done") }).map(([status, label]) => {
    const count = status === "all" ? rows.length : rows.filter(({ task }) => task.status === status).length;
    const button = el("button", { text: `${label} ${count}` });
    button.type = "button";
    button.dataset.status = status;
    button.addEventListener("click", () => applyTaskStatus(status));
    return button;
  });
  applyTaskStatus = (status) => {
    taskStatus = status;
    for (const button of filters) {
      button.dataset.active = String(button.dataset.status === status);
      button.setAttribute("aria-pressed", button.dataset.active);
    }
    let visible = 0;
    for (const { task, node } of rows) {
      node.hidden = status !== "all" && task.status !== status;
      if (!node.hidden) visible++;
    }
    empty.hidden = visible > 0;
    empty.textContent = rows.length ? t("task.noMatch") : t("task.noTasks");
  };
  applyTaskStatus(taskStatus);
  const chips = el("div", { className: "filter-chips" }, filters);
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", t("task.statusFilter"));
  $("project-tasks").replaceChildren(el("div", { className: "view-toolbar task-toolbar" }, [create, ...($("workspace").dataset.personal === "true" ? [] : [requestUI.create]), chips]),
    ...detectionViews(detections, create), ...requestUI.panels, empty, ...rows.map(({ node }) => node));
}

async function loadProject({ preserveConnections = false, background = false } = {}) {
  const project = channelId; const version = viewVersion;
  const epoch = sessionEpoch; const load = ++projectLoadVersion;
  if (!(await drafts.flush())) throw new Error(t("draft.reloadBlocked"));
  if (project === undefined || version !== viewVersion || epoch !== sessionEpoch) return;
  const base = `/api/projects/${project}`;
  const [context, { tasks, task_version, work_requests = [], detections = [] }, { connections }, { audit }] = await Promise.all([
    request(`${base}/context`), request(`${base}/tasks`), request(`${base}/connections`), request(`${base}/audit`),
  ]);
  await drafts.load(project);
  if (project !== channelId || version !== viewVersion || epoch !== sessionEpoch || load !== projectLoadVersion || $("workspace").hidden) return;
  if (background && !canRefreshTasks()) return deferTasks();
  watchTasks(project, version, epoch, task_version);
  projectMembers = context.members;
  role = context.role;
  projectReady = true;
  if (activeView === "team" && role !== "owner") activeView = "overview";
  renderDashboardView();
  $("project-status").textContent = "";
  $("project-title").textContent = context.project.name;
  $("project-error").textContent = "";
  const knowledge = knowledgeViews({ context, tasks, projectForm, boardLink, linkNode, postJson, project,
    current: () => project === channelId && version === viewVersion && epoch === sessionEpoch,
    reload: () => loadProject() });
  if ($("nav-handoffs")?.dataset) {
    const hasHandoffs = tasks.some((task) => task.entries?.some((entry) => entry.handoff));
    const isPersonal = $("workspace")?.dataset?.personal === "true";
    $("nav-handoffs").dataset.emptyPersonal = String(isPersonal && !hasHandoffs && activeView !== "handoffs");
  }
  const goal = el("section", { className: "card goal-editor" }, [el("h3", { text: t("goal.shared") }),
    projectForm(t("goal.save"), [field(t("goal.body"), context.goal?.body, { name: "body", multiline: true })], "goal", (d) => d, context.goal?.revision ?? 0)]);
  const documentCards = context.documents.map((doc) => {
    const details = el("details", { className: "card document-card" }, [el("summary", {}, [
      el("span", { text: doc.title }), el("span", { className: "meta" }, [
        document.createTextNode(`#${doc.id} · r${doc.revision} · `), shortDate(doc.updated_at), ...knowledge.ruleBadge(doc),
      ]),
    ]), el("p", { className: "shared-text", text: doc.body }), provenanceNode(doc),
    ...knowledge.ruleControls(doc),
    disclosure(t("document.edit"), [
      projectForm(t("document.save", { id: doc.id }), [field(t("document.title"), doc.title, { name: "title" }),
        field(t("document.body"), doc.body, { name: "body", multiline: true }), ...provenanceFields(doc)], `documents/${doc.id}`, projectBody, doc.revision),
    ]), documentHistory(doc)]);
    details.id = `project-document-${doc.id}`;
    return details;
  });
  const documentCreate = disclosure(t("document.new"), [
    projectForm(t("document.add"), [field(t("document.newTitle"), "", { name: "title" }), field(t("document.body"), "", { name: "body", multiline: true }),
      ...provenanceFields()], "documents", projectBody),
  ], true);
  $("project-context").replaceChildren(goal, ...knowledge.memorySummary(), ...knowledge.memoryCandidatesSection(), ...knowledge.ruleSummary(), el("div", { className: "view-toolbar" }, [
    el("h3", { text: t("document.shared") }), documentCreate,
  ]), ...(documentCards.length ? documentCards : [el("p", { className: "empty view-empty", text: t("document.empty") })]));
  const exportLinks = [["md", "Markdown"], ["json", "JSON"]].map(([extension, label]) => {
    const link = el("a", { text: label });
    link.setAttribute("aria-label", t("decision.download", { format: label }));
    link.href = `${base}/decisions/export.${extension}`;
    link.download = "";
    return link;
  });
  const decisionCreate = disclosure(t("proposal.new"), [
    projectForm(t("proposal.add"), [field(t("decision.title"), "", { name: "title" }), field(t("proposal.body"), "", { name: "body", multiline: true }),
      decisionAssigneeField(context.members), ...provenanceFields()], "proposals", decisionProposalBody),
  ], true);
  const memberNames = new Map(context.members.map((m) => [m.id, m.username]));
  const assigneeName = (id) => id == null ? t("common.unassigned") : memberNames.get(id) ?? t("team.formerMember", { id });
  const cards = [];
  const sortedDecisions = [...context.decisions].sort((a, b) => String(b.approved_at ?? b.updated_at).localeCompare(String(a.approved_at ?? a.updated_at)) || b.id - a.id);
  for (const decision of sortedDecisions) {
    const box = el("article", { className: "card record-card" }, [
      el("div", { className: "record-meta" }, [
        el("span", { className: `status-tag status-${decision.status === "approved" ? "done" : "planned"}`, text: decision.status === "approved" ? t("common.approved") : t("decision.superseded") }),
        el("span", { className: "meta record-heading", text: `#${decision.id} · r${decision.revision}` }),
        el("span", { className: "meta", text: t("decision.ownerLabel", { name: assigneeName(decision.assignee_account_id) }) }),
      ]),
      el("h4", { text: decision.title }), el("p", { text: decision.body }),
      el("div", { className: "record-footer meta" }, [
        el("p", {}, [document.createTextNode(t("decision.approvalBy", { name: decision.approved_by ?? t("common.unrecorded") })), shortDate(decision.approved_at)]),
        el("p", { text: t("decision.approvalReason", { reason: decision.approval_reason || t("common.unrecorded") }) }),
        ...(decision.replacement_chain.length ? [el("p", { text: t("decision.chain", { chain: decision.replacement_chain.map((r) => `#${r.id} ${decisionStatusLabel(r.status) ?? t("common.private")}`).join(" → ") }) })] : []),
        provenanceNode(decision), ...knowledge.impact(decision),
      ]),
    ]);
    if (decision.status === "approved") box.append(disclosure(t("decision.replace"), [projectForm(t("decision.replaceId", { id: decision.id }), [
      field(t("decision.newTitle"), decision.title, { name: "title" }), field(t("decision.newBody"), decision.body, { name: "body", multiline: true }), decisionAssigneeField(context.members, decision.assignee_account_id), ...provenanceFields(decision),
    ], "proposals", (d) => ({ ...decisionProposalBody(d), target_id: decision.id }), decision.revision, `decision:${decision.id}`)]));
    box.id = `project-decision-${decision.id}`;
    cards.push({ node: box, row: decision, search: `${decision.title} ${decision.body} ${decision.approval_reason ?? ""}`.normalize("NFC").toLocaleLowerCase(getLang()) });
  }
  const assignees = [...new Set(cards.map(({ row }) => row.assignee_account_id).filter((id) => id != null))]
    .map((id) => [String(id), assigneeName(id)]).sort((a, b) => a[1].localeCompare(b[1], getLang()));
  const pendingProposals = [];
  const resolvedProposals = [];
  const proposalKinds = { decision: t("kind.decision"), goal: t("kind.goal"), document: t("kind.document") };
  const proposalStates = { pending: ["pending", t("proposal.pending")], approved: ["done", t("common.approved")], rejected: ["blocked", t("common.rejected")] };
  for (const proposal of context.proposals ?? []) {
    const [tone, label] = proposalStates[proposal.status] ?? ["planned", proposal.status];
    const box = el("article", { className: "card record-card" }, [
      el("div", { className: "record-meta" }, [
        el("span", { className: `status-tag status-${tone}`, text: label }),
        el("span", { className: "meta record-heading", text: `${t("proposal.id", { id: proposal.id })}${proposal.kind ? ` · ${proposalKinds[proposal.kind] ?? proposal.kind}` : ""}` }),
        ...(proposal.kind === "decision" ? [el("span", { className: "meta", text: t("decision.ownerLabel", { name: assigneeName(proposal.assignee_account_id) }) })] : []),
      ]),
      el("h4", { text: proposal.title }), el("p", { text: proposal.body }),
      el("div", { className: "record-footer meta" }, [
        ...(proposal.resolved_at ? [
          el("p", {}, [document.createTextNode(t("proposal.resolvedBy", { name: proposal.resolved_by })), shortDate(proposal.resolved_at)]),
          el("p", { text: t("proposal.reasonLabel", { reason: proposal.resolution_reason }) }),
        ] : []), provenanceNode(proposal),
      ]),
    ]);
    if (proposal.status === "pending" && ["owner", "approver"].includes(role)) {
      box.append(el("div", { className: "inline-forms" }, [["approved", t("common.approved")], ["rejected", t("common.rejected")]].map(([status, action]) =>
        disclosure(action, [projectForm(t(status === "approved" ? "proposal.approve" : "proposal.reject"), [field(t("proposal.reason"), "", { name: "reason", multiline: true })],
          `proposals/${proposal.id}/resolve`, (d) => ({ ...d, status }), proposal.revision, `resolve:${proposal.id}:${status}`)]))));
    }
    box.id = "project-proposal-" + proposal.id;
    (proposal.status === "pending" ? pendingProposals : resolvedProposals).push(box);
  }
  $("project-decisions").replaceChildren(
    el("div", { className: "view-toolbar" }, [decisionCreate, el("div", { className: "decision-downloads" }, exportLinks)]),
    ...(pendingProposals.length ? [el("section", { className: "decision-group" }, [el("h3", { text: t("proposal.pendingList") }), ...pendingProposals])] : []),
    el("section", { className: "decision-group" }, [el("h3", { text: t("decision.final") }), decisionFilters(cards, assignees), ...cards.map(({ node }) => node)]),
    ...(resolvedProposals.length ? [el("section", { className: "decision-group" }, [el("h3", { text: t("proposal.resolved") }), ...resolvedProposals])] : []),
  );
  $("project-compose").replaceChildren(...drafts.targets(project).filter((target) => /^(task|decision)-from:\d+$/.test(target)).map((target) => {
    const [kind, source] = target.split(":");
    return messageComposer({ id: Number(source), channel_id: project }, kind.replace("-from", ""));
  }));
  const followupsByHandoff = indexFollowups(tasks);
  const requestUI = requestViews({ tasks, requests: work_requests, accountId, members: projectMembers,
    assigneeName, boardLink, disclosure, projectForm, parseResources });
  const taskRows = tasks.map((task) => {
    const summary = el("summary", { className: "task-summary" }, [
      taskState(task.status), el("span", { className: "task-title", text: task.title }),
      el("span", { className: "meta task-meta" }, [
        document.createTextNode(`${assigneeName(task.owner_account_id)} · `), shortDate(task.updated_at),
      ]),
      ...(knowledge.changes.has(task.id) ? [el("span", { className: "meta decision-warning", text: t("impact.label") })] : []),
      ...(task.blocked_reason ? [el("span", { className: "meta task-blocked", text: t("task.blockedLabel", { reason: task.blocked_reason }) })] : []),
    ]);
    const resources = task.resources?.map((r) => el("li", {}, [el("code", { text: `${r.repo_id} · ${r.path}` })])) ?? [];
    const links = (task.links ?? []).filter(link => !task.github?.some(item => item.url === link.replace(/\/$/, "")));
    const taskInfo = el("div", { className: "task-info" }, [
      ...(task.description ? [el("p", { className: "shared-text", text: task.description })] : []),
      ...(resources.length ? [el("ul", { className: "resource-chips" }, resources)] : []),
      ...gitReport(task, tasks), ...knowledge.alerts(task), ...knowledge.github(task),
      ...(requestUI.related.get(task.id) ?? []),
      ...(links.length ? [el("div", { className: "actions" }, links.map(linkNode))] : []),
      provenanceNode({ ...task, blocked_reason: "" }),
      ...(task.source_handoff_id ? [boardLink(`handoff-${task.source_handoff_id}`, t("task.sourceHandoff", { id: task.source_handoff_id }))] : []),
    ]);
    const entries = task.entries.map((entry) => {
      const kind = entry.handoff ? t("handoff.shared") : ({ result: t("kind.result"), proposal: t("kind.proposal"), handoff: t("handoff.previous") })[entry.kind] ?? entry.kind;
      const box = el("article", { className: "card record-card" }, [
        el("div", { className: "record-meta" }, [
          el("span", { className: `status-tag status-${entry.handoff ? "handoff" : "planned"}`, text: kind }),
          el("span", { className: "meta record-heading", text: `#${entry.id}` }),
          el("span", { className: "meta" }, [shortDate(entry.updated_at)]),
        ]),
        ...(entry.body ? [el("p", { text: entry.body })] : []), ...entry.links.map(linkNode),
      ]);
      box.id = `handoff-${entry.id}`;
      if (entry.handoff) {
        const h = entry.handoff;
        const spec = [[t("kind.result"), h.result], [t("handoff.remaining"), h.remaining_work], [t("handoff.blocked"), h.blocked_points], [t("handoff.next"), assigneeName(h.next_account_id)]];
        box.append(
          el("dl", { className: "handoff-spec" }, spec.map(([label, value]) => el("div", {}, [
            el("dt", { text: label }), el("dd", { text: value || t("common.none") }),
          ]))),
          provenanceNode({ updated_at: entry.updated_at, evidence: h.evidence }),
          el("div", { className: "actions" }, [boardLink(`project-task-${task.id}`, t("task.openOriginal", { id: task.id }))]),
          el("h4", { text: t("handoff.followup") }), handoffFollowups(followupsByHandoff.get(entry.id) ?? [], assigneeName, boardLink));
        if (h.next_account_id === accountId) {
          const form = followupForm(entry, task);
          form.id = `handoff-followup-${entry.id}`;
          box.append(disclosure(t("handoff.prepare"), [form]));
        }
      } else if (entry.kind === "handoff") box.append(el("p", { text: t("handoff.legacy") }));
      return box;
    });
    const forms = el("div", { className: "inline-forms" }, [
      disclosure(t("task.edit"), [projectForm(t("task.edit"), taskFields(task), `tasks/${task.id}`, taskBody, task.revision)]),
      disclosure(t("task.addEntry"), [projectForm(t("task.addEntry"), [
        field(t("task.entryKind"), "result", { name: "kind", options: [["result", t("kind.result")], ["proposal", t("kind.proposal")]] }),
        field(t("task.entryBody"), "", { name: "body", multiline: true }),
      ], `tasks/${task.id}/entries`, (d) => ({ ...d, links: [] }), task.revision)]),
      disclosure(t("handoff.prepareShared"), [
        el("p", { className: "meta", text: t("handoff.shareNote") }),
        projectForm(t("handoff.share"), handoffFields(task), `tasks/${task.id}/entries`, handoffBody, task.revision, `handoff:${task.id}`),
      ]),
    ]);
    const node = el("details", { className: "task" }, [summary, el("div", { className: "task-content" }, [
      taskInfo, ...(entries.length ? [el("div", { className: "task-timeline" }, [el("h4", { text: t("task.entries") }), ...entries])] : []), forms,
    ])]);
    node.id = `project-task-${task.id}`;
    return { task, node };
  });
  renderTasks(taskRows, requestUI, detections);
  renderOverview({ context, sortedDecisions, tasks, connections, role, personal: $("workspace").dataset.personal === "true", requestUI, followupsByHandoff, assigneeName, accountId, boardLink, openView: (view) => setDashboardView(view) });
  $("project-current-decisions").append(...knowledge.overview());
  const auditText = audit.map((r) => t("connection.auditLine", { date: r.created_at, action: r.action, outcome: r.outcome, account: r.account_id ?? "-", connection: r.connection_id ?? "-", refs: JSON.stringify(r.returned_refs ?? []) })).join("\n");
  $("project-audit").textContent = auditText;
  renderConnections({ context, tasks, connections, project, accountId, name, preserveConnections,
    isCurrent: () => project === channelId && version === viewVersion && epoch === sessionEpoch,
    postJson, projectForm, loadProject, projectError });
}

$("overview-create").addEventListener("click", () => {
  const create = $("task-create-disclosure");
  if (!create) return;
  setDashboardView("tasks");
  create.open = true;
  focusTaskTitle(create);
});

$("project-refresh").addEventListener("click", () => {
  const project = channelId; const version = viewVersion; const epoch = sessionEpoch;
  loadProject().catch((error) => currentProjectError(error, project, version, epoch));
});

for (const view of VIEW_KEYS) {
  $(`nav-${view}`).addEventListener("click", async () => {
    const project = channelId; const epoch = sessionEpoch;
    if (!isWideSplit() && !$("chat").hidden) {
      if (!(await closeChat({ updatePref: false }))) return;
    }
    if (epoch !== sessionEpoch || project !== channelId) return;
    if (view === "legacy" && $("legacy-board").open) loadBoard().catch(reportBoardError);
    setDashboardView(view);
    $("shared-column").scrollTop = 0;
    $("shared-column").scrollIntoView({ block: "start" });
  });
}
$("nav-chat").addEventListener("click", () => toggleChat());
splitQuery?.addEventListener("change", async () => {
  if (!team || $("workspace").hidden || channelId === undefined) return;
  if (isWideSplit()) {
    chatVisible = false;
    if (chatOpen) {
      const target = chatChannelId ?? channelId;
      if (!events || activeChatStreamChannel !== target) await openChat(target, null, null, { skipFlush: true });
      else syncWorkspaceChrome();
    } else if (!$("chat").hidden) {
      await closeChat({ updatePref: false });
    } else {
      syncWorkspaceChrome();
    }
  } else if (chatVisible) {
    syncWorkspaceChrome();
  } else if (!$("chat").hidden) {
    if (!(await closeChat({ updatePref: false }))) {
      chatVisible = true;
      syncWorkspaceChrome();
    }
  } else {
    syncWorkspaceChrome();
  }
});
for (const [key, view] of Object.entries({ active: "tasks", blocked: "tasks", handoffs: "handoffs", proposals: "decisions" })) {
  $(`kpi-btn-${key}`).addEventListener("click", () => {
    setDashboardView(view);
    if (view === "tasks") applyTaskStatus?.(key);
    if (view === "handoffs") $("waiting-only").checked = true;
    $(`nav-${view}`).focus();
  });
}
$("work-handoffs-summary").addEventListener("click", (event) => {
  if (activeView !== "overview") return;
  event.preventDefault();
  setDashboardView("handoffs");
  $("nav-handoffs").focus();
  $("shared-column").scrollTop = 0;
  $("shared-column").scrollIntoView({ block: "start" });
});

$("lang-ko").addEventListener("click", () => setLang("ko"));
$("lang-en").addEventListener("click", () => setLang("en"));

const THEME_KEY = "linker-theme";
function readThemePref() {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}
function syncThemeControl() {
  const toggle = $("theme-toggle");
  if (!toggle) return;
  const theme = document.documentElement?.dataset?.theme === "light" ? "light" : "dark";
  const label = t(theme === "light" ? "theme.dark" : "theme.light");
  toggle.setAttribute("aria-pressed", String(theme === "light"));
  toggle.setAttribute("aria-label", label);
  toggle.title = label;
}
function applyTheme(theme, { persist = true } = {}) {
  const next = theme === "light" ? "light" : "dark";
  if (document.documentElement?.dataset) document.documentElement.dataset.theme = next;
  if (persist) {
    try { localStorage.setItem(THEME_KEY, next); } catch {}
  }
  syncThemeControl();
}
applyTheme(readThemePref(), { persist: false });
$("theme-toggle")?.addEventListener("click", () => {
  const current = document.documentElement?.dataset?.theme === "light" ? "light" : "dark";
  applyTheme(current === "light" ? "dark" : "light");
});

onLangChange(() => {
  applyStaticTranslations();
  syncThemeControl();
  drafts.refreshLanguage();
  for (const id of ["login-error", "channel", "project-status", "chat-status", "search-status",
    "log", "search-results", "thread-actions", "project-connections"]) {
    refreshLocalizedText($(id));
  }
  if ($("workspace").hidden) return;
  hub?.translate();
  if (name) {
    const signedInText = t(personal ? "account.personal" : "account.signedIn", { name });
    $("who").textContent = signedInText;
    $("account").title = signedInText;
  }
  $("dashboard-view-title").textContent = viewLabel(activeView);
  if (team) {
    renderChatChannelBar();
    syncWorkspaceChrome();
  }
  if (team && projectReady && !hub?.global()) {
    const project = channelId; const version = viewVersion; const epoch = sessionEpoch;
    loadProject({ preserveConnections: true }).catch((error) => currentProjectError(error, project, version, epoch));
  }
  if (team && role === "owner" && $("team-management").children.length) {
    loadAdministration().catch(administrationError);
  }
  if ($("legacy-board").open) loadBoard().catch(reportBoardError);
});

applyStaticTranslations();
start().then(() => {
  if (invitation !== undefined) {
    invitation = undefined;
    setLocalizedText($("page-error"), () => t("invite.signedIn"));
  }
}).catch(async (error) => {
  if (accessLost(error)) {
    if (invitation !== undefined) {
      if (!/^[a-f0-9]{64}$/.test(invitation)) {
        invitation = undefined;
        return showLogin("", "invite.invalid");
      }
      $("login-title").dataset.i18n = $("login-submit").dataset.i18n = $("login-form").dataset.i18nAria = "invite.signUp";
      $("password").autocomplete = "new-password";
      $("password").minLength = 12;
      $("invite-info").hidden = $("invite-cancel").hidden = false;
      applyStaticTranslations(document);
    } else {
      try {
        const res = await fetch("/api/bootstrap-status", { headers: { Accept: "application/json" } });
        if (res.ok && (await res.json())?.required === true) {
          bootstrapMode = true;
          $("login-title").dataset.i18n = $("login-submit").dataset.i18n = $("login-form").dataset.i18nAria = "bootstrap.title";
          $("password").autocomplete = "new-password";
          $("password").minLength = 12;
          $("bootstrap-info").hidden = false;
          if (/^[^\s]{16,256}$/.test(bootstrapHashToken)) {
            $("bootstrap-info").dataset.i18n = "bootstrap.hintReady";
            $("bootstrap-token-wrap").hidden = true;
            $("bootstrap-token").required = false;
          } else {
            bootstrapHashToken = "";
            $("bootstrap-info").dataset.i18n = "bootstrap.hint";
            $("bootstrap-token-wrap").hidden = false;
            $("bootstrap-token").required = true;
          }
          applyStaticTranslations(document);
        }
      } catch { /* Fall through to standard login form. */ }
    }
    showLogin(error.status === 403 ? error.message : "");
  } else {
    reportBoardError(error);
  }
});
