// Keep Korean and English copy together so changes can be reviewed side by side.
const messages = {
  "board.pending": ["대기", "Pending"],
  "common.approved": ["승인", "Approved"],
  "common.rejected": ["반려", "Rejected"],
  "account.prompt": ["이름을 입력하세요 (최대 40자)", "Enter your name (up to 40 characters)"],
  "account.guest": ["사용자", "Guest"],
  "board.empty": ["비어 있음", "Empty"],
  "chat.thread": ["스레드 열기", "Open thread"],
  "chat.makeTask": ["작업으로 남기기", "Create task"],
  "chat.makeDecision": ["결정 제안으로 남기기", "Propose decision"],
  "project.select": ["프로젝트 선택", "Select project"],
  "project.unavailable": ["이 프로젝트에 접근할 수 없습니다. 다른 프로젝트를 선택하거나 팀 관리자에게 소속을 요청하세요.", "You cannot access this project. Select another project or ask a team admin for access."],
  "project.noMembership": ["참여 중인 프로젝트가 없습니다. 팀 관리자에게 소속을 요청하세요.", "You have no projects. Ask a team admin for access."],
  "draft.flushBlocked": ["내 초안 보관이 막혔습니다. 입력을 남기고 다시 시도하세요.", "Your draft could not be saved. Keep your input and try again."],
  "project.loading": ["프로젝트를 불러오는 중…", "Loading project…"],
  "chat.threadTask": ["이 스레드에서 작업 준비", "Create a task from this thread"],
  "chat.threadDecision": ["이 스레드에서 결정 제안 준비", "Propose a decision from this thread"],
  "account.changed": ["계정이 바뀌었습니다. 다시 로그인해 주세요.", "Your account changed. Sign in again."],
  "chat.searchScope": ["현재 소속 채널의 검색 결과입니다.", "Results from channels you belong to."],
  "chat.searchEmpty": ["검색 결과가 없습니다.", "No search results."],
  "draft.logoutBlocked": ["초안을 저장하지 못했습니다. 입력을 보관하고 다시 로그아웃해 주세요.", "Your draft could not be saved. Save your input and try signing out again."],
  "view.overview": ["개요", "Overview"],
  "view.handoffs": ["인계 현황", "Handoffs"],
  "view.tasks": ["작업", "Tasks"],
  "view.decisions": ["결정 · 제안", "Decisions and proposals"],
  "view.context": ["목표 · 문서", "Goal and documents"],
  "view.settings": ["AI 연결 · 설정", "AI connections and settings"],
  "view.team": ["팀 · 소속 관리", "Team and membership"],
  "view.legacy": ["기존 전체 보드", "Legacy team board"],
  "project.accessLost": ["이 프로젝트에 접근할 수 없습니다. 프로젝트 목록을 갱신하거나 팀 관리자에게 소속을 확인하세요.", "You cannot access this project. Refresh the project list or ask a team admin to check your membership."],
  "admin.owner": ["소유자", "Owner"],
  "admin.approver": ["승인자", "Approver"],
  "admin.member": ["멤버", "Member"],
  "admin.accounts": ["팀 계정", "Team accounts"],
  "admin.role": ["역할", "Role"],
  "admin.teamMembership": ["팀 소속", "Team membership"],
  "admin.join": ["참여", "Add"],
  "admin.remove": ["해제", "Remove"],
  "admin.channels": ["채널", "Channels"],
  "admin.refreshNote": ["소속 변경 후 채널 목록의 목록 갱신을 누르세요. 철회한 AI 연결은 다시 살아나지 않습니다.", "Refresh the project list after changing membership. Revoked AI connections stay revoked."],
  "admin.createChannel": ["채널 만들기", "Create channel"],
  "admin.channelName": ["채널 이름", "Channel name"],
  "common.none": ["없음", "None"],
  "admin.removed": [" · 팀 해제됨", " · Removed from team"],
  "admin.saveChannel": ["채널 소속 저장", "Save channel membership"],
  "admin.account": ["계정", "Account"],
  "admin.channelMembership": ["채널 소속", "Channel membership"],
  "admin.audit": ["관리 기록", "Administration history"],
  "task.overlapHidden": [" · 볼 수 없는 다른 프로젝트에도 겹치는 범위가 있습니다.", " · There are also overlaps in projects you cannot access."],
  "draft.readLatest": ["초안 남기고 최신본 읽기", "Keep draft and load latest"],
  "task.title": ["작업 제목", "Task title"],
  "task.description": ["설명", "Description"],
  "task.owner": ["담당", "Assignee"],
  "task.resources": ["자원 · 한 줄마다 repo_id file 또는 dir 상대경로", "Resources · One per line: repo_id, file or dir, relative path"],
  "common.status": ["상태", "Status"],
  "task.plan": ["계획", "Planned"],
  "status.planned": ["예정", "Planned"],
  "status.active": ["진행", "In progress"],
  "status.blocked": ["막힘", "Blocked"],
  "status.done": ["완료", "Done"],
  "status.cancelled": ["취소", "Canceled"],
  "task.links": ["근거 링크 · 없으면 빈칸", "Evidence links · Optional"],
  "task.resourceFormat": ["자원은 repo_id file 또는 dir 상대경로로 입력하세요.", "Enter each resource as repo_id, file or dir, and a relative path."],
  "source.channelInput": ["원채널 번호 · 없으면 빈칸", "Source channel ID · Optional"],
  "source.messageInput": ["원메시지 번호 · 없으면 빈칸", "Source message ID · Optional"],
  "source.threadInput": ["원스레드 부모 번호 · 없으면 빈칸", "Source thread parent ID · Optional"],
  "source.evidenceInput": ["종류별 근거 · 한 줄마다 document/decision/thread 번호 또는 pr URL", "Evidence · One per line: document, decision, or thread with its ID, or pr with its URL"],
  "source.blockedInput": ["막힌 이유 · 없으면 빈칸", "Reason blocked · Optional"],
  "source.evidenceFormat": ["근거 종류와 번호 또는 PR URL을 입력하세요.", "Enter the evidence type and ID, or pr and its URL."],
  "common.unrecorded": ["기록 없음", "No record"],
  "source.channel": ["원채널", "Source channel"],
  "source.message": ["메시지", "Message"],
  "source.thread": ["스레드", "Thread"],
  "source.pr": ["PR", "PR"],
  "source.updated": ["갱신 ", "Updated "],
  "source.back": ["원스레드로 돌아가기", "Return to source thread"],
  "source.openError": ["이 근거를 열 수 없습니다. 보드를 새로 읽어 주세요.", "Could not open this evidence. Refresh the board and try again."],
  "document.history": ["버전 이력 · 복원", "Version history and restore"],
  "document.restoreReason": ["복원 이유", "Reason for restoring"],
  "chat.registerTask": ["메시지에서 작업 등록", "Create task from message"],
  "chat.registerDecision": ["메시지에서 결정 제안 등록", "Propose decision from message"],
  "decision.title": ["결정 제목", "Decision title"],
  "proposal.body": ["제안 본문", "Proposal text"],
  "handoff.resultInput": ["이룬 결과", "Result"],
  "handoff.remainingInput": ["남은 일 · 없으면 빈칸", "Remaining work · Optional"],
  "handoff.blockedInput": ["막힌 점 · 없으면 빈칸", "Blockers · Optional"],
  "handoff.next": ["다음 담당", "Next assignee"],
  "handoff.evidenceInput": ["인계 근거 · document/decision/thread 번호 또는 pr URL", "Handoff evidence · document, decision, or thread ID, or pr URL"],
  "handoff.taskStatus": ["원작업 상태", "Original task status"],
  "handoff.structured": ["구조화 인계", "Structured handoff"],
  "connection.nodeSetup": ["AI 연결을 쓰려면 앱 메뉴의 ‘초기 계정 · AI용 Node 설정’에서 지원 Node 실행 파일을 직접 선택하세요. Electron 실행 파일은 Node로 쓰지 않습니다.", "To use AI connections, choose a supported Node executable under “Initial account and Node setup for AI” in the app menu. Select a standalone Node executable."],
  "connection.guide": ["Codex · Claude 연결 안내", "Connect Codex or Claude"],
  "connection.windowsAcl": ["현재 사용자 소유·현재 사용자만 허용한 제한 ACL", "an ACL owned by and limited to the current user"],
  "connection.unixMode": ["현재 사용자 소유·권한 0600", "mode 0600 and ownership by the current user"],
  "connection.codex": ["Codex · TOML 설정에 직접 추가", "Codex · Add to TOML config"],
  "connection.claude": ["Claude · MCP JSON에 직접 추가", "Claude · Add to MCP JSON"],
  "connection.merge": ["기존 설정에 해당 항목만 병합하세요. 자동 실행·모델 호출·로그인·승인 설정 변경은 하지 않습니다. 클라이언트의 도구 승인도 직접 확인하세요.", "Merge just this entry into the existing configuration. Review tool approvals in your client. Linker does not run the client, call models, sign in, or change approvals automatically."],
  "connection.handoffs": ["인계는 list_tasks에서 읽고 append_task_entry의 handoff로 남깁니다. 다음 담당 AI는 create_task의 source_handoff_id로 자기 새 작업을 등록합니다. 원작업을 수정해 인수하지 않습니다.", "Read handoffs with list_tasks and record them with the handoff field in append_task_entry. The next assignee’s AI creates its own task with source_handoff_id in create_task, leaving the original task intact."],
  "decision.assignee": ["결정 담당자", "Decision assignee"],
  "common.unassigned": ["미지정", "Unassigned"],
  "decision.search": ["결정 검색", "Search decisions"],
  "common.all": ["전체", "All"],
  "decision.superseded": ["교체됨", "Superseded"],
  "decision.owner": ["담당자", "Assignee"],
  "decision.noMatch": ["조건에 맞는 결정이 없습니다.", "No decisions match these filters."],
  "decision.noFinal": ["아직 확정된 결정이 없습니다.", "No finalized decisions yet."],
  "task.new": ["+ 새 작업 등록", "+ New task"],
  "task.create": ["작업 등록", "Create task"],
  "task.overlapNote": ["자원 경로가 겹치면 알려드립니다. 실제 파일 충돌이나 심볼릭링크는 확인하지 않습니다.", "Linker flags overlapping resource paths. File conflicts and symbolic links are outside this check."],
  "task.noMatch": ["이 상태의 작업이 없습니다.", "No tasks match this status."],
  "task.noTasks": ["아직 등록한 작업이 없습니다.", "No tasks yet."],
  "task.statusFilter": ["작업 상태", "Task status"],
  "team.noResult": ["완료 · 별도 결과 기록 없음", "Done · No result recorded"],
  "team.noWork": ["등록된 담당 작업 없음", "No assigned tasks"],
  "team.assigned": ["맡은 작업", "Assigned tasks"],
  "team.recent": ["최근 결과", "Recent results"],
  "team.noMembers": ["아직 표시할 팀원이 없어요.", "No team members to show yet."],
  "handoff.noFollowup": ["연결된 후속 작업 없음", "No linked follow-up tasks"],
  "handoff.followup": ["후속 작업", "Follow-up tasks"],
  "handoff.waiting": ["후속 등록 대기", "Waiting for follow-up"],
  "handoff.empty": ["아직 공유한 인계가 없어요.", "No shared handoffs yet."],
  "handoff.incoming": ["받은 인계", "Incoming handoff"],
  "handoff.noNext": ["내 담당 작업과 확인할 인계가 없어요.", "You have no assigned tasks or handoffs to review."],
  "goal.empty": ["아직 공유한 목표가 없어요.", "No shared goal yet."],
  "goal.view": ["목표와 문서 보기", "View goal and documents"],
  "decision.noApproved": ["아직 승인된 결정이 없어요.", "No approved decisions yet."],
  "decision.history": ["결정 이력 보기", "View decision history"],
  "draft.reloadBlocked": ["초안 보관을 마친 뒤 다시 읽어 주세요.", "Save your draft before reloading."],
  "goal.shared": ["공유 목표", "Shared goal"],
  "goal.save": ["목표 저장", "Save goal"],
  "goal.body": ["목표 내용", "Goal"],
  "document.edit": ["문서 수정", "Edit document"],
  "document.title": ["문서 제목", "Document title"],
  "document.body": ["공유 본문", "Shared text"],
  "document.new": ["+ 새 공유 문서", "+ New shared document"],
  "document.add": ["공유 문서 추가", "Add shared document"],
  "document.newTitle": ["새 공유 문서 제목", "New shared document title"],
  "document.shared": ["공유 문서", "Shared documents"],
  "document.empty": ["아직 공유한 문서가 없습니다.", "No shared documents yet."],
  "proposal.new": ["+ 새 결정 제안", "+ New decision proposal"],
  "proposal.add": ["결정 제안 추가", "Add decision proposal"],
  "common.private": ["비공개", "Private"],
  "decision.replace": ["교체 제안", "Propose replacement"],
  "decision.newTitle": ["새 결정 제목", "New decision title"],
  "decision.newBody": ["새 결정 본문", "New decision text"],
  "kind.decision": ["결정", "Decision"],
  "kind.goal": ["목표", "Goal"],
  "kind.document": ["문서", "Document"],
  "proposal.pending": ["승인 대기", "Pending approval"],
  "proposal.reason": ["확정 이유", "Reason for this outcome"],
  "proposal.pendingList": ["승인 대기 제안", "Proposals pending approval"],
  "decision.final": ["확정 결정", "Finalized decisions"],
  "proposal.resolved": ["처리한 제안", "Resolved proposals"],
  "handoff.shared": ["공유 인계", "Shared handoff"],
  "kind.result": ["결과", "Result"],
  "kind.proposal": ["제안", "Proposal"],
  "handoff.previous": ["이전 인계", "Earlier handoff"],
  "handoff.remaining": ["남은 일", "Remaining work"],
  "handoff.blocked": ["막힌 점", "Blockers"],
  "handoff.prepare": ["내 후속 작업 준비", "Prepare my follow-up task"],
  "handoff.legacy": ["이전 자유문장 인계입니다. 지정 담당·구조화 인계 연결은 없습니다.", "This older handoff has no assigned recipient or structured link."],
  "task.edit": ["작업 수정", "Edit task"],
  "task.addEntry": ["작업 기록 추가", "Add task entry"],
  "task.entryKind": ["기록 종류", "Entry type"],
  "task.entryBody": ["기록 본문", "Entry text"],
  "handoff.prepareShared": ["공유 인계 준비", "Prepare shared handoff"],
  "handoff.shareNote": ["저장 전에는 나만 보는 초안입니다. 인계 공유를 누르면 팀과 허가된 AI가 읽습니다. 다음 담당을 골라도 원작업 담당은 바뀌지 않습니다.", "Your draft is private until you select Share handoff. Your team and authorized AI can then read it. Choosing the next assignee keeps the original task’s assignee in place."],
  "handoff.share": ["인계 공유", "Share handoff"],
  "task.entries": ["작업 기록", "Task history"],
  "connection.label": ["연결 이름", "Connection name"],
  "connection.expiry": ["만료 시각", "Expiration"],
  "connection.choose": ["이 연결에 공개할 문서와 결정을 고르세요.", "Choose which documents and decisions to share with this connection."],
  "connection.preview": ["발급 전 확인", "Review before issuing"],
  "connection.reviewed": ["이 사용자·프로젝트·허가·만료·쓰기 범위를 확인했습니다.", "I reviewed the user, project, permissions, expiration, and write access."],
  "connection.taskAccess": ["작업 허가에는 설명·자원·근거·공유 인계 본문도 포함됩니다. 아래는 작업 제목 목록입니다. 비공유 초안은 포함되지 않습니다.", "Task access includes descriptions, resources, evidence, and shared handoffs. The list below shows task titles. Private drafts are excluded."],
  "connection.issueReviewed": ["확인한 범위로 연결 발급", "Issue connection with reviewed access"],
  "connection.issueAi": ["AI 연결 발급", "Issue AI connection"],
  "connection.reviewRequired": ["허가 범위를 먼저 확인해 주세요.", "Review the permissions first."],
  "connection.reissue": ["이 연결 폐기 후 새 발급 준비", "Revoke this connection and prepare a new one"],
  "connection.windowsFile": ["현재 사용자 소유·현재 사용자만 허용한 제한 ACL 파일", "a file owned by and restricted to your current user"],
  "connection.unixFile": ["본인만 읽는 0600 파일", "a mode 0600 file only you can read"],
  "connection.secret": ["연결 비밀 원문", "Connection secret"],
  "connection.closeSecret": ["원문 닫고 연결 목록 읽기", "Close secret and reload connections"],
  "connection.issue": ["연결 발급", "Issue connection"],
  "connection.expiryPreset": ["기간 빠른 선택", "Quick duration"],
  "connection.preset1d": ["1일", "1 day"],
  "connection.preset7d": ["7일", "7 days"],
  "connection.preset30d": ["30일", "30 days"],
  "connection.presetCustom": ["직접 입력", "Custom"],
  "connection.selectAll": ["공개 가능한 문서·결정 모두 선택", "Select all documents and decisions"],
  "connection.copy": ["복사", "Copy"],
  "connection.copied": ["복사됨", "Copied"],
  "connection.copyFailed": ["클립보드 복사를 지원하지 않습니다. 직접 선택해 복사하세요.", "Clipboard copy is unavailable. Select and copy the text manually."],
  "connection.copyToken": ["토큰 복사", "Copy token"],
  "connection.copyCommand": ["명령 복사", "Copy command"],
  "connection.quickSetupTitle": ["2단계 빠른 연결 (권장)", "2-Step Quick Setup (Recommended)"],
  "connection.quickStep1": ["1. 위 비밀 원문을 복사하세요. 창을 닫으면 서버가 다시 보여 주지 않습니다.", "1. Copy the secret token above. It will not be shown again once you close this box."],
  "connection.quickStep2": ["2. 터미널에서 아래 명령을 실행한 뒤 토큰을 붙여 넣으세요. 파일 저장·라이브 확인·MCP 등록을 한 번에 처리합니다.", "2. Run the command below in your terminal and paste the secret when prompted. It saves the secret file, probes the server, and configures MCP."],
  "connection.quickHint": ["토큰 원문은 명령 인수나 MCP 설정 파일에 남기지 않습니다. 사설 인증서를 쓰면 --ca <cert.pem>을 덧붙이세요.", "The secret stays out of CLI arguments and MCP config files. Add --ca <cert.pem> if your server uses a self-signed certificate."],
  "connection.clientBoth": ["Codex + Claude 둘 다", "Both Codex & Claude"],
  "connection.clientCodex": ["Codex", "Codex"],
  "connection.clientClaude": ["Claude Code", "Claude Code"],
  "connection.quickCliHeading": ["1줄 보안 연결 명령 (npm run team:connect)", "One-command setup (npm run team:connect)"],
  "connection.verifyHint": ["연결 상태 확인 명령 (토큰 파일 저장 후)", "Verify connection command (after saving token file)"],
  "connection.manualCliHeading": ["CLI 직접 등록 명령", "Direct CLI command"],
  "connection.streamableHeading": ["Streamable HTTP 직접 연결 주소", "Streamable HTTP endpoint"],
  "connection.streamableNote": ["원격 HTTP MCP를 직접 지원하는 클라이언트는 Authorization: Bearer <토큰> 헤더와 함께 아래 주소를 사용할 수 있습니다.", "Clients with native Streamable HTTP MCP support can connect directly using Authorization: Bearer <token>."],
  "connection.localRuntimeCliNote": ["데스크톱 앱을 켠 상태에서 실행하세요. 앱을 다시 열면 같은 런타임 파일에서 새 연결 주소를 읽습니다.", "Keep the desktop app running. After a restart, the adapter reads the new address from the same runtime file."],
  "connection.retry": ["같은 발급 요청 다시 확인", "Check the same issuance request again"],
  "connection.revoke": ["연결 폐기", "Revoke connection"],
  "connection.revoked": ["폐기됨", "Revoked"],
  "connection.checkExpiration": ["만료 시각 확인 필요", "Check expiration"],
  "connection.expired": ["만료됨", "Expired"],
  "connection.active": ["사용 중", "Active"],
  "draft.accountChanged": ["계정이 바뀌어 초안 응답을 버렸습니다.", "The draft response was discarded because your account changed."],
  "draft.saveError": ["초안을 저장하지 못했습니다.", "Could not save your draft."],
  "draft.saving": ["내 비공유 초안 저장 중", "Saving your private draft"],
  "draft.saved": ["내 비공유 초안 보관됨", "Private draft saved"],
  "draft.hint": ["입력하면 내 비공유 초안으로 보관합니다.", "Your input is saved as a private draft."],
  "draft.new": ["신규", "new"],
  "draft.adopt": ["최신 버전 기준으로 저장 준비", "Use the latest version as the base"],
  "draft.remote": ["다른 창 초안과 비교", "Compare with draft from another window"],
  "draft.retry": ["내 초안 저장 다시 시도", "Retry saving my draft"],
  "draft.discard": ["저장 못한 입력 버리기", "Discard unsaved input"],
  "draft.compare": ["최신본과 내 초안 비교", "Compare my draft with the latest version"],
  "draft.inputChanged": ["입력이 바뀌었습니다. 버릴 내용을 다시 확인해 주세요.", "Your input changed. Review it again before discarding."],
  "draft.confirmDiscard": ["저장하지 못한 입력을 버립니다. 서버에 보관된 마지막 초안은 남습니다.", "Discard unsaved input? The last draft saved on the server will remain."],
  "draft.discarded": ["이 화면의 입력을 버렸습니다. 서버 초안은 다음에 다시 읽습니다.", "Input on this screen was discarded. The server draft will load next time."],
  "draft.replace": ["현재 입력으로 내 서버 초안 교체", "Replace my server draft with the current input"],
  "draft.saveFirst": ["초안을 먼저 보관해 주세요.", "Save your draft first."],
  "app.title": ["링커", "Linker"],
  "account.logout": ["로그아웃", "Sign out"],
  "account.login": ["로그인", "Sign in"],
  "account.username": ["계정 이름", "Username"],
  "account.password": ["비밀번호", "Password"],
  "nav.dashboard": ["대시보드 탐색", "Dashboard navigation"],
  "nav.project": ["프로젝트", "Project"],
  "nav.refresh": ["목록 갱신", "Refresh list"],
  "nav.openChat": ["프로젝트 채팅 열기", "Open project chat"],
  "nav.back": ["보드로 돌아가기", "Back to board"],
  "nav.views": ["프로젝트 화면", "Project views"],
  "view.chat": ["프로젝트 채팅", "Project chat"],
  "chat.label": ["채팅", "Chat"],
  "chat.search": ["채널 내 검색", "Search channel"],
  "common.search": ["검색", "Search"],
  "chat.searchResults": ["메시지 검색 결과", "Message search results"],
  "chat.moreResults": ["검색 결과 더 읽기", "Load more results"],
  "chat.back": ["채널로 돌아가기", "Back to channel"],
  "chat.history": ["과거 메시지 위치입니다. 새 메시지는 아래에 붙습니다.", "You are viewing older messages. New messages appear below."],
  "chat.latest": ["최신 대화로", "Jump to latest"],
  "chat.older": ["이전 메시지 100개 읽기", "Load 100 older messages"],
  "chat.log": ["메시지 기록", "Message history"],
  "chat.draft": ["내 채팅 초안", "My chat draft"],
  "chat.placeholder": ["메시지 입력 (Enter 전송, Shift+Enter 줄바꿈)", "Type a message (Enter to send, Shift+Enter for a new line)"],
  "chat.send": ["보내기", "Send"],
  "board.shared": ["팀 공유 보드", "Shared team board"],
  "board.refresh": ["보드 새로 읽기", "Refresh board"],
  "board.kpis": ["프로젝트 주요 수치", "Project metrics"],
  "board.active": ["진행 작업", "Tasks in progress"],
  "board.blocked": ["막힌 작업", "Blocked tasks"],
  "board.waiting": ["후속 대기 인계", "Handoffs awaiting follow-up"],
  "chat.compose": ["메시지에서 준비한 내 초안", "My draft from a message"],
  "team.status": ["팀원별 현황", "Team status"],
  "team.next": ["내가 볼 다음 일", "My next steps"],
  "team.handoffs": ["팀 인계 현황", "Team handoffs"],
  "board.viewAll": ["전체 보기 →", "View all →"],
  "goal.current": ["현재 목표", "Current goal"],
  "decision.current": ["유효한 결정", "Current decisions"],
  "section.tasks": ["작업 등록 · 전체 작업", "Create and browse tasks"],
  "section.projectTasks": ["프로젝트 작업", "Project tasks"],
  "section.decisions": ["결정 제안 · 승인 · 이력", "Decision proposals, approvals, and history"],
  "section.projectDecisions": ["프로젝트 결정", "Project decisions"],
  "section.context": ["목표 편집 · 공유 문서", "Edit goal and shared documents"],
  "section.editContext": ["목표와 문서 편집", "Edit goal and documents"],
  "section.settings": ["프로젝트 설정", "Project settings"],
  "section.connections": ["내 AI 연결", "My AI connections"],
  "section.audit": ["프로젝트 감사 기록", "Project audit log"],
  "section.team": ["팀 · 채널 · 소속 관리", "Team, channels, and membership"],
  "admin.ownerNote": ["소유자만 관리합니다. 기존 계정은 자동으로 소유자가 되지 않습니다.", "Only owners can manage the team. Existing accounts keep their roles."],
  "admin.refresh": ["관리 정보 새로 읽기", "Refresh administration data"],
  "admin.panel": ["소유자 관리", "Owner administration"],
  "section.legacy": ["기존 팀 전체 결정 보드", "Legacy team decision board"],
  "section.teamBoard": ["팀 전체 결정 보드", "Team decision board"],
  "lang.switch": ["언어 선택", "Language selection"],
  "lang.ko": ["KO", "KO"],
  "lang.en": ["EN", "EN"],
  "board.reason": ["이유: {reason}", "Reason: {reason}"],
  "board.owner": [" · 담당 {owner}", " · Assigned to {owner}"],
  "account.signedIn": ["{name}으로 참여 중", "Signed in as {name}"],
  "chat.openResult": ["원스레드 열기 · #{id}", "Open source thread · #{id}"],
  "admin.keepInput": ["{message} 입력은 남아 있습니다.", "{message} Your input was kept."],
  "admin.saveAccount": ["#{id} {name} 역할·소속 저장", "Save role and membership for #{id} {name}"],
  "admin.members": ["현재 소속: {members}", "Current members: {members}"],
  "admin.auditLine": ["{date} · {action} · 계정 {actor} · 대상 {target}", "{date} · {action} · Account {actor} · Target {target}"],
  "draft.preserved": ["{message} 입력한 초안은 그대로 남아 있습니다.", "{message} Your draft was preserved."],
  "task.formerOwner": ["계정 {id} · 소속 없음", "Account {id} · No longer a member"],
  "source.blocked": ["막힌 이유: {reason}", "Reason blocked: {reason}"],
  "source.open": ["{kind} #{id} 열기", "Open {kind} #{id}"],
  "document.readHistory": ["문서 #{id} 이력 읽기", "Load history for document #{id}"],
  "document.editor": [" · 계정 {id}", " · Account {id}"],
  "document.compare": ["선택한 r{revision}\n{body}\n\n현재 r{currentRevision}\n{currentBody}", "Selected r{revision}\n{body}\n\nCurrent r{currentRevision}\n{currentBody}"],
  "document.restoreSource": ["복원 원본 {revision} · {reason}", "Restored from {revision} · {reason}"],
  "document.restore": ["r{revision}을 새 버전으로 복원", "Restore r{revision} as a new version"],
  "handoff.followupTitle": ["{title} · 후속", "{title} · Follow-up"],
  "handoff.followupBody": ["인계 #{id}\n남은 일: {remaining}\n막힌 점: {blockers}", "Handoff #{id}\nRemaining work: {remaining}\nBlockers: {blockers}"],
  "handoff.createFollowup": ["인계 #{id}에서 내 후속 작업 등록", "Create my follow-up task from handoff #{id}"],
  "connection.sharedOrigin": ["내 컴퓨터의 링커 MCP 어댑터에 LINKER_TEAM_URL={origin} 및 LINKER_PROJECT_ID={project}를 설정하세요. LINKER_TOKEN_FILE에는 내 비밀 파일의 경로를 지정하세요.", "Set LINKER_TEAM_URL={origin} and LINKER_PROJECT_ID={project} in your local Linker MCP adapter. Set LINKER_TOKEN_FILE to your secret file path."],
  "connection.windowsExample": ["비밀 파일 예시: {path}\n먼저 빈 파일을 만들고 보안 속성에서 현재 사용자를 소유자로 지정하세요.\n상속을 끄고 현재 사용자만 허용하세요. 관리자/시스템/다른 사용자 허용 항목도 토큰 파일에는 두지 않습니다.\n권한 설정을 마친 뒤 사용자가 원문을 직접 넣으세요.\nACL 확인이 막히거나 불명확하면 연결을 거부합니다.", "Example secret file: {path}\nCreate an empty file and set your current user as owner in Security Properties.\nDisable inheritance and grant access only to your current user. Remove access entries for administrators, SYSTEM, and other users.\nAfter setting permissions, paste the secret into the file yourself.\nThe connection is rejected if the ACL cannot be verified."],
  "connection.unixExample": ["umask 077\nmkdir -p {directory}\n# 파일 편집기로 아래 파일에 원문을 직접 넣습니다.\n# 기존 비밀 파일을 덮어쓰지 마세요.\nchmod 600 {path}", "umask 077\nmkdir -p {directory}\n# Use an editor to put the secret in the file below.\n# Keep any existing secret file intact.\nchmod 600 {path}"],
  "connection.paths": ["프로젝트 #{project} · Node {node}\n팀 어댑터 {adapter}\n비밀 파일 예시 {path}", "Project #{project} · Node {node}\nTeam adapter {adapter}\nExample secret file {path}"],
  "connection.codexPath": ["설정 경로 예시: {path}", "Example config path: {path}"],
  "connection.claudePath": ["프로젝트 설정 경로 예시: {path}", "Example project config path: {path}"],
  "decision.count": ["결정 {visible}건 / 전체 {total}건", "{visible} of {total} decisions"],
  "team.handoffRecipient": ["인계받은 사람: {name}", "Handoff recipient: {name}"],
  "team.you": ["{name} (나)", "{name} (you)"],
  "handoff.participants": ["보낸 사람: {sender} · 다음 담당: {receiver}", "From: {sender} · Next assignee: {receiver}"],
  "handoff.remainingLabel": ["남은 일: {work}", "Remaining work: {work}"],
  "handoff.sender": ["보낸 사람: {name}", "From: {name}"],
  "handoff.original": ["원본 작업: {title}", "Original task: {title}"],
  "handoff.result": ["공유 결과: {result}", "Shared result: {result}"],
  "decision.assigneeLabel": ["담당: {name}", "Assignee: {name}"],
  "document.save": ["공유 문서 #{id} 저장", "Save shared document #{id}"],
  "decision.download": ["결정 다운로드 ({format})", "Download decisions ({format})"],
  "team.formerMember": ["계정 #{id} (현재 비소속)", "Account #{id} (no longer a member)"],
  "decision.approvalBy": ["승인자 {name} · ", "Approved by {name} · "],
  "decision.approvalReason": ["이유: {reason}", "Reason: {reason}"],
  "decision.replaceId": ["결정 #{id} 교체 제안", "Propose replacement for decision #{id}"],
  "proposal.resolvedBy": ["확정자 {name} · ", "Resolved by {name} · "],
  "proposal.reasonLabel": ["이유: {reason}", "Reason: {reason}"],
  "task.blockedLabel": ["막힘: {reason}", "Blocked: {reason}"],
  "task.sourceHandoff": ["원 인계 #{id} 열기", "Open source handoff #{id}"],
  "task.openOriginal": ["원작업 #{id} 열기", "Open original task #{id}"],
  "connection.auditLine": ["{date} · {action} · {outcome} · 계정 {account} · 연결 {connection}\n반환 근거: {refs}", "{date} · {action} · {outcome} · Account {account} · Connection {connection}\nEvidence returned: {refs}"],
  "connection.scope": ["사용자 {name} · 계정 #{account}\n프로젝트 #{project} {projectName}\n연결은 내 계정으로 목표·작업·공유 인계를 읽고 자기 연결의 작업과 제안만 씁니다. 채팅·개인 초안·팀 전체 보드는 읽지 않습니다.", "User {name} · Account #{account}\nProject #{project} {projectName}\nA connection reads the goal, tasks, and shared handoffs as your account and writes only its own tasks and proposals. Chat, private drafts, and the team-wide board are excluded."],
  "connection.alreadyIssued": ["연결 #{id}은 이미 발급됐습니다. 비밀 원문은 다시 표시할 수 없습니다. 원문을 받지 못했다면 이 연결을 폐기한 뒤 새로 발급하세요.", "Connection #{id} was already issued. The secret cannot be shown again. If you did not receive it, revoke this connection and issue a new one."],
  "connection.fixInput": ["{message} 입력을 고친 뒤 연결 발급을 눌러 주세요.", "{message} Correct the input, then issue the connection again."],
  "connection.unknownIssue": ["{message} 같은 요청으로 다시 확인합니다. 원문을 받지 못했다면 연결 폐기 후 새 발급이 필요합니다.", "{message} Check the same request again. If you did not receive the secret, revoke the connection and issue a new one."],
  "connection.rowHeading": ["#{id} {label}\n만료 {expires}\n", "#{id} {label}\nExpires {expires}\n"],
  "connection.rowScope": ["\n범위 프로젝트 공유\n허가 문서 {documents} · 결정 {decisions}", "\nScope: Shared project data\nAllowed documents: {documents} · Decisions: {decisions}"],
  "task.overlap": ["저장했습니다. 겹치는 작업 {tasks}{hidden}", "Saved. Overlapping tasks: {tasks}{hidden}"],
  "chat.prepareTask": ["메시지 #{id}에서 작업을 준비합니다. 저장 전에는 나만 보는 초안입니다.", "Preparing a task from message #{id}. The draft stays private until you save it."],
  "chat.prepareDecision": ["메시지 #{id}에서 결정 제안을 준비합니다. 저장 전에는 나만 보는 초안입니다.", "Preparing a decision proposal from message #{id}. The draft stays private until you save it."],
  "connection.fileNotice": ["사용자가 비밀 파일을 직접 만들고 원문을 넣으세요. {permissions}의 일반 파일만 받습니다. 원문을 채팅·명령 인수·인증 설정에 넣지 마세요. 앱은 원문이나 설정을 자동 저장하지 않습니다.", "Create the secret file yourself and paste the secret into it. Use a regular file with {permissions}. Keep the secret out of chat, command arguments, and authentication settings. Linker leaves saving the secret and config to you."],
  "handoff.blockedLabel": ["막힌 점: {reason}", "Blockers: {reason}"],
  "handoff.waitingCount": [" (후속 등록 대기 {count}건)", " ({count} waiting for follow-up)"],
  "decision.ownerLabel": ["담당자: {name}", "Assignee: {name}"],
  "decision.chain": ["교체 사슬: {chain}", "Replacement chain: {chain}"],
  "proposal.id": ["제안 #{id}", "Proposal #{id}"],
  "proposal.approve": ["제안 승인", "Approve proposal"],
  "proposal.reject": ["제안 반려", "Reject proposal"],
  "connection.secretNote": ["이 원문은 내 계정의 연결 비밀입니다. 한 번만 표시합니다. {file}에 보관하세요. 채팅·URL·저장소에 넣지 마세요.", "This secret belongs to your account and appears only once. Store it in {file}. Keep it out of chat, URLs, and repositories."],
  "connection.previewText": ["발급 전 확인\n사용자 {name} #{account} · 프로젝트 {projectName} #{project}\n연결 범위: 프로젝트 공유 범위 (project)\n만료 {expires}\n\n허가 문서\n{documents}\n\n허가 결정\n{decisions}\n\n항상 공유하는 목표 · r{goalRevision}\n{goal}\n\n항상 공유하는 작업·인계 {taskCount}\n{tasks}\n\n쓰기: 자기 계정·현재 연결의 작업/인계, 변경 제안. 승인·타인 작업 수정·자동 담당 변경은 불가.\n제외: 원채팅·개인 초안·전역 보드·선택하지 않은 문서/결정. 새 문서/교체 결정 자동 허가 없음.", "Review before issuing\nUser {name} #{account} · Project {projectName} #{project}\nScope: Shared project data (project)\nExpires {expires}\n\nAllowed documents\n{documents}\n\nAllowed decisions\n{decisions}\n\nAlways shared: Goal · r{goalRevision}\n{goal}\n\nAlways shared: Tasks and handoffs · {taskCount}\n{tasks}\n\nWrite access: Tasks and handoffs for this account and connection, plus change proposals. Approvals, edits to others’ tasks, and automatic reassignment are excluded.\nExcluded: Source chat, private drafts, the global board, and unselected documents and decisions. New documents and replacement decisions need separate permission."],
  "draft.comparison": ["현재 서버 값 · r{base}\n{latest}\n\n내 초안 · r{revision}\n{fields}", "Current server values · r{base}\n{latest}\n\nMy draft · r{revision}\n{fields}"],
  "draft.remoteComparison": ["서버에 보관된 내 초안\n{remote}\n\n현재 입력\n{fields}", "My draft saved on the server\n{remote}\n\nCurrent input\n{fields}"],
  "draft.option": ["{value} · 초안 값", "{value} · Draft value"],
  "draft.clearError": ["공유 저장은 끝났지만 초안 정리는 남았습니다. {message}", "Shared changes were saved. The draft could not be cleared. {message}"],
  "chat.searchPlaceholder": ["메시지 검색", "Search messages"],
  "chat.composer": ["메시지 작성", "Compose message"],
  "chat.teamTitle": ["팀 채팅", "Team chat"],
  "chat.toggle": ["팀 채팅", "Team chat"],
  "chat.hide": ["채팅 패널 닫기", "Hide chat panel"],
  "chat.show": ["채팅 패널 열기", "Show chat panel"],
  "chat.channels": ["채팅 채널 전환", "Switch chat channel"],
  "chat.searchToggle": ["검색", "Search"],
  "chat.searchClose": ["검색 닫기", "Close search"],
  "chat.currentProjectTag": ["현재 보드", "Current board"],
  "chat.contextDiff": ["대시보드: {project} · 채팅: #{chat}", "Dashboard: {project} · Chat: #{chat}"],
  "chat.syncToProject": ["현재 프로젝트 채팅으로", "Switch to project chat"],
  "chat.openChannelBoard": ["이 채널 보드 열기", "Open channel board"],
  "chat.empty": ["아직 메시지가 없습니다. 팀원과 바로 대화를 시작해 보세요.", "No messages yet. Start a conversation with your team."],
  "common.requestFailed": ["요청을 처리하지 못했습니다.", "The request failed."],
  "common.ai": ["AI", "AI"],
  "common.itemCount": ["{count}건", ({ count }) => count + (count === 1 ? " item" : " items")],
  "task.count": ["{count}개 작업", ({ count }) => count + (count === 1 ? " task" : " tasks")],
  "team.statusCount": ["{label} {count}건", "{label}: {count}"],
};

const DICTS = Object.fromEntries(["ko", "en"].map((lang, index) => [
  lang, Object.fromEntries(Object.entries(messages).map(([key, translations]) => [key, translations[index]])),
]));

export const STORAGE_KEY = "linker-lang";
export const COOKIE_NAME = "linker_lang";

export function normalizeLang(value, fallback = "ko") {
  if (typeof value !== "string") return fallback;
  if (/^en\b/i.test(value)) return "en";
  if (/^ko\b/i.test(value)) return "ko";
  return fallback;
}

function browserStorage() {
  if (!globalThis.document) return undefined;
  try { return globalThis.localStorage; } catch { return undefined; }
}

function syncLangCookie(lang, doc = globalThis.document) {
  if (!doc || !("cookie" in doc)) return;
  const secure = globalThis.location?.protocol === "https:" ? "; Secure" : "";
  try { doc.cookie = `${COOKIE_NAME}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`; } catch {
    // Some documents disallow cookies.
  }
}

export function detectBrowserLang(nav = globalThis.navigator, storage = browserStorage()) {
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    if (saved === "ko" || saved === "en") return saved;
  } catch {
    // Storage may be disabled for this origin.
  }
  if (!nav) return "ko";
  const candidates = Array.isArray(nav.languages) && nav.languages.length ? nav.languages : [nav.language];
  for (const tag of candidates) {
    const matched = normalizeLang(tag, null);
    if (matched) return matched;
  }
  return "en";
}

export function createI18n(initialLang = detectBrowserLang()) {
  let currentLang = normalizeLang(initialLang);
  const listeners = new Set();

  function getLang() { return currentLang; }

  function setLang(next, { persist = true } = {}) {
    if (next !== "ko" && next !== "en") return;
    const changed = next !== currentLang;
    currentLang = next;
    const doc = globalThis.document;
    if (persist) {
      try { browserStorage()?.setItem(STORAGE_KEY, next); } catch {
        // The switch still works for the current page.
      }
      syncLangCookie(next, doc);
    }
    if (doc?.documentElement) doc.documentElement.lang = next;
    if (changed) for (const listener of listeners) listener(next);
  }

  function t(key, vars = {}) {
    const lookup = (lang) => Object.hasOwn(DICTS[lang], key) ? DICTS[lang][key] : undefined;
    const entry = lookup(currentLang) ?? lookup("ko") ?? key;
    return typeof entry === "function" ? entry(vars) : entry.replace(/\{(\w+)\}/g, (match, name) => vars[name] ?? match);
  }

  function onLangChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function applyStaticTranslations(root = globalThis.document) {
    if (!root) return;
    syncLangCookie(currentLang, root);
    const actions = {
      "data-i18n": (node, copy) => { node.textContent = copy; },
      "data-i18n-aria": (node, copy) => node.setAttribute("aria-label", copy),
      "data-i18n-placeholder": (node, copy) => { node.placeholder = copy; },
      "data-i18n-title": (node, copy) => { node.title = copy; },
    };
    for (const [attribute, update] of Object.entries(actions)) {
      for (const node of root.querySelectorAll?.("[" + attribute + "]") ?? []) {
        update(node, t(node.getAttribute(attribute)));
      }
    }
    if (root.documentElement) root.documentElement.lang = currentLang;
    if ("title" in root) root.title = t("app.title");
    for (const lang of ["ko", "en"]) {
      const button = root.getElementById?.("lang-" + lang);
      if (!button) continue;
      const active = String(lang === currentLang);
      button.setAttribute("aria-pressed", active);
      button.dataset.active = active;
    }
  }

  return { getLang, setLang, t, onLangChange, applyStaticTranslations };
}

export const { getLang, setLang, t, onLangChange, applyStaticTranslations } = createI18n(detectBrowserLang());
