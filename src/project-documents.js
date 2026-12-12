export function projectDocuments({ db, clock, decode, visible, contextItem, fail, human, checkRevision, provenanceFor, attachProvenance }) {
  function saveDocument(p, a, restoredFrom = null, reason = "") {
    human(p);
    const old = a.id === undefined ? null : visible(p, "project_documents", a.id);
    if (old) checkRevision(old, a.expected_revision);
    const source = provenanceFor(p, a, old ?? {});
    const meta = [clock(), p.accountId];
    const row = old ? db.prepare("UPDATE project_documents SET title=?,body=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? RETURNING *").get(a.title, a.body, ...meta, a.id)
      : db.prepare("INSERT INTO project_documents(project_id,title,body,revision,updated_at,updated_by) VALUES(?,?,?,1,?,?) RETURNING *").get(p.projectId, a.title, a.body, ...meta);
    const result = attachProvenance("project_documents", row.id, source);
    db.prepare(`INSERT INTO project_document_versions(document_id,project_id,revision,title,body,origin_channel_id,origin_message_id,origin_thread_id,evidence,blocked_reason,updated_at,updated_by,restored_from_revision,change_reason)
      SELECT id,project_id,revision,title,body,origin_channel_id,origin_message_id,origin_thread_id,evidence,blocked_reason,updated_at,updated_by,?,? FROM project_documents WHERE id=?`)
      .run(restoredFrom, reason, row.id);
    return contextItem("document", result);
  }

  return {
    get_context_document(p, a) {
      return contextItem("document", visible(p, "project_documents", a.id));
    },
    list_document_versions(p, a) {
      human(p); visible(p, "project_documents", a.id);
      return { versions: db.prepare("SELECT * FROM project_document_versions WHERE document_id=? AND project_id=? ORDER BY revision DESC").all(a.id, p.projectId).map((r) => contextItem("document_version", r)) };
    },
    restore_document(p, a) {
      human(p); const current = visible(p, "project_documents", a.id); checkRevision(current, a.expected_revision);
      const version = decode(db.prepare("SELECT * FROM project_document_versions WHERE document_id=? AND project_id=? AND revision=?").get(a.id, p.projectId, a.source_revision));
      if (!version) fail(404, "없는 문서 버전입니다.");
      return saveDocument(p, { ...version, id: a.id, expected_revision: a.expected_revision }, a.source_revision, a.reason);
    },
    save_goal(p, a, meta) {
      human(p); const old = db.prepare("SELECT * FROM project_goals WHERE project_id=?").get(p.projectId);
      checkRevision(old, a.expected_revision);
      return contextItem("goal", db.prepare(`INSERT INTO project_goals VALUES(?,?,1,?,?) ON CONFLICT(project_id) DO UPDATE SET body=excluded.body,
        revision=project_goals.revision+1,updated_at=excluded.updated_at,updated_by=excluded.updated_by RETURNING *`).get(p.projectId, a.body, ...meta));
    },
    save_document(p, a) {
      return saveDocument(p, a);
    },
  };
}
