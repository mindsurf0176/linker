import { t } from "./i18n.js";
import { $, el, field, localizedNode, localizedTextNode, setLocalizedText, decisionStatusLabel, statusLabel } from "./dom.js";
import { connectionInstructions, secretCard } from "./connection-guide.js";

let connectionTimer;

function localDateTimeValue(offsetMs) {
  const target = new Date(Date.now() + offsetMs);
  return new Date(target.getTime() - target.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function connectionExpiry(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) return NaN;
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) return NaN;
  return Date.parse(value);
}

export function clearConnections() {
  clearTimeout(connectionTimer);
  $("work-connections").ontoggle = null;
  delete $("project-connections").dataset.protect;
  delete $("project-connections").dataset.project;
}

export function renderConnections({ context, tasks, connections, project, accountId, name, preserveConnections,
  isCurrent, postJson, projectForm, loadProject, projectError }) {
  const base = `/api/projects/${project}`;
  const connectionPanel = $("project-connections");
  if ((preserveConnections || connectionPanel.dataset.protect === "true") && connectionPanel.dataset.project === String(project)) return;
  const guideStatus = el("p", { className: "form-error" }); guideStatus.setAttribute("role", "status");
  const showGuideCopyError = (text) => { guideStatus.textContent = text; };
  const connectionNodes = [localizedNode("p", () => t("connection.scope", { name, account: accountId, project, projectName: context.project.name })), connectionInstructions(context, project, showGuideCopyError), guideStatus];
  const scopeCheckInputs = [];
  const checks = (rows, kind) => rows.map((r) => {
    const input = el("input"); input.type = "checkbox"; input.value = r.id; input.name = kind;
    scopeCheckInputs.push(input);
    return el("label", { className: "check" }, [input, localizedTextNode(() => `#${r.id} ${r.title} · r${r.revision} · ${decisionStatusLabel(r.status) ?? t("kind.document")} · ${r.updated_at}`)]);
  });
  const labelField = field(() => t("connection.label"), "", { name: "label" });
  const expiresField = field(() => t("connection.expiry"), localDateTimeValue(86400000), { name: "expires", type: "datetime-local" });
  const expiresInput = expiresField.lastChild;
  const presetSelect = el("select");
  presetSelect.dataset.expiryPreset = "true";
  const presetMap = {
    "1d": 86400000,
    "7d": 7 * 86400000,
    "30d": 30 * 86400000,
  };
  for (const [val, key] of [["1d", "connection.preset1d"], ["7d", "connection.preset7d"], ["30d", "connection.preset30d"], ["custom", "connection.presetCustom"]]) {
    const option = localizedNode("option", () => t(key));
    option.value = val;
    presetSelect.append(option);
  }
  presetSelect.value = "1d";
  const presetField = el("label", {}, [localizedTextNode(() => t("connection.expiryPreset")), presetSelect]);

  const docChecks = checks(context.documents, "document");
  const decChecks = checks(context.decisions, "decision");
  const selectAllInput = el("input");
  selectAllInput.type = "checkbox";
  selectAllInput.required = false;
  selectAllInput.dataset.selectAll = "true";
  const selectAllLabel = scopeCheckInputs.length
    ? [el("label", { className: "check select-all-check" }, [selectAllInput, localizedTextNode(() => t("connection.selectAll"))])]
    : [];

  const form = el("form", { className: "connection-form" }, [
    labelField,
    el("div", { className: "form-row-2" }, [expiresField, presetField]),
    localizedNode("p", () => t("connection.choose")),
    ...selectAllLabel,
    ...docChecks, ...decChecks]);
  const preview = el("pre", { className: "shared-text connection-preview" });
  preview.setAttribute("tabindex", "0");
  preview.dataset.i18nAria = "connection.preview";
  preview.setAttribute("aria-label", t("connection.preview"));
  const reviewed = el("input"); reviewed.type = "checkbox"; reviewed.required = true;
  const reviewBox = el("label", { className: "check" }, [reviewed, localizedTextNode(() => t("connection.reviewed"))]);
  const syncSelectAll = () => {
    const count = scopeCheckInputs.filter((c) => c.checked).length;
    selectAllInput.checked = count > 0 && count === scopeCheckInputs.length;
    selectAllInput.indeterminate = count > 0 && count < scopeCheckInputs.length;
  };
  const review = () => {
    const selected = new Set(scopeCheckInputs.filter((c) => c.checked).map((c) => `${c.name}:${c.value}`));
    const chosen = (kind, rows) => rows.filter((row) => selected.has(`${kind}:${row.id}`)).map((row) => `#${row.id} ${row.title} · r${row.revision} · ${decisionStatusLabel(row.status) ?? t("kind.document")}`).join("\n") || t("common.none");
    setLocalizedText(preview, () => t("connection.previewText", {
      name, account: accountId, projectName: context.project.name, project, expires: expiresInput.value,
      documents: chosen("document", context.documents), decisions: chosen("decision", context.decisions),
      goalRevision: context.goal?.revision ?? 0, goal: context.goal?.body ?? t("common.none"),
      taskCount: t("task.count", { count: tasks.length }),
      tasks: tasks.map((task) => `#${task.id} ${task.title} · ${statusLabel(task.status)} · r${task.revision}`).join("\n"),
    }));
  };
  form.addEventListener("input", (event) => {
    if (event.target === reviewed) return;
    reviewed.checked = false;
    if (event.target === selectAllInput) {
      // Apply the user's choice before deriving the aggregate checkbox state.
      for (const check of scopeCheckInputs) check.checked = selectAllInput.checked;
    } else if (event.target === presetSelect) {
      const offset = presetMap[presetSelect.value];
      if (offset) expiresInput.value = localDateTimeValue(offset);
    } else if (event.target === expiresInput) {
      presetSelect.value = "custom";
    }
    syncSelectAll();
    review();
  });
  form.append(localizedNode("p", () => t("connection.taskAccess")), preview, reviewBox); review();
  const issue = localizedNode("button", () => t("connection.issueReviewed")); issue.type = "submit";
  const error = el("p", { className: "form-error" }); error.setAttribute("role", "status");
  const secretBox = el("div");
  form.dataset.i18nAria = "connection.issueAi";
  form.setAttribute("aria-label", t("connection.issueAi"));
  let pendingIssue;
  let issueMayExist = false;
  form.append(issue, error); connectionNodes.push(form, secretBox);
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); if (issue.disabled) return;
    $("project-connections").dataset.protect = "true";
    issue.disabled = true; error.textContent = "";
    try {
      if (!pendingIssue) {
        if (!reviewed.checked) throw new Error(t("connection.reviewRequired"));
        const data = new FormData(form);
        pendingIssue = {
          request_key: crypto.randomUUID(),
          label: data.get("label"),
          expires_at: new Date(data.get("expires")).toISOString(),
          document_ids: data.getAll("document").map(Number),
          decision_ids: data.getAll("decision").map(Number),
        };
      }
      [...form.elements].forEach((n) => { n.disabled = true; });
      const result = await postJson(`${base}/connections`, pendingIssue);
      issueMayExist = true;
      if (!isCurrent()) return;
      if (result.token === null) {
        setLocalizedText(error, () => t("connection.alreadyIssued", { id: result.id }));
        const revoke = localizedNode("button", () => t("connection.reissue")); revoke.type = "button";
        const revokeKey = crypto.randomUUID();
        revoke.addEventListener("click", async () => {
          if (!isCurrent() || revoke.disabled) return;
          revoke.disabled = true;
          try {
            await postJson(`${base}/connections/${result.id}/revoke`, { request_key: revokeKey, expected_revision: result.revision });
            if (isCurrent()) { delete $("project-connections").dataset.protect; await loadProject(); }
          } catch (e) { error.textContent = e.message; revoke.disabled = false; }
        });
        secretBox.append(revoke);
        return;
      }
      secretBox.replaceChildren(secretCard(context.connection_guide, project, result.token, () => {
        secretBox.replaceChildren();
        delete connectionPanel.dataset.protect;
        loadProject().catch(projectError);
      }));
      issue.disabled = true;
    } catch (e) {
      if (isCurrent()) {
        // Only a first, definite rejection proves that no connection was issued.
        // A replay 403 can mean an earlier connection expired or was revoked.
        if (!issueMayExist && (!pendingIssue || e.status === 400 || e.status === 403)) {
          delete $("project-connections").dataset.protect;
          pendingIssue = undefined;
          [...form.elements].forEach((n) => { n.disabled = false; });
          setLocalizedText(error, () => t("connection.fixInput", { message: e.message }));
          setLocalizedText(issue, () => t("connection.issue"));
        } else {
          issueMayExist = true;
          setLocalizedText(error, () => t("connection.unknownIssue", { message: e.message }));
          setLocalizedText(issue, () => t("connection.retry")); issue.disabled = false;
        }
      }
    }
  });
  const connectionStates = [];
  for (const c of connections) {
    const status = el("span");
    const expiry = connectionExpiry(c.expires_at);
    const statusKey = (now) => c.revoked_at ? "connection.revoked" : !Number.isFinite(expiry)
      ? "connection.checkExpiration" : expiry <= now ? "connection.expired" : "connection.active";
    const update = () => t(statusKey(Date.now()));
    setLocalizedText(status, update);
    connectionStates.push({ connection: c, status, expiry, update });
    const box = el("div", { className: "card shared-text" }, [
      localizedTextNode(() => t("connection.rowHeading", { id: c.id, label: c.label, expires: c.expires_at })), status,
      localizedTextNode(() => t("connection.rowScope", { documents: c.document_ids.join(", "), decisions: c.decision_ids.join(", ") }))]);
    if (!c.revoked_at) {
      const revoke = projectForm(() => t("connection.revoke"), [], `connections/${c.id}/revoke`, () => ({}), c.revision);
      revoke.dataset.i18nAria = "connection.revoke";
      box.append(revoke);
    }
    connectionNodes.push(box);
  }
  $("project-connections").replaceChildren(...connectionNodes);
  $("project-connections").dataset.project = String(project);
  clearTimeout(connectionTimer);
  const updateConnectionStates = () => {
    clearTimeout(connectionTimer);
    if (!isCurrent() || $("workspace").hidden || $("shared-column").hidden || $("project-panel").hidden || !$("work-connections").open) return;
    const now = Date.now();
    let delay = Infinity;
    for (const { connection, status, expiry, update } of connectionStates) {
      setLocalizedText(status, update);
      if (!connection.revoked_at && expiry > now) delay = Math.min(delay, expiry - now);
    }
    // Recheck long waits for clock changes without replacing drafts or secrets.
    if (Number.isFinite(delay)) connectionTimer = setTimeout(updateConnectionStates, Math.min(delay, 60000));
  };
  $("work-connections").ontoggle = updateConnectionStates;
  updateConnectionStates();
}
