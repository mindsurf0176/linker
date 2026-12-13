import { el, field } from "./dom.js";
import { t, getLang } from "./i18n.js";

export function invitationPanel({ invitations, channels }, { postJson, reload, current, projectId }) {
  const projects = channels.map(({ id, name }) => [String(id), name]);
  const project = field(t("invite.project"), String(projectId ?? channels[0]?.id), { name: "channel_id", options: projects });
  const create = el("button", { className: "send", text: t("invite.create") });
  create.type = "submit";
  const error = el("p", { className: "form-error" });
  error.setAttribute("role", "status");
  const secret = el("div");
  const form = el("form", {}, [project, create, secret, error]);
  form.setAttribute("aria-label", t("invite.title"));
  const active = el("div");
  const section = el("section", {}, [
    el("h2", { text: t("invite.title") }), el("p", { className: "meta", text: t("invite.hint") }), form, active,
  ]);

  function invitationRow(invite) {
    const name = channels.find(c => c.id === invite.channel_id)?.name;
    const date = new Date(invite.expires_at).toLocaleString(getLang());
    const revoke = el("button", { text: t("invite.revoke", invite) });
    revoke.type = "button";
    revoke.addEventListener("click", async () => {
      if (!current() || revoke.disabled) return;
      revoke.disabled = true;
      try {
        await postJson(`/api/team/invitations/${invite.id}/revoke`, { request_key: crypto.randomUUID() });
        if (current()) {
          secret.replaceChildren();
          await reload();
        }
      } catch (e) { error.textContent = e.message; }
      finally { revoke.disabled = false; }
    });
    return el("div", { className: "actions" }, [
      el("span", { text: t("invite.active", { id: invite.id, name, date }) }), revoke,
    ]);
  }
  active.append(...invitations.map(invitationRow));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!current() || create.disabled) return;
    create.disabled = project.lastChild.disabled = true;
    error.textContent = "";
    try {
      const { token, ...invite } = await postJson("/api/team/invitations", {
        channel_id: Number(project.lastChild.value), request_key: crypto.randomUUID(),
      });
      if (!current()) return;
      if (!token) throw new Error(t("invite.invalid"));
      const link = field(t("invite.link", invite), `${location.origin}/#invite=${token}`);
      link.lastChild.readOnly = true;
      link.lastChild.autocomplete = "off";
      const copy = el("button", { text: t("invite.copy") });
      const hide = el("button", { text: t("invite.hide") });
      copy.type = hide.type = "button";
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(link.lastChild.value);
          copy.textContent = t("invite.copied");
        } catch {
          link.lastChild.select();
          error.textContent = t("invite.copyFailed");
        }
      });
      hide.addEventListener("click", () => { link.lastChild.value = ""; secret.replaceChildren(); create.focus(); });
      secret.replaceChildren(link, el("div", { className: "actions" }, [copy, hide]));
      active.prepend(invitationRow(invite));
      link.lastChild.focus();
      link.lastChild.select();
    } catch (e) { error.textContent = e.message; }
    finally { create.disabled = project.lastChild.disabled = false; }
  });
  return section;
}
