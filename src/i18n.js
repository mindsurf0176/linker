export function normalizeLang(value, fallback = "ko") {
  if (typeof value !== "string") return fallback;
  if (/^en\b/i.test(value)) return "en";
  if (/^ko\b/i.test(value)) return "ko";
  return fallback;
}

export function parseAcceptLanguage(header, fallback = "ko") {
  if (typeof header !== "string") return fallback;
  let preferred = fallback;
  let bestQuality = 0;
  for (const entry of header.split(",")) {
    const [tag, ...parameters] = entry.trim().split(";");
    const lang = normalizeLang(tag.trim(), null);
    if (!lang) continue;
    const weight = parameters.find((parameter) => /^\s*q\s*=/i.test(parameter));
    const match = weight?.match(/^\s*q\s*=\s*(0(?:\.\d+)?|\.\d+|1(?:\.0+)?)\s*$/i);
    const quality = weight === undefined ? 1 : Number(match?.[1] ?? 0);
    if (quality > bestQuality) {
      preferred = lang;
      bestQuality = quality;
    }
  }
  return preferred;
}

export function langFromRequest(req) {
  const headers = req?.headers;
  return normalizeLang(headers?.["x-linker-lang"], null)
    ?? headers?.cookie?.match(/(?:^|;)\s*linker_lang=(ko|en)\s*(?:;|$)/)?.[1]
    ?? parseAcceptLanguage(headers?.["accept-language"]);
}

const englishMessages = new Map([
  ["사용할 수 없는 초대입니다. 소유자에게 새 링크를 요청하세요.", "This invitation is no longer valid. Ask the owner for a new link."],
  ["로그아웃한 뒤 초대 링크를 다시 여세요.", "Sign out and reopen the invitation link."],
  ["Content-Type은 application/json만 받는다.", "Content-Type must be application/json."],
  ["본문이 너무 크다.", "Request body is too large."],
  ["JSON을 읽지 못했다.", "Invalid JSON."],
  ["잘못된 번호", "Invalid ID"],
  ["공유 모드는 정확한 HTTPS origin, IP 바인드 주소와 TLS 인증서·키가 필요합니다.", "Shared mode requires a valid HTTPS origin, an IP bind address, and a TLS certificate and key."],
  ["공유 TLS 모드는 독립 팀 서버에서만 지원합니다.", "Shared TLS mode is supported only on standalone team servers."],
  ["로그인해 주세요.", "Please sign in."],
  ["채널에 접근할 수 없습니다.", "You cannot access this channel."],
  ["없는 스레드", "Thread not found"],
  ["지원하지 않거나 중복된 필터", "Unsupported or duplicate filter"],
  ["다른 채널 또는 스레드의 커서", "Cursor belongs to another channel or thread"],
  ["허용되지 않은 MCP 요청", "MCP request not allowed"],
  ["프로젝트 연결 비밀이 필요합니다.", "A project connection secret is required."],
  ["MCP는 POST만 사용합니다.", "MCP requires POST."],
  ["단일 JSON-RPC 메시지가 필요합니다.", "A single JSON-RPC message is required."],
  ["없는 경로", "Not found"],
  ["잘못된 앱 확인 요청", "Invalid app verification request"],
  ["계정이 바뀌었습니다. 다시 로그인해 주세요.", "The account changed. Please sign in again."],
  ["사람의 로그인 세션으로만 내보낼 수 있습니다.", "A human sign-in session is required to export decisions."],
  ["지원하지 않는 필터", "Unsupported filter"],
  ["입력 형식이 맞지 않습니다.", "Invalid input."],
  ["이 연결로 접근할 수 없습니다.", "This connection does not have access."],
  ["잠시 후 다시 로그인해 주세요.", "Please wait and try signing in again."],
  ["계정 이름이나 비밀번호가 맞지 않습니다.", "The username or password is incorrect."],
  ["계정이 바뀌었습니다. 이 초안 요청은 저장하지 않습니다.", "The account changed. This draft was not saved."],
  ["채널 필터만 받습니다.", "Only channel filters are supported."],
  ["지원하지 않거나 중복된 검색 필터", "Unsupported or duplicate search filter"],
  ["다른 채널의 검색 커서", "Search cursor belongs to another channel"],
  ["없는 메시지", "Message not found"],
  ["대기 중인 결정이 아니거나 없는 번호다.", "Decision is not pending or does not exist."],
  ["before_id와 after_id는 함께 쓰지 않습니다.", "Use either before_id or after_id."],
  ["과거 페이지 커서는 양의 번호입니다.", "The cursor for earlier messages must be a positive ID."],
  ["메시지는 1~100개까지 읽습니다.", "Request between 1 and 100 messages."],
  ["본문에 채널과 스레드를 지정해 주세요.", "Specify the channel and thread in the request body."],
  ["이미 사용한 전송 키입니다.", "This message request key has already been used."],
  ["허용되지 않은 Host", "Host not allowed"],
  ["허용되지 않은 Origin", "Origin not allowed"],
  ["서버 오류", "Server error"],
  ["포트는 0~65535 정수여야 합니다.", "Port must be an integer between 0 and 65535."],
  ["공유 모드에는 LINKER_SHARED_ORIGIN, LINKER_TLS_KEY, LINKER_TLS_CERT, TEAM_DB가 필요합니다.", "Shared mode requires LINKER_SHARED_ORIGIN, LINKER_TLS_KEY, LINKER_TLS_CERT, and TEAM_DB."],
  ["프록시 공유 모드에는 LINKER_SHARED_ORIGIN과 TEAM_DB가 필요하며 TLS 키·인증서는 함께 지정할 수 없습니다.", "Proxy shared mode requires LINKER_SHARED_ORIGIN and TEAM_DB and cannot be combined with TLS key/cert files."],
  ["이미 초기 설정이 완료되었습니다.", "Initial setup has already been completed."],
  ["부트스트랩 토큰이 올바르지 않습니다.", "Invalid bootstrap token."],
  ["상대 POSIX 경로가 필요합니다.", "A relative POSIX path is required."],
  ["http/https 링크만 받습니다.", "Only HTTP and HTTPS links are supported."],
  ["문서 이력은 바꿀 수 없습니다.", "Document history cannot be changed."],
  ["문서 이력은 지울 수 없습니다.", "Document history cannot be deleted."],
  ["접근할 수 없습니다.", "Access denied."],
  ["연결을 사용할 수 없습니다.", "This connection is unavailable."],
  ["항목을 볼 수 없습니다.", "This item is unavailable."],
  ["사람만 바꿀 수 있습니다.", "Only a human user can make this change."],
  ["소유자 또는 승인자만 확정할 수 있습니다.", "Only owners or approvers can resolve proposals."],
  ["다른 수정이 있습니다. 초안을 보관하고 다시 읽어 주세요.", "This item has changed. Keep your draft and reload."],
  ["이 연결의 작업만 바꿀 수 있습니다.", "You can only change tasks created by this connection."],
  ["목표에는 번호를 지정하지 않습니다.", "Goals do not take an ID."],
  ["문서 번호가 필요합니다.", "A document ID is required."],
  ["출처는 현재 프로젝트 채널이어야 합니다.", "The source must be the current project channel."],
  ["출처 메시지를 사용할 수 없습니다.", "The source message is unavailable."],
  ["출처 스레드에는 부모 메시지 번호가 필요합니다.", "The source thread requires a parent message ID."],
  ["메시지와 스레드가 다릅니다.", "The message does not belong to this thread."],
  ["근거 스레드에는 부모 메시지 번호가 필요합니다.", "A thread used as evidence requires a parent message ID."],
  ["지정된 다음 담당자가 자기 후속 작업만 만들 수 있습니다.", "Only the designated next assignee can create their own follow-up task."],
  ["다음 담당자가 현재 프로젝트 소속이 아닙니다.", "The next assignee is not a member of this project."],
  ["없는 문서 버전입니다.", "Document revision not found."],
  ["대기 중인 기억 후보가 아닙니다.", "This memory candidate is no longer pending."],
  ["작업에 저장된 GitHub PR 또는 이슈 주소를 선택하세요.", "Select a GitHub PR or issue URL already saved on this task."],
  ["공개 GitHub 항목을 확인하지 못했습니다. 주소와 요청 한도를 확인하세요.", "Could not check the public GitHub item. Check the URL and rate limit."],
  ["이 요청에 응답할 권한이 없습니다.", "You cannot respond to this request."],
  ["같은 프로젝트의 다른 팀원을 선택하세요.", "Choose another member of this project."],
  ["요청할 작업 범위를 입력하세요.", "Enter a scope for the requested work."],
  ["진행 중인 작업과 경로가 겹칩니다. 담당자와 범위를 조율하세요.", "Paths overlap an active task. Coordinate with its owner before proceeding."],
  ["이미 처리한 요청입니다.", "This request has already been resolved."],
  ["요청자가 프로젝트에서 나갔습니다.", "The requester has left the project."],
  ["선행 작업이 완료되면 수락할 수 있습니다.", "Complete the prerequisite task before accepting this request."],
  ["담당 계정을 바꿀 수 없습니다.", "You cannot change the assignee account."],
  ["담당 계정을 사용할 수 없습니다.", "The assignee account is unavailable."],
  ["구조화 인계와 상태 변경은 인계 기록에서만 받습니다.", "Only handoff entries accept structured handoffs and status changes."],
  ["다음 담당자는 현재 프로젝트 소속이어야 합니다.", "The next assignee must be a member of this project."],
  ["현재 결정만 교체할 수 있습니다.", "Only current decisions can be replaced."],
  ["확정 이유를 입력해 주세요.", "Enter a reason for resolving the proposal."],
  ["대기 중인 제안이 아닙니다.", "The proposal is not pending."],
  ["제안의 담당자가 더 이상 프로젝트에 속하지 않습니다.", "The proposal's assignee is no longer a member of this project."],
  ["만료는 지금부터 30일 이내여야 합니다.", "The connection must expire within the next 30 days."],
  ["없는 동작입니다.", "Action not found."],
  ["현재 프로젝트에 속한 담당자를 선택하세요.", "Choose an assignee who belongs to this project."],
  ["다른 요청에 쓴 키입니다.", "This key was used for another request."],
  ["팀 채팅에는 팀 DB가 필요합니다.", "Team chat requires a team database."],
  ["마지막 소유자는 제거할 수 없습니다.", "The last owner cannot be removed."],
  ["로컬 MCP 저장소에서 팀 DB를 열 수 없습니다.", "The local MCP store cannot open a team database."],
  ["소유자만 관리할 수 있습니다.", "Only owners can manage these settings."],
  ["없는 계정 또는 채널입니다.", "Account or channel not found."],
  ["지원하지 않는 초안 대상입니다.", "Unsupported draft target."],
  ["없는 초안 대상입니다.", "Draft target not found."],
  ["잘못된 목표 초안입니다.", "Invalid goal draft."],
  ["잘못된 채팅 초안입니다.", "Invalid chat draft."],
  ["없는 스레드입니다.", "Thread not found."],
  ["없는 출처 메시지입니다.", "Source message not found."],
  ["잘못된 인계 초안입니다.", "Invalid handoff draft."],
  ["지정된 다음 담당자의 초안만 준비할 수 있습니다.", "Only the designated next assignee can prepare this draft."],
  ["잘못된 확정 초안입니다.", "Invalid proposal resolution draft."],
  ["잘못된 초안 대상입니다.", "Invalid draft target."],
  ["초안 형식이 맞지 않습니다.", "Invalid draft format."],
  ["이 대상에 저장할 수 없는 초안 필드입니다.", "These draft fields cannot be saved for this target."],
  ["다른 초안 요청에 쓴 키입니다.", "This key was used for another draft request."],
  ["다른 창에서 초안이 바뀌었습니다. 입력을 남기고 비교해 주세요.", "The draft changed in another window. Keep your input and compare."],
  ["초안은 16,000바이트까지 보관합니다.", "Drafts can contain up to 16,000 bytes."],
  ["프로젝트별 초안 대상은 500개까지 보관합니다.", "Each project can store drafts for up to 500 targets."],
  ["소유자가 이미 있습니다. 소유자 화면에서 역할을 바꾸세요.", "An owner already exists. Change roles in the owner settings."],
  ["먼저 활성 계정을 등록해 주세요.", "Register an active account first."],
  ["같은 이름의 채널이 있습니다.", "A channel with that name already exists."],
  ["활성 계정만 채널에 넣을 수 있습니다.", "Only active accounts can be added to a channel."],
  ["검색어는 1~200자, 개수는 1~50입니다.", "Searches require a query of 1–200 characters and a limit of 1–50 results."],
  ["팀 요청에 실패했습니다.", "The team request failed."],
  ["Windows ACL을 확인할 수 없습니다.", "Could not verify the Windows ACL."],
  ["절대 경로의 일반 파일이 필요합니다.", "A regular file at an absolute path is required."],
  ["로컬 Windows 파일이 필요합니다.", "A local Windows file is required."],
  ["연결 파일은 현재 사용자 소유의 0600 파일이어야 합니다.", "The connection file must be owned by the current user and have 0600 permissions."],
  ["연결 파일이 바뀌었습니다.", "The connection file changed."],
  ["연결 파일 권한이 바뀌었습니다.", "The connection file permissions changed."],
  ["연결 파일 형식이 맞지 않습니다.", "Invalid connection file format."],
  ["로컬 HTTP 또는 공유 HTTPS 주소를 확인하세요.", "Check the local HTTP or shared HTTPS address."],
  ["프로젝트 번호와 비밀/런타임 절대 경로를 확인하세요.", "Check the project ID and the absolute paths to the secret and runtime files."],
  ["팀 연결에 실패했습니다. 앱 실행 상태·주소·비밀 파일 소유자와 권한을 확인하세요. Windows는 제한 ACL, POSIX는 0600이 필요합니다.", "Team connection failed. Check that the app is running, verify its address, and check the secret file's owner and permissions. Windows requires a restrictive ACL and POSIX requires 0600 permissions."],
  ["팀 연결 설정을 확인하세요.", "Check the team connection settings."],
  ["사용법: owner-init <기존 계정 이름>", "Usage: owner-init <existing-account-name>"],
  ["사용법: channel-create <이름> --owner <소유자> | channel-add|channel-remove <채널 번호> <계정 이름> --owner <소유자>", "Usage: channel-create <name> --owner <owner> | channel-add|channel-remove <channel-id> <account-name> --owner <owner>"],
  ["채널 번호는 양의 정수입니다.", "Channel ID must be a positive integer."],
  ["없는 소유자 계정입니다.", "Owner account not found."],
  ["없는 채널 또는 계정입니다.", "Channel or account not found."],
  ["채널 소속을 바꿨습니다.", "Updated channel membership."],
  ["사용법: node src/team-account.js <계정 이름> (비밀번호는 표준 입력으로 받습니다.)", "Usage: node src/team-account.js <account-name> (reads password from stdin.)"],
  ["비밀번호는 12~256자로 입력해 주세요.", "Password must be 12 to 256 characters."],
  ["비밀번호는 한 줄로 12~256자를 입력해 주세요.", "Password must be a single line of 12 to 256 characters."],
  ["이미 등록된 계정입니다.", "Account already exists."],
  ["채널 계정을 등록했습니다.", "Registered channel account."],
  ["사용법: npm run team:backup -- create <팀 DB> <새 백업 파일>\n        npm run team:backup -- verify <백업 파일>\n        npm run team:backup -- restore <백업 파일> <새 팀 DB>", "Usage: npm run team:backup -- create <team-db> <new-backup-file>\n        npm run team:backup -- verify <backup-file>\n        npm run team:backup -- restore <backup-file> <new-team-db>"],
  ["입력은 일반 SQLite 파일이어야 합니다.", "Input must be a regular SQLite file."],
  ["링커 팀 DB가 아닙니다. 팀 서버의 DB 또는 그 백업을 선택해 주세요.", "Not a Linker team database. Select a team server DB or one of its backups."],
  ["DB 무결성 검사에 실패했습니다. 다른 백업을 확인해 주세요.", "Database integrity check failed. Check another backup."],
  ["대상 파일 또는 SQLite 보조 파일이 이미 있습니다. 새 경로를 선택해 주세요.", "The destination file or an SQLite sidecar file already exists. Choose a new path."],
  ["백업을 단일 SQLite 파일로 저장하지 못했습니다.", "Failed to save the backup as a single SQLite file."],
  ["백업 생성과 복원은 macOS 또는 Linux에서 실행해 주세요.", "Run backup creation and restore on macOS or Linux."],
  ["대상 파일이 이미 있습니다. 새 경로를 선택해 주세요.", "The destination file already exists. Choose a new path."],
  ["팀 DB 백업을 만들고 무결성을 확인했습니다.", "Created and verified the team database backup."],
  ["팀 DB 백업의 무결성을 확인했습니다.", "Verified the team database backup."],
  ["입력 파일과 대상 폴더가 있는지 확인해 주세요.", "Check that the input file and destination directory exist."],
  ["SQLite 파일을 처리하지 못했습니다. 파일 형식과 상태를 확인해 주세요.", "Could not process the SQLite file. Check its format and state."],
]);

function translateIssue(message) {
  return englishMessages.get(message) ?? message
    .replace(/^잘못된 상태: /, "Invalid status: ")
    .replace(/^하루 제안 한도\((\d+)건\)를 넘었다\.$/, "Daily proposal limit of $1 exceeded.")
    .replace(/^새 팀 DB를 복원했습니다\. 기존 AI 연결 (\d+)개를 폐기했습니다\.$/, "Restored the new team database and revoked $1 existing AI connections.");
}

export function translateServerMessage(message, lang) {
  if (lang !== "en" || typeof message !== "string") return message;
  const translated = translateIssue(message);
  if (translated !== message) return translated;
  const mcpValidation = message.match(/^(MCP error -32602: Input validation error: Invalid arguments for tool [^:\n]+: )([\s\S]*)$/);
  if (mcpValidation) {
    const [, prefix, issues] = mcpValidation;
    return prefix + issues.split("\n").map((issue) => {
      const path = issue.indexOf(" at ");
      return path === -1 ? translateIssue(issue) : translateIssue(issue.slice(0, path)) + issue.slice(path);
    }).join("\n");
  }
  // The web layer prefixes Zod issues with a field path and joins them with "; ".
  return message.split("; ").map((issue) => {
    const separator = issue.indexOf(": ");
    if (separator === -1) return translateIssue(issue);
    const prefix = issue.slice(0, separator + 2);
    return `${prefix}${translateIssue(issue.slice(separator + 2))}`;
  }).join("; ");
}

function markdownHeading(value) {
  return value.replace(/\s+/gu, " ").trim().replace(/[!-/:-@\u005b-\u0060{-~]/g, "\\$&");
}

function markdownLiteral(value) {
  // Pick a fence longer than any run in the value, so it stays literal even with embedded fences.
  let width = 3;
  for (const run of value.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
  const fence = "`".repeat(width);
  return `${fence}\n${value.replace(/\r\n?/g, "\n")}\n${fence}`;
}

const markdownCopy = {
  ko: {
    projectDecisions: "프로젝트 결정", projectId: "프로젝트 번호", decision: "결정",
    intro: "승인된 결정과 교체된 결정만 포함합니다. 제안, 초안, 대화, 문서, 작업 및 AI 연결 정보는 포함하지 않습니다.",
    empty: "내보낼 결정이 없습니다.",
    status: "상태", approved: "승인", superseded: "교체됨", revision: "버전",
    replaces: "이전 결정 번호", assignee: "담당자 계정 번호", approvedBy: "승인자 계정 번호",
    approvedAt: "승인 시각", updatedAt: "변경 시각", body: "결정 내용", reason: "승인 이유",
    none: "없음", unassigned: "미지정", notRecorded: "기록 없음",
  },
  en: {
    projectDecisions: "Project decisions", projectId: "Project ID", decision: "Decision",
    intro: "Includes only approved and superseded decisions. Proposals, drafts, chat, documents, tasks, and AI connections are excluded.",
    empty: "No decisions to export.",
    status: "Status", approved: "Approved", superseded: "Superseded", revision: "Revision",
    replaces: "Replaces decision", assignee: "Assignee account ID", approvedBy: "Approved by account ID",
    approvedAt: "Approved at", updatedAt: "Updated at", body: "Decision", reason: "Approval reason",
    none: "None", unassigned: "Unassigned", notRecorded: "Not recorded",
  },
};

export function decisionMarkdown({ project, decisions }, lang = "ko") {
  const copy = lang === "en" ? markdownCopy.en : markdownCopy.ko;
  const sections = [
    `# ${copy.projectDecisions}: ${markdownHeading(project.name)}`,
    `${copy.projectId}: ${project.id}`,
    copy.intro,
  ];
  if (!decisions.length) sections.push(copy.empty);
  for (const row of decisions) {
    sections.push(`## ${copy.decision} ${row.id}: ${markdownHeading(row.title)}`,
      [
        `- ${copy.status}: ${row.status === "approved" ? copy.approved : copy.superseded} (${row.status})`,
        `- ${copy.revision}: ${row.revision}`,
        `- ${copy.replaces}: ${row.replaces_id ?? copy.none}`,
        `- ${copy.assignee}: ${row.assignee_account_id ?? copy.unassigned}`,
        `- ${copy.approvedBy}: ${row.approved_by ?? copy.notRecorded}`,
        `- ${copy.approvedAt}: ${row.approved_at ? markdownHeading(row.approved_at) : copy.notRecorded}`,
        `- ${copy.updatedAt}: ${markdownHeading(row.updated_at)}`,
      ].join("\n"),
      `### ${copy.body}`, markdownLiteral(row.body),
      `### ${copy.reason}`, row.approval_reason ? markdownLiteral(row.approval_reason) : copy.notRecorded);
  }
  return `${sections.join("\n\n")}\n`;
}
