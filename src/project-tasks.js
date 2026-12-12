const overlaps = (a, b) => a.repo_id === b.repo_id && (a.path === b.path
  || (a.kind === "dir" && b.path.startsWith(`${a.path}/`)) || (b.kind === "dir" && a.path.startsWith(`${b.path}/`)));

export function projectTasks({ db, all, visible, contextItem, member, fail, checkRevision, provenanceFor, attachProvenance }) {
  const ownTask = (p, row) => {
    if (p.connection && (row.owner_account_id !== p.accountId || row.creator_connection_id !== p.connectionId)) {
      fail(403, "이 연결의 작업만 바꿀 수 있습니다.");
    }
  };
  function warnings(p, resources, exclude) {
    const candidates = db.prepare("SELECT * FROM project_tasks WHERE status IN ('planned','active','blocked')").all();
    const matches = []; let hidden = false;
    for (const row of candidates) {
      if (row.id === exclude) continue;
      if (!JSON.parse(row.resources).some((b) => resources.some((a) => overlaps(a, b)))) continue;
      if (row.project_id === p.projectId) matches.push(contextItem("task", { id: row.id, project_id: row.project_id, revision: row.revision,
        updated_at: row.updated_at, title: row.title, owner_account_id: row.owner_account_id }));
      else hidden = true;
    }
    return { tasks: matches, hidden_overlap: hidden, warning_only: true };
  }
  const entryItem = (row) => ({ ...contextItem("task_entry", row), structured_handoff: Boolean(row.handoff) });
  function handoffSource(p, entryId, owner) {
    const entry = visible(p, "project_task_entries", entryId);
    if (entry.kind !== "handoff" || !entry.handoff || entry.handoff.next_account_id !== owner || owner !== p.accountId) fail(403, "지정된 다음 담당자가 자기 후속 작업만 만들 수 있습니다.");
    if (!member(owner, p.projectId)) fail(403, "다음 담당자가 현재 프로젝트 소속이 아닙니다.");
    return entry;
  }

  const actions = {
    list_tasks(p) {
      return { tasks: all("project_tasks", p.projectId).map((r) => ({ ...contextItem("task", r),
        entries: db.prepare("SELECT * FROM project_task_entries WHERE task_id = ? ORDER BY id").all(r.id).map(entryItem) })) };
    },
    check_scope_overlap(p, a) {
      if (a.exclude_task_id !== undefined) visible(p, "project_tasks", a.exclude_task_id);
      return warnings(p, a.resources, a.exclude_task_id);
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
      const updated = db.prepare(`UPDATE project_tasks SET owner_account_id=?,title=?,description=?,resources=?,status=?,links=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? RETURNING *`)
        .get(owner, a.title, a.description ?? row.description, JSON.stringify(a.resources),
          a.status ?? row.status, JSON.stringify(a.links ?? row.links), ...meta, a.id);
      return { task: contextItem("task", attachProvenance("project_tasks", updated.id, source)), overlaps: warnings(p, a.resources, a.id) };
    },
    append_task_entry(p, a, meta) {
      const row = visible(p, "project_tasks", a.id); ownTask(p, row); checkRevision(row, a.expected_revision);
      if ((a.handoff || a.task_status) && a.kind !== "handoff") fail(400, "구조화 인계와 상태 변경은 인계 기록에서만 받습니다.");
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
  return { actions, ownTask, handoffSource };
}
