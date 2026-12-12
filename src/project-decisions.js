export function projectDecisions({ db, all, member, visible, contextItem, fail, approver, checkRevision, provenanceFor, attachProvenance }, documents) {
  function target(p, a) {
    if (a.kind === "goal") {
      if (a.target_id !== undefined) fail(400, "목표에는 번호를 지정하지 않습니다.");
      return db.prepare("SELECT * FROM project_goals WHERE project_id = ?").get(p.projectId);
    }
    if (a.kind === "document" && a.target_id === undefined) fail(400, "문서 번호가 필요합니다.");
    return a.target_id === undefined ? null : visible(p, a.kind === "document" ? "project_documents" : "project_decisions", a.target_id);
  }
  function decisionIndex(records) {
    return { byId: new Map(records.map((record) => [record.id, record])),
      successor: new Map(records.filter((record) => record.replaces_id !== null).map((record) => [record.replaces_id, record])) };
  }
  function decisionWithChain(p, row, { byId, successor } = decisionIndex(all("project_decisions", p.projectId))) {
    let first = row; const seen = new Set();
    while (first.replaces_id && !seen.has(first.id)) {
      seen.add(first.id);
      const previous = byId.get(first.replaces_id);
      if (!previous) break;
      first = previous;
    }
    const chain = []; seen.clear(); let current = first;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      const permitted = !p.connection || p.connection.decision_ids.includes(current.id);
      chain.push(permitted ? { id: current.id, status: current.status, replaces_id: current.replaces_id,
        approved_by: current.approved_by, approved_at: current.approved_at, approval_reason: current.approval_reason,
        context_ref: contextItem("decision", current).context_ref }
        : { id: current.id, permitted: false });
      current = successor.get(current.id);
    }
    return { ...contextItem("decision", row), replacement_chain: chain };
  }

  const actions = {
    get_decision(p, a) {
      return decisionWithChain(p, visible(p, "project_decisions", a.id));
    },
    propose_change(p, a, meta) {
      const row = target(p, a); checkRevision(row, a.expected_revision ?? 0);
      if (a.kind === "decision" && row && row.status !== "approved") fail(409, "현재 결정만 교체할 수 있습니다.");
      const source = provenanceFor(p, a, row ?? {});
      const proposal = db.prepare(`INSERT INTO project_proposals(project_id,kind,target_id,expected_revision,title,body,status,creator_connection_id,revision,updated_at,updated_by,assignee_account_id)
        VALUES(?,?,?,?,?,?,'pending',?,1,?,?,?) RETURNING *`).get(p.projectId, a.kind, a.target_id ?? null, row?.revision ?? 0, a.title, a.body, p.connectionId, ...meta, a.assignee_account_id === undefined ? row?.assignee_account_id ?? null : a.assignee_account_id);
      return contextItem("proposal", attachProvenance("project_proposals", proposal.id, source));
    },
    resolve_proposal(p, a, meta) {
      const [time] = meta;
      approver(p); const row = visible(p, "project_proposals", a.id); checkRevision(row, a.expected_revision);
      // Older successful requests may replay without a reason; new resolutions require it.
      if (!a.reason) fail(400, "확정 이유를 입력해 주세요.");
      if (row.status !== "pending") fail(409, "대기 중인 제안이 아닙니다.");
      if (a.status === "approved") {
        const old = target(p, { ...row, target_id: row.target_id ?? undefined }); checkRevision(old, row.expected_revision);
        if (row.kind === "goal") {
          documents.save_goal(p, { body: row.body, expected_revision: row.expected_revision }, meta);
        } else if (row.kind === "document") {
          documents.save_document(p, { ...row, id: row.target_id, expected_revision: row.expected_revision });
        } else {
          if (row.assignee_account_id !== null && !member(row.assignee_account_id, p.projectId)) fail(409, "제안의 담당자가 더 이상 프로젝트에 속하지 않습니다.");
          if (old) {
            if (old.status !== "approved") fail(409, "현재 결정만 교체할 수 있습니다.");
            db.prepare("UPDATE project_decisions SET status='superseded',revision=revision+1,updated_at=?,updated_by=? WHERE id=?").run(...meta, old.id);
          }
          const source = provenanceFor(p, row);
          const decision = db.prepare(`INSERT INTO project_decisions(project_id,title,body,status,replaces_id,revision,updated_at,updated_by,approved_by,approved_at,approval_reason,source_proposal_id,assignee_account_id)
            VALUES(?,?,?,'approved',?,1,?,?,?,?,?,?,?) RETURNING *`).get(p.projectId, row.title, row.body, old?.id ?? null, ...meta, p.accountId, time, a.reason, row.id, row.assignee_account_id);
          attachProvenance("project_decisions", decision.id, source);
        }
      }
      return contextItem("proposal", db.prepare("UPDATE project_proposals SET status=?,revision=revision+1,updated_at=?,updated_by=?,resolved_by=?,resolved_at=?,resolution_reason=? WHERE id=? RETURNING *")
        .get(a.status, ...meta, p.accountId, time, a.reason, a.id));
    },
  };
  return { actions, target, decisionIndex, decisionWithChain };
}
