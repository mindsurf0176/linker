import { t } from "./i18n.js";

export const $ = (id) => document.getElementById(id);

export function el(tag, { className, text } = {}, children = []) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const child of children) node.append(child);
  return node;
}

export function avatarNode(name, className) {
  const parts = (name || "?").split(/[\s._-]+/u).filter(Boolean);
  const initials = [parts[0] || "?", ...(parts.length > 1 ? [parts.at(-1)] : [])]
    .map(part => Array.from(part)[0]).join("");
  const avatar = el("span", { className, text: initials });
  avatar.setAttribute("aria-hidden", "true");
  let tone = 0;
  for (const char of name || "") tone = (tone * 31 + char.codePointAt(0)) % 5;
  avatar.dataset.tone = String(tone);
  return avatar;
}

const liveTranslations = new WeakMap();

export function setLocalizedText(node, translate) {
  let previous = translate();
  node.textContent = previous;
  liveTranslations.set(node, () => {
    if (node.textContent === previous) {
      previous = translate();
      node.textContent = previous;
    }
  });
  return node;
}

export function localizedTextNode(translate) {
  return setLocalizedText(document.createTextNode(""), translate);
}

export function localizedNode(tag, translate) {
  return setLocalizedText(el(tag), translate);
}

export function refreshLocalizedText(root) {
  liveTranslations.get(root)?.();
  for (const child of root.childNodes ?? []) refreshLocalizedText(child);
}

export function field(label, value = "", { name: fieldName, multiline = false, type = "text", options } = {}) {
  const input = el(options ? "select" : multiline ? "textarea" : "input");
  input.name = fieldName;
  if (!options && !multiline) input.type = type;
  if (options) input.append(...options.map(([value, label]) => {
    const option = el("option", { text: label }); option.value = value; return option;
  }));
  input.value = value;
  input.required = true;
  if (!options) input.maxLength = multiline ? 4000 : 200;
  const caption = typeof label === "function" ? localizedTextNode(label) : document.createTextNode(label);
  return el("label", {}, [caption, input]);
}

export function shortDate(value) {
  const match = typeof value === "string" && value.match(/^\d{4}-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/);
  let text = match ? match[1] + "/" + match[2] + " " + match[3] : value || t("common.unrecorded");
  if (match && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    const local = new Date(value);
    const pad = n => String(n).padStart(2, "0");
    if (Number.isFinite(local.getTime())) text = pad(local.getMonth() + 1) + "/" + pad(local.getDate()) + " " +
      pad(local.getHours()) + ":" + pad(local.getMinutes());
  }
  const date = el(match ? "time" : "span", { text });
  if (value) date.setAttribute("title", value);
  if (match) date.setAttribute("datetime", value.replace(" ", "T"));
  return date;
}

export const STATUS_KEYS = ["blocked", "active", "planned", "done"];
export const statusLabel = (status) => STATUS_KEYS.includes(status) || status === "cancelled" ? t(`status.${status}`) : status;
export const decisionStatusLabel = (status) => ({ approved: t("common.approved"), rejected: t("common.rejected"), superseded: t("decision.superseded"), pending: t("proposal.pending") })[status] ?? status;
