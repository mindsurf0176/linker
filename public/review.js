import { el } from "./dom.js";
import { t } from "./i18n.js";

function fileRow({path,patch}) {
  const row=el("details",{className:"review-file"});
  const lines=patch?.split("\n") || [];
  const content=lines[0]?.startsWith("diff --git ") ? lines.slice(lines.findIndex(line=>line.startsWith("@@ "))+1) : lines;
  const added=content.filter(line=>line.startsWith("+")).length;
  const removed=content.filter(line=>line.startsWith("-")).length;
  row.append(el("summary",{},[el("span",{text:path}),
    el("span",{className:"review-plus",text:added?"+"+added:""}),
    el("span",{className:"review-minus",text:removed?"−"+removed:""})]));
  row.ontoggle=()=>{
    if (!row.open || row.children.length>1) return;
    if (!patch) return row.append(el("p",{className:"meta",text:t(patch===null?"review.large":"review.empty")}));
    const code=el("pre");
    // Keep very long files bounded even for many tiny lines.
    for (const line of lines.slice(0,800)) {
      const cls=line.startsWith("+")?"review-plus":line.startsWith("-")?"review-minus":"";
      code.append(el("span",{className:cls,text:line+"\n"}));
    }
    if (lines.length>800) code.append(el("span",{text:t("review.cut")}));
    row.append(code);
  };
  return row;
}

export function reviewDialog(orca) {
  const dialog=el("dialog",{className:"orca-composer result-review"});
  dialog.setAttribute("aria-labelledby","review-title");
  document.body.append(dialog);
  let token=0;
  const close=()=>{ token++;dialog.close();dialog.replaceChildren(); };
  dialog.oncancel=e=>{e.preventDefault();close();};
  function button(key,action) {
    const node=el("button",{text:t(key)});
    node.type="button";
    node.onclick=action;
    return node;
  }
  async function show(item,mark) {
    if (dialog.open) return;
    const id=++token;
    const a=item.agent || {};
    const title=el("h3",{text:item.title});
    title.id="review-title";
    const header=el("div",{className:"review-head"},[el("div",{},[
      el("span",{className:"meta",text:mark?[item.project.name,a.agent,t("review.title")].filter(Boolean).join(" · "):t("inbox.git")}),title
    ]),button("reply.cancel",close)]);
    const body=el("section",{text:t("review.loading")});
    const footer=el("footer");
    dialog.replaceChildren(header,body,footer);
    dialog.showModal();
    let result;
    try { result=mark?await window.linkerFolders.reviewResult(a.receipt):await window.linkerFolders.reviewGit(item.project.id); } catch {}
    if (id!==token) return;
    if (!result || result.error) { body.textContent=t("review.changed");return; }
    const {message,checks,changes}=result;
    const heading=text=>el("h4",{text});
    const note=text=>el("p",{className:"meta",text});
    body.replaceChildren();
    if (mark) body.append(heading(t("review.summary")),el("div",{className:"review-text",
      text:(message || t("review.none"))+(result.truncated?"\n"+t("review.cut"):"")}),
      heading(t("review.checks")),el("div",{className:"review-text",text:checks.join("\n") || t("review.unknown")}));
    if (result.usageMissing) body.prepend(note(t("tools.usageMissing")));
    if (a.error) {
      const reason=["auth","approval","timeout","cancelled","interrupted","limit","missing","storage"].includes(a.error)?a.error:"failed";
      body.prepend(el("p",{className:"tool-warning",text:t("tools."+reason)}));
    }
    body.append(heading(t("review.files")+(changes?" · "+changes.total:"")));
    if (!changes) body.append(note(t("review.unavailable")));
    else {
      body.append(note(changes.base?t("review.base",{sha:changes.base}):t("review.current")));
      if (changes.excluded) body.append(note(t("review.excluded",{count:changes.excluded})));
      if (!changes.total) body.append(note(t("review.noFiles")));
      body.append(...changes.files.map(fileRow));
      if (changes.total>changes.files.length) body.append(note(t("review.cut")));
    }
    const feedback=note("");
    feedback.setAttribute("role","status");
    if (a.jump) footer.append(button("review.open",()=>orca().jumpTo(title,a.jump,feedback)));
    if (a.direct) footer.append(button("tools.next",()=>{
      close();
      orca().independent({project:item.project.id,tool:a.agent,brief:t("tools.nextBrief",{title:item.title})});
    }));
    if (a.canReply) footer.append(button("review.revise",()=>{close();orca().revise(a.jump,item.title,a.receipt);}));
    if (orca()) footer.append(button("review.independent",()=>{
      const paths=changes?.files.map(f=>f.path).join("\n").slice(0,2500);
      const brief=t("review.brief",{title:item.title})+(paths?"\n\n"+paths:"");
      close();
      orca().independent({project:item.project.id,brief});
    }));
    if (!mark) { footer.hidden=!orca();return; }
    const done=button(a.read?"inbox.restore":"review.complete",async()=>{
      done.disabled=true;
      if (await mark() && id===token) close();
      else { done.disabled=false;feedback.textContent=t("inbox.failed"); }
    });
    done.className="send";
    footer.append(done,feedback);
  }
  return {show,destroy(){close();dialog.remove();}};
}
