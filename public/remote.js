import { el } from "./dom.js";

export function remoteButton() {
  const api=window.linkerFolders;
  const tr=(ko,en)=>document.documentElement.lang==="en"?en:ko;
  const button=(text,onclick)=>{
    const node=el("button",{text});
    node.type="button";
    node.onclick=onclick;
    return node;
  };
  function open() {
    const dialog=el("dialog",{className:"orca-composer"});
    const heading=el("h3",{text:tr("휴대폰 연결","Connect a phone")});
    heading.id="remote-heading";
    dialog.setAttribute("aria-labelledby",heading.id);
    const pane=el("div",{className:"orca-fields"});
    const error=el("p",{className:"meta"});
    error.setAttribute("role","status");
    const close=button(tr("닫기","Close"),()=>dialog.close());
    const action=button("",null);
    action.className="send";
    dialog.append(heading,pane,error,el("div",{className:"orca-footer"},[close,action]));
    document.body.append(dialog);
    dialog.showModal();
    let timer;
    dialog.onclose=()=>{clearTimeout(timer);dialog.remove();};
    async function update(input) {
      clearTimeout(timer);
      action.disabled=true;
      let state;
      try { state=await api.remote(input); } catch {}
      if (!dialog.open) return;
      action.disabled=false;
      const message=state?.error==="folders" ? tr("먼저 프로젝트 폴더를 연결하세요.","Connect a project folder first.") :
        tr("주소와 포트를 확인하고 다시 시도하세요.","Check the address and port and try again.");
      error.textContent=!state || state.error ? message : "";
      if ((!state || state.error) && input?.action==="start") return;
      const note=text=>el("p",{className:"meta",text});
      if (state?.running) {
        const expires=new Date(state.until).toLocaleTimeString();
        pane.replaceChildren(note(state.origin+" → 127.0.0.1:"+state.port),
          el("strong",{text:state.paired?tr("휴대폰 연결됨","Phone connected"):tr("휴대폰에서 위 주소를 열고 코드를 입력하세요.","Open the HTTPS address on your phone and enter this code.")}));
        if (!state.paired) pane.append(el("code",{text:state.code.match(/.{4}/g).join(" ")}));
        pane.append(note(tr("만료 시각 ","Expires at ")+expires));
        action.textContent=tr("연결 끄기","Turn off");
        action.onclick=()=>update({action:"stop"});
        timer=setTimeout(()=>update(),3500);
        return;
      }
      const origin=el("input"),port=el("input");
      origin.type="url";origin.placeholder="https://linker.example.com";
      port.type="number";port.value="47861";port.min="1024";port.max="65535";
      const field=(name,node)=>el("label",{},[el("span",{text:name}),node]);
      pane.replaceChildren(note(tr("전용 비공개 HTTPS 주소가 필요합니다. 기존 프록시에서 아래 포트의 127.0.0.1로 전달하고 원래 Host와 X-Forwarded-Proto: https를 설정하세요.",
        "Use a dedicated private HTTPS proxy to 127.0.0.1 on the port below. Preserve Host and set X-Forwarded-Proto: https.")),
        field(tr("휴대폰 접속 주소","Phone URL"),origin),field(tr("로컬 포트","Local port"),port),
        note(tr("일회용 코드는 5분간 유효합니다. 연결한 기기에서 8시간 동안 등록된 모든 폴더의 작업을 읽고 답변과 새 작업을 보낼 수 있습니다.",
        "The single-use code expires in 5 minutes. The paired phone can read results, reply and start work across all linked folders for 8 hours.")));
      action.textContent=tr("연결 코드 만들기","Create pairing code");
      action.onclick=()=>update({action:"start",origin:origin.value.trim(),port:Number(port.value)});
    }
    update();
  }
  return button(tr("휴대폰 연결","Connect phone"),open);
}
