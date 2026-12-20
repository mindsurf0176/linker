<p align="center">
  <a href="https://mindsurf0176.github.io/linker/ko/"><img src="docs/assets/linker-ko.png" width="100%" alt="Linker — Codex와 Claude Code를 잇는 GitHub 작업 인계와 팀 보드"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>한국어</strong> · <a href="https://mindsurf0176.github.io/linker/ko/">소개 사이트</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/linker-bridge"><img src="https://img.shields.io/npm/v/linker-bridge?style=flat-square&amp;label=bridge&amp;labelColor=111827&amp;color=2563eb" alt="Linker Bridge on npm"></a>
  <a href="#desktop"><img src="https://img.shields.io/badge/desktop-v0.4.3-334155?style=flat-square&amp;labelColor=111827" alt="Desktop v0.4.3"></a>
  <a href="https://github.com/mindsurf0176/linker/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/mindsurf0176/linker/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=111827" alt="CI"></a>
</p>

<p align="center">
  <a href="#bridge">브리지 설치 (베타)</a> ·
  <a href="docs/self-hosting.ko.md">팀 서버 셀프호스팅</a> ·
  <a href="#desktop">앱 다운로드</a> ·
  <a href="#demo">보드 체험</a> ·
  <a href="#docs">문서</a>
</p>

# 링커

팀원이 Codex로 결제 오류를 고쳤다면, Claude Code에서 리뷰를 이어갈 수 있습니다. **링커 브리지**로 변경 내용과 검사 결과, 남은 작업을 PR 댓글에 공유하세요.

[팀 보드](#desktop)에서는 작업별 담당자와 수정 범위가 겹치는 파일, 팀이 승인한 결정을 한눈에 볼 수 있습니다.

<a id="bridge"></a>

## GitHub 인계 브리지 v0.5.0-beta.5

데스크톱 앱을 설치하지 않아도 GitHub 이슈와 PR에서 작업을 인계할 수 있습니다.

Node.js 24.22.3 이상 24.x 또는 26.x, npm, GitHub CLI가 필요합니다. `gh auth status --hostname github.com`으로 로그인 상태를 확인하고, 필요하면 `gh auth login`으로 로그인하세요.

버전을 지정하지 않으면 npm의 `latest` 태그가 가리키는 버전을 설치합니다. 설치 후 GitHub 저장소 루트에서 `doctor`로 연결을 확인하세요.

```sh
npm install -g linker-bridge
linker-bridge doctor
```

### 자동 설정과 진단

GitHub `origin`이 있는 Git 저장소 루트에서 실행하세요.

```sh
linker-bridge init --dry-run
linker-bridge init --client codex
```

`codex`, `claude`, `both` 중 하나를 선택하고 저장소와 등록 범위를 확인한 뒤 승인하세요. 비대화식 등록에는 `--client`와 `--yes`가 모두 필요합니다. Codex는 사용자 설정에, Claude Code는 해당 프로젝트의 로컬 설정에 등록합니다. 기존 설정과 충돌하면 덮어쓰지 않습니다. 자동 등록한 브리지는 시작할 때 작업 폴더와 GitHub 원격 주소를 확인합니다. 선택한 작업 폴더에서 클라이언트를 다시 시작하고 도구 3개가 표시되는지 확인하세요.

<details>
<summary>클라이언트 등록 상태와 문제 해결</summary>

`doctor`는 CLI 설치 여부와 별도로 클라이언트별 등록 상태를 `registrations`에 표시합니다. 상태는 `ready`, `missing_cli`, `not_configured`, `disabled`, `moved_project`, `other_project`, `project_mismatch`, `missing_path`, `unsupported`, `unknown` 중 하나이며 해결 방법을 함께 안내합니다. 등록이 꺼졌거나 옮겨졌거나 손상되면 `CLIENT_REGISTRATION` 문제로 보고합니다. 클라이언트 설정만 읽고 등록된 명령은 실행하지 않습니다.

</details>

<details>
<summary>버전 고정 또는 npx로 실행</summary>

이 버전으로 고정하려면 `npm install -g linker-bridge@0.5.0-beta.5`를 실행하세요.

**전역 설치 없이 실행하기**

```sh
npx linker-bridge doctor
```

</details>

<details>
<summary>MCP 클라이언트 수동 설정</summary>

MCP 클라이언트의 stdio 설정에 다음 예시를 추가하세요. `/absolute/path/to/project`는 작업할 Git 저장소의 절대 경로로, `owner/project`는 GitHub 저장소 이름으로 바꾸세요. Windows에서는 클라이언트에 따라 `npx.cmd`를 지정하세요.

```json
{
  "mcpServers": {
    "linker-bridge": {
      "command": "npx",
      "args": ["--yes", "linker-bridge@0.5.0-beta.5", "mcp"],
      "env": {
        "LINKER_BRIDGE_ROOT": "/absolute/path/to/project",
        "LINKER_BRIDGE_REPOS": "owner/project",
        "LINKER_LANG": "ko"
      }
    }
  }
}
```

전역 설치한 브리지를 쓰려면 `"command": "linker-bridge"`, `"args": ["mcp"]`로 바꾸고 `env`는 그대로 두세요.

</details>

### PR에서 작업 인계하기

- `handoff_pull`에 `repo`와 `target`을 주면 최근 인계와 변경 경로를 읽고 로컬 작업 범위를 등록합니다. 조회만 할 때는 `claim: false`를 쓰세요. 공개 인수 댓글은 `announce: true`일 때만 게시합니다.
  - 현재 상태를 판단하기 전에 `notice`를 확인하세요. 인계 후 작성·수정된 댓글이 있으면 개수와 최신 링크를 보여 줍니다. PR의 최신 커밋이 인계 기준과 다르면 별도로 알립니다. 원래 인계 본문과 상태는 유지됩니다.
- `check_scope_overlap`은 열린 PR 및 이 PC의 다른 세션과 경로를 비교합니다. `partial: true`이면 일부 겹침이 빠질 수 있습니다. Git 변경 자동 수집에는 작업 폴더의 GitHub `origin`과 대상 저장소가 일치해야 합니다.
- `handoff_push`는 먼저 댓글을 미리 보여줍니다. 본문과 숨은 마커에 포함된 경로·브랜치·SHA도 GitHub에 공개됩니다. 사용자가 게시를 지시하면 10분 안에 같은 연결과 입력으로 `dry_run: false`와 `preview_id`를 보내세요. 재시도에는 같은 `request_key`를 사용하세요.

`LINKER_BRIDGE_REPOS`를 생략하면 읽기와 미리보기만 가능합니다. 설정하면 쉼표로 구분한 저장소에서만 읽고 씁니다. Slack은 `LINKER_SLACK_WEBHOOK` 환경변수와 `notify_slack: true`를 모두 설정한 경우에만 게시 후 상태와 링크를 보냅니다. 토큰이나 웹훅 주소를 저장소에 넣지 마세요.

저장소에서 AI 작성자 표시를 요구하면 `LINKER_BRIDGE_ATTRIBUTION`에 `[AI:Codex for Example]`처럼 공개 가능한 표기를 설정하세요. 인계와 인수 댓글 첫 줄에 표시됩니다.

<details>
<summary>인계 복구와 Slack 알림 재전송</summary>

GitHub 게시 여부가 불확실하면 기존 `repo`, `target`, `request_key`만 넣어 `handoff_pull`을 호출하세요. 작업을 인수하지 않고 본인의 게시 결과를 확인합니다. 반환된 인계와 미리보기를 대조한 뒤 재시도 여부를 결정하세요. Slack 알림만 실패했다면 먼저 채널을 확인하세요. 알림을 다시 보내려면 기존 `handoff_push` 입력에 `notify_slack: true`와 `retry_slack: true`를 설정해 미리 보고, 승인 후 새 `preview_id`와 `dry_run: false`를 전달하세요.

미리보기 후 인계·PR 커밋·겹치는 경로·대화가 바뀌면 `PREVIEW_CHANGED`로 게시를 중단합니다. 바뀐 내용을 확인하고 새 미리보기를 승인받으세요.

</details>

<details>
<summary>실사용 기록과 인계 댓글 평가</summary>

### 실사용 기록

```sh
linker-bridge pilot status
linker-bridge pilot --help
```

설치부터 첫 인수까지 걸린 시간은 `pilot setup <초>`로 남깁니다. 실제 인계 후 `pilot record pr <번호>` 또는 `pilot record issue <번호>`에 도움말의 네 가지 평가값을 붙여 기록하세요. `record`만 GitHub를 조회합니다. 로컬 체크리스트는 PR·이슈별 최신 기록을 집계하며 계정 간 협업과 장애 복구는 직접 확인합니다. `pilot status --json`으로 결과를 확인할 수 있습니다. 체크리스트를 완료해도 자동 배포되지 않습니다.

### 인계 댓글과 독자 평가

댓글 상단에서 결과와 주의할 점, 다음 할 일을 확인하세요. 검증 내역·파일 경로·근거는 아래에서 펼쳐 볼 수 있습니다. 누군가 본문을 고쳐 인계 데이터와 달라지면 `handoff_pull`은 `summary_matches: false`와 두 내용을 함께 반환하고 결과를 `partial`로 표시합니다. 원작성자가 댓글을 정정할 때까지 인수·공지·답신을 진행하지 않습니다. 댓글 첫 줄에 AI 작성자 표기가 필요하다면 `init` 실행 전에 `LINKER_BRIDGE_ATTRIBUTION`을 설정하고 등록 미리보기에서 문구를 확인하세요.

아직 독자 피드백이 없다면 `pilot record`에 `--readable pending`을 사용하세요. 독자가 본문만 읽고 결과와 다음 행동을 이해했는지 확인한 뒤 `pilot status`에 나온 평가 ID로 `linker-bridge pilot rate <rating_id> yes` 또는 `no`를 입력하세요. 평가를 나중에 추가해도 관측 횟수와 사용 기간은 그대로입니다.

베타 2와 함께 사용할 때는 베타 3 이상에서 `pilot status`를 한 번 실행하세요. 초기 개발판 기록이 있으면 호환 형식으로 변환합니다. 베타 2에서는 평가 대기가 `readable=false`로 표시됩니다. 대기 여부와 평가 ID는 베타 3 이상에서 확인하세요. 평가가 끝나면 두 버전에서 같은 결과를 볼 수 있습니다.

</details>

<details>
<summary>패키지 다운로드, 체크섬과 소스 빌드</summary>

**[GitHub에서 브리지 v0.5.0-beta.5 다운로드 (.tgz)](https://github.com/mindsurf0176/linker/releases/download/v0.5.0-beta.5/linker-bridge-0.5.0-beta.5.tgz)** · [릴리스 노트](https://github.com/mindsurf0176/linker/releases/tag/v0.5.0-beta.5) · [SHA-256 체크섬](https://github.com/mindsurf0176/linker/releases/download/v0.5.0-beta.5/SHA256SUMS.txt)

[npm 패키지](https://www.npmjs.com/package/linker-bridge/v/0.5.0-beta.5) · [npm에서 다운로드 (.tgz)](https://registry.npmjs.org/linker-bridge/-/linker-bridge-0.5.0-beta.5.tgz) · [변경 이력](https://github.com/mindsurf0176/linker/blob/main/CHANGELOG.md) · [스펙](docs/v0.5-handoff-bridge.md)

소스에서 실행하려면 `npm ci --ignore-scripts` 후 `node bin/linker-bridge.js mcp`를 사용하세요. `npm run test:bridge`는 모의 GitHub와 임시 Git 저장소로 검사합니다. `npm run bridge:pack`은 로컬 설치용 개발 패키지를 `dist/`에 만듭니다.

</details>

<a id="desktop"></a>

## v0.4.3 협업 보드

[보드와 팀 채팅 화면 보기](#screens)

<p align="center">
  <strong>링커 v0.4.3 다운로드</strong><br>
  <a href="https://github.com/mindsurf0176/linker/releases/download/v0.4.3/Linker-0.4.3-arm64.dmg">macOS · Apple Silicon (DMG)</a> |
  <a href="https://github.com/mindsurf0176/linker/releases/download/v0.4.3/Linker-0.4.3-arm64-mac.zip">macOS · Apple Silicon (ZIP)</a> |
  <a href="https://github.com/mindsurf0176/linker/releases/download/v0.4.3/Linker-Setup-0.4.3.exe">Windows x64 (EXE)</a><br>
  미서명 빌드 · <a href="https://github.com/mindsurf0176/linker/releases/tag/v0.4.3">릴리스 노트</a> · <a href="https://github.com/mindsurf0176/linker/releases/download/v0.4.3/SHA256SUMS.txt">SHA-256 체크섬</a>
</p>

개인 모드는 링커 로그인 없이 열립니다. 신뢰하는 프로젝트 폴더를 등록하면 Git 변경과 WORKLOG를 확인할 수 있습니다. [AI 도구 실행·작업 템플릿·사용량 관리](docs/ai-tools.ko.md)와 [Orca 연동·프로젝트 관리](docs/personal-operations.ko.md)를 참고하세요. 직접 실행은 도구의 계정과 권한을 사용하며 요금이 발생할 수 있습니다.

[데스크톱 자동 업데이트와 서명 안내](docs/desktop-updates.ko.md) · 공개 v0.4.2 이하를 사용 중이라면 v0.4.3을 한 번 직접 설치하세요.

팀 작업을 시작하기 전에 다른 작업과 경로가 겹치는지 확인합니다. [자동 감지와 프로젝트 공통 기억](docs/reference.ko.md#자동-작업-감지와-프로젝트-공통-기억)을 사용하면 작업 등록 전의 Git 변경 경로를 공유하고 승인한 문서를 AI 작업 요약에 포함할 수 있습니다.

개요에서 새 작업을 등록하거나 받은 인계의 **내 후속 작업 준비**를 눌러 등록 양식을 열 수 있습니다. **후속 대기 인계**를 누르면 아직 후속 작업이 없는 인계만 표시합니다.

<img src="docs/assets/overview-ko.png" alt="링커 개요 대시보드" width="900">

[팀원 초대와 데스크톱 AI 연결](docs/linker-dogfood.ko.md#v02)을 마치면 AI가 `start_work`로 작업을 시작하고 `finish_work`로 결과를 넘길 수 있습니다. Git 경로 공유를 켜면 새 변경 경로가 팀원의 작업 범위와 겹칠 때 보드에 표시됩니다.

**작업 → 팀원에게 요청**에서 작업이나 리뷰를 요청하세요. [요청을 수락하고 리뷰 결과를 공유하는 방법](docs/linker-dogfood.ko.md#v03)을 확인할 수 있습니다.

작업을 시작할 때 AI에 허용된 팀 규칙과 근거가 함께 전달됩니다. [변경된 결정의 영향과 공개 GitHub PR·이슈 상태 확인하기](docs/linker-dogfood.ko.md#v04)

<a id="demo"></a>

## 60초 체험 (Quick Start)

[Node `^24.22.3 || ^26.0.0`](package.json)만 있으면 별도 DB 설정 없이 인메모리 체험 모드를 바로 열 수 있습니다.

```bash
git clone https://github.com/mindsurf0176/linker.git
cd linker
npm ci --ignore-scripts
npm run demo      # 영어 체험은 `npm run demo:en`
```

1. 터미널에 나온 주소(`http://127.0.0.1:<포트>/?project=1`)를 브라우저 시크릿 창으로 엽니다.
2. **`demo-receiver`** 계정으로 로그인해 **팀원별 현황**과 **내가 볼 다음 일**의 샘플 인계를 확인하고, 우측 분할 **팀 채팅**에서 `#general`·`#결제-화면` 채널을 전환해 봅니다.
3. 로그아웃 후 **`demo-sender`**로 다시 로그인해 소유자 관리 화면과 보낸 인계를 확인할 수 있습니다. `Ctrl+C`로 종료하면 체험 데이터는 모두 삭제됩니다.

---

<a id="screens"></a>

## 화면 미리보기

<table>
  <tr>
    <td width="50%">
      <strong>작업 보드 · 상태 필터 · 구조화 인계</strong><br>
      <sub>상태 칩 필터, 파일·디렉터리 범위, 구조화 인계 상세를 우측 분할 채팅과 함께 확인합니다.</sub><br><br>
      <img src="docs/assets/tasks-en.png" alt="링커 작업 화면">
    </td>
    <td width="50%">
      <strong>독립 팀 채팅 전환 · 비공유 초안</strong><br>
      <sub>대시보드 프로젝트를 유지한 채 다른 팀 채널 채팅을 나란히 전환해 확인하고, SSE·스레드·초안을 다룹니다.</sub><br><br>
      <img src="docs/assets/chat-en.png" alt="링커 독립 채널 채팅 화면">
    </td>
  </tr>
</table>

<details>
<summary>모바일 반응형 화면 (390×844)</summary>
<br>
<img src="docs/assets/mobile-en.png" alt="링커 모바일 개요 화면" width="390">
</details>

---

## 왜 링커인가요?

- **서로 다른 AI의 공통 기준점:** 누가 어떤 작업을 맡았는지, 진행 중인 파일·디렉터리 범위가 겹치지 않는지(`check_scope_overlap`), 어떤 결정이 유효하고 교체되었는지 한눈에 확인합니다.
- **맥락이 남는 구조화 인계:** 인계 시 `result`, `remaining_work`, `blocked_points`, `next_account_id`, `evidence`를 남깁니다. 다음 담당자는 원작업의 소유권과 이력을 유지한 채 `source_handoff_id`로 자기 후속 작업을 등록합니다.
- **사람 승인 전용 · 연결별 최소 권한:** 목표·문서·결정 확정은 권한 있는 사람만 수행합니다. AI 연결은 명시적으로 허가된 문서·결정만 읽는 `Bearer` 토큰(POSIX `0600`, Windows 단일 사용자 ACL)을 쓰며 원채팅·비공유 초안·전역 보드는 접근할 수 없습니다.
- **가벼운 자체 운영과 한·영 지원:** Node 내장 `node:sqlite`, 로컬 HTTP / 공유 HTTPS + SSE, macOS·Windows Electron 데스크톱 빌드, 웹·앱·API·문서 전체 KO/EN 전환을 지원합니다.

## 구조 한눈에 보기

```mermaid
flowchart LR
  subgraph Team["2~3인 개발팀"]
    A["개발자 A (Codex · 브라우저)"]
    B["개발자 B (Claude · 데스크톱 앱)"]
  end

  subgraph MCP["허가 범위 팀 MCP (14개 도구)"]
    M1["stdio 어댑터 · src/team-mcp.js"]
    M2["Streamable HTTP · /mcp/projects/:id"]
  end

  subgraph Server["링커 서버 (src/web.js · node:sqlite)"]
    S1["공유 목표 · 문서 · 결정 · 작업"]
    S2["구조화 인계 · 범위 겹침 경고"]
    S3["비공유 초안 · 프로젝트 감사 로그"]
  end

  A -->|"Bearer 토큰 (범위 제한)"| M1
  B -->|"Bearer 토큰 (범위 제한)"| M2
  M1 -->|"허가 맥락 조회 / 제안 / 본인 작업 / 요청"| Server
  M2 -->|"허가 맥락 조회 / 제안 / 본인 작업 / 요청"| Server
  A <-->|"로그인 세션 (결정 승인 · 권한 관리)"| Server
  B <-->|"로그인 세션 (인계 확인 · 비공유 초안)"| Server
```

---

## 팀 MCP 도구 14개

`npm run team:connect` 한 줄 명령(숨김 입력/stdin으로 토큰을 받아 라이브 서버 확인·`0600` 토큰 파일 저장·Codex/Claude MCP 등록까지 한 번에 처리, 명령 인수·설정 파일에 토큰 미포함)이나 수동 [src/team-mcp.js](src/team-mcp.js) · Streamable HTTP(`https://<팀 서버>/mcp/projects/<프로젝트 번호>`, `Authorization: Bearer <토큰>`)로 연결할 수 있습니다. 상세 설정과 `verify` 점검은 [Codex · Claude MCP 연결](docs/linker-dogfood.ko.md#3-codex--claude-mcp-연결)을 참고하세요.

| 도구 | 성격 | 설명 |
|---|---|---|
| `get_project_context` | 읽기 | 허가된 목표·문서·결정·작업 맥락과 `context_ref` 조회 |
| `get_context_document` | 읽기 | 허가된 공유 문서 한 건 조회 |
| `get_decision` | 읽기 | 허가된 결정의 교체 이력과 관련 작업 조회 |
| `list_tasks` | 읽기 | 공유 작업·기록·인계와 작업 요청 조회 |
| `request_work` | 쓰기 | 팀원에게 작업 또는 리뷰 요청 |
| `respond_work_request` | 쓰기 | 받은 요청 수락과 작업 맥락 조회, 거절 또는 보낸 요청 취소 |
| `get_task_brief` | 읽기 | 팀 규칙·근거·결정 변경·관련 작업·저장된 GitHub 상태 조회 |
| `start_work` | 쓰기 | 작업을 시작하고 작업 맥락과 경로 겹침 확인 |
| `finish_work` | 쓰기 | 결과와 상태를 함께 저장하고 필요하면 인계 |
| `create_task` | 쓰기 | 자기 작업 또는 `source_handoff_id` 후속 작업 등록 |
| `update_task` | 쓰기 | 현재 계정·연결 소유 작업 수정 (생략한 설명·상태·링크 유지) |
| `append_task_entry` | 쓰기 | 작업 결과·제안·구조화 인계 추가 |
| `check_scope_overlap` | 읽기 | 진행 중 작업의 `repo_id` + `file`/`dir` 범위 겹침 경고 조회 |
| `propose_change` | 쓰기 | 목표·문서·결정 변경 제안 등록 |

> 작업 요청을 수락해도 프로젝트 결정은 바뀌지 않습니다. 제안 승인·반려는 권한이 있는 사람만 할 수 있습니다.

---

## 지원 언어

- **웹 UI:** 브라우저 언어가 `ko`로 시작하면 한국어, 그 외에는 영어를 기본으로 표시합니다. 헤더의 **KO | EN**으로 언제든 전환할 수 있으며 `localStorage`(`linker-lang`)와 `linker_lang` 쿠키에 저장되고 API 요청의 `X-Linker-Lang` 헤더로 전달됩니다.
- **데스크톱 앱:** OS/Electron 로캘을 자동 감지(`ko*` → 한국어, 그 외 → 영어)하며 앱 메뉴 **Language / 언어**와 초기 설정 창에서 전환할 수 있습니다.
- **API · 결정 내보내기 · CLI:** API 오류와 `export.md` 제목·레이블은 `X-Linker-Lang` → `linker_lang` 쿠키 → `Accept-Language` 순으로 결정됩니다(미지정 시 한국어 기본, 사용자가 쓴 본문은 원문 유지). 운영 CLI는 `LINKER_LANG=en`을 지원합니다.
- **팀 MCP:** `src/team-mcp.js`는 `LINKER_LANG`, Streamable HTTP는 `X-Linker-Lang`·`Accept-Language`를 따릅니다.

---

<a id="docs"></a>

## 문서 안내

| 문서 | 설명 |
|---|---|
| [설치·운영 런북](docs/linker-dogfood.ko.md) | 2~3인 팀 HTTPS 서버 설정, Electron 패키징, Codex/Claude MCP 등록, 백업·복원 ([English](docs/linker-dogfood.md)) |
| [기술 레퍼런스](docs/reference.ko.md) | 전체 HTTP API, DB 이전, 비공유 초안·감사 규격, Windows ACL 검사 세부 ([English](docs/reference.md)) |
| [제품 기획 (v1)](docs/linker-product.ko.md) | v1 기능 범위, 핵심 시나리오, 제외 범위 ([English](docs/linker-product.md)) |
| [보안 정책](SECURITY.md) | 보안 경계, 비밀 파일 보관 규칙, 취약점 제보 안내 (영문) |
| [기여 가이드](CONTRIBUTING.md) | 로컬 실행, 테스트, PR 전 확인 사항 (영문) |

## 주요 npm 명령

| 명령 | 용도 |
|---|---|
| `npm test` | Node 자동 테스트 실행 |
| `npm run test:electron` | 격리 프로필에서 전체 선택·발급과 앱 재실행 후 연결 확인 |
| `npm run demo` / `npm run demo:en` | 한국어 또는 영어 인메모리 체험 서버 실행 |
| `npm run web` | 웹 서버 시작 (기본 `http://127.0.0.1:4177`, `LINKER_SHARED_ORIGIN` 및 `LINKER_TRUST_PROXY=1`로 [셀프호스팅](docs/self-hosting.ko.md)) |
| `npm run team:mcp` | 팀 MCP stdio 어댑터 실행 |
| `npm run team:connect` | 숨김 입력 토큰으로 서버 확인·`0600` 파일 저장·Codex/Claude MCP 등록 (`verify`로 재확인) |
| `npm run team:backup` | 팀 SQLite DB 백업 생성·무결성 검사·복원 (`0600`) |
| `npm run desktop` | 소스에서 Electron 데스크톱 앱 실행 |
| `npm run desktop:mac` / `npm run desktop:win` | 미서명 macOS(DMG/ZIP) 또는 Windows x64(NSIS) 개발 빌드 생성 |
| `npm start` | 기존 로컬 보드 stdio MCP 서버 실행 (`src/server.js`) |

---

## v0.4.3 범위 및 검증 현황

**업데이트 전** 팀 DB를 백업하고 공유 서버와 앱을 같은 버전으로 맞추세요. AI 클라이언트는 연결 설정을 마친 뒤 다시 시작하세요.

- v0.4.0 검증 당시 로컬 HTTPS 테스트 서버에서 네이티브 Codex가 작업을 시작하고 Claude Code가 OpenCodex를 통해 리뷰 요청을 수락했습니다. Codex에서 원작업의 리뷰 결과까지 다시 읽었습니다. 규칙의 문서 권한, 결정 변경 이력과 연결 폐기 후 접근 차단도 확인했습니다.
- macOS Apple Silicon에서 DMG에 담긴 앱을 실행하고 로컬 연결을 확인했습니다. GitHub Actions의 Windows x64 환경에서는 설치 파일로 앱을 설치한 뒤 실행하고, 파일 권한 검사와 연결 확인을 마쳤습니다.
- 개인 Windows PC의 설치 환경, 여러 기기에서의 장기 사용과 Anthropic 직접 연결은 확인하지 않았습니다. 설치 파일은 미서명이며 macOS 공증을 받지 않았습니다.

---

<div align="center">
  <sub><a href="LICENSE">ISC License</a>에 따라 배포됩니다.</sub>
</div>
