import { agentNameSchema } from "./limits.js";
import { openStore } from "./store.js";
import { hashPassword } from "./team-auth.js";
import { normalizeLang, translateServerMessage } from "./i18n.js";
import { randomUUID } from "node:crypto";

const cliLang = normalizeLang(process.env.LINKER_LANG, "ko");
const msg = (text) => translateServerMessage(text, cliLang);

async function registerAccount() {
  const [command, channelArg, accountName] = process.argv.slice(2);
  if (command === "owner-init") {
    if (process.argv.length !== 4) throw new Error("사용법: owner-init <기존 계정 이름>");
    const name = agentNameSchema.parse(channelArg);
    const store = openStore(process.env.TEAM_DB || "./team.db", undefined, { mode: "team" });
    try { console.log(JSON.stringify(store.initializeOwner(name))); }
    finally { store.close(); }
    return;
  }
  if (["channel-create", "channel-add", "channel-remove"].includes(command)) {
    const creating = command === "channel-create";
    const args = process.argv.slice(2);
    const ownerIndex = creating ? 2 : 3;
    if (args.length !== ownerIndex + 2 || args[ownerIndex] !== "--owner") throw new Error("사용법: channel-create <이름> --owner <소유자> | channel-add|channel-remove <채널 번호> <계정 이름> --owner <소유자>");
    const name = agentNameSchema.parse(creating ? channelArg : accountName);
    const id = Number(channelArg);
    if (!creating && (!/^[1-9]\d*$/.test(channelArg) || !Number.isSafeInteger(id))) throw new Error("채널 번호는 양의 정수입니다.");
    const store = openStore(process.env.TEAM_DB || "./team.db", undefined, { mode: "team" });
    try {
      const owner = store.findAccount(agentNameSchema.parse(args[ownerIndex + 1]));
      if (!owner) throw new Error("없는 소유자 계정입니다.");
      if (creating) {
        console.log(JSON.stringify(store.teamAdminRequest(owner.id, "create_channel", { request_key: randomUUID(), name })));
        return;
      }
      const account = store.findAccount(name);
      const channel = store.teamAdministration(owner.id).channels.find((row) => row.id === id);
      if (!account || !channel) throw new Error("없는 채널 또는 계정입니다.");
      store.teamAdminRequest(owner.id, "channel_membership", { request_key: randomUUID(), id,
        account_id: account.id, expected_revision: channel.revision, member: command === "channel-add" });
      console.log(msg("채널 소속을 바꿨습니다."));
      return;
    } finally {
      store.close();
    }
  }
  const username = agentNameSchema.safeParse(process.argv[2]);
  if (!username.success || process.argv.length !== 3 || process.stdin.isTTY) {
    throw new Error("사용법: node src/team-account.js <계정 이름> (비밀번호는 표준 입력으로 받습니다.)");
  }

  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 258) throw new Error("비밀번호는 12~256자로 입력해 주세요.");
  }
  const password = input.replace(/\r?\n$/, "");
  if (password.length < 12 || password.length > 256 || /[\r\n]/.test(password)) {
    throw new Error("비밀번호는 한 줄로 12~256자를 입력해 주세요.");
  }

  const passwordHash = await hashPassword(password);
  const store = openStore(process.env.TEAM_DB || "./team.db", undefined, { mode: "team" });
  try {
    if (store.findAccount(username.data)) throw new Error("이미 등록된 계정입니다.");
    store.createAccount({ username: username.data, passwordHash });
  } finally {
    store.close();
  }
  console.log(msg("채널 계정을 등록했습니다."));
}

try {
  await registerAccount();
} catch (error) {
  console.error(msg(error.message));
  process.exitCode = 1;
}
