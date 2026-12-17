import { el } from "./dom.js";
import { t } from "./i18n.js";

export function replyComposer(api,channels,onSent) {
  const dialog = el("dialog",{className:"orca-composer"});
  dialog.setAttribute("aria-labelledby","orca-reply-heading");
  document.body.append(dialog);
  let revision=0, sending=false;
  dialog.oncancel = event=>{ if (sending) event.preventDefault(); };
  function close() {
    revision++;
    dialog.close();
    dialog.replaceChildren();
  }
  dialog.onclose = ()=>{ if (!dialog.open) { revision++; dialog.replaceChildren(); } };

  async function compose(jump,label,receipt) {
    if (dialog.open) return;
    const token=++revision;
    const title=el("h3",{text:t(receipt?"review.revise":"reply.title")});
    title.id="orca-reply-heading";
    const context=el("p",{className:"meta",text:label});
    const fields=el("div",{className:"orca-fields"});
    const status=el("div",{className:"meta",text:t("reply.loading")});
    status.setAttribute("role","status");
    const cancel=el("button",{text:t("reply.cancel")});
    const send=el("button",{text:t("reply.send"),className:"send"});
    const open=el("button",{text:t("reply.open")});
    cancel.onclick=close;
    open.onclick=async()=>{
      try { if ((await api.openOrca(jump))?.ok) return close(); } catch {}
      status.textContent=t("orca.failed");
    };
    open.hidden=send.hidden=true;
    dialog.replaceChildren(title,context,fields,status,el("div",{className:"orca-footer"},[open,cancel,send]));
    dialog.showModal();
    function fail(error) {
      open.hidden=false;
      send.hidden=true;
      status.textContent=t("reply."+(typeof error==="string"?error:"uncertain"));
    }
    let draft;
    try { draft=await api.replyOrca(jump,undefined,receipt); } catch {}
    if (revision!==token) return;
    if (!draft?.ticket) return fail(draft?.error || "unsupported");
    context.textContent=[channels().find(p=>p.id===draft.project)?.name,draft.title || label].filter(Boolean).join(" · ");
    status.textContent=draft.queued?t("reply.queue"):"";
    send.hidden=false;
    send.disabled=true;
    const inputs=(draft.questions || [null]).map((q,i)=>{
      const input=el("textarea");
      input.id="orca-answer-"+i;
      input.maxLength=4000;
      input.placeholder=t(q?.options.length?"reply.custom":"reply.placeholder");
      if (q) {
        const caption=el("label",{text:q.title});
        caption.htmlFor=input.id;
        fields.append(caption);
      } else input.setAttribute("aria-label",input.placeholder);
      const choices=(q?.options || []).map(option=>{
        const pick=el("button",{text:option});
        pick.setAttribute("aria-pressed","false");
        pick.onclick=()=>{ input.value=option; input.oninput(); input.focus(); };
        return pick;
      });
      if (choices.length) fields.append(el("div",{className:"orca-options"},choices));
      input.oninput=()=>{
        for (const pick of choices) pick.setAttribute("aria-pressed",String(pick.textContent===input.value));
        send.disabled=sending || inputs.some(field=>!field.value.trim());
      };
      input.onkeydown=e=>{
        if (!e.isComposing && e.key==="Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          send.click();
        }
      };
      fields.append(input);
      return input;
    });
    inputs[0].focus();
    send.onclick=async()=>{
      if (sending || send.disabled || send.hidden) return;
      sending=send.disabled=cancel.disabled=true;
      for (const node of fields.querySelectorAll("button,textarea")) node.disabled=true;
      status.textContent=t("reply.sending");
      let result;
      try { result=await api.replyOrca(jump,{ticket:draft.ticket,answers:inputs.map(i=>i.value)}); } catch {}
      sending=cancel.disabled=false;
      if (revision!==token) return;
      if (!result?.ok) {
        for (const input of inputs) { input.disabled=false; input.readOnly=true; }
        return fail(result?.error);
      }
      onSent(jump);
      fields.replaceChildren();
      send.hidden=true;
      status.textContent=t(result.queued?"reply.queued":"reply.accepted");
      cancel.focus();
      setTimeout(()=>{ if (revision===token) close(); },1600);
    };
  }
  return {compose,
    button(jump,label,dismiss) {
      const node=el("button",{className:"orca-reply",text:t("reply.action")});
      node.type="button";
      node.setAttribute("aria-label",t("reply.to",{title:label}));
      node.onclick=()=>{ dismiss?.(); compose(jump,label); };
      return node;
    },
    destroy() { close(); dialog.remove(); }
  };
}
