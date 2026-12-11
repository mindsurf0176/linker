const $ = (id) => document.getElementById(id);
let busy = false;
function render(state) {
  if (state.error) throw new Error(state.error);
  $("shared-origin").value = state.sharedOrigin;
  $("use-local").hidden = !(state.activeSharedOrigin || state.sharedOrigin || state.savedOriginInvalid);
  $("local-settings").hidden = !state.localAvailable;
  $("connection-state").textContent = state.savedOriginInvalid ? "저장된 연결 주소를 읽지 못했습니다. 주소를 다시 저장하거나 로컬 팀을 선택하세요."
    : state.sharedUnavailable ? `팀 서버에 연결할 수 없습니다: ${state.activeSharedOrigin}\n네트워크, 주소, 인증서를 확인하세요. 로컬 팀으로 자동 전환하지 않습니다.`
    : state.activeSharedOrigin ? `현재 연결: ${state.activeSharedOrigin}` : "현재 연결: 로컬 팀";
  $("data-path").textContent = `앱 데이터 폴더: ${state.userData}`;
  $("node-path").textContent = state.nodePath || "Node를 고르지 않았습니다. 팀 앱은 사용할 수 있으며 MCP 연결은 설정 후 사용할 수 있습니다.";
  $("owner-section").hidden = !state.needs_owner;
  $("make-owner").disabled = !state.needs_owner;
  $("make-owner").checked = false;
  $("finish").disabled = state.needs_owner;
  $("owner-name").replaceChildren(...state.accounts.filter((account) => account.is_member).map((account) => {
    const option = document.createElement("option"); option.value = account.username; option.textContent = account.username; return option;
  }));
  $("owner").querySelector("button").disabled = !state.accounts.some((account) => account.is_member);
}
async function act(callback) {
  if (busy) return;
  busy = true; $("status").textContent = "";
  const controls = [...document.querySelectorAll("button,input,select")];
  const disabled = controls.map((control) => control.disabled);
  controls.forEach((control) => { control.disabled = true; });
  try { const state = await callback(); controls.forEach((control, index) => { control.disabled = disabled[index]; }); if (state.error) throw new Error(state.error); if (!state.ok) render(state);
    if (state.connectionSaved) {
      $("status").textContent = "연결 설정을 저장했습니다. 앱을 완전히 종료한 뒤 다시 여세요.";
      $("status").focus();
    } }
  catch (error) { controls.forEach((control, index) => { control.disabled = disabled[index]; }); $("status").textContent = error.message; }
  finally { busy = false; }
}
$("shared-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const origin = $("shared-origin").value;
  act(() => window.linkerSetup.saveConnection(origin));
});
$("use-local").addEventListener("click", () => act(() => window.linkerSetup.saveConnection(null)));
$("register").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget; const data = Object.fromEntries(new FormData(form));
  const makeOwner = $("make-owner").checked;
  form.elements.password.value = "";
  act(() => window.linkerSetup.register({ username: data.username, password: data.password, makeOwner }));
});
$("owner").addEventListener("submit", (event) => { event.preventDefault(); const name = $("owner-name").value; act(() => window.linkerSetup.initializeOwner(name)); });
$("choose-node").addEventListener("click", () => act(() => window.linkerSetup.chooseNode()));
$("finish").addEventListener("click", () => act(() => window.linkerSetup.finish()));
act(() => window.linkerSetup.status());
