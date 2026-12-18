import { overlaps } from "./handoff.js";

function effectiveScope(task) {
  const git = task.git_scope;
  return git && task.status === "active" ? task.resources.concat(git.paths.map(path => ({
    repo_id: git.repo_id, kind: "file", path,
  }))) : task.resources;
}

export function projectTasks({ db, detections, all, decode, visible, contextItem, member, fail, checkRevision, provenanceFor, attachProvenance }, knowledge) {
  const ownTask = (p, row) => {
    if (p.connection && (row.owner_account_id !== p.accountId || row.creator_connection_id !== p.connectionId)) {
      fail(403, "이 연결의 작업만 바꿀 수 있습니다.");
    }
  };
  function warnings(p, resources, exclude, activeOnly = false) {
    const candidates = db.prepare(`SELECT t.id,t.project_id,t.owner_account_id,t.title,t.revision,t.updated_at,
      t.resources,t.status,t.git_scope,a.username,
      EXISTS(SELECT 1 FROM project_work_requests w WHERE w.task_id=t.id AND w.review_task_id IS NOT NULL) AS review
      FROM project_tasks t LEFT JOIN team_accounts a ON a.id=t.owner_account_id
      WHERE ${activeOnly ? "t.project_id=? AND t.status='active'" : "t.status IN ('planned','active','blocked')"}
      ORDER BY t.id`).all(...(activeOnly ? [p.projectId] : []));
    const matches = []; let hidden = false;
    for (const row of candidates) {
      if (row.id === exclude) continue;
      const task = decode(row);
      const scope = effectiveScope(task);
      const paths = scope.flatMap((other, index) => {
        const source = index < task.resources.length ? "declared" : "git";
        // A review can read the implementation scope. Actual Git changes still count.
        if (row.review && source === "declared") return [];
        const requested = resources.find(r => overlaps(r, other));
        return requested ? [{repo_id:requested.repo_id, path:requested.path, other_path:other.path,
          kind:other.kind, source}] : [];
      });
      if (!paths.length) continue;
      if (row.project_id !== p.projectId) { hidden = true; continue; }
      matches.push(contextItem("task", { id: row.id, project_id: row.project_id, revision: row.revision,
        updated_at: row.updated_at, title: row.title, status:row.status, owner_account_id: row.owner_account_id,
        owner: member(row.owner_account_id,p.projectId) ? row.username : null, matches:paths }));
    }
    return { tasks: matches, hidden_overlap: hidden, warning_only: !matches.some(t=>t.status==="active") };
  }
  function conflictsFor(p, action, a) {
    let resources, exclude;
    if (action==="start_work" || (action==="create_task" && a.status==="active")) {
      resources=a.resources;
    } else if (action==="respond_work_request" && a.decision==="accept") {
      const request=checkResponder(p,a);
      checkRevision(request,a.expected_revision);
      if (request.status!=="pending" || request.review_task_id) return [];
      resources=request.resources;
    } else if (action==="update_task" || (action==="append_task_entry" && a.task_status==="active")) {
      const row=visible(p,"project_tasks",a.id);
      checkRevision(row,a.expected_revision);
      if ((a.status ?? a.task_status ?? row.status)!=="active") return [];
      exclude=row.id;
      resources=a.resources ?? row.resources;
      if (row.status==="active" && (a.owner_account_id ?? row.owner_account_id)===row.owner_account_id) {
        resources=resources.filter(r=>!row.resources.some(old=>old.repo_id===r.repo_id && old.kind===r.kind && old.path===r.path));
      }
    }
    if (!resources?.length) return [];
    return warnings(p,resources,exclude,true).tasks;
  }
  const entryItem = (row) => ({ ...contextItem("task_entry", row), structured_handoff: Boolean(row.handoff) });
  function handoffSource(p, entryId, owner) {
    const entry = visible(p, "project_task_entries", entryId);
    if (entry.kind !== "handoff" || !entry.handoff || entry.handoff.next_account_id !== owner || owner !== p.accountId) fail(403, "지정된 다음 담당자가 자기 후속 작업만 만들 수 있습니다.");
    if (!member(owner, p.projectId)) fail(403, "다음 담당자가 현재 프로젝트 소속이 아닙니다.");
    return entry;
  }

  function checkResponder(p, a) {
    const row = visible(p, "project_work_requests", a.id);
    const allowed = a.decision === "cancel"
      ? row.requester_account_id === p.accountId && (!p.connection || p.connectionId === row.creator_connection_id)
      : row.recipient_account_id === p.accountId;
    if (!allowed) fail(403, "이 요청에 응답할 권한이 없습니다.");
    return row;
  }
  const requestItem = row => contextItem("work_request", row);
  // The request stays accepted even after the review finishes. Return the
  // review's current status and latest result to the original task owner.
  const reviewResult = db.prepare(`SELECT * FROM project_task_entries
    WHERE project_id=? AND task_id=? AND (kind='result' OR handoff IS NOT NULL)
    ORDER BY id DESC LIMIT 1`);
  function briefRequest(p, originalId, row) {
    const request = requestItem(row);
    if (row.review_task_id !== originalId || !row.task_id) return request;
    const { id, project_id, title, status, revision, updated_at, owner_account_id } = visible(p, "project_tasks", row.task_id);
    const latest = reviewResult.get(p.projectId, id);
    request.review = contextItem("task", { id, project_id, title, status, revision, updated_at, owner_account_id,
      latest_result: latest ? entryItem(latest) : null });
    return request;
  }
  const actions = {
    request_work(p, a, [time]) {
      if (a.recipient_account_id === p.accountId || !member(a.recipient_account_id, p.projectId)) {
        fail(400, "같은 프로젝트의 다른 팀원을 선택하세요.");
      }
      const review = a.review_task_id && visible(p, "project_tasks", a.review_task_id);
      if (a.depends_on_task_id) visible(p, "project_tasks", a.depends_on_task_id);
      // A review can inherit the target's declared paths, never its Git snapshot.
      const resources = a.resources ?? review?.resources;
      if (!resources) fail(400, "요청할 작업 범위를 입력하세요.");
      const row = db.prepare(`INSERT INTO project_work_requests
        (project_id,requester_account_id,creator_connection_id,recipient_account_id,title,description,resources,
         review_task_id,depends_on_task_id,created_at,updated_at,updated_by)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(p.projectId, p.accountId, p.connectionId,
          a.recipient_account_id, a.title, a.description, JSON.stringify(resources), a.review_task_id ?? null,
          a.depends_on_task_id ?? null, time, time, p.accountId);
      return { request: requestItem(row) };
    },
    respond_work_request(p, a, meta) {
      const row = checkResponder(p, a);
      checkRevision(row, a.expected_revision);
      if (row.status !== "pending") fail(409, "이미 처리한 요청입니다.");
      const status = { accept: "accepted", decline: "declined", cancel: "cancelled" }[a.decision];
      let work;
      if (status === "accepted") {
        if (!member(row.requester_account_id, p.projectId)) fail(409, "요청자가 프로젝트에서 나갔습니다.");
        if (row.depends_on_task_id && visible(p, "project_tasks", row.depends_on_task_id).status !== "done") {
          fail(409, "선행 작업이 완료되면 수락할 수 있습니다.");
        }
        // The enclosing project transaction commits the request, work, audit and replay receipt together.
        work = actions.start_work(p, { title: row.title, description: row.description, resources: row.resources }, meta);
      }
      const updated = db.prepare(`UPDATE project_work_requests SET status=?,task_id=?,response_note=?,
        revision=revision+1,updated_at=?,updated_by=? WHERE id=? RETURNING *`)
        .get(status, work?.task.id ?? null, a.note, ...meta, row.id);
      return { request: requestItem(updated), ...work };
    },
    get_task_brief(p, { id }) {
      const row = visible(p, "project_tasks", id);
      const origin = row.source_handoff_id ? visible(p, "project_task_entries", row.source_handoff_id) : null;
      const entries = db.prepare("SELECT * FROM project_task_entries WHERE project_id=? AND task_id=? ORDER BY id DESC")
        .all(p.projectId, id).map(entryItem);
      const requests = db.prepare(`SELECT * FROM project_work_requests WHERE project_id=? AND (task_id=? OR review_task_id=?) ORDER BY id`)
        .all(p.projectId, id, id).map(request => briefRequest(p, id, request));
      return { task: contextItem("task", row), work_requests: requests, source_handoff: origin && entryItem(origin),
        entries: entries.slice(0, 5), ...knowledge.brief(p, row, origin, entries, requests),
        goal: contextItem("goal", db.prepare("SELECT * FROM project_goals WHERE project_id=?").get(p.projectId)),
        overlaps: { ...warnings(p, effectiveScope(row), id), ...detections.matching(p, effectiveScope(row)) } };
    },
    start_work(p, a, meta) {
      return actions.create_task(p, { ...a, status: "active", links: [] }, meta);
    },
    finish_work(p, a, meta) {
      const row = visible(p, "project_tasks", a.id);
      ownTask(p, row);
      checkRevision(row, a.expected_revision);
      if (!["active", "blocked"].includes(row.status)) fail(409, "다른 수정이 있습니다. 초안을 보관하고 다시 읽어 주세요.");
      const entry = actions.append_task_entry(p, { ...a, kind: a.handoff ? "handoff" : "result", body: a.result,
        handoff: a.handoff && { ...a.handoff, result: a.result }, task_status: a.status }, meta, true);
      db.prepare("UPDATE project_tasks SET blocked_reason=? WHERE id=?")
        .run(a.status === "blocked" ? (a.handoff?.blocked_points || a.result).slice(0, 2000) : "", a.id);
      return { ...entry, status: a.status };
    },
    report_git_scope(p, a, [time]) {
      if (!p.connection) fail(403, "이 연결로 접근할 수 없습니다.");
      const row = visible(p, "project_tasks", a.id);
      ownTask(p, row);
      checkRevision(row, a.expected_revision);
      if (row.status !== "active" || !row.resources.some(r => r.repo_id === a.repo_id)) fail(403, "이 연결로 접근할 수 없습니다.");
      const scope = { repo_id: a.repo_id, paths: [...new Set(a.paths)], truncated: a.truncated, reported_at: time };
      // A Git observation must not invalidate a teammate's open task editor.
      db.prepare("UPDATE project_tasks SET git_scope=? WHERE id=?").run(JSON.stringify(scope), a.id);
      return { reported_at: time, overlaps: warnings(p, effectiveScope({ ...row, git_scope: scope }), a.id) };
    },
    list_tasks(p) {
      const requests = all("project_work_requests", p.projectId).map(requestItem);
      const tasks = all("project_tasks", p.projectId).map(row => ({ ...contextItem("task", row), entries: [] }));
      const byId = new Map(tasks.map(task => [task.id, task]));
      for (const entry of all("project_task_entries", p.projectId)) byId.get(entry.task_id)?.entries.push(entryItem(entry));
      const ids = knowledge.decisionIds(p, tasks, requests);
      const snapshots = Map.groupBy(all("project_github", p.projectId), row => row.task_id);
      return { detections: detections.list(p.projectId), work_requests: requests, tasks: tasks.map(task => ({
        ...task, decision_ids: ids.get(task.id), github: knowledge.github(p, task, task.entries, snapshots.get(task.id) ?? []),
      })) };
    },
    check_scope_overlap(p, a) {
      if (a.exclude_task_id !== undefined) visible(p, "project_tasks", a.exclude_task_id);
      return { ...warnings(p, a.resources, a.exclude_task_id), ...detections.matching(p, a.resources) };
    },
    create_task(p, a, meta) {
      const owner = a.owner_account_id ?? p.accountId;
      if (p.connection && owner !== p.accountId) fail(403, "담당 계정을 바꿀 수 없습니다.");
      if (!member(owner, p.projectId)) fail(400, "담당 계정을 사용할 수 없습니다.");
      if (a.source_handoff_id !== undefined) handoffSource(p, a.source_handoff_id, owner);
      const source = provenanceFor(p, a);
      const row = db.prepare(`INSERT INTO project_tasks(project_id,owner_account_id,creator_connection_id,title,description,resources,status,links,revision,updated_at,updated_by)
        VALUES(?,?,?,?,?,?,?,?,1,?,?) RETURNING *`).get(p.projectId, owner, p.connectionId, a.title, a.description, JSON.stringify(a.resources), a.status, JSON.stringify(a.links), ...meta);
      if (a.source_handoff_id !== undefined) db.prepare("UPDATE project_tasks SET source_handoff_id=? WHERE id=?").run(a.source_handoff_id, row.id);
      return { task: contextItem("task", attachProvenance("project_tasks", row.id, source)), overlaps: warnings(p, a.resources, row.id) };
    },
    update_task(p, a, meta) {
      const row = visible(p, "project_tasks", a.id); ownTask(p, row); checkRevision(row, a.expected_revision);
      const owner = a.owner_account_id ?? row.owner_account_id;
      if (p.connection && owner !== p.accountId) fail(403, "담당 계정을 바꿀 수 없습니다.");
      if (!member(owner, p.projectId)) fail(400, "담당 계정을 사용할 수 없습니다.");
      const source = provenanceFor(p, a, row);
      const updated = db.prepare(`UPDATE project_tasks SET git_scope=NULL,owner_account_id=?,title=?,description=?,resources=?,status=?,links=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? RETURNING *`)
        .get(owner, a.title, a.description ?? row.description, JSON.stringify(a.resources),
          a.status ?? row.status, JSON.stringify(a.links ?? row.links), ...meta, a.id);
      return { task: contextItem("task", attachProvenance("project_tasks", updated.id, source)), overlaps: warnings(p, a.resources, a.id) };
    },
    append_task_entry(p, a, meta, finishing = false) {
      const row = visible(p, "project_tasks", a.id); ownTask(p, row); checkRevision(row, a.expected_revision);
      if (!finishing && (a.handoff || a.task_status) && a.kind !== "handoff") fail(400, "구조화 인계와 상태 변경은 인계 기록에서만 받습니다.");
      if (a.handoff) {
        if (!member(a.handoff.next_account_id, p.projectId)) fail(400, "다음 담당자는 현재 프로젝트 소속이어야 합니다.");
        provenanceFor(p, { evidence: a.handoff.evidence });
      }
      const entry = db.prepare(`INSERT INTO project_task_entries(project_id,task_id,kind,body,links,revision,updated_at,updated_by,handoff,creator_connection_id)
        VALUES(?,?,?,?,?,1,?,?,?,?) RETURNING *`).get(p.projectId, a.id, a.kind, a.body, JSON.stringify(a.links), ...meta, a.handoff ? JSON.stringify(a.handoff) : null, p.connectionId);
      db.prepare("UPDATE project_tasks SET status=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=?").run(a.task_status ?? row.status, ...meta, a.id);
      return { entry: entryItem(entry), task_revision: row.revision + 1 };
    },
  };
  return { actions, ownTask, handoffSource, checkResponder, conflictsFor };
}
