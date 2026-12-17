const { Tray, Menu, nativeImage } = require("electron");
const path = require("node:path");

function createTray({root,lang,select}) {
  const icon=nativeImage.createFromPath(path.join(root,"desktop/icon.png")).resize({width:18,height:18});
  const tray=new Tray(icon);
  let previous;
  function update(snapshot,folders) {
    const agents=snapshot?.agents || [];
    const t=(ko,en)=>lang()==="ko"?ko:en;
    const working=agents.filter(a=>a.state==="working").length;
    const waiting=agents.filter(a=>["waiting","blocked"].includes(a.state));
    const unread=agents.filter(a=>a.state==="done" && !a.read).length;
    const summary=snapshot?.offline?t("Orca 연결 끊김","Orca offline"):
      t(`작업 중 ${working} · 응답 필요 ${waiting.length} · 종료 ${unread}`,
        `${working} working · ${waiting.length} need input · ${unread} ended`);
    const key=JSON.stringify([lang(),summary,waiting,folders]);
    if (previous===key) return;
    previous=key;
    const action=(label,view,extra={})=>({label,click:()=>select({view,...extra})});
    tray.setTitle(waiting.length ? "• "+waiting.length : working ? String(working) : "");
    tray.setToolTip("Linker · "+summary);
    tray.setContextMenu(Menu.buildFromTemplate([
      {label:summary,enabled:false},
      action(t("인박스","Inbox"),"inbox"),
      action(t("새 작업 맡기기…","New Orca task…"),"launch"),
      action(t("작업 대기열","Task queue"),"queue"),
      action(t("에이전트","Agents"),"agents"),
      ...waiting.slice(0,6).map(a=>a.canReply && a.jump
        ? action(t("답변 · ","Reply · ")+(a.title || a.agent).slice(0,54),"reply",{jump:a.jump,title:a.title})
        : action((a.title || a.agent || "Orca").slice(0,54),"inbox")),
      ...(folders.length?[{label:t("프로젝트","Projects"),submenu:folders.map(f=>
        action(path.basename(f.path),"project",{id:f.id}))}]:[]),
      {type:"separator"},action(t("링커 열기","Open Linker"),"home"),
      {role:"quit",label:t("링커 종료","Quit Linker")}
    ]));
  }
  update(null,[]);
  return {update,destroy:()=>tray.destroy()};
}
module.exports={createTray};
