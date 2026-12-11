import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { openStore } from "./store.js";
import { hashPassword } from "./team-auth.js";
import { startWeb } from "./web.js";

const PROJECT_ID = 1;
const resource = (path) => ({ repo_id: "sample-shop", kind: "file", path });

async function seedDemo(store) {
  const accounts = await Promise.all(["demo-sender", "demo-receiver"].map(async (username) => {
    const password = randomBytes(18).toString("base64url");
    return { username, password, passwordHash: await hashPassword(password) };
  }));
  const [sender, receiver] = accounts.map(({ username, password, passwordHash }) => {
    const { id } = store.createAccount({ username, passwordHash });
    return { id, username, password };
  });
  store.initializeOwner(sender.username);
  const write = (action, request_key, args) => store.projectRequest({ accountId: sender.id }, PROJECT_ID, action, { request_key, ...args });
  write("save_goal", "demo-goal", {
    expected_revision: 0,
    body: "온라인 상점에서 주문이 끝나면 고객이 주문 번호와 배송 안내를 한 화면에서 확인할 수 있게 합니다.",
  });
  const proposal = write("propose_change", "demo-proposal", {
    kind: "decision",
    title: "주문 번호를 완료 화면 상단에 표시",
    body: "주문 번호를 제목 바로 아래에 표시하고 복사할 수 있게 합니다.",
  });
  write("resolve_proposal", "demo-approve", {
    id: proposal.id,
    expected_revision: proposal.revision,
    status: "approved",
    reason: "고객이 문의할 때 주문 번호를 바로 찾을 수 있어야 합니다.",
  });
  const { decisions: [decision] } = store.projectRequest({ accountId: sender.id }, PROJECT_ID, "get_project_context", {});
  write("create_task", "demo-active", {
    title: "배송 안내 문구 정리",
    status: "active",
    resources: [resource("src/checkout/shipping-notice.js")],
  });
  const { task } = write("create_task", "demo-original", {
    title: "주문 완료 화면에 주문 번호 표시",
    status: "active",
    resources: [resource("src/checkout/order-confirmation.js")],
  });
  write("append_task_entry", "demo-handoff", {
    id: task.id,
    expected_revision: task.revision,
    kind: "handoff",
    body: "주문 번호 표시와 복사 버튼을 구현했습니다. 모바일에서 확인해 주세요.",
    task_status: "done",
    handoff: {
      result: "주문 번호를 완료 화면 상단에 표시하고 복사 버튼을 추가했습니다.",
      remaining_work: "좁은 모바일 화면에서 긴 주문 번호가 잘리지 않는지, 복사 버튼이 작동하는지 확인해 주세요.",
      blocked_points: "",
      next_account_id: receiver.id,
      evidence: [{ kind: "decision", id: decision.id }],
    },
  });
  return { sender, receiver };
}

export async function startDemo() {
  const store = openStore(":memory:", undefined, { mode: "team" });
  try {
    const accounts = await seedDemo(store);
    const server = await startWeb({ port: 0, store });
    let stopping;
    return {
      url: `http://${server.address().address}:${server.address().port}/?project=${PROJECT_ID}`,
      accounts,
      stop() { return stopping ??= server.stop().finally(() => store.close()); },
    };
  } catch (error) {
    store.close();
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const demo = startDemo();
  let stopping;
  const stop = () => {
    stopping ??= demo.then((running) => running.stop());
    stopping.catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const { url, accounts: { sender, receiver } } = await demo;
  if (!stopping) {
    console.log(`링커 로컬 체험: ${url}

브라우저의 시크릿 창에서 주소를 열고 로그인하세요.
받는 사람: ${receiver.username} / ${receiver.password}
보낸 사람: ${sender.username} / ${sender.password}

팀원별 현황을 보고, 받는 사람으로 로그인하면 ‘내가 볼 다음 일’에서 샘플 인계를 확인할 수 있어요.
Ctrl+C로 종료하면 체험 데이터가 사라져요. 기존 팀 DB는 사용하지 않아요.`);
  }
}
