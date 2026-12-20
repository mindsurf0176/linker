import { publicGithub } from "./github-links.js";
import policy from "./connection-policy.cjs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { openStore } from "./store.js";
import { agentNameSchema, humanMessageSchema, messageSchema, statusChangeSchema, proposalSchema } from "./limits.js";
import { COOKIE_NAME, createSessions, hashPassword, readSessionCookie, sessionCookie, verifyPassword } from "./team-auth.js";
import { ProjectError } from "./team-ai.js";
import { handleTeamMcpHttp } from "./team-mcp-http.js";
import { decisionMarkdown, langFromRequest, translateServerMessage } from "./i18n.js";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const HOST = "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024;
const POLL_MS = 700;
const MESSAGE_PAGE_SIZE = 100;
const PUBLIC_DIR = new URL("../public/", import.meta.url);
const STATIC = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/invitations.js", ["invitations.js", "text/javascript; charset=utf-8"]],
  ["/dom.js", ["dom.js", "text/javascript; charset=utf-8"]],
  ["/work-requests.js", ["work-requests.js", "text/javascript; charset=utf-8"]],
  ["/knowledge.js", ["knowledge.js", "text/javascript; charset=utf-8"]],
  ["/orca-reply.js", ["orca-reply.js", "text/javascript; charset=utf-8"]],
  ["/orca.js", ["orca.js", "text/javascript; charset=utf-8"]],
  ["/folders.js", ["folders.js", "text/javascript; charset=utf-8"]],
  ["/review.js", ["review.js", "text/javascript; charset=utf-8"]],
  ["/inbox.js", ["inbox.js", "text/javascript; charset=utf-8"]],
  ["/resume.js", ["resume.js", "text/javascript; charset=utf-8"]],
  ["/personal.js", ["personal.js", "text/javascript; charset=utf-8"]],
  ["/overview.js", ["overview.js", "text/javascript; charset=utf-8"]],
  ["/connection-guide.js", ["connection-guide.js", "text/javascript; charset=utf-8"]],
  ["/connections.js", ["connections.js", "text/javascript; charset=utf-8"]],
  ["/drafts.js", ["drafts.js", "text/javascript; charset=utf-8"]],
  ["/i18n.js", ["i18n.js", "text/javascript; charset=utf-8"]],
]);
const SECURITY_HEADERS = {
  "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};
const loginSchema = z.object({ username: agentNameSchema, password: z.string().min(1).max(256) });
const joinSchema = loginSchema.extend({
  token: z.string().regex(/^[a-f0-9]{64}$/), password: z.string().min(12).max(256).regex(/^[^\r\n]+$/),
}).strict();
const bootstrapSchema = z.object({
  token: z.string().min(16).max(256).regex(/^[^\s]+$/),
  username: agentNameSchema,
  password: z.string().min(12).max(256).regex(/^[^\r\n]+$/),
}).strict();
const validBootstrapToken = (value) => typeof value === "string" && /^[^\s]{16,256}$/.test(value);
const secretMatches = (a, b) => {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
};
const teamMessageSchema = messageSchema.extend({
  requestKey: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  channelId: z.number().int().positive().safe().default(1),
  threadId: z.number().int().positive().safe().nullable().default(null),
  // Legacy clients may send names; identity always comes from the session.
  author: z.unknown().optional(), accountId: z.unknown().optional(),
}).strict();
const teamStatusSchema = statusChangeSchema.pick({ status: true });

const LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost"]);
const hostnameOf = (value) => {
  try {
    return new URL(value.includes("://") ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
};

export const isLocalOrigin = (origin) => origin === undefined || LOCAL_HOSTNAMES.has(hostnameOf(origin));
const isLocalHost = (host) => host !== undefined && LOCAL_HOSTNAMES.has(hostnameOf(host));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function decisionExport(context) {
  // Export only finalized decision records, not the surrounding project context.
  return {
    schema_version: 1,
    project: { id: context.project.id, name: context.project.name },
    decisions: context.decisions.filter((row) => ["approved", "superseded"].includes(row.status)).map((row) => ({
      id: row.id, title: row.title, body: row.body, status: row.status, revision: row.revision,
      replaces_id: row.replaces_id, assignee_account_id: row.assignee_account_id, approved_by: row.approved_by, approved_at: row.approved_at,
      approval_reason: row.approval_reason, updated_at: row.updated_at,
    })),
  };
}

async function readJsonBody(req) {
  if (req.headers["content-type"]?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "Content-Type은 application/json만 받는다.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "본문이 너무 크다.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "JSON을 읽지 못했다.");
  }
}

function parseOrThrow(schema, value) {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
}

const parseId = (text) => {
  const id = Number(text);
  if (!/^\d{1,16}$/.test(text) || !Number.isSafeInteger(id)) throw new HttpError(400, "잘못된 번호");
  return id;
};

function sharedSettings(shared) {
  if (!shared) return undefined;
  const { origin, bind = HOST, proxy = false, key, cert } = shared;
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.origin !== origin || !isIP(bind)) {
    throw new Error("공유 모드는 정확한 HTTPS origin, IP 바인드 주소와 TLS 인증서·키가 필요합니다.");
  }
  if (proxy) {
    if (key !== undefined || cert !== undefined) {
      throw new Error("프록시 공유 모드에는 LINKER_SHARED_ORIGIN과 TEAM_DB가 필요하며 TLS 키·인증서는 함께 지정할 수 없습니다.");
    }
    return { url, bind, proxy: true, key: undefined, cert: undefined };
  }
  if (!key || !cert) {
    throw new Error("공유 모드는 정확한 HTTPS origin, IP 바인드 주소와 TLS 인증서·키가 필요합니다.");
  }
  return { url, bind, proxy: false, key, cert };
}

function connectionGuide(sharedOrigin, port, projectId) {
  if (sharedOrigin) return { shared_origin: sharedOrigin, server_key: policy.serverKey(sharedOrigin) };
  const runtime = process.versions.electron ? process.env.LINKER_RUNTIME_FILE || null : null;
  const key = policy.serverKey(runtime || new URL(`http://127.0.0.1:${port}`).origin);
  const tokenFile = policy.defaultTokenFile(projectId, { key });
  return {
    server_key: key, runtime_file: runtime, platform: process.platform,
    node_path: process.versions.electron ? process.env.LINKER_MCP_NODE || null : process.execPath,
    adapter_path: fileURLToPath(new URL("./team-mcp.js", import.meta.url)),
    codex_config_example: join(homedir(), ".codex", "config.toml"),
    claude_config_example: fileURLToPath(new URL("../.mcp.json", import.meta.url)),
    token_directory_example: dirname(tokenFile), token_file_example: tokenFile,
  };
}

export function createWebServer(store, { sessionNow, runtimeVerifier, shared, bootstrapToken, githubFetch } = {}) {
  const team = typeof store.findMember === "function";
  const settings = sharedSettings(shared);
  if (settings && (!team || runtimeVerifier)) throw new Error("공유 TLS 모드는 독립 팀 서버에서만 지원합니다.");
  if (bootstrapToken !== undefined && !validBootstrapToken(bootstrapToken)) {
    throw new Error("부트스트랩 토큰이 올바르지 않습니다.");
  }
  let activeBootstrapToken = settings && team && bootstrapToken ? bootstrapToken : null;
  const sessionFrom = (req) => readSessionCookie(req.headers.cookie, Boolean(settings));
  const sessions = createSessions(sessionNow, team ? store : null);
  const clients = new Set();
  let pendingLogins = 0;
  let shuttingDown = false;

  function requireMember(token) {
    const session = sessions.get(token);
    if (!session) throw new HttpError(401, "로그인해 주세요.");
    const member = store.findMember(session.accountId);
    if (!member) throw new HttpError(403, "채널에 접근할 수 없습니다.");
    return member;
  }

  function closeStream(client) {
    clients.delete(client);
    client.res.end();
  }

  function requireScope(accountId, channelId, threadId) {
    if (!store.findChannelMember(accountId, channelId)) throw new HttpError(403, "채널에 접근할 수 없습니다.");
    if (threadId !== null) {
      const parent = store.getTeamMessage(threadId);
      if (!parent || parent.channel_id !== channelId || parent.thread_id !== null) throw new HttpError(404, "없는 스레드");
    }
  }

  function messageScope(url, accountId, extra = []) {
    for (const key of url.searchParams.keys()) {
      if (!["channel_id", "thread_id", "after_id", ...extra].includes(key) || url.searchParams.getAll(key).length !== 1) {
        throw new HttpError(400, "지원하지 않거나 중복된 필터");
      }
    }
    const channelId = url.searchParams.has("channel_id") ? parseId(url.searchParams.get("channel_id")) : 1;
    const threadId = url.searchParams.has("thread_id") ? parseId(url.searchParams.get("thread_id")) : null;
    if (!channelId || threadId === 0) throw new HttpError(400, "잘못된 번호");
    requireScope(accountId, channelId, threadId);
    return { channelId, threadId, scoped: url.searchParams.has("channel_id") || threadId !== null };
  }

  function messageCursor(value, scope) {
    if (value === null) return undefined;
    const parts = String(value).split(":");
    let id;
    if (parts.length === 3) {
      if (parseId(parts[0]) !== scope.channelId || parseId(parts[1]) !== (scope.threadId ?? 0)) throw new HttpError(400, "다른 채널 또는 스레드의 커서");
      id = parseId(parts[2]);
    } else {
      id = parseId(String(value));
    }
    if (id) {
      const row = store.getTeamMessage(id);
      if (!row || row.channel_id !== scope.channelId || row.thread_id !== scope.threadId) throw new HttpError(400, "다른 채널 또는 스레드의 커서");
    }
    return id;
  }

  const readMessages = (options) => team ? store.readChannelMessages(options) : store.readMessages(options);

  function streamAllowed(client) {
    if (!team) return true;
    try {
      const account = requireMember(client.token);
      requireScope(account.id, client.channelId, client.threadId);
      return true;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      closeStream(client);
      return false;
    }
  }

  function pumpStream(client) {
    const { res } = client;
    if (!streamAllowed(client) || res.writableNeedDrain) return;
    if (client.activity) {
      const latest = store.taskVersion(client.channelId);
      if (latest !== client.version) {
        client.version = latest;
        res.write(`event: tasks\ndata: ${latest}\n\n`);
      }
      return;
    }
    const messages = team
      ? store.readChannelMessages({ ...client, afterId: client.cursor, limit: MESSAGE_PAGE_SIZE })
      : store.readMessages({ afterId: client.cursor, limit: MESSAGE_PAGE_SIZE });
    if (messages.length && !streamAllowed(client)) return;
    for (const message of messages) {
      client.cursor = message.id;
      const eventId = client.scoped ? `${client.channelId}:${client.threadId ?? 0}:${message.id}` : message.id;
      if (!res.write(`id: ${eventId}\nevent: message\ndata: ${JSON.stringify(message)}\n\n`)) return;
    }
    const board = store.boardFingerprint();
    if (board !== client.board && streamAllowed(client)) {
      client.board = board;
      res.write("event: board\ndata: {}\n\n");
    }
  }

  const poll = () => {
    for (const client of clients) {
      try {
        pumpStream(client);
      } catch (error) {
        console.error("stream error:", error.name);
        closeStream(client);
      }
    }
  };

  async function route(req, res, url) {
    const { method } = req;
    const asset = STATIC.get(url.pathname);
    if (asset && method === "GET") {
      const body = await readFile(new URL(asset[0], PUBLIC_DIR));
      res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": asset[1] });
      return res.end(body);
    }
    const mcpRoute = /^\/mcp\/projects\/([1-9]\d*)$/.exec(url.pathname);
    if (settings && team && mcpRoute) {
      const id = parseId(mcpRoute[1]);
      const origin = req.headers.origin;
      if (url.search || (origin !== undefined && origin !== settings.url.origin)) throw new HttpError(403, "허용되지 않은 MCP 요청");
      if (req.headers.cookie !== undefined || !/^Bearer [a-f0-9]{64}$/.test(req.headers.authorization ?? "")) {
        res.setHeader("WWW-Authenticate", "Bearer");
        throw new HttpError(401, "프로젝트 연결 비밀이 필요합니다.");
      }
      const bearer = req.headers.authorization.slice(7);
      store.verifyProjectBearer(bearer, id);
      if (method !== "POST") {
        res.setHeader("Allow", "POST");
        throw new HttpError(405, "MCP는 POST만 사용합니다.");
      }
      const body = await readJsonBody(req);
      store.verifyProjectBearer(bearer, id);
      if (!body || typeof body !== "object" || Array.isArray(body) || req.headers["mcp-session-id"] !== undefined) throw new HttpError(400, "단일 JSON-RPC 메시지가 필요합니다.");
      return handleTeamMcpHttp(req, res, body, { store, id, bearer, lang: langFromRequest(req) });
    }
    if (!url.pathname.startsWith("/api/")) throw new HttpError(404, "없는 경로");
    if (runtimeVerifier && url.pathname === "/api/runtime-proof" && method === "GET") {
      const challenge = url.searchParams.get("challenge");
      if (!/^[a-f0-9]{64}$/.test(challenge ?? "") || [...url.searchParams.keys()].length !== 1) throw new HttpError(400, "잘못된 앱 확인 요청");
      return sendJson(res, 200, { proof: createHmac("sha256", runtimeVerifier).update(challenge).digest("hex") });
    }
    if (team && req.headers["x-linker-account"] !== undefined && req.headers.authorization === undefined && url.pathname !== "/api/login") {
      if (req.headers["x-linker-account"] !== String(requireMember(sessionFrom(req)).id)) {
        res.setHeader("X-Linker-Account-Mismatch", "1");
        throw new HttpError(409, "계정이 바뀌었습니다. 다시 로그인해 주세요.");
      }
    }

    const exportRoute = url.pathname.match(/^\/api\/projects\/(\d+)\/decisions\/export\.(md|json)$/);
    if (team && exportRoute && method === "GET") {
      if (req.headers.authorization !== undefined) throw new HttpError(403, "사람의 로그인 세션으로만 내보낼 수 있습니다.");
      if (url.search) throw new HttpError(400, "지원하지 않는 필터");
      const account = requireMember(sessionFrom(req));
      const projectId = parseId(exportRoute[1]);
      const format = exportRoute[2];
      const bundle = decisionExport(store.projectRequest({ accountId: account.id }, projectId, "get_project_context"));
      const markdown = format === "md";
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": markdown ? "text/markdown; charset=utf-8" : "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="project-${projectId}-decisions.${format}"`,
      });
      return res.end(markdown ? decisionMarkdown(bundle, langFromRequest(req)) : `${JSON.stringify(bundle, null, 2)}\n`);
    }

    const githubRoute = url.pathname.match(/^\/api\/projects\/(\d+)\/tasks\/(\d+)\/github$/);
    if (team && githubRoute && method === "POST") {
      if (req.headers.authorization !== undefined) throw new HttpError(403, "사람만 바꿀 수 있습니다.");
      if (url.search) throw new HttpError(400, "지원하지 않는 필터");
      const project = parseId(githubRoute[1]);
      const input = await readJsonBody(req);
      if (!input || typeof input !== "object" || Array.isArray(input) || Object.hasOwn(input, "id")) throw new HttpError(400, "입력 형식이 맞지 않습니다.");
      const args = { ...input, id: parseId(githubRoute[2]) };
      const auth = { accountId: requireMember(sessionFrom(req)).id };
      const target = store.projectRequest(auth, project, "prepare_github", args);
      let snapshot;
      try { snapshot = await publicGithub(target, githubFetch); }
      catch { throw new HttpError(502, "공개 GitHub 항목을 확인하지 못했습니다. 주소와 요청 한도를 확인하세요."); }
      if (requireMember(sessionFrom(req)).id !== auth.accountId) throw new HttpError(403, "접근할 수 없습니다.");
      return sendJson(res, 200, store.projectRequest(auth, project, "save_github", { ...args, ...snapshot }));
    }

    const projectRoute = url.pathname.match(/^\/api\/projects\/(\d+)\/(context|connection-summary|documents|decisions|tasks|work-requests|overlaps|detections|proposals|goal|connections|audit|memory-candidates)(?:\/(\d+))?(?:\/(entries|resolve|revoke|history|restore|scope|start|finish|respond|rule|memory|scan))?$/);
    if (team && projectRoute) {
      if (url.search) throw new HttpError(400, "지원하지 않는 필터");
      const [, project, resource, item, suffix] = projectRoute;
      const actions = {
        "POST:documents:item:memory": "set_memory", "POST:documents:item:rule": "set_rule",
        "GET:memory-candidates": "list_memory_candidates",
        "POST:memory-candidates:scan": "scan_memory_candidates",
        "POST:memory-candidates:item:resolve": "resolve_memory_candidate",
        "GET:connection-summary": "get_connection_summary",
        "GET:context": "get_project_context", "GET:documents:item": "get_context_document", "GET:decisions:item": "get_decision",
        "POST:work-requests": "request_work", "POST:work-requests:item:respond": "respond_work_request",
        "GET:tasks:item": "get_task_brief", "POST:tasks:start": "start_work",
        "POST:tasks:item:finish": "finish_work", "POST:tasks:item:scope": "report_git_scope",
        "GET:tasks": "list_tasks", "POST:tasks": "create_task", "POST:tasks:item": "update_task",
        "POST:tasks:item:entries": "append_task_entry", "POST:detections": "report_detection", "POST:overlaps": "check_scope_overlap",
        "POST:proposals": "propose_change", "POST:proposals:item:resolve": "resolve_proposal",
        "POST:goal": "save_goal", "POST:documents": "save_document", "POST:documents:item": "save_document",
        "GET:documents:item:history": "list_document_versions", "POST:documents:item:restore": "restore_document",
        "GET:connections": "list_connections", "POST:connections": "issue_connection",
        "POST:connections:item:revoke": "revoke_connection", "GET:audit": "list_audit",
      };
      const action = actions[`${method}:${resource}${item ? ":item" : ""}${suffix ? `:${suffix}` : ""}`];
      if (!action) throw new HttpError(404, "없는 경로");
      const body = method === "POST" ? await readJsonBody(req) : {};
      if (body === null || typeof body !== "object" || Array.isArray(body) || (item && Object.hasOwn(body, "id"))) throw new HttpError(400, "입력 형식이 맞지 않습니다.");
      const authorization = req.headers.authorization;
      // Bearer never falls back to a browser cookie, including on failure.
      const auth = authorization !== undefined ? { bearer: authorization.startsWith("Bearer ") ? authorization.slice(7) : "" }
        : { accountId: requireMember(sessionFrom(req)).id, personal: sessions.get(sessionFrom(req))?.personal === true };
      const payload = action === "scan_memory_candidates" && body.lang === undefined
        ? { ...body, lang: langFromRequest(req) } : body;
      const result = store.projectRequest(auth, parseId(project), action, { ...payload, ...(item ? { id: parseId(item) } : {}) });
      if (action === "list_tasks" && auth.accountId !== undefined) result.task_version = store.taskVersion(Number(project));
      if (action === "get_project_context" && auth.accountId !== undefined) {
        result.connection_guide = connectionGuide(settings?.url.origin, req.socket.localPort, Number(project));
      }
      return sendJson(res, 200, result);
    }
    if (req.headers.authorization !== undefined) throw new HttpError(403, "이 연결로 접근할 수 없습니다.");

    const token = sessionFrom(req);
    const member = () => team ? requireMember(token) : undefined;
    if (settings && team && url.pathname === "/api/bootstrap-status" && method === "GET") {
      return sendJson(res, 200, { required: Boolean(activeBootstrapToken && store.needsBootstrap()) });
    }
    if (settings && team && url.pathname === "/api/bootstrap" && method === "POST") {
      if (!activeBootstrapToken || !store.needsBootstrap()) {
        throw new HttpError(409, "이미 초기 설정이 완료되었습니다.");
      }
      if (sessions.get(token)) throw new HttpError(409, "이미 초기 설정이 완료되었습니다.");
      const { token: supplied, username, password } = parseOrThrow(bootstrapSchema, await readJsonBody(req));
      if (pendingLogins >= 4) throw new HttpError(429, "잠시 후 다시 로그인해 주세요.");
      if (!secretMatches(supplied, activeBootstrapToken)) {
        throw new HttpError(403, "부트스트랩 토큰이 올바르지 않습니다.");
      }
      let account;
      pendingLogins++;
      try {
        if (!activeBootstrapToken || !store.needsBootstrap()) {
          throw new HttpError(409, "이미 초기 설정이 완료되었습니다.");
        }
        account = store.bootstrapOwner(username, await hashPassword(password));
        activeBootstrapToken = null;
      } finally {
        pendingLogins--;
      }
      const newToken = sessions.create(account.id);
      if (!newToken) throw new HttpError(503, "잠시 후 다시 로그인해 주세요.");
      res.setHeader("Set-Cookie", sessionCookie(newToken, undefined, true));
      return sendJson(res, 200, { username: account.username, role: "owner" });
    }
    if (team && url.search && !["/api/messages", "/api/events", "/api/threads", "/api/messages/search"].includes(url.pathname) && !/^\/api\/messages\/\d+$/.test(url.pathname)) {
      throw new HttpError(400, "지원하지 않는 필터");
    }
    const joining = settings && url.pathname === "/api/join";
    if (team && (url.pathname === "/api/login" || joining) && method === "POST") {
      const { username, password, token: invitation } = parseOrThrow(joining ? joinSchema : loginSchema, await readJsonBody(req));
      if (pendingLogins >= 4) throw new HttpError(429, "잠시 후 다시 로그인해 주세요.");
      let account;
      pendingLogins++;
      try {
        if (joining) {
          if (sessions.get(token)) throw new HttpError(409, "로그아웃한 뒤 초대 링크를 다시 여세요.");
          store.checkInvitation(invitation);
          account = store.acceptInvitation(invitation, username, await hashPassword(password));
        } else {
          account = store.findAccount(username);
          if (!(await verifyPassword(password, account?.password_hash))) {
            throw new HttpError(401, "계정 이름이나 비밀번호가 맞지 않습니다.");
          }
        }
      } finally {
        pendingLogins--;
      }
      if (!store.findMember(account.id)) throw new HttpError(403, "채널에 접근할 수 없습니다.");
      const newToken = sessions.create(account.id);
      if (!newToken) throw new HttpError(503, "잠시 후 다시 로그인해 주세요.");
      sessions.revoke(token);
      for (const client of clients) if (client.token === token) closeStream(client);
      res.setHeader("Set-Cookie", sessionCookie(newToken, undefined, Boolean(settings)));
      return sendJson(res, 200, { username: account.username });
    }
    if (team && url.pathname === "/api/logout" && method === "POST") {
      await readJsonBody(req);
      sessions.revoke(token);
      for (const client of clients) if (client.token === token) closeStream(client);
      res.setHeader("Set-Cookie", sessionCookie("", 0, Boolean(settings)));
      return sendJson(res, 200, { ok: true });
    }
    if (url.pathname === "/api/session" && method === "GET") {
      const current = member();
      return sendJson(res, 200, { team, ...(sessions.get(token)?.personal ? { personal: true } : {}), username: current?.username ?? null, ...(team ? { account_id: current.id, role: current.role } : {}) });
    }

    member();
    const activity = url.pathname.match(/^\/api\/projects\/(\d+)\/activity$/);
    if (team && activity && method === "GET") {
      const channelId = parseId(activity[1]);
      requireScope(member().id, channelId, null);
      const client = { res, token, channelId, threadId: null, activity: true };
      res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/event-stream", Connection: "keep-alive" });
      clients.add(client);
      res.on("close", () => clients.delete(client));
      pumpStream(client);
      return;
    }
    const draftRoute = url.pathname.match(/^\/api\/drafts\/(\d+)(?:\/([a-z0-9:_-]{1,80}))?$/);
    if (team && draftRoute) {
      const [, project, target] = draftRoute;
      const draftAccount = () => {
        const current = member();
        if (req.headers["x-linker-account"] !== String(current.id)) throw new HttpError(409, "계정이 바뀌었습니다. 이 초안 요청은 저장하지 않습니다.");
        return current.id;
      };
      if (method === "GET") return sendJson(res, 200, store.readPrivateDrafts(draftAccount(), parseId(project), target));
      if (method === "POST" && target) {
        const body = await readJsonBody(req);
        return sendJson(res, 200, store.savePrivateDraft(draftAccount(), parseId(project), target, body));
      }
      throw new HttpError(404, "없는 경로");
    }
    if (team && url.pathname === "/api/team" && method === "GET") {
      return sendJson(res, 200, store.teamAdministration(member().id, { invitations: Boolean(settings) }));
    }
    const inviteRoute = url.pathname.match(/^\/api\/team\/invitations(?:\/(\d+)\/revoke)?$/);
    if (settings && inviteRoute && method === "POST") {
      const body = await readJsonBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.hasOwn(body, "id")) throw new HttpError(400, "입력 형식이 맞지 않습니다.");
      const id = inviteRoute[1];
      const result = store.teamAdminRequest(member().id, id ? "revoke_invite" : "invite", id ? { ...body, id: parseId(id) } : body);
      return sendJson(res, 200, result);
    }
    const adminRoute = url.pathname.match(/^\/api\/team\/(channels|accounts)(?:\/(\d+))?(?:\/(members))?$/);
    if (team && adminRoute && method === "POST") {
      const [, resource, item, suffix] = adminRoute;
      const action = resource === "channels" && !item && !suffix ? "create_channel"
        : resource === "channels" && item && suffix === "members" ? "channel_membership"
          : resource === "accounts" && item && !suffix ? "update_account" : null;
      if (!action) throw new HttpError(404, "없는 경로");
      const body = await readJsonBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body) || Object.hasOwn(body, "id")) throw new HttpError(400, "입력 형식이 맞지 않습니다.");
      return sendJson(res, 200, store.teamAdminRequest(member().id, action, { ...body, ...(item ? { id: parseId(item) } : {}) }));
    }
    if (team && url.pathname === "/api/channels" && method === "GET") {
      return sendJson(res, 200, { channels: store.listChannels(member().id) });
    }
    if (team && url.pathname === "/api/threads" && method === "GET") {
      const scope = messageScope(url, member().id);
      if (scope.threadId !== null || url.searchParams.has("after_id")) throw new HttpError(400, "채널 필터만 받습니다.");
      return sendJson(res, 200, { threads: store.listThreads(scope.channelId) });
    }
    if (team && url.pathname === "/api/messages/search" && method === "GET") {
      for (const filter of url.searchParams.keys()) if (!["channel_id", "query", "before_id", "limit"].includes(filter) || url.searchParams.getAll(filter).length !== 1) throw new HttpError(400, "지원하지 않거나 중복된 검색 필터");
      const channel = parseId(url.searchParams.get("channel_id") ?? "1");
      requireScope(member().id, channel, null);
      const before = url.searchParams.has("before_id") ? parseId(url.searchParams.get("before_id")) : undefined;
      if (before !== undefined && (!before || store.getTeamMessage(before)?.channel_id !== channel)) throw new HttpError(400, "다른 채널의 검색 커서");
      const limit = url.searchParams.has("limit") ? parseId(url.searchParams.get("limit")) : 30;
      const messages = store.searchChannelMessages(member().id, channel, url.searchParams.get("query"), before, limit);
      return sendJson(res, 200, { messages, next_before_id: messages.length === limit ? messages.at(-1).id : null });
    }
    const messageRoute = url.pathname.match(/^\/api\/messages\/(\d+)$/);
    if (team && messageRoute && method === "GET") {
      if (url.search) throw new HttpError(400, "지원하지 않는 필터");
      const message = store.getTeamMessage(parseId(messageRoute[1]));
      if (!message) throw new HttpError(404, "없는 메시지");
      requireScope(member().id, message.channel_id, message.thread_id);
      return sendJson(res, 200, { message, parent: message.thread_id === null ? message : store.getTeamMessage(message.thread_id) });
    }
    if (url.pathname === "/api/decisions" && method === "GET") {
      return sendJson(res, 200, { decisions: store.listDecisions({ limit: 200 }) });
    }
    if (url.pathname === "/api/decisions" && method === "POST") {
      const input = parseOrThrow(proposalSchema, await readJsonBody(req));
      return sendJson(res, 201, store.proposeDecision(input, { createdBy: member()?.username ?? "web", source: "web" }));
    }
    const statusRoute = url.pathname.match(/^\/api\/decisions\/(\d+)\/status$/);
    if (statusRoute && method === "POST") {
      const id = parseId(statusRoute[1]);
      const body = await readJsonBody(req);
      const { status, name } = parseOrThrow(team ? teamStatusSchema : statusChangeSchema, body);
      const updated = team ? store.resolveTeamDecision(id, status, member().id, langFromRequest(req)) : store.resolveDecision(id, status);
      if (updated === undefined) throw new HttpError(403, "채널에 접근할 수 없습니다.");
      if (!updated) throw new HttpError(409, "대기 중인 결정이 아니거나 없는 번호다.");
      if (!team) {
        store.postMessage({
          author: name,
          kind: "human",
          text: langFromRequest(req) === "en"
            ? `${status === "approved" ? "Approved" : "Rejected"} decision #${id}.`
            : `결정 #${id}을(를) ${status === "approved" ? "승인" : "반려"}했다.`,
          decisionId: id,
        });
      }
      return sendJson(res, 200, updated);
    }
    if (url.pathname === "/api/messages" && method === "GET") {
      const after = url.searchParams.get("after_id");
      const scope = team ? messageScope(url, member().id, ["before_id", "limit"]) : {};
      const before = url.searchParams.get("before_id");
      if (team && before !== null && after !== null) throw new HttpError(400, "before_id와 after_id는 함께 쓰지 않습니다.");
      const beforeId = team && before !== null ? messageCursor(before, scope) : undefined;
      if (beforeId === 0) throw new HttpError(400, "과거 페이지 커서는 양의 번호입니다.");
      const limit = team && url.searchParams.has("limit") ? parseId(url.searchParams.get("limit")) : MESSAGE_PAGE_SIZE;
      if (limit < 1 || limit > MESSAGE_PAGE_SIZE) throw new HttpError(400, "메시지는 1~100개까지 읽습니다.");
      return sendJson(res, 200, {
        messages: readMessages({ ...scope, limit, beforeId, afterId: team ? messageCursor(after, scope) : after === null ? undefined : parseId(after) }),
      });
    }
    if (url.pathname === "/api/messages" && method === "POST") {
      const body = await readJsonBody(req);
      if (team) {
        if (url.search) throw new HttpError(400, "본문에 채널과 스레드를 지정해 주세요.");
        const input = parseOrThrow(teamMessageSchema, body);
        requireScope(member().id, input.channelId, input.threadId);
        const { message, created } = store.sendTeamMessage({ ...input, accountId: member().id });
        if (!message) throw new HttpError(403, "채널에 접근할 수 없습니다.");
        if (message.text !== input.text || message.channel_id !== input.channelId || message.thread_id !== input.threadId) throw new HttpError(409, "이미 사용한 전송 키입니다.");
        return sendJson(res, created ? 201 : 200, message);
      }
      const { author, text } = parseOrThrow(humanMessageSchema, body);
      return sendJson(res, 201, store.postMessage({ author, kind: "human", text }));
    }
    if (url.pathname === "/api/events" && method === "GET") {
      const after = req.headers["last-event-id"] || url.searchParams.get("after_id");
      const scope = team ? messageScope(url, member().id) : {};
      const parsed = team ? messageCursor(after, scope) : after === null ? undefined : parseId(after);
      const cursor = parsed ?? readMessages({ ...scope, limit: 1 }).at(-1)?.id ?? 0;
      const client = { res, token, cursor, ...scope, board: store.boardFingerprint() };
      res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/event-stream", Connection: "keep-alive" });
      res.write(": connected\n\n");
      clients.add(client);
      res.on("close", () => clients.delete(client));
      pumpStream(client);
      return;
    }
    throw new HttpError(404, "없는 경로");
  }

  const handle = async (req, res) => {
    if (shuttingDown) { res.destroy(); return; }
    if (req.method === "GET" && req.url === "/healthz") {
      try {
        const ok = typeof store.healthCheck === "function" ? store.healthCheck() : true;
        res.writeHead(ok ? 200 : 503, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ ok: Boolean(ok) }));
      } catch {
        res.writeHead(503, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ ok: false }));
      }
    }
    try {
      if (settings ? req.headers.host?.toLowerCase() !== settings.url.host : !isLocalHost(req.headers.host)) throw new HttpError(403, "허용되지 않은 Host");
      const origin = req.headers.origin;
      if (req.method !== "GET" && (settings
        ? (origin !== undefined && origin !== settings.url.origin) || (req.headers.authorization === undefined && origin !== settings.url.origin)
        : !isLocalOrigin(origin) || (team && origin && origin !== `http://${req.headers.host}`))) {
        throw new HttpError(403, "허용되지 않은 Origin");
      }
      await route(req, res, new URL(req.url, `http://${HOST}`));
    } catch (error) {
      if (shuttingDown) { res.destroy(); return; }
      if (res.headersSent) return res.end();
      if (team && error instanceof HttpError) {
        const project = req.url.match(/^\/api\/projects\/(\d{1,15})(?:\/|$)/);
        if (project) {
          const authorization = req.headers.authorization;
          const session = sessions.get(sessionFrom(req));
          store.recordProjectDenial(authorization !== undefined ? { bearer: authorization.startsWith("Bearer ") ? authorization.slice(7) : "" }
            : { accountId: session?.accountId }, Number(project[1]), error.status);
        }
      }
      const lang = langFromRequest(req);
      if (error instanceof HttpError || error instanceof ProjectError) {
        return sendJson(res, error.status, { error: translateServerMessage(error.message, lang),
          ...(error instanceof ProjectError && error.conflict) });
      }
      console.error("web error:", error.name);
      sendJson(res, 500, { error: lang === "en" ? "Server error" : "서버 오류" });
    }
  };
  const server = settings && !settings.proxy
    ? https.createServer({ key: settings.key, cert: settings.cert, minVersion: "TLSv1.2" }, handle)
    : http.createServer(handle);
  // Main-process API only. No HTTP endpoint grants a personal session.
  if (!settings && runtimeVerifier) {
    server.personalCookie = () => {
      const owner = store.personalOwner();
      if (!owner) return null;
      const value = sessions.create(owner.id, { personal: true });
      if (!value) throw new Error("Desktop session unavailable");
      return { name: COOKIE_NAME, value, path: "/", httpOnly: true, sameSite: "strict" };
    };
  }
  const poller = setInterval(poll, POLL_MS);
  poller.unref();
  server.on("close", () => clearInterval(poller));
  server.stop = () => {
    if (server.stopPromise) return server.stopPromise;
    shuttingDown = true;
    server.stopPromise = new Promise((resolve, reject) => {
      for (const client of [...clients]) closeStream(client);
      if (!server.listening) { clearInterval(poller); resolve(); return; }
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
    return server.stopPromise;
  };
  return server;
}

export function startWeb({ port = process.env.PORT === undefined ? 4177 : Number(process.env.PORT), store, sessionNow, runtimeVerifier, shared, bootstrapToken, githubFetch } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("포트는 0~65535 정수여야 합니다.");
  const settings = sharedSettings(shared);
  const ownsStore = store === undefined;
  store ??= openStore(process.env.TEAM_DB || "./team.db", undefined, { mode: "team" });
  let server;
  try { server = createWebServer(store, { sessionNow, runtimeVerifier, shared, bootstrapToken, githubFetch }); }
  catch (error) { if (ownsStore) store.close(); throw error; }
  if (ownsStore) server.once("close", () => store.close());
  return new Promise((resolve, reject) => {
    function onError(error) {
      server.stop().catch(() => {});
      if (ownsStore) store.close();
      reject(error);
    }
    server.once("error", onError);
    server.listen(port, settings?.bind ?? HOST, () => {
      server.off("error", onError);
      resolve(server);
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {
    LINKER_SHARED_ORIGIN: origin,
    LINKER_TLS_KEY: keyPath,
    LINKER_TLS_CERT: certPath,
    LINKER_BIND: bind,
    LINKER_TRUST_PROXY: trustProxyRaw,
    LINKER_BOOTSTRAP_TOKEN: envBootstrapToken,
  } = process.env;
  const trustProxy = trustProxyRaw === "1" || trustProxyRaw === "true";
  const sharedEnabled = trustProxy || [origin, keyPath, certPath, bind].some((value) => value !== undefined);
  let shared;
  if (sharedEnabled) {
    if (trustProxy) {
      if (!origin || !process.env.TEAM_DB || keyPath !== undefined || certPath !== undefined) {
        throw new Error("프록시 공유 모드에는 LINKER_SHARED_ORIGIN과 TEAM_DB가 필요하며 TLS 키·인증서는 함께 지정할 수 없습니다.");
      }
      shared = { origin, bind: bind || "0.0.0.0", proxy: true };
    } else {
      if (!origin || !keyPath || !certPath || !process.env.TEAM_DB) {
        throw new Error("공유 모드에는 LINKER_SHARED_ORIGIN, LINKER_TLS_KEY, LINKER_TLS_CERT, TEAM_DB가 필요합니다.");
      }
      shared = { origin, bind, key: await readFile(keyPath), cert: await readFile(certPath) };
    }
  }
  const dbPath = process.env.TEAM_DB || "./team.db";
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const store = openStore(dbPath, undefined, { mode: "team" });
  let bootstrapToken;
  if (shared && store.needsBootstrap()) {
    if (envBootstrapToken) {
      if (!validBootstrapToken(envBootstrapToken)) {
        store.close();
        throw new Error("부트스트랩 토큰이 올바르지 않습니다.");
      }
      bootstrapToken = envBootstrapToken;
    } else {
      bootstrapToken = randomBytes(32).toString("hex");
      console.error(`bootstrap_token: ${bootstrapToken}`);
    }
    console.error(`bootstrap_url: ${origin}/#bootstrap=${bootstrapToken}`);
  }
  let server;
  try {
    server = await startWeb({ store, shared, bootstrapToken });
  } catch (error) {
    store.close();
    throw error;
  }
  server.once("close", () => store.close());
  console.error(`board: ${shared ? origin : `http://${HOST}:${server.address().port}`}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      server.stop().catch(() => { process.exitCode = 1; });
    });
  }
}
