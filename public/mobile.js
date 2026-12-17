const $=selector=>document.querySelector(selector);
const ko=navigator.language.startsWith("ko");
const tr=(a,b)=>ko?a:b;
document.documentElement.lang=ko?"ko":"en";
const node=(tag,text)=>{
  const el=document.createElement(tag);
  if (text) el.textContent=text;
  return el;
};
function button(text,fn) {
  const b=node("button",text);
  b.type="button";
  b.onclick=fn;
  return b;
}
const pair=$("#pair"),board=$("#board"),status=$("#status"),dialog=$("dialog");
const fields=$("#fields"),send=$("#send"),message=$("#message"),alerts=$("#alerts");
const stateNames={working:tr("진행 중","Working"),waiting:tr("응답 필요","Needs a reply"),
  blocked:tr("진행 막힘","Blocked"),done:tr("턴 종료","Turn ended")};
const generic=tr("연결과 작업 상태를 확인한 뒤 다시 시도하세요.","Check connection and task status before retrying.");
$("#pair h2").textContent=tr("Mac의 링커와 연결","Connect to Linker on Mac");
$("#pair span").textContent=tr("일회용 연결 코드","Single-use pairing code");
$("#pair button").textContent=tr("연결","Connect");
$("#refresh").textContent=tr("새로고침","Refresh");
$("#disconnect").textContent=tr("연결 끊기","Disconnect");
$("#launch").textContent=tr("새 작업","New task");
$("#close").textContent=tr("닫기","Close");
const canPush="serviceWorker" in navigator && "PushManager" in window;
let pushing=false;
function alertLabel() {
  alerts.textContent=pushing?tr("푸시 끄기","Disable push"):canPush?tr("푸시 알림 켜기","Enable push"):tr("탭 알림 켜기","Tab alerts");
}
alertLabel();

let token="", previous=new Map(), revision=0, refreshing=false, sending=false, notify=false;
function reset() {
  token="";
  pushing=notify=false;
  alertLabel();
  sessionStorage.removeItem("linkerSession");
  previous.clear();
  revision++;
  dialog.close();
  fields.replaceChildren();
  $("#tasks").replaceChildren();
  board.hidden=alerts.hidden=true;
  pair.hidden=false;
  status.textContent=tr("Mac에서 새 연결 코드를 만드세요.","Create a new pairing code on your Mac.");
}
async function request(action,params={}) {
  const key=token;
  const headers={"Content-Type":"application/json"};
  if (key) headers.Authorization="Bearer "+key;
  const res=await fetch("/api",{method:"POST",headers,credentials:"omit",redirect:"error",
    signal:AbortSignal.timeout(60000),body:JSON.stringify({action,...params})});
  if (key!==token) throw new Error();
  if (res.status===403 && key) reset();
  if (!res.ok) throw new Error();
  const result=await res.json();
  if (result.error || key!==token) throw new Error();
  return result;
}
function connect(key) {
  token=key;
  sessionStorage.setItem("linkerSession",key);
  status.textContent="";
  pair.hidden=true;
  board.hidden=false;
  alerts.hidden=!("Notification" in window);
  refresh();
}
pair.onsubmit=async e=>{
  e.preventDefault();
  const input=$("#pair input");
  $("#pair button").disabled=true;
  try {
    const data=await request("pair",{code:input.value.replace(/\s/g,"").toLowerCase()});
    input.value="";
    connect(data.token);
  } catch { status.textContent=tr("코드와 유효 시간을 확인하세요.","Check the code and expiry time."); }
  finally { $("#pair button").disabled=false; }
};
alerts.onclick=async()=>{
  alerts.disabled=true;
  try {
    if (pushing) {
      await request("push",{endpoint:null});
      pushing=false;
      alertLabel();
      return;
    }
    if (await Notification.requestPermission()!=="granted") throw new Error();
    if (canPush) {
      const {key}=await request("push-key");
      await navigator.serviceWorker.register("/phone-worker.js");
      const {pushManager}=await navigator.serviceWorker.ready;
      const old=await pushManager.getSubscription();
      if (old) await old.unsubscribe();
      const bytes=atob(key.replaceAll("-","+").replaceAll("_","/"));
      const subscription=await pushManager.subscribe({userVisibleOnly:true,
        applicationServerKey:Uint8Array.from(bytes,c=>c.charCodeAt(0))});
      await request("push",{endpoint:subscription.endpoint});
      pushing=true;
      alertLabel();
      return;
    }
    new Notification("Linker",{body:tr("이 탭이 실행되는 동안 알림을 보냅니다.","Notifications while this tab is running.")});
    notify=true;
    alerts.hidden=true;
  } catch { status.textContent=tr("이 브라우저에서 알림을 켤 수 없습니다.","Notifications unavailable in this browser."); }
  finally { alerts.disabled=false; }
};
$("#disconnect").onclick=async()=>{
  try { await request("disconnect"); } catch {}
  reset();
};
async function refresh() {
  if (!token || refreshing) return;
  refreshing=true;
  try {
    const data=await request("status");
    if (data.offline) throw new Error();
    if (!alerts.disabled) { pushing=!!data.push;alertLabel(); }
    const projects=new Map(data.projects.map(p=>[p.id,p.folder]));
    const next=new Map();
    const rows=data.agents.map(a=>{
      const item=node("article");
      item.dataset.state=a.state;
      const state=stateNames[a.state];
      item.append(node("small",[state,projects.get(a.project),a.agent].filter(Boolean).join(" · ")),
        node("strong",a.title || "Orca"));
      const actions=node("div");
      actions.className="actions";
      if (a.receipt) actions.append(button(tr("결과","Result"),()=>compose("result",a)));
      if (a.canReply && a.jump) actions.append(button(tr("답변","Reply"),()=>compose("reply",a)));
      if (actions.children.length) item.append(actions);
      if (a.jump) {
        const key=a.receipt || a.state;
        if (notify && a.state!=="working" && previous.get(a.jump)!==key) {
          try { new Notification("Linker",{body:state}); } catch { notify=false;alerts.hidden=false; }
        }
        next.set(a.jump,key);
      }
      return item;
    });
    previous=next;
    $("#tasks").replaceChildren(...(rows.length?rows:[node("p",tr("표시할 작업이 없습니다.","No tasks to show."))]));
    status.textContent=data.truncated?tr("일부 작업만 표시합니다.","Showing some tasks."):"";
  } catch { if (token) status.textContent=generic; }
  finally { refreshing=false; }
}
$("#refresh").onclick=refresh;
$("#launch").onclick=()=>compose("launch");
setInterval(()=>{if (!document.hidden || notify) refresh();},7000);
document.addEventListener("visibilitychange",()=>{if (!document.hidden) refresh();});

function select(title,options) {
  const label=node("label",title);
  const input=node("select");
  input.required=true;
  input.add(new Option(tr("선택","Select"),""));
  for (const option of options) input.add(new Option(option.name || option.folder,option.id));
  label.append(input);
  fields.append(label);
  return input;
}
function text(title,options=[]) {
  const label=node("label",title);
  const input=node("textarea");
  input.required=true;
  input.maxLength=4000;
  label.append(input);
  fields.append(label);
  for (const option of options) fields.append(button(option,()=>{input.value=option;}));
  return input;
}
$("#close").onclick=()=>dialog.close();
dialog.oncancel=e=>{if (sending) e.preventDefault();};
dialog.onclose=()=>{revision++;fields.replaceChildren();$("#compose").onsubmit=null;};
async function compose(action,a={}) {
  const id=++revision;
  const launch=action==="launch";
  const params={jump:a.jump,receipt:a.receipt};
  fields.replaceChildren();
  $("#compose h2").textContent=launch?$("#launch").textContent:a.title || "Orca";
  send.hidden=true;
  message.textContent=tr("불러오는 중…","Loading…");
  dialog.showModal();
  try {
    const data=await request(action,params);
    if (revision!==id) return;
    message.textContent="";
    if (action==="result") {
      fields.append(node("div",data.message || tr("답변 없음","No reply")));
      if (data.truncated) fields.append(node("small",tr("답변 일부만 표시합니다.","Reply truncated.")));
      if (data.files) fields.append(node("p",tr("Git 변경 파일 · ","Git changes · ")+data.total+"\n"+data.files.join("\n")));
      return;
    }
    const project=launch && select(tr("프로젝트 폴더","Project folder"),data.projects);
    const agent=launch && select(tr("에이전트","Agent"),data.agents);
    const inputs=launch?[text(tr("작업 내용","Task instructions"))]:
      (data.questions || [{title:tr("답변","Reply")}]).map(q=>text(q.title,q.options));
    if (data.queued) message.textContent=tr("현재 작업이 끝나면 전달됩니다.","Will be queued until the current task ends.");
    send.textContent=launch?tr("작업 시작","Start task"):tr("보내기","Send");
    send.hidden=false;
    $("#compose").onsubmit=async e=>{
      e.preventDefault();
      if (sending || send.hidden || inputs.some(i=>!i.value.trim())) return;
      const submission={ticket:data.ticket,...(launch?
        {project:Number(project.value),agent:agent.value,brief:inputs[0].value}:{answers:inputs.map(i=>i.value)})};
      sending=send.disabled=$("#close").disabled=true;
      for (const el of fields.querySelectorAll("button,select,textarea")) el.disabled=true;
      message.textContent=tr("전송 중…","Sending…");
      try {
        const result=await request(action,{...params,submission});
        if (!result.ok) throw new Error();
        if (revision===id) {
          fields.replaceChildren();
          message.textContent=tr("Orca가 받았습니다.","Received by Orca.");
          refresh();
        }
      } catch { message.textContent=generic; }
      finally {
        sending=send.disabled=$("#close").disabled=false;
        send.hidden=true;
      }
    };
  } catch { if (id===revision) message.textContent=tr("Mac에서 작업 상태를 확인하세요.","Check the task on your Mac."); }
}
const saved=sessionStorage.getItem("linkerSession");
if (saved) connect(saved);
