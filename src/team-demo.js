import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { openStore } from "./store.js";
import { hashPassword } from "./team-auth.js";
import { startWeb } from "./web.js";
import { normalizeLang } from "./i18n.js";

const PROJECT_ID = 1;
const resource = (path) => ({ repo_id: "sample-shop", kind: "file", path });

const demoCopy = {
  ko: {
    goal: "온라인 상점에서 주문이 끝나면 고객이 주문 번호와 배송 안내를 한 화면에서 확인할 수 있게 합니다.",
    decisionTitle: "주문 번호를 완료 화면 상단에 표시",
    decisionBody: "주문 번호를 제목 바로 아래에 표시하고 복사할 수 있게 합니다.",
    approvalReason: "고객이 문의할 때 주문 번호를 바로 찾을 수 있어야 합니다.",
    activeTask: "배송 안내 문구 정리",
    doneTask: "주문 완료 화면에 주문 번호 표시",
    handoffBody: "주문 번호 표시와 복사 버튼을 구현했습니다. 모바일에서 확인해 주세요.",
    result: "주문 번호를 완료 화면 상단에 표시하고 복사 버튼을 추가했습니다.",
    remainingWork: "좁은 모바일 화면에서 긴 주문 번호가 잘리지 않는지, 복사 버튼이 작동하는지 확인해 주세요.",
    secondChannel: "결제-화면",
    secondGoal: "결제 수단 선택과 영수증 화면을 단순화하고 모바일 결제 오류를 줄입니다.",
    generalMessages: [
      { sender: "sender", text: "주문 완료 화면에 주문 번호 복사 버튼까지 반영해 두었습니다." },
      { sender: "receiver", text: "모바일 뷰포트 확인 후 후속 작업 등록하겠습니다." },
    ],
    secondMessages: [
      { sender: "sender", text: "카드사 오류 코드 매핑 초안은 결제-화면 목표에 정리해 두었습니다." },
      { sender: "receiver", text: "좋습니다. 일반 채널 인계 확인 뒤 이어서 보겠습니다." },
    ],
  },
  en: {
    goal: "Show the order ID and shipping information together on the online store’s order confirmation screen.",
    decisionTitle: "Show the order ID at the top of the confirmation screen",
    decisionBody: "Place the order ID just below the heading and let customers copy it.",
    approvalReason: "Customers need to find their order ID quickly when contacting support.",
    activeTask: "Update shipping notice copy",
    doneTask: "Display order ID on order confirmation screen",
    handoffBody: "The order ID and copy button are implemented. Please check them on mobile.",
    result: "Added the order ID and a copy button at the top of the confirmation screen.",
    remainingWork: "Check that long order IDs fit on narrow mobile screens and that the copy button works.",
    secondChannel: "checkout-ui",
    secondGoal: "Simplify payment method selection and receipt screens while reducing mobile checkout errors.",
    generalMessages: [
      { sender: "sender", text: "Implemented the order ID copy button on the confirmation screen." },
      { sender: "receiver", text: "Checking it on mobile now, then I will log the follow-up task." },
    ],
    secondMessages: [
      { sender: "sender", text: "Drafted the card error-code mapping under the checkout-ui goal." },
      { sender: "receiver", text: "Sounds good — I will review it right after finishing the general handoff." },
    ],
  },
};

async function seedDemo(store, lang) {
  const copy = demoCopy[lang];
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
    body: copy.goal,
  });
  const proposal = write("propose_change", "demo-proposal", {
    kind: "decision",
    title: copy.decisionTitle,
    body: copy.decisionBody,
  });
  write("resolve_proposal", "demo-approve", {
    id: proposal.id,
    expected_revision: proposal.revision,
    status: "approved",
    reason: copy.approvalReason,
  });
  const { decisions: [decision] } = store.projectRequest({ accountId: sender.id }, PROJECT_ID, "get_project_context", {});
  write("create_task", "demo-active", {
    title: copy.activeTask,
    status: "active",
    resources: [resource("src/checkout/shipping-notice.js")],
  });
  const { task } = write("create_task", "demo-original", {
    title: copy.doneTask,
    status: "active",
    resources: [resource("src/checkout/order-confirmation.js")],
  });
  write("append_task_entry", "demo-handoff", {
    id: task.id,
    expected_revision: task.revision,
    kind: "handoff",
    body: copy.handoffBody,
    task_status: "done",
    handoff: {
      result: copy.result,
      remaining_work: copy.remainingWork,
      blocked_points: "",
      next_account_id: receiver.id,
      evidence: [{ kind: "decision", id: decision.id }],
    },
  });
  const secondChannel = store.teamAdminRequest(sender.id, "create_channel", {
    request_key: "demo-channel-2",
    name: copy.secondChannel,
  });
  store.teamAdminRequest(sender.id, "channel_membership", {
    request_key: "demo-channel-2-receiver",
    id: secondChannel.id,
    expected_revision: secondChannel.revision,
    account_id: receiver.id,
    member: true,
  });
  store.projectRequest({ accountId: sender.id }, secondChannel.id, "save_goal", {
    request_key: "demo-second-goal",
    expected_revision: 0,
    body: copy.secondGoal,
  });
  const byRole = { sender: sender.id, receiver: receiver.id };
  for (const [channelId, messages] of [[PROJECT_ID, copy.generalMessages], [secondChannel.id, copy.secondMessages]]) {
    messages.forEach((msg, index) => {
      store.sendTeamMessage({
        accountId: byRole[msg.sender],
        channelId,
        text: msg.text,
        requestKey: `demo-msg-${channelId}-${index}`,
      });
    });
  }
  return { sender, receiver };
}

export async function startDemo({ lang, githubFetch } = {}) {
  const activeLang = normalizeLang(lang ?? process.env.LINKER_LANG);
  const store = openStore(":memory:", undefined, { mode: "team" });
  try {
    const accounts = await seedDemo(store, activeLang);
    const server = await startWeb({ port: 0, store, githubFetch });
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
  const args = process.argv.slice(2);
  const langIndex = args.findIndex((arg) => arg === "--lang" || arg.startsWith("--lang="));
  const option = args[langIndex];
  const lang = normalizeLang((option === "--lang" ? args[langIndex + 1] : option?.slice("--lang=".length)) ?? process.env.LINKER_LANG);
  const demo = startDemo({ lang });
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
    console.log(lang === "en" ? `Linker local demo: ${url}

Open the address in a private browser window and sign in.
Receiver: ${receiver.username} / ${receiver.password}
Sender: ${sender.username} / ${sender.password}

View each team member’s progress. Sign in as the receiver to see the sample handoff under “My next work.”
Press Ctrl+C to exit and discard the demo data. The demo uses its own in-memory database.` : `링커 로컬 체험: ${url}

브라우저의 시크릿 창에서 주소를 열고 로그인하세요.
받는 사람: ${receiver.username} / ${receiver.password}
보낸 사람: ${sender.username} / ${sender.password}

팀원별 현황을 보고, 받는 사람으로 로그인하면 ‘내가 볼 다음 일’에서 샘플 인계를 확인할 수 있어요.
Ctrl+C로 종료하면 체험 데이터가 사라져요. 기존 팀 DB는 사용하지 않아요.`);
  }
}
