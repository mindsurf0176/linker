import { resourceSchema, key, handoffText } from "./handoff.js";
export { resourceSchema } from "./handoff.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { projectDetections } from "./project-detections.js";
import { shareable } from "./git-scope.js";
import { projectKnowledge } from "./project-knowledge.js";
import { projectTasks } from "./project-tasks.js";
import { projectDocuments } from "./project-documents.js";
import { projectDecisions } from "./project-decisions.js";
import { projectConnections, unexpired } from "./project-connections.js";
import { MEMORY_CATEGORIES } from "./memory-candidates.js";
import { taskActivity } from "./project-storage.js";
export { configureProjectStorage } from "./project-storage.js";

const id = z.number().int().positive().safe();
const text = z.string().trim().min(1).max(4000);
const title = z.string().trim().min(1).max(200);
const revision = z.number().int().nonnegative().safe();

const write = { request_key: key };
const edit = { ...write, expected_revision: revision };
const confirmation = { confirm_overlap: z.string().regex(/^[a-f0-9]{64}$/).optional() };
const states = ["planned", "active", "blocked", "done", "cancelled"];
const httpLink = z.string().max(1000).refine((v) => {
  try { const u = new URL(v); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password; }
  catch { return false; }
}, "http/https 링크만 받습니다.");
const links = z.array(httpLink).max(10);
const evidence = z.array(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("document"), id }).strict(),
  z.object({ kind: z.literal("decision"), id }).strict(),
  z.object({ kind: z.literal("thread"), id }).strict(),
  z.object({ kind: z.literal("pr"), url: httpLink }).strict(),
])).max(20);
const provenance = {
  origin_channel_id: id.nullable().optional(), origin_message_id: id.nullable().optional(), origin_thread_id: id.nullable().optional(),
  evidence: evidence.optional(), blocked_reason: z.string().trim().max(2000).optional(),
};
const handoffSchema = z.object({ ...handoffText,
  next_account_id: id, evidence: evidence.default([]) }).strict();
const task = { title, resources: z.array(resourceSchema).min(1).max(20), owner_account_id: id.optional(), ...provenance };
const description = z.string().max(4000);
const status = z.enum(states);
const githubLookup = { id, expected_revision: revision, snapshot_revision: revision, url: httpLink };
const localMemoryCandidate = z.object({
  category: z.enum(MEMORY_CATEGORIES),
  source: z.string().trim().min(1).max(200),
  title,
  body: text,
}).strict();
export const projectSchemas = {
  set_memory: z.object({ ...edit, id, document_revision: revision, enabled: z.boolean() }).strict(),
  set_rule: z.object({ ...edit, id, document_revision: revision, enabled: z.boolean() }).strict(),
  list_memory_candidates: z.object({}).strict(),
  scan_memory_candidates: z.object({
    request_key: key.optional(),
    lang: z.enum(["ko", "en"]).optional(),
    local_candidates: z.array(localMemoryCandidate).max(20).optional(),
  }).strict(),
  resolve_memory_candidate: z.object({
    ...edit,
    id,
    decision: z.enum(["approve", "dismiss"]),
    title: title.optional(),
    body: text.optional(),
  }).strict(),
  prepare_github: z.object(githubLookup).strict(),
  save_github: z.object({ ...githubLookup, title: z.string().trim().min(1).max(512), state: z.enum(["open", "closed", "merged"]) }).strict(),
  get_project_context: z.object({}).strict(),
  get_context_document: z.object({ id }).strict(),
  get_decision: z.object({ id }).strict(),
  list_tasks: z.object({}).strict(),
  request_work: z.object({ ...write, recipient_account_id: id, title, description: description.default(""),
    resources: task.resources.optional(), review_task_id: id.optional(), depends_on_task_id: id.optional() }).strict(),
  respond_work_request: z.object({ ...confirmation, ...edit, id, decision: z.enum(["accept", "decline", "cancel"]),
    note: z.string().trim().max(1000).default("") }).strict(),
  get_task_brief: z.object({ id }).strict(),
  start_work: z.object({ ...confirmation, ...write, title, description: description.default(""), resources: task.resources,
    source_handoff_id: id.optional(), evidence: evidence.optional() }).strict(),
  finish_work: z.object({ ...edit, id, result: text, status: z.enum(["blocked", "done", "cancelled"]),
    links: links.default([]), handoff: handoffSchema.omit({ result: true }).optional() }).strict(),
  report_detection: z.object({ session: z.string().uuid(), repo_id: resourceSchema.shape.repo_id,
    paths: z.array(resourceSchema.shape.path.refine(shareable)).max(20), truncated: z.boolean() }).strict(),
  report_git_scope: z.object({ id, expected_revision: revision, repo_id: resourceSchema.shape.repo_id,
    paths: z.array(resourceSchema.shape.path).max(100), truncated: z.boolean() }).strict(),
  check_scope_overlap: z.object({ resources: z.array(resourceSchema).min(1).max(20), exclude_task_id: id.optional() }).strict(),
  create_task: z.object({ ...confirmation, ...write, ...task, source_handoff_id: id.optional(),
    description: description.default(""), status: status.default("planned"), links: links.default([]) }).strict(),
  update_task: z.object({ ...confirmation, ...edit, id, ...task,
    description: description.optional(), status: status.optional(), links: links.optional() }).strict(),
  append_task_entry: z.object({ ...confirmation, ...edit, id, kind: z.enum(["result", "handoff", "proposal"]), body: text, links: links.default([]),
    handoff: handoffSchema.optional(), task_status: z.enum(states).optional() }).strict(),
  propose_change: z.object({ ...write, kind: z.enum(["goal", "document", "decision"]), target_id: id.optional(),
    expected_revision: revision.optional(), title, body: text, assignee_account_id: id.nullable().optional(), ...provenance }).strict(),
  save_goal: z.object({ ...edit, body: text }).strict(),
  save_document: z.object({ ...write, id: id.optional(), expected_revision: revision.optional(), title, body: text, ...provenance }).strict(),
  list_document_versions: z.object({ id }).strict(),
  restore_document: z.object({ ...edit, id, source_revision: id, reason: z.string().trim().min(1).max(2000) }).strict(),
  resolve_proposal: z.object({ ...edit, id, status: z.enum(["approved", "rejected"]), reason: z.string().trim().min(1).max(2000).optional() }).strict(),
  get_connection_summary: z.object({}).strict(),
  list_connections: z.object({}).strict(),
  issue_connection: z.object({ ...write, label: title, document_ids: z.array(id).max(100), decision_ids: z.array(id).max(100),
    expires_at: z.string().datetime() }).strict(),
  revoke_connection: z.object({ ...edit, id }).strict(),
  list_audit: z.object({}).strict(),
};

// Personal notes can become tasks before a repository or path is known.
const personalSchemas = {
  create_task: projectSchemas.create_task.extend({ resources: z.array(resourceSchema).max(20) }),
  update_task: projectSchemas.update_task.extend({ resources: z.array(resourceSchema).max(20) }),
};

export class ProjectError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => { throw new ProjectError(status, message); };
const sha = (value) => createHash("sha256").update(value).digest("hex");
const stable = (v) => JSON.stringify(v, (_, value) => value && !Array.isArray(value) && typeof value === "object"
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);

export function projectStoreMethods(db, clock, atomic) {
  const get = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  const all = (table, projectId) => db.prepare(`SELECT * FROM ${table} WHERE project_id = ? ORDER BY id`).all(projectId);
  const JSON_FIELDS = new Set([
    "resources", "links", "document_ids", "decision_ids",
    "evidence", "handoff", "returned_refs", "git_scope",
  ]);
  const decode = (row) => row && Object.fromEntries(Object.entries(row).map(([k, v]) =>
    [k, JSON_FIELDS.has(k) && typeof v === "string" ? JSON.parse(v) : v]));
  const member = (accountId, projectId) => db.prepare(`SELECT a.id,a.role FROM team_accounts a JOIN channel_members m ON a.id = m.account_id
    WHERE a.id = ? AND a.is_member = 1 AND m.channel_id = ?`).get(accountId, projectId);
  const audit = (p, action, target, outcome, refs = []) => db.prepare(`INSERT INTO project_audit
    (project_id, account_id, connection_id, action, target_id, outcome, created_at, returned_refs) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(p.projectId, p.accountId ?? null, p.connectionId ?? null, action, target ?? null, outcome, clock(), JSON.stringify(refs));
  function contextItem(kind, row) {
    if (!row) return null;
    return { ...decode(row), context_ref: { kind, project_id: row.project_id, source_id: row.id ?? row.document_id ?? row.project_id,
      revision: row.revision ?? null, updated_at: row.updated_at ?? row.created_at,
      state: kind === "decision" && row.status === "superseded" ? "superseded" : "current" } };
  }
  function returnedRefs(result, projectId) {
    const refs = new Map();
    function visit(value) {
      if (!value || typeof value !== "object") return;
      if (value.context_ref) {
        const ref = value.context_ref;
        refs.set(stable(ref), ref);
      } else if (value.permitted === false && Number.isSafeInteger(value.id)) {
        const ref = { kind: "decision_reference", project_id: projectId, source_id: value.id, revision: null, updated_at: null, state: "not_permitted" };
        refs.set(stable(ref), ref);
      }
      for (const [key, child] of Object.entries(value)) if (key !== "context_ref") visit(child);
    }
    visit(result);
    return [...refs.values()];
  }
  function authenticate(auth, projectId) {
    if (auth.bearer !== undefined) {
      const row = typeof auth.bearer === "string" && /^[a-f0-9]{64}$/.test(auth.bearer)
        ? db.prepare("SELECT * FROM ai_connections WHERE token_hash = ?").get(sha(auth.bearer)) : null;
      if (!row || row.project_id !== projectId) fail(403, "접근할 수 없습니다.");
      if (row.revoked_at || !unexpired(row.expires_at, clock()) || !member(row.account_id, projectId)) fail(403, "연결을 사용할 수 없습니다.");
      const connection = decode(row);
      return { projectId, accountId: row.account_id, connectionId: row.id, connection };
    }
    if (!member(auth.accountId, projectId)) fail(403, "접근할 수 없습니다.");
    return { projectId, accountId: auth.accountId, connectionId: null };
  }
  function visible(p, table, targetId) {
    const row = get(table, targetId);
    if (!row || row.project_id !== p.projectId) fail(404, "항목을 볼 수 없습니다.");
    if (p.connection) {
      const permitted = table === "project_documents" ? p.connection.document_ids
        : table === "project_decisions" ? p.connection.decision_ids : null;
      if (permitted && !permitted.includes(targetId)) fail(404, "항목을 볼 수 없습니다.");
    }
    return decode(row);
  }
  const human = (p) => { if (p.connection) fail(403, "사람만 바꿀 수 있습니다."); };
  const approver = (p) => {
    human(p);
    if (!["owner", "approver"].includes(member(p.accountId, p.projectId)?.role)) fail(403, "소유자 또는 승인자만 확정할 수 있습니다.");
  };
  const checkRevision = (row, expected) => {
    if ((row?.revision ?? 0) !== expected) fail(409, "다른 수정이 있습니다. 초안을 보관하고 다시 읽어 주세요.");
  };
  function provenanceFor(p, a, old = {}) {
    const value = Object.fromEntries(Object.keys(provenance).map((name) => [name,
      a[name] !== undefined ? a[name] : old[name] ?? (name === "evidence" ? [] : name === "blocked_reason" ? "" : null)]));
    if ((value.origin_message_id || value.origin_thread_id) && value.origin_channel_id === null) value.origin_channel_id = p.projectId;
    if (value.origin_channel_id !== null && (value.origin_channel_id !== p.projectId || !member(p.accountId, value.origin_channel_id))) fail(400, "출처는 현재 프로젝트 채널이어야 합니다.");
    const message = (messageId) => {
      const row = get("messages", messageId);
      if (!row || row.channel_id !== p.projectId) fail(400, "출처 메시지를 사용할 수 없습니다.");
      return row;
    };
    if (value.origin_thread_id !== null && message(value.origin_thread_id).thread_id !== null) fail(400, "출처 스레드에는 부모 메시지 번호가 필요합니다.");
    if (value.origin_message_id !== null) {
      const row = message(value.origin_message_id);
      if (value.origin_thread_id !== null && row.id !== value.origin_thread_id && row.thread_id !== value.origin_thread_id) fail(400, "메시지와 스레드가 다릅니다.");
    }
    for (const ref of value.evidence) {
      if (ref.kind === "document") visible(p, "project_documents", ref.id);
      else if (ref.kind === "decision") visible(p, "project_decisions", ref.id);
      else if (ref.kind === "thread" && message(ref.id).thread_id !== null) fail(400, "근거 스레드에는 부모 메시지 번호가 필요합니다.");
      // Attaching evidence never performs a network lookup.
    }
    return value;
  }
  function attachProvenance(table, rowId, value) {
    return decode(db.prepare(`UPDATE ${table} SET origin_channel_id=?,origin_message_id=?,origin_thread_id=?,evidence=?,blocked_reason=? WHERE id=? RETURNING *`)
      .get(value.origin_channel_id, value.origin_message_id, value.origin_thread_id, JSON.stringify(value.evidence), value.blocked_reason, rowId));
  }

  // Every domain runs inside projectRequest's authentication, replay and audit transaction.
  const services = { db, clock, all, decode, visible, member, contextItem, fail, human, approver,
    checkRevision, provenanceFor, attachProvenance, sha };
  const detections = projectDetections(services);
  services.detections = detections;
  const documentActions = projectDocuments(services);
  const decisionsDomain = projectDecisions(services, documentActions);
  const { actions: decisionActions, target, decisionIndex, decisionWithChain } = decisionsDomain;
  const knowledge = projectKnowledge(services, decisionsDomain, documentActions);
  const { actions: taskActions, ownTask, handoffSource, checkResponder, conflictsFor } = projectTasks(services, knowledge);
  const actions = {
    report_detection: detections.report,
    ...taskActions, ...documentActions, ...decisionActions, ...projectConnections(services), ...knowledge.actions,
    get_decision(p, a) {
      const decision = decisionActions.get_decision(p, a);
      return { ...decision, affected_tasks: knowledge.affected(p, decision) };
    },
    get_project_context(p) {
      const documents = all("project_documents", p.projectId).filter((r) => !p.connection || p.connection.document_ids.includes(r.id));
      const decisionRecords = all("project_decisions", p.projectId);
      const indexedDecisions = decisionIndex(decisionRecords);
      const decisions = decisionRecords.filter((r) => !p.connection || p.connection.decision_ids.includes(r.id));
      return { project_id: p.projectId, rules: knowledge.rules(p), project_memory: knowledge.memory(p), project: db.prepare("SELECT id,name FROM channels WHERE id=?").get(p.projectId),
        access: { account_id: p.accountId, connection_id: p.connectionId, expires_at: p.connection?.expires_at ?? null,
          document_ids: p.connection?.document_ids ?? documents.map((r) => r.id), decision_ids: p.connection?.decision_ids ?? decisions.map((r) => r.id),
          shared: ["goal", "tasks", "task_entries", "work_requests"], writes: p.connection ? ["own_connection_tasks", "own_task_entries", "work_requests", "change_proposals"] : ["human_project_content", "tasks", "work_requests", "change_proposals", "own_connections"],
          excluded: ["chat_body", "private_drafts", "global_board", "unpermitted_documents", "unpermitted_decisions"] },
        goal: contextItem("goal", db.prepare("SELECT * FROM project_goals WHERE project_id = ?").get(p.projectId)),
        documents: documents.map((r) => contextItem("document", r)), decisions: decisions.map((r) => decisionWithChain(p, r, indexedDecisions)), tasks: all("project_tasks", p.projectId).map((r) => contextItem("task", r)),
        ...(!p.connection ? { role: member(p.accountId, p.projectId).role, proposals: all("project_proposals", p.projectId).map((r) => contextItem("proposal", r)),
          memory_candidates: knowledge.memoryCandidates(p),
          members: db.prepare(`SELECT a.id, a.username, a.role FROM team_accounts a JOIN channel_members m ON a.id=m.account_id
            WHERE a.is_member=1 AND m.channel_id=?`).all(p.projectId) } : {}) };
    },
    list_audit(p) {
      human(p);
      const rows = db.prepare("SELECT * FROM project_audit WHERE project_id=? ORDER BY id DESC LIMIT 100").all(p.projectId);
      return { audit: rows.map((r) => contextItem("audit", r)) };
    },
  };

  // A saved write receipt must never cache an AI connection's readable document bodies.
  // Rebuild the brief under current permissions, even on an idempotent retry.
  function withBrief(p, action, result) {
    if (p.connection && result.task && ["start_work", "respond_work_request"].includes(action)) {
      return { ...result, brief: taskActions.get_task_brief(p, { id: result.task.id }) };
    }
    return result;
  }

  const activity = db.prepare(`SELECT MAX(id) AS latest FROM project_audit WHERE project_id=?
    AND ${taskActivity}`);
  return {
    taskVersion(projectId) {
      return sha(JSON.stringify([activity.get(projectId).latest, detections.list(projectId)]));
    },
    verifyProjectBearer(bearer, projectId) {
      try { authenticate({ bearer }, projectId); }
      catch (error) {
        if (error instanceof ProjectError) this.recordProjectDenial({ bearer }, projectId, error.status);
        throw error;
      }
    },
    recordProjectDenial(auth, projectId, status) {
      let p = { projectId };
      if (typeof auth.bearer === "string" && /^[a-f0-9]{64}$/.test(auth.bearer)) {
        const row = db.prepare("SELECT id,account_id,project_id FROM ai_connections WHERE token_hash=?").get(sha(auth.bearer));
        if (row?.project_id === projectId) p = { ...p, accountId: row.account_id, connectionId: row.id };
      } else if (member(auth.accountId ?? null, projectId)) p.accountId = auth.accountId;
      atomic(() => audit(p, "http_reject", undefined, `denied:${status}`));
    },
    projectRequest(auth, projectId, action, input = {}) {
      let p = { projectId }; let a;
      try {
        return atomic(() => {
          // Authentication and scope checks run again after an HTTP body has arrived.
          p = authenticate(auth, projectId);
          const schema = auth.personal && !p.connectionId && Object.hasOwn(personalSchemas, action)
            ? personalSchemas[action] : projectSchemas[action];
          const parsed = schema?.safeParse(input);
          if (!parsed?.success) fail(400, "입력 형식이 맞지 않습니다.");
          a = parsed.data;
          // Check current object authority BEFORE replaying a saved response.
          if (["get_context_document", "save_document", "restore_document", "list_document_versions"].includes(action) && a.id !== undefined) {
            visible(p, "project_documents", a.id);
          }
          if (action === "get_decision") {
            visible(p, "project_decisions", a.id);
          }
          if (action === "respond_work_request") checkResponder(p, a);
          if (["update_task", "append_task_entry", "finish_work", "report_git_scope"].includes(action)) ownTask(p, visible(p, "project_tasks", a.id));
          if (["create_task", "start_work"].includes(action) && a.source_handoff_id !== undefined) {
            handoffSource(p, a.source_handoff_id, a.owner_account_id ?? p.accountId);
          }
          if (action === "propose_change") {
            target(p, a);
            if (a.assignee_account_id !== undefined) {
              human(p);
              if (a.kind !== "decision" || (a.assignee_account_id !== null && !member(a.assignee_account_id, p.projectId))) fail(400, "현재 프로젝트에 속한 담당자를 선택하세요.");
            }
          }
          if (action === "resolve_memory_candidate") visible(p, "project_memory_candidates", a.id);
          if (["save_goal", "save_document", "restore_document", "list_document_versions", "resolve_proposal", "issue_connection", "revoke_connection", "list_connections", "list_audit", "list_memory_candidates", "scan_memory_candidates", "resolve_memory_candidate"].includes(action)) human(p);
          if (action === "resolve_proposal" || action === "set_rule" || action === "set_memory" || (action === "resolve_memory_candidate" && a.decision === "approve")) approver(p);
          if (action === "set_rule" || action === "set_memory") visible(p, "project_documents", a.id);
          const actor = p.connectionId ? `ai:${p.connectionId}` : `human:${p.accountId}`;
          // Older task updates stored creation defaults, so omitted fields were
          // indistinguishable from explicit resets. Version new requests to keep those distinct.
          // A confirmation retries the original write with the same request key.
          const { confirm_overlap, ...payload } = a;
          const fingerprint = sha(stable({ projectId, action, a: payload, version: action === "update_task" ? 2 : undefined }));
          if (a.request_key) {
            const previous = db.prepare("SELECT * FROM project_requests WHERE actor=? AND request_key=?").get(actor, a.request_key);
            if (previous) {
              if (previous.fingerprint !== fingerprint) {
                const legacy = action === "update_task" && sha(stable({ projectId, action,
                  a: { description: "", status: "planned", links: [], ...a } }));
                if (previous.fingerprint !== legacy) fail(409, "다른 요청에 쓴 키입니다.");
              }
              if (action === "issue_connection") {
                const receipt = JSON.parse(previous.result);
                const connection = visible(p, "ai_connections", receipt.id);
                if (connection.account_id !== p.accountId || connection.revoked_at || !unexpired(connection.expires_at, clock())) {
                  fail(403, "연결을 사용할 수 없습니다.");
                }
                for (const id of connection.document_ids) visible(p, "project_documents", id);
                for (const id of connection.decision_ids) visible(p, "project_decisions", id);
              }
              const result = JSON.parse(previous.result);
              if (action === "respond_work_request" && result.task) {
                ownTask(p, visible(p, "project_tasks", result.task.id));
              }
              if (action === "start_work") {
                const current = visible(p, "project_tasks", result.task.id);
                ownTask(p, current);
                checkRevision(current, result.task.revision);
              }
              const response = withBrief(p, action, result);
              audit(p, action, a.id, "replay", returnedRefs(response, p.projectId));
              return response;
            }
          }
          // Check after replay, under the same write lock as task creation.
          const conflicts = conflictsFor(p, action, a);
          if (conflicts.length) {
            const token = sha(stable({ actor, fingerprint, conflicts }));
            if (confirm_overlap !== token) {
              const error = new ProjectError(409, "진행 중인 작업과 경로가 겹칩니다. 담당자와 범위를 조율하세요.");
              error.conflict = { code:"SCOPE_CONFLICT", conflicts, confirm_overlap:token };
              throw error;
            }
          }
          const result = actions[action](p, a, [clock(), p.accountId]);
          authenticate(auth, projectId);
          if (a.request_key) {
            // A connection secret is shown once; retries return only its receipt.
            const saved = action === "issue_connection" ? { id: result.id, revision: result.revision, expires_at: result.expires_at, token: null } : result;
            db.prepare("INSERT INTO project_requests VALUES(?,?,?,?)").run(actor, a.request_key, fingerprint, JSON.stringify(saved));
          }
          const response = withBrief(p, action, result);
          if (action !== "report_detection") audit(p, action, a.id ?? result.id ?? result.request?.id ?? result.task?.id, "ok", returnedRefs(response, p.projectId));
          return response;
        });
      } catch (error) {
        // The failed write is rolled back; denial metadata survives separately.
        if (error instanceof ProjectError) {
          if (p.accountId === undefined && typeof auth.bearer === "string" && /^[a-f0-9]{64}$/.test(auth.bearer)) {
            const row = db.prepare("SELECT id,account_id,project_id FROM ai_connections WHERE token_hash=?").get(sha(auth.bearer));
            if (row?.project_id === projectId) p = { ...p, accountId: row.account_id, connectionId: row.id };
          }
          atomic(() => audit(p, action, undefined, `denied:${error.status}`));
        }
        throw error;
      }
    },
  };
}
