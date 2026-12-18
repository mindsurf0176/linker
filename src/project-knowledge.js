import { taskTargets } from "./github-links.js";

export function projectKnowledge({ db, all, decode, visible, contextItem, checkRevision, fail, approver, human }, decisions) {
  const canRead = (p, kind, id) => !p.connection || p.connection[kind + "_ids"].includes(id);
  function pins(p, kind) {
    const table = kind === "rule" ? "project_rules" : "project_memories";
    return db.prepare(`SELECT r.*, d.revision AS current_revision FROM ${table} r
      JOIN project_documents d ON d.id=r.document_id AND d.project_id=r.project_id
      WHERE r.project_id=? ORDER BY r.document_id`).all(p.projectId)
      .filter(r => canRead(p, "document", r.document_id) && (!p.connection || (r.enabled && r.document_revision === r.current_revision)))
      .map(r => contextItem(kind, { ...r, enabled: Boolean(r.enabled),
        active: Boolean(r.enabled && r.document_revision === r.current_revision) }));
  }
  function setPin(kind, p, a, meta) {
    const table = kind === "rule" ? "project_rules" : "project_memories";
    approver(p);
    const document = visible(p, "project_documents", a.id);
    checkRevision(document, a.document_revision);
    const previous = db.prepare(`SELECT revision FROM ${table} WHERE project_id=? AND document_id=?`).get(p.projectId, a.id);
    checkRevision(previous, a.expected_revision);
    const row = db.prepare(`INSERT INTO ${table}(project_id,document_id,document_revision,enabled,revision,updated_at,updated_by)
      VALUES(?,?,?,?,1,?,?) ON CONFLICT(project_id,document_id) DO UPDATE SET document_revision=excluded.document_revision,
      enabled=excluded.enabled, revision=revision+1, updated_at=excluded.updated_at, updated_by=excluded.updated_by RETURNING *`)
      .get(p.projectId, a.id, a.document_revision, Number(a.enabled), ...meta);
    return contextItem(kind, { ...row, enabled: a.enabled, active: a.enabled });
  }

  const rules = p => pins(p, "rule");
  function memory(p) {
    const notes = pins(p, "memory").map(pin => ({
      pin, document: pin.active ? contextItem("document", visible(p, "project_documents", pin.document_id)) : null,
    }));
    const current = all("project_decisions", p.projectId)
      .filter(row => row.status === "approved" && canRead(p, "decision", row.id))
      .map(({ id, title, body, project_id, revision, updated_at, approved_by }) =>
        contextItem("decision", { id, title, body, project_id, revision, updated_at, approved_by, status: "approved" }));
    return { notes, decisions: current };
  }

  // Only a human may ask for a public lookup. Check the stored link and both
  // revisions again after network I/O so a stale response cannot win a race.
  const snapshots = db.prepare("SELECT * FROM project_github WHERE project_id=? AND task_id=?");
  function github(p, task, entries, rows = snapshots.all(p.projectId, task.id)) {
    const saved = new Map(rows.map(r => [r.url, r]));
    return taskTargets(task, entries).map(({ url, slug, kind }) => {
      const row = saved.get(url);
      return { url, slug, kind, snapshot: row ? contextItem("github", row) : null };
    });
  }
  function checkTarget(p, a) {
    human(p);
    const task = visible(p, "project_tasks", a.id);
    checkRevision(task, a.expected_revision);
    const entries = db.prepare("SELECT links,handoff FROM project_task_entries WHERE project_id=? AND task_id=?")
      .all(p.projectId, a.id).map(decode);
    const target = taskTargets(task, entries).find(item => item.url === a.url);
    if (!target) fail(400, "작업에 저장된 GitHub PR 또는 이슈 주소를 선택하세요.");
    const previous = db.prepare("SELECT revision FROM project_github WHERE project_id=? AND task_id=? AND url=?")
      .get(p.projectId, a.id, a.url);
    checkRevision(previous, a.snapshot_revision);
    return target;
  }
  function saveGithub(p, a, meta) {
    checkTarget(p, a);
    const row = db.prepare(`INSERT INTO project_github(project_id,task_id,url,title,state,revision,updated_at,updated_by)
      VALUES(?,?,?,?,?,1,?,?) ON CONFLICT(project_id,task_id,url) DO UPDATE SET title=excluded.title,
      state=excluded.state, revision=revision+1, updated_at=excluded.updated_at, updated_by=excluded.updated_by RETURNING *`)
      .get(p.projectId, a.id, a.url, a.title, a.state, ...meta);
    return contextItem("github", row);
  }

  // Use only one hop. A review may point back to its source and a handoff
  // may be older than the five recent entries displayed in a brief.
  function sources(p, task, origin, entries, requests, lookup) {
    const linked = new Map();
    const evidence = [...task.evidence, ...(origin?.handoff?.evidence ?? [])];
    for (const e of entries) if (e.handoff) evidence.push(...e.handoff.evidence);
    function add(id) {
      if (!id || id === task.id || linked.has(id)) return;
      const other = lookup(id);
      if (!other) return;
      linked.set(id, other);
      evidence.push(...other.evidence);
    }
    add(origin?.task_id);
    for (const req of requests) if (req.task_id === task.id) {
      add(req.review_task_id);
      add(req.depends_on_task_id);
    }
    const refs = new Map();
    for (const ref of evidence) {
      if (["document", "decision"].includes(ref.kind) && canRead(p, ref.kind, ref.id)) refs.set(ref.kind + ref.id, ref);
    }
    return { refs: [...refs.values()], linked: [...linked.values()] };
  }
  function decisionIds(p, tasks, requests) {
    const byId = new Map(tasks.map(row => [row.id, row]));
    const byTask = new Map(requests.filter(row => row.task_id).map(row => [row.task_id, row]));
    const entries = new Map(tasks.flatMap(task => task.entries.map(entry => [entry.id, entry])));
    return new Map(tasks.map(task => {
      const req = byTask.get(task.id);
      const { refs } = sources(p, task, entries.get(task.source_handoff_id), task.entries, req ? [req] : [], id => byId.get(id));
      return [task.id, refs.filter(ref => ref.kind === "decision").map(ref => ref.id)];
    }));
  }
  function affected(p, decision) {
    const chain = new Set(decision.replacement_chain.filter(r => r.permitted !== false).map(r => r.id));
    const tasks = all("project_tasks", p.projectId).map(row => ({ ...decode(row), entries: [] }));
    const byId = new Map(tasks.map(row => [row.id, row]));
    for (const entry of db.prepare("SELECT id,task_id,handoff FROM project_task_entries WHERE project_id=? AND handoff IS NOT NULL").all(p.projectId)) {
      byId.get(entry.task_id)?.entries.push(decode(entry));
    }
    const ids = decisionIds(p, tasks, all("project_work_requests", p.projectId));
    return tasks.flatMap(({ id, project_id, title, status, owner_account_id, updated_at, revision }) => {
      const used = ids.get(id).filter(n => chain.has(n));
      return used.length ? [contextItem("task", { id, project_id, title, status, owner_account_id, updated_at, revision,
        referenced_decision_ids: used })] : [];
    });
  }
  function brief(p, task, origin, entries, requests) {
    const { refs, linked } = sources(p, task, origin, entries, requests, id => visible(p, "project_tasks", id));
    const references = [];
    const changes = [];
    let index;
    for (const ref of refs) {
      if (ref.kind === "document") {
        references.push(contextItem("document", visible(p, "project_documents", ref.id)));
        continue;
      }
      index ??= decisions.decisionIndex(all("project_decisions", p.projectId));
      const decision = decisions.decisionWithChain(p, visible(p, "project_decisions", ref.id), index);
      references.push(decision);
      if (decision.status === "superseded") {
        const latest = decision.replacement_chain.at(-1);
        changes.push({ decision_id: ref.id, replacement: latest.permitted === false ? latest
          : contextItem("decision", visible(p, "project_decisions", latest.id)) });
      }
    }
    const teamRules = rules(p).filter(rule => rule.active).map(rule => ({
      rule, document: contextItem("document", visible(p, "project_documents", rule.document_id)),
    }));
    return { project_memory: memory(p), references, rules: teamRules, decision_changes: changes, github: github(p, task, entries),
      related_tasks: linked.map(other => {
        const { id, project_id, title, status, revision, updated_at, owner_account_id, links } = other;
        const history = db.prepare("SELECT * FROM project_task_entries WHERE project_id=? AND task_id=? ORDER BY id DESC")
          .all(p.projectId, id).map(decode);
        const result = history.find(e => e.kind === "result" || e.kind === "handoff");
        return contextItem("task", { id, project_id, title, status, revision, updated_at, owner_account_id, links,
          latest_result: result ? contextItem("task_entry", result) : null, github: github(p, other, history) });
      }) };
  }
  return { rules, memory, brief, decisionIds, affected, github, actions: {
    set_rule: setPin.bind(null, "rule"), set_memory: setPin.bind(null, "memory"), prepare_github: checkTarget, save_github: saveGithub,
  } };
}
