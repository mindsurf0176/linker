# 링커 (Linker)

**언어:** [English](README.md) | 한국어

링커는 2~3인 개발 팀이 각자 다른 AI를 쓰면서도 같은 결정과 작업 상태를 공유하는 협업 보드다. 팀원은 브라우저나 데스크톱 앱에서 작업을 인계하고 결정을 검토한다. 각자의 AI는 팀 MCP로 허가받은 맥락을 읽고, 작업 겹침을 확인하고, 변경을 제안한다. 팀 설치와 운영은 [링커 v1 설치·운영 런북](docs/linker-dogfood.ko.md), 기능 범위는 [제품 기획](docs/linker-product.ko.md)에서 확인할 수 있다.

**데스크톱 MVP · 0.1.0** — macOS(`npm run desktop:mac`) 또는 Windows(`npm run desktop:win`)에서 서명·공증하지 않은 개발 빌드를 직접 패키징해 실행할 수 있다. 최초 실행 시 초기 설정에서 계정을 만들고 **최초 소유자**를 직접 지정한 뒤 **로컬 팀 열기**를 누른다. AI 연결을 쓸 때만 메뉴에서 지원되는 Node를 선택하면 된다.

설치 앱과 소스에서 실행한 데스크톱 앱, 브라우저에서 공유 서버에 접속할 수 있다. Windows 설치 구성은 있으나 실기기 검증은 하지 않았다.

프로젝트 채팅은 보조 기능이다. 데스크톱 개발 빌드와 공유 연결은 [패키징과 연결 절차](docs/linker-dogfood.ko.md#2-electron-데스크톱-앱-패키징과-연결)를 따른다.

stdio의 기존 로컬 보드와 팀 프로젝트 MCP는 별개다.

- 저장소는 내장 `node:sqlite`를 쓴다. 웹은 `TEAM_DB`(기본 `./team.db`), 기존 로컬 보드 MCP는 `BOARD_DB`(기본 `./board.db`)를 연다. 팀 stdio 어댑터는 DB를 직접 열지 않는다.
- 웹은 로컬 모드에서 `127.0.0.1` HTTP, 공유 모드에서 설정한 IP의 HTTPS를 사용한다. 채팅은 SSE로 갱신한다.
- 기존 로컬 보드는 stdio, 팀 MCP는 stdio와 공유 HTTPS의 Streamable HTTP를 지원한다. 웹의 승인·반려는 권한 있는 사람만 할 수 있다. MCP에는 승인·반려·삭제 도구가 없다.

## 지원 언어

- 웹 UI는 브라우저 언어가 `ko`로 시작하면 한국어, 그 외에는 영어를 기본으로 표시한다. 헤더의 **KO | EN**에서 바꿀 수 있다. 선택은 브라우저의 `localStorage`와 `linker_lang` 쿠키에 저장되며, 웹 API 요청에 `X-Linker-Lang` 헤더로 전달된다.
- 데스크톱 앱 메뉴와 초기 설정 창은 OS/Electron 로캘이 `ko`로 시작하면 한국어, 그 외에는 영어를 기본으로 사용한다. 앱 메뉴의 **Language / 언어**와 초기 설정 창에서 **한국어**(KO) 또는 **English**(EN)를 선택할 수 있다.
- 팀 API 오류 메시지와 결정 Markdown 내보내기(`export.md`)의 제목·레이블은 `X-Linker-Lang`, `linker_lang` 쿠키, `Accept-Language` 순으로 언어를 선택한다. 언어 지정이 없으면 한국어를 사용한다. 사용자가 작성한 내용은 그대로 내보낸다.
- 팀 MCP 도구 설명과 오류 메시지는 한국어와 영어를 지원한다. stdio 어댑터(`src/team-mcp.js`)는 `LINKER_LANG`을 사용한다. Streamable HTTP(`/mcp/projects/:id`)는 `X-Linker-Lang`이나 `Accept-Language`를 받는다.

## 실행

Node 요구 사항은 [`^24.22.3 || ^26.0.0`](package.json)이다. 저장소 루트에서 `npm ci`로 의존성을 설치한다.

### 팀원 없이 체험하기

한국어 체험은 `npm run demo`로 실행한다. 영어 체험은 `npm run demo:en`, `LINKER_LANG=en npm run demo`, `node src/team-demo.js --lang en` 중 하나로 실행한다. 두 체험 모두 같은 예제 계정을 사용한다.

터미널에 나온 주소를 브라우저의 비공개 창에서 열고, `demo-receiver`와 표시된 비밀번호로 로그인하세요. 첫 화면의 **팀원별 현황**에서 담당 작업과 최근 결과를 보고, **내가 볼 다음 일**에서 샘플 인계를 열어 남은 일을 확인하세요. 보내는 사람의 보드를 보려면 로그아웃한 뒤 `demo-sender`로 다시 로그인하세요.

체험 보드는 이 컴퓨터에서만 열려요. 기존 팀 DB를 사용하지 않고, `Ctrl+C`로 종료하면 체험 중 바꾼 내용도 모두 사라져요.

### 팀으로 시작하기

새 팀은 [설치·운영 런북](docs/linker-dogfood.ko.md)에 따라 HTTPS 서버와 팀 계정을 설정한다. [Codex·Claude 등록](docs/linker-dogfood.ko.md#3-codex--claude-mcp-연결)과 [백업·복원·탈퇴 대응](docs/linker-dogfood.ko.md#5-백업복원과-장애탈퇴-대응)도 런북에 있다. 아래는 개발용 로컬 명령이다.

```bash
npm ci
npm run web     # http://127.0.0.1:4177 (PORT 환경변수로 변경)
npm start       # 기존 로컬 보드 MCP 서버(stdio)
npm run test:board  # 보드/채팅 테스트만
```

### npm 명령

| 명령 | 용도 |
|---|---|
| `npm test` | 전체 테스트 |
| `npm start` | 기존 로컬 보드 MCP 시작 |
| `npm run web` | 웹 서버 시작 |
| `npm run demo` | 한국어 로컬 체험 |
| `npm run demo:en` | 영어 로컬 체험 |
| `npm run test:board` | 보드·채팅 테스트 |
| `npm run team:mcp` | 팀 MCP stdio 어댑터 시작 |
| `npm run team:backup` | 팀 DB 백업 생성·검사·복원 |
| `npm run test:ai` | 팀 AI 통합 및 프로젝트 UI 테스트 |
| `npm run desktop` | 소스에서 데스크톱 앱 실행 |
| `npm run desktop:pack` | 현재 OS의 압축하지 않은 앱 빌드 |
| `npm run desktop:mac` | macOS DMG 및 ZIP 생성 |
| `npm run desktop:win` | Windows x64 NSIS 설치 파일 생성 |

### 공유 HTTPS 서버

독립 웹 서버는 기본적으로 기존 `127.0.0.1` HTTP로 유지된다. 공유 모드는 관리자가 준비한 인증서와 개인키를 사용해 HTTPS를 직접 제공한다. 팀 계정은 아래 방식으로 같은 `TEAM_DB`에 미리 등록하고 `owner-init`으로 최초 소유자를 지정한다. 사설망 구성과 계정·역할 설정은 [공유 HTTPS 서버 절차](docs/linker-dogfood.ko.md#1-공유-https-서버와-계정-설정)를 따른다. 현재 소스의 데스크톱 실행(`npm run desktop`)에서 **링커 → 연결 · 로컬 계정 설정**을 열어 HTTPS 주소를 저장하고 앱을 종료한 뒤 다시 연다. 인증에 실패하더라도 로컬로 자동 전환하지 않는다. 설정에서 **다시 열 때 로컬 팀 사용**을 명시적으로 선택할 수 있다. 로컬 계정·대화는 이전하지 않는다.

```sh
TEAM_DB=/absolute/path/team.db \
LINKER_SHARED_ORIGIN=https://linker.example.test:8443 \
LINKER_BIND=192.0.2.10 \
LINKER_TLS_CERT=/absolute/path/fullchain.pem \
LINKER_TLS_KEY=/absolute/path/privkey.pem \
PORT=8443 npm run web
```

주소·IP·인증서 경로는 예시다. `LINKER_BIND`는 실제 서버 IP로 바꾼다. 생략하면 loopback이다. 직접 접속 URL의 호스트와 포트가 설정된 주소와 일치해야 한다. 인증서는 브라우저와 MCP Node가 신뢰하고 호스트명이 일치해야 한다. 전달 헤더를 신뢰하지 않고 인증서 검사도 끄지 않는다. MCP는 별도 표준 입출력 어댑터의 `LINKER_TEAM_URL`로 같은 HTTPS 주소를 사용한다. 직접 연결을 지원하는 클라이언트는 `https://<팀 서버>/mcp/projects/<프로젝트 번호>`에 Streamable HTTP로 연결할 수 있다. 연결마다 해당 프로젝트의 비밀을 `Authorization: Bearer …`로 보낸다. URL·채팅에 비밀을 넣지 않는다. 브라우저 쿠키는 받지 않으며 연결은 HTTP 세션이나 서버 푸시를 유지하지 않는 POST 전용이다. 데스크톱 로컬 HTTP에서는 이 경로를 제공하지 않는다.

### 프로젝트 결정 다운로드

**프로젝트 → 결정 · 제안**에서 담당자·상태·키워드로 결정을 찾을 수 있다. Markdown 또는 JSON 다운로드에는 해당 프로젝트의 승인·교체 결정 전체가 들어간다. 화면 필터를 적용해도 파일 범위는 변하지 않는다. 제안·초안·채팅과 AI 연결 정보는 포함하지 않으며 DB 백업 파일이 아니다.

### 팀 채널 계정 등록

프로젝트 루트에서 계정마다 `node src/team-account.js <계정 이름>`을 실행한다. 비밀번호는 표준 입력에서 한 줄을 받는다. Bash에서는 아래처럼 화면에 표시하지 않고 입력할 수 있다.

```bash
read -rs -p '비밀번호: ' team_account_password
printf '\n'
printf '%s\n' "$team_account_password" | node src/team-account.js alice
unset team_account_password
```

두 번째 계정도 같은 팀 DB에 등록한다. 웹과 계정 등록 명령의 `TEAM_DB`는 같은 파일을 가리켜야 한다. 두 계정은 서로 다른 브라우저 프로필에서 로그인할 수 있다.

이전 버전의 기록을 가져올 때는 새 버전을 실행하기 전에 SQLite 백업으로 기존 DB의 사본을 만든다. 그 사본을 `TEAM_DB`로 지정한 뒤 계정을 등록하면 기존 메시지와 결정 링크를 보존한다. stdio MCP는 기존 로컬 DB를 `BOARD_DB`로 계속 사용한다.

### 채널과 소속

새 계정은 `member`이며 기본 채널 `general`(번호 1)에 참여한다. 기존 계정도 `member`를 유지한다. 채널은 이름 1~40자를 받는다. 소유자는 웹의 **팀 · 채널 · 소속 관리** 또는 아래 CLI로 채널과 소속을 관리한다.

아래는 **합성 계정** `qa-alice`, `qa-bob`을 등록한 격리 DB의 예다. 웹·CLI의 `TEAM_DB`를 같은 격리 파일로 지정한다.

```sh
export TEAM_DB=/tmp/example-team.db
node src/team-account.js owner-init qa-alice
node src/team-account.js channel-create qa-release --owner qa-alice
node src/team-account.js channel-add 2 qa-alice --owner qa-alice
node src/team-account.js channel-add 2 qa-bob --owner qa-alice
node src/team-account.js channel-remove 2 qa-bob --owner qa-alice
```

채널 소속을 해제해도 계정과 다른 채널 소속은 남는다. 전체 팀의 `is_member=0`은 모든 채널을 차단한다. 다시 활성화해도 빠진 채널 소속을 자동으로 만들지 않는다. `channel-add`는 계정을 활성화하지 않는다.

### 역할 초기 설정과 관리

팀 DB 파일을 관리하는 운영자가 기존 활성 계정에 `owner-init <이름>`을 **명시적으로 한 번** 실행한다. 소유자가 이미 있으면 거부한다. 첫 로그인·첫 계정·기존 승인 기록으로 소유자를 추측하지 않는다. 운영자 CLI의 `--owner`는 DB 파일 접근 권한을 가진 로컬 운영자의 명시적 작업자 지정이다. 비밀번호 로그인 대신 원격에서 쓸 관리 API가 아니다. 웹에서는 로그인 세션의 계정을 검사한다.

| 역할 | 제안·문서·작업 | 결정 승인·반려 | 역할·팀·채널 소속 관리 |
|---|---|---|---|
| `owner` | 가능 | 가능 | 가능 |
| `approver` | 가능 | 가능 | 불가 |
| `member` | 가능 | 불가 | 불가 |
| AI 연결 | 자기 작업·제안만 | 불가 | 불가 |

프로젝트 데이터에는 해당 채널 소속도 필요하다. 전역 보드 승인·반려는 역할과 기본 채널 1 소속을 함께 검사한다. 팀 없는 기존 로컬 보드는 기존 동작을 유지한다. 마지막 활성 소유자의 역할 해제·팀 해제·계정 삭제는 거부한다. 소유자가 아직 없으면 승인과 관리는 닫힌다. 계정 등록 경로는 기존 CLI를 유지한다. 새 관리 API로 비밀번호나 계정을 생성하지 않는다.

웹의 관리 화면에서 승인자/추가 소유자를 직접 지정한다. 기존 자료를 삭제하거나 기존 계정에 승인 권한을 일괄 부여하지 않는다. 팀 해제는 기존 채널 소속 행을 보존하며 AI 연결을 폐기한다. 재참여해도 폐기한 연결은 살아나지 않는다. 채널 생성자는 그 채널에 참여한다. 다른 계정은 소유자가 각각 추가한다.

| API | 입력 |
|---|---|
| `GET /api/team` | 소유자만 계정·채널·소속·관리 기록 조회. 비밀번호 해시는 반환하지 않음 |
| `POST /api/team/channels` | `request_key`, `name` |
| `POST /api/team/accounts/:id` | `request_key`, `expected_revision`, `role`, `is_member`(boolean) |
| `POST /api/team/channels/:id/members` | `request_key`, 채널의 `expected_revision`, `account_id`, `member`(boolean) |

관리는 데이터·요청키 영수증·관리 기록을 같은 트랜잭션에 저장한다. 현재 소유자 여부를 재시도마다 확인한다. 같은 키·같은 요청은 원결과를 반환하고 다른 요청은 409다. 계정/채널 revision 충돌도 409이며 화면은 제출한 입력을 유지한다. **관리 정보 새로 읽기**는 현재 관리 양식을 새 값으로 바꾸므로 초안을 먼저 보관한다. 소속 변경 뒤 **목록 갱신**을 누르면 채널 목록을 다시 읽는다.

웹에서는 채널을 고른 뒤 메시지를 보낸다. 각 부모 메시지의 **스레드 열기**로 답글을 쓰고, **채널로 돌아가기**로 나간다. 채널·스레드 이동 전 비공유 초안 저장을 기다리고 대상별 초안을 복구한다. 스트림과 화면 커서는 새 범위로 바꾼다. 이미 전송을 시작한 메시지는 원래 채널에 저장될 수 있다. 늦게 온 이전 화면의 응답은 새 화면에 붙이지 않는다.

### 팀 HTTP API

팀 관리·채널·채팅 API는 로그인 쿠키가 필요하다. 채널 목록에는 참여한 채널만 나온다. 비소속 채널의 메시지·스레드·SSE 조회와 쓰기는 403이다. 아래 번호와 본문은 합성 예시다.

| 호출 | 입력 |
|---|---|
| `GET /api/channels` | 참여 채널 목록 |
| `GET /api/messages?channel_id=2` | 채널의 부모 메시지 최신 100건 |
| `GET /api/threads?channel_id=2` | 부모 메시지 최신 100건과 `reply_count` |
| `GET /api/messages?channel_id=2&thread_id=17` | 부모 17의 답글 최신 100건 |
| `GET /api/events?channel_id=2&thread_id=17&after_id=0` | 같은 스레드의 전체 기록부터 SSE |
| `POST /api/messages` | 아래 JSON |

```json
{"channelId":2,"threadId":17,"text":"합성 답글\n둘째 줄","requestKey":"qa-alice-reply-1"}
```

`threadId: null`이면 부모 메시지다. 답글의 부모는 같은 채널에 있는 부모 메시지여야 한다. 답글 아래의 답글은 받지 않는다. 없는 부모·다른 채널의 부모는 404다. 부모 채널 소속부터 검사한다. 메시지 본문은 2000자까지다.

조회 필터는 `channel_id`, `thread_id`, `after_id`만 지원한다. 중복·빈 값·잘못된 번호·모르는 필터는 400이다. `/api/threads`는 `channel_id`만 받는다. 쓰기에는 JSON의 `channelId`, `threadId`를 쓰며 URL 필터는 받지 않는다. `parentId`, `thread_id` 같은 모르는 JSON 필드는 400이다. 예전 클라이언트의 `author`, `accountId`만 호환용으로 받아 무시하고 로그인 계정을 쓴다. 채널 생략은 `general`, 스레드 생략은 부모 메시지 목록이다.

커서 `after_id`는 그 범위의 메시지 번호 또는 `채널:부모:메시지`다. 부모 목록의 부모 번호는 0이다. 메시지 번호 0은 해당 범위의 처음을 뜻한다. 다른 채널·스레드의 메시지 커서는 400이다. `channel_id` 또는 `thread_id`를 지정한 SSE의 `id`는 `2:17:42`처럼 범위를 담는다. 필터 없는 기존 기본 채널 SSE는 숫자 `id`를 유지한다. 재접속에서는 `Last-Event-ID`가 URL의 `after_id`보다 우선한다. 채널을 바꾸면 새 연결을 만들고 커서를 0으로 시작한다.

`after_id`가 있으면 해당 ID 뒤의 100건을 오래된 순서로 준다. 마지막 ID로 다시 조회하면 다음 페이지다. SSE도 100건씩 이어 받으므로 복구 도중 삽입된 행을 다음 조회에서 받는다. ID는 DB 전체에서 증가하며 채널별 번호에는 틈이 있을 수 있다.

전송 키는 **계정 전체에서 유일**하다. 같은 계정·키·본문·채널·스레드 재전송은 200과 기존 행을 돌려준다. 새 행은 201이다. 같은 키로 본문·채널·스레드를 바꾸면 409다. 다른 계정은 같은 키를 쓸 수 있다. 키는 DB 재시작 후에도 남고 로그인 세션은 재시작 후 만료된다.

열린 SSE는 700ms 폴링마다 로그인·전체 팀 소속·채널 소속·부모를 다시 확인한다. 철회 뒤 다음 검사에서 닫으며, 이미 보낸 네트워크 버퍼를 회수하지는 못한다. 화면 본문과 이름은 `textContent`, 줄바꿈은 `pre-wrap`을 쓴다.

결정 보드는 팀 전체가 공유한다. 채널별 보드가 아니다. 승인·반려와 감사 메시지는 같은 트랜잭션이다. 감사 메시지는 `general`에 남으므로 승인·반려에는 기본 채널 소속도 필요하다.

### DB 이전 입력과 순서

| 입력 | 처리 |
|---|---|
| 빈 DB, 식별자 0 | 팀 DB와 기본 채널 생성 |
| HEAD `50544ba`의 식별자 0 DB 사본 | 결정·메시지 보존, 기본 채널로 이전 |
| 이전 단일 팀 DB (`TEAM_DB_ID`) | 활성 계정 소속·모든 메시지를 기본 채널로 이전 |
| 이미 채널이 있는 팀 DB | 반복 열기, 다시 이전하지 않음 |
| 새 stdio가 연 `LOCAL_DB_ID` DB | 팀 변환 거부, 원본 보존 |
| 팀 DB를 stdio/legacy 모드로 열기 | 거부 |

1. 기존 프로세스의 쓰기를 멈춘 뒤 SQLite 백업으로 사본을 만든다. WAL 사용 중인 원본 `.db`만 복사하지 않는다.
2. **식별자 0인 이전 원본**은 새 stdio로 열기 전에 백업한다. 새 stdio가 먼저 연 사본은 지원 입력이 아니다.
3. 사본을 `TEAM_DB`로 열어 이전한다. 스키마·계정 소속·메시지 채널·DB 식별자는 한 트랜잭션으로 처리한다. 실패하면 되돌린다.
4. 기존 ID·순서·시간·작성자·결정 열·결정 링크·계정 ID·전송 키를 대조한다. 이전 메시지는 모두 채널 1, `thread_id=null`이다. 과거 작성자를 새 계정에 추측 연결하지 않는다.
5. 계정을 등록하고 웹을 연다. stdio의 `BOARD_DB`는 별도 로컬 DB로 둔다.

`LOCAL_DB_ID`를 지워 강제 변환하지 않는다. 새 로컬 DB 내보내기/가져오기, 실자료 이전, 운영 인증·인터넷 공개는 이번 범위가 아니다.

### 검증

Node 26의 내장 SQLite를 사용한다. 합성 계정과 격리 DB만 쓴다. 기본 임시 디렉터리를 사용하며, 필요하면 `LINKER_TEST_TMPDIR`로 테스트 임시 경로를 지정할 수 있다.

```sh
node --test --test-concurrency=1 test/team-chat.test.js
node --test --test-concurrency=1 test/store.test.js test/web.test.js test/e2e.test.js
```

첫 화면은 최근 100건을 보여준다. **이전 메시지 100개 읽기**로 과거를 읽는다. 과거 페이지와 검색 커서는 SSE 커서와 분리한다. 대규모 부하·느린 소비자의 장기 버퍼·강제 종료 중 복구는 별도 검증이 필요하다.

## 프로젝트 공유와 AI 연결

채널 하나를 프로젝트 하나로 쓴다. 기존 채팅과 팀 전체 결정 보드는 그대로 둔다. 웹의 공유 영역에서 목표·문서·프로젝트 결정·작업을 관리한다. 프로젝트 결정은 제안을 사람이 승인해서 만든다. AI는 목표·문서·결정을 직접 덮어쓰거나 제안을 승인할 수 없다.

사람은 자기 프로젝트에서 연결 이름, 만료 시각, 공개할 문서·결정을 골라 연결을 발급한다. 새 문서는 자동 공개되지 않는다. AI에는 채팅·기존 전역 보드·비공유 문서를 보내지 않는다. AI는 자기 계정과 연결에 속한 작업만 바꿀 수 있다. 매 요청마다 소속·만료·폐기를 확인하며, 소속 해제 후 재가입해도 옛 연결은 살아나지 않는다.

연결 비밀은 최초 응답에서 한 번만 표시한다. 서버에는 해시만 저장한다. 같은 `request_key`와 같은 발급 요청을 재시도하면 같은 연결 ID와 발급 영수증(`token:null`)만 돌려준다. 비밀 원문을 저장·재계산·재전달하거나 자동으로 새 발급하지 않는다. 다른 요청은 409이며, 만료·폐기·소속 철회 뒤 재시도도 거부한다. 일반 쓰기는 현재 권한 확인 뒤 같은 키의 원결과를 반환한다.

만료 입력은 기존처럼 유효한 ISO UTC `Z` 시각만 받는다. 초 단위와 소수 초를 받고, 오프셋·시간대 없는 값·잘못된 날짜는 거부한다. 저장 시 UTC 밀리초로 정규화하며, 밀리초보다 작은 소수는 버린다. 만료는 현재보다 뒤이고 30일 이내여야 하며, 현재와 같으면 거부한다. 인증과 발급 재시도는 기존 DB의 유효한 ISO 시각(`Z` 또는 `±HH:MM`)도 시간값으로 검사한다. 잘못된 저장 시각이나 현재 시각은 거부한다. 발급키의 요청 지문은 입력 원문을 유지한다. 기존 DB 행은 바꾸지 않는다.

발급 응답을 잃었다면 같은 요청으로 연결 번호를 확인한다. 사용 가능한 비밀이 없다면 **이 연결 폐기 후 새 발급 준비**를 누르고, 새 양식에서 **연결 발급**을 직접 누른다. 이미 표시한 원문은 `token:null` 응답으로 지우지 않는다. 연결 비밀을 잃은 경우도 옛 연결 폐기 후 새 발급이 필요하다.

첫 발급의 확정된 400·403 거부는 초안을 남기고 입력과 요청 키를 풀어 준다. 입력을 고친 뒤 직접 발급한다. 네트워크 오류·응답 유실·5xx·409는 발급 여부가 불명하므로 입력을 잠그고 같은 키로만 재확인한다. 그 뒤 만료·폐기로 403이 와도 새 키를 자동 생성하지 않는다. 연결 목록은 폐기됨·만료됨·사용 중을 나누며, 잘못된 만료 시각은 확인 필요로 표시한다. 열린 화면에서도 만료 때 상태만 갱신한다. 실제 사용 권한은 매 요청 서버가 판단한다.

비밀은 사용자 소유의 0600 파일에 보관한다. 채팅·URL·저장소·로그에 넣지 않는다. 팀 MCP는 HTTP로 웹 서버에 연결한다. 로컬은 `127.0.0.1` HTTP, 공유는 팀 서버의 HTTPS를 사용한다. 기존 stdio의 팀 DB 직접 접근 거부는 유지한다.

```sh
LINKER_TEAM_URL=http://127.0.0.1:4177 LINKER_PROJECT_ID=1 LINKER_TOKEN_FILE=/절대경로/연결비밀 npm run team:mcp
```

### 팀 MCP 도구 9개

| 도구 | 설명 |
|---|---|
| `get_project_context` | 허가된 목표·문서·결정·작업 맥락 확인 |
| `get_context_document` | 허가된 공유 문서 한 건 조회 |
| `get_decision` | 허가된 프로젝트 결정 한 건 조회 |
| `list_tasks` | 공유 작업·기록·구조화 인계 조회 |
| `create_task` | 자기 작업 또는 받은 인계의 후속 작업 등록 |
| `update_task` | 자기 연결의 작업 갱신 |
| `append_task_entry` | 자기 연결의 작업에 기록 또는 인계 추가 |
| `check_scope_overlap` | 저장소·파일·디렉터리 범위의 겹침 확인 |
| `propose_change` | 목표·문서·결정 변경 제안 등록 |

쓰기는 `request_key`, 수정은 `expected_revision`도 필요하다. 409일 때 웹 양식은 입력 초안을 유지한다. 사람의 내용 양식은 아래 비공유 초안으로 복구한다. 연결 양식과 비밀 원문은 초안에 넣지 않는다.

### 문서 버전·복원·출처

문서 저장은 현재 본문과 불변 이력을 함께 남긴다. 이전 DB는 처음 열 때 **현재 revision의 본문**을 최초 보존 버전으로 남긴다. 그 전의 사라진 본문이나 과거 revision을 만들어 내지 않는다. 자료·이력·감사 기록은 같은 트랜잭션이다. 이력 행의 UPDATE/DELETE는 트리거로 거부한다. 복원은 선택 버전의 제목·본문·출처·근거·막힌 이유를 새 revision으로 저장하며 기존 이력을 바꾸지 않는다. 출처가 더 이상 유효하지 않으면 복원을 거부한다.

| API | 입력·응답 |
|---|---|
| `GET /api/projects/:project/documents/:id/history` | 채널 소속 사람만 `versions` 조회. 본문·revision·수정자/시각·복원 원본/이유 포함 |
| `POST /api/projects/:project/documents/:id/restore` | `request_key`, 현재 `expected_revision`, `source_revision`, 필수 `reason` |
| 문서 저장·작업 생성/수정·제안 생성 | 선택 출처 필드와 종류별 근거 추가. 기존 호출은 생략 가능 |
| `POST /api/projects/:project/proposals/:id/resolve` | `request_key`, `expected_revision`, `status`, 필수 `reason`. 소유자/승인자만 가능 |

출처 필드는 `origin_channel_id`, `origin_message_id`, `origin_thread_id`다. 번호 또는 null을 받는다. 메시지/스레드만 주면 원채널을 현재 프로젝트로 채운다. 원채널은 현재 프로젝트와 같아야 하고 현재 소속을 검사한다. 메시지는 같은 채널이어야 한다. 스레드는 같은 채널의 부모 메시지이며 메시지와 스레드의 관계도 검사한다. 문서/작업 수정 때 생략한 출처는 유지하고 null은 해당 참조를 지운다.

`evidence`는 최대 20개이며 각 원소는 `{kind:"document",id}`, `{kind:"decision",id}`, `{kind:"thread",id}` 또는 `{kind:"pr",url}`다. 내부 문서/결정은 같은 프로젝트와 현재 조회 허가를 검사한다. 스레드는 현재 채널의 부모 번호다. PR은 자격증명 없는 http/https 수동 링크이며 원격 조회·동기화하지 않는다. 기존 `links`는 계속 지원한다. `blocked_reason`은 최대 2,000자다. `updated_at`은 서버가 저장한다. 화면에서 출처 번호, 종류별 근거와 막힌 이유를 입력하고 볼 수 있다.

결정 조회와 맥락 조회는 `replacement_chain`, `approved_by`, `approved_at`, `approval_reason`, `source_proposal_id`를 반환한다. 제안에는 `resolved_by`, `resolved_at`, `resolution_reason`이 남는다. 과거 결정의 확인할 수 없는 승인자는 null로 두며 추측하지 않는다. 교체는 현재 승인 결정에 대한 제안 후 승인자가 확정한다. 새 결정은 새 ID이며 기존 연결에 자동 허가하지 않는다. 허가하지 않은 사슬 항목은 번호와 `permitted:false`만 반환한다. 문서 이력/복원은 AI에게 열지 않는다. 출처 참조도 채팅 본문이나 채팅 조회 권한을 AI에 주지 않는다.

과거에 성공한 확정 요청은 이유가 없던 입력과 같은 키로 재시도할 수 있다. 현재 승인 권한을 먼저 검사하고 저장된 원결과만 반환한다. 새 확정에는 이유가 필요하다. 출처를 생략한 변경 제안은 대상의 출처를 이어받으며, AI는 그 근거의 현재 허가도 통과해야 한다.

2026-12-02 검증에서 합성 데이터로 전체 `npm test` 68개를 통과했다. 실제 AI 모델 협업, 성능, 실제 DB 이전은 이 결과에 포함되지 않는다.

### 검색과 메시지에서 보드로 이동

첫 화면은 프로젝트 현황을 보여 준다. 채팅, 문서, 작업, 결정은 별도 화면에서 연다. 문서는 접어서 열고 버전을 비교·복원한다. 작업 담당은 현재 `members` 이름에서 고른다. 요약에 상태·담당·막힌 이유·갱신 시각을 보이고 근거에서 문서/결정/원스레드로 돌아간다. 기존 팀 전체 보드는 별도 접기 영역에 남겼다.

채널 내 검색은 본문의 단순 부분검색이다. 최대 200자, 한 페이지 기본 30건·최대 50건이다. **검색 결과 더 읽기**는 해당 채널의 이전 결과를 읽는다. 오래된 메시지도 단건 조회로 원스레드를 연다. 과거 답글을 연 경우 그 앞 100건과 해당 메시지를 보여 주고, **최신 대화로**로 돌아온다. 중간 기록을 연속으로 읽었다고 표시하지 않는다. 새 이벤트는 별도의 최신 SSE 커서에서 받는다.

채팅 메시지나 스레드 부모의 **작업/결정 제안 준비**는 원메시지·원스레드와 내용을 채운 내 초안만 만든다. 직접 저장해야 공유 작업이나 제안이 된다. 출처 메시지별 초안을 분리하므로 다른 작성 중인 초안을 덮어쓰지 않는다. 결정 확정은 기존 소유자/승인자 경계를 유지한다.

| API | 범위·입력 |
|---|---|
| `GET /api/messages?channel_id=2&before_id=123&limit=100` | 현재 채널/스레드의 과거 페이지. `thread_id` 선택, 1~100건 |
| `GET /api/messages/search?channel_id=2&query=검색어&limit=30` | 현재 소속 채널만 검색. 다음 페이지 `before_id`, 응답 `next_before_id` |
| `GET /api/messages/:id` | 현재 소속과 스레드 검사를 거친 메시지·부모. 오래된 원스레드 열기 |

페이지와 검색의 다른 채널/스레드 커서는 거부한다. `before_id`와 `after_id`는 함께 쓸 수 없다. 중복/미지원 필터와 범위를 벗어난 길이·개수를 거부한다. 값은 SQL 바인딩을 사용한다. `/api/events`는 기존 `after_id`/Last-Event-ID만 사용한다. 검색/단건/초안 API는 Bearer 연결에서 접근하지 못한다.

### 서버 비공유 초안

초안 키는 로그인 계정·프로젝트·대상이다. 채팅은 부모/스레드별, 문서/작업/교체 결정/작업 기록/확정 이유/복원 이유는 대상 번호별로 보관한다. 메시지에서 준비한 작업·제안은 출처 메시지별로 분리한다. 목표와 새 문서/작업/제안도 지원한다. 입력 후 250ms에 저장하며 채널 전환·패널 새로 읽기·공유 저장 전에 저장 완료를 기다린다. 실패하면 입력을 남기고 화면 이동을 막는다. 브라우저를 닫기 전 저장되지 않은 입력이 있으면 이탈 경고를 띄운다. 브라우저 강제 종료 직전의 미전송 입력까지 보장하지 않는다.

초안은 같은 팀 DB의 `private_drafts`에 평문으로 보관한다. API는 자기 계정만 읽고 쓴다. 다른 팀원·관리자용 API·AI 맥락·감사 본문에는 초안 내용을 넣지 않는다. 초안 쓰기의 영수증에는 대상·revision·시각만 저장한다. DB 파일 접근 권한을 가진 로컬 운영자에 대한 암호화 저장 기능은 아니다.

로그인·비밀번호·팀 관리·연결 발급/폐기·비밀 원문 양식은 초안으로 묶지 않는다. API도 대상별 필드 허용목록을 검사한다. 문서/작업 초안을 브라우저 localStorage나 전역 키에 저장하지 않는다. 로그아웃하면 화면·메모리 초안을 지우며 서버 초안은 그 계정에 남긴다. 같은 계정으로 다시 로그인하면 복구한다. 다른 계정에는 복구하지 않는다.

| API | 계약 |
|---|---|
| `GET /api/drafts/:project` | 현재 자기 계정의 대상별 초안 목록 |
| `GET /api/drafts/:project/:target` | 자기 계정의 해당 초안 |
| `POST /api/drafts/:project/:target` | `request_key`, `expected_revision`, `payload` |

초안 API에는 세션 쿠키와 `X-Linker-Account` 계정 번호가 모두 필요하다. 본문 수신 뒤에도 세션/현재 소속/계정 일치를 검사한다. 웹의 다른 API 요청도 보낸 계정 번호가 현재 세션과 다르면 409로 차단한다. 계정·화면 세대 번호와 대상별 직렬 저장으로 늦은 응답이 다른 계정/채널에 붙지 않게 한다.

`payload`는 `fields`(허용된 양식 이름→문자열), `base_revision`(공유 항목 기준 번호 또는 null), `submission_key`(공유 요청의 키 또는 null)다. 초안 revision과 공유 revision은 별개다. 요청 전체는 기존 16KiB, payload는 16,000바이트, 필드 값은 4,000자, 프로젝트당 자기 초안 대상은 정리 표시를 포함해 500개까지다. 정리는 빈 fields를 새 revision으로 남겨 늦은 요청이 예전 초안을 부활시키지 않게 한다. 대상 수를 넘는 팀의 보관 정책은 후속 작업이다.

지원 target: `chat:root`, `chat:<부모>`, `goal`, `document:new|<id>`, `task:new|<id>`, `decision:new|<id>`, `task-entry:<id>`, `resolve:<id>:approved|rejected`, `restore:<id>:<revision>`, `task-from:<메시지>`, `decision-from:<메시지>`, `handoff:<작업 번호>`, `task-handoff:<인계 기록 번호>`다. 내부 대상이 현재 프로젝트에 있는지도 검사한다.

**최신본과 내 초안 비교**에서 서버 값과 초안을 각각 본다. 초안을 복구해도 기준 revision은 자동으로 올리지 않는다. 409 뒤 **초안 남기고 최신본 읽기**로 다시 읽고, 비교 후 **최신 버전 기준으로 저장 준비**를 직접 눌러야 새 기준으로 쓴다. 다른 창과 초안이 충돌하면 서버 초안을 읽어 비교한 뒤 현재 입력으로 교체할지 직접 고른다. 알 수 없는 저장 결과는 같은 요청/키로 다시 확인한다. 공유 쓰기 키도 초안에 보관하여 응답 유실 뒤 새로 읽어도 원요청을 재사용한다.

소속 철회·크기 제한·연결 장애로 저장할 수 없다면 입력을 먼저 복사하거나 **저장 못한 입력 버리기**를 직접 선택한다. 확인 뒤 이 화면의 미저장 입력만 버린다. 서버에 마지막으로 보관한 초안은 남는다. 저장 실패 상태에서는 채널 이동·새로 읽기·로그아웃을 자동으로 진행하지 않는다.

연결 발급 중·결과 불명·원문 표시 중에는 같은 프로젝트의 내용 새로 읽기가 연결 양식/비밀 DOM을 덮어쓰지 않는다. 명시적 채널·스레드 이동이나 로그아웃에서는 화면에서 지운다. 원문은 여전히 한 번만 표시하며 초안에 보관하지 않는다. 실제 동작·브라우저 강제 종료/다중 탭/지연 응답 회귀는 아직 실행하지 않았다.

### 연결 발급 전 확인과 클라이언트 안내

연결 화면에서 사용자/계정·프로젝트 이름/번호·선택 문서/결정의 revision/상태/시각·공유 목표·공유 작업 목록·만료·쓰기 범위를 먼저 확인한다. 선택이나 만료를 바꾸면 확인 표시가 풀린다. 확인 표시 후 직접 **확인한 범위로 연결 발급**을 누른다. 작업 허가에는 설명·자원·근거·공유 인계 본문도 포함된다. 문서 허가는 같은 ID의 이후 수정본에도 적용된다. 새 문서와 새 교체 결정은 새 ID이므로 자동 허가되지 않는다.

Codex 안내는 TOML, Claude 안내는 MCP JSON 예시다. 로컬 웹은 Node와 팀 MCP 어댑터의 절대 경로, loopback URL/포트, 프로젝트 번호와 비밀 파일 경로 예시를 표시한다. 공유 서버에서는 팀 서버 HTTPS 주소와 팀원 기기의 경로를 사용한다. Codex의 사용자 설정 경로와 Claude의 프로젝트 `.mcp.json` 경로도 예시로 보여 준다. 설정 파일을 읽거나 수정하지 않는다. 기존 설정에 해당 항목만 사용자가 직접 병합해야 한다.

비밀 원문은 사용자가 파일 편집기로 직접 넣는다. 현재 사용자 소유의 0600 일반 파일을 사용하며 심볼릭 링크를 받지 않는다. 원문을 명령 인수·환경변수·JSON/TOML 설정·채팅에 넣지 않는다. 설정은 `LINKER_TOKEN_FILE` 경로만 가진다. 앱은 원문이나 인증/승인 설정을 자동 저장·변경하지 않는다. 파일/설정 예시는 실행하지 않는다. 거부된 클라이언트 승인을 우회하지 않는다. 기존 유실 receipt(`token:null`)와 명시적 폐기 후 새 발급 정책은 유지한다.

설치 앱은 메뉴에서 선택·확인한 별도 Node runner를 사용한다. Electron 실행 파일을 Node 명령으로 사용하지 않는다. Windows에는 아래 제한 ACL 검사를 사용한다. 실제 Codex·Claude 연결 동작은 이번 검증 범위가 아니다.

### 반환 맥락과 읽기 감사

허가된 항목에는 다음 `context_ref`를 함께 반환한다.

```json
{"kind":"document","project_id":1,"source_id":7,"revision":3,"updated_at":"2026-12-01T00:00:00.000Z","state":"current"}
```

종류는 goal/document/document_version/decision/task/task_entry/proposal/connection/audit다. 결정의 `state`는 current/superseded로 구분한다. 작업 진행 상태는 기존 `status` 필드다. 버전 이력의 source_id는 문서 번호이며 revision과 함께 식별한다. revision이 없는 감사 기록은 null이다. 허가하지 않은 결정 사슬은 번호와 permitted:false만 보여 주며 본문/승인 이유/버전은 자동 공개하지 않는다. 감사에는 이 경우 decision_reference와 revision:null을 기록한다.

AI의 맥락 응답에는 자기 account_id/connection_id·만료·허가 문서/결정 번호·공유 정보와 쓰기/제외 범위인 `access`도 있다. 원채팅·비공유 초안·전역 보드·허가하지 않은 문서/결정은 자동 공개하지 않는다. 사람에게만 설정 경로 안내와 members를 제공한다. AI는 다음 담당의 계정 번호를 사람 또는 기존 공유 인계에서 전달받는다.

`project_audit.returned_refs`에는 **실제로 반환한** 종류·프로젝트·출처 ID·revision·시각·현재/교체 상태만 남긴다. get_project_context/list_tasks/문서·결정 조회/겹침 조회 등에서 권한 확인·반환 선택·근거 수집·감사 저장은 같은 트랜잭션이다. 허가 목록 전체를 읽었다고 기록하지 않는다. 본문·인계 결과·비밀·개인 초안은 이 필드에 넣지 않는다. 기존 감사 행은 빈 배열로 유지하고 과거의 반환 근거를 추측하지 않는다. 목록 쓰기 응답 유실 재시도도 기존 요청키/현재 허가 검사를 유지한다.

### 구조화 인계와 내 후속 작업

기존 append_task_entry를 사용한다. UI의 **공유 인계 준비**에서 결과·남은 일·막힌 점·다음 담당·근거·원작업 상태를 고른다. 작성 중에는 `handoff:<작업>`의 개인 초안이며 **인계 공유**를 눌러야 프로젝트 기록이 된다. 다음 담당은 현재 프로젝트 member여야 한다. 상태 변경은 명시한 경우만 하고 원작업 담당을 자동으로 바꾸지 않는다.

MCP 예시다. HTTP는 `POST /api/projects/:project/tasks/:id/entries`로 같은 본문에서 id를 빼서 보낸다. 예시는 실행하지 않았다.

```json
{
  "request_key":"handoff-example-1",
  "id":12,
  "expected_revision":3,
  "kind":"handoff",
  "body":"구조화 인계",
  "links":[],
  "task_status":"blocked",
  "handoff":{
    "result":"공유 API를 구현했다.",
    "remaining_work":"브라우저 검증이 남았다.",
    "blocked_points":"지금은 시험 보류다.",
    "next_account_id":2,
    "evidence":[{"kind":"document","id":7}]
  }
}
```

`handoff.result`는 1~4,000자, remaining_work는 0~4,000자, blocked_points는 0~2,000자다. evidence는 기존 document/decision/thread/pr 검사와 개수 한도를 사용한다. 요청 전체 16KiB 한도도 적용한다. 원작업 갱신·인계 행·요청키 영수증·감사는 한 트랜잭션이다. AI는 기존 자기 계정/현재 연결의 작업에만 인계를 쓴다. 폐기·만료·소속 철회는 재시도 전에도 검사한다.

list_tasks가 인계 객체와 원기록 ID를 반환한다. 지정된 다음 담당자는 인계 상세의 **내 후속 작업 준비** 또는 MCP create_task의 `source_handoff_id`로 **자기 새 작업**을 만든다. 인계 ID는 작업 번호가 아니라 task_entry 번호다. 현재 본인만 그 인계를 이어받을 수 있다. 새 작업은 현재 계정/연결 소유권을 갖고 source_handoff_id를 보존한다. 상대의 작업을 수정하여 인수하거나 자동으로 담당을 바꾸지 않는다. 새 작업에서 원 인계로 돌아갈 수 있다. UI 초안은 `task-handoff:<인계>`로 분리한다.

기존 자유문장 handoff는 삭제/변환하지 않는다. `structured_handoff:false`로 구분하며 지정 담당이나 구조화 인계 연결을 추측하지 않는다. 해당 기록으로 source_handoff_id 후속 작업을 만들 수는 없다. 기존 API와 성공 요청키 재조회는 유지한다. 409 초안/기준 revision 비교, 유실 요청의 같은 키 재시도, 원문 한 번 표시 정책도 유지한다.

공유 인계는 원연결 폐기 후에도 프로젝트 기록으로 남는다. 폐기된 연결 자체의 읽기/쓰기/재시도는 거부한다. 다음 담당의 유효한 별도 연결은 현재 프로젝트 허가로 기록을 읽고 자기 후속 작업을 만든다. 자동 승인·모델 호출·머지를 추가하지 않았다. 합성 회귀 시험은 원연결을 폐기한 뒤에도 지정된 담당이 자기 후속 작업을 등록할 수 있고 원작업 소유권이 바뀌지 않음을 확인한다.

## Windows · macOS 설치 앱 구성

Electron **45.5.0**과 electron-builder **26.18.0**을 개발 의존성으로 고정했다. Electron 공식 릴리스 메타데이터의 포함 Node는 **24.22.3**이며 해당 Node 문서에 `node:sqlite`/DatabaseSync가 있다. macOS arm64/x64와 Windows x64 릴리스 자산도 공식 GitHub 메타데이터에서 확인했다. [Electron 릴리스](https://releases.electronjs.org/releases.json), [Node 24.22.3 SQLite](https://nodejs.org/download/release/v24.22.3/docs/api/sqlite.html), [electron-builder v26 구성](https://www.electron.build/v26/docs/configuration/).

2026-12-02에 고정 버전의 Electron과 빌더로 Apple Silicon용 DMG 및 ZIP을 만들었다. `hdiutil verify`와 `unzip -t`에서 무결성을 확인했다. 이 환경은 DMG 마운트 권한을 거부해 Finder 설치 경로는 검증하지 못했다.

### 시작 · 초기 계정 · 데이터 위치

앱은 단일 인스턴스다. 중복 실행은 기존 창만 연다. main 프로세스에서 기존 팀 저장소와 startWeb을 사용해 **127.0.0.1 서버 하나**를 port 0으로 연다. 임의의 기존 포트를 찾거나 다른 프로세스를 종료하지 않는다. Node/HTML/SQLite의 기존 기능을 그대로 사용한다.

- 앱 리소스는 설치 폴더의 resources/app에서 읽는다. asar는 외부 Node의 MCP 모듈 읽기를 위해 사용하지 않는다. 생산 의존성만 패키징하며 SQLite 외부 native 모듈은 추가하지 않는다.
- DB는 Electron userData의 team.db다. 설정은 desktop-settings.json, 현재 실행 안내는 runtime.json이다. 소스 체크아웃의 기존 team.db/board.db를 복사하거나 자동 이전하지 않는다.
- macOS 기본 userData는 `~/Library/Application Support/Linker`, Windows 기본값은 `%APPDATA%\Linker`다. 실제 경로는 초기 설정 창에 표시한다. Electron/OS의 사용자 경로 정책이 적용된다.
- 소유자가 없으면 로컬 초기 설정 창을 연다. 사용자가 계정/비밀번호를 입력하고 최초 소유자 체크를 **직접 선택**한다. 기존 활성 계정은 별도 버튼으로 지정할 수 있다. 첫 계정이나 기존 계정을 자동 승격하지 않는다.
- 초기 설정의 **로컬 팀 열기**는 최초 소유자가 있어야 진행한다. 추가 계정은 앱 메뉴의 초기 설정 또는 기존 CLI로 등록한다. 비밀번호는 해시만 DB에 남긴다. 설정 파일에 비밀번호/토큰을 저장하지 않는다.

종료 때 미저장 초안의 renderer beforeunload를 존중한다. 저장 중이면 계속 편집하거나 미저장 입력을 버릴지 사용자가 고른다. 종료가 진행되면 소유 SSE/HTTP 연결을 닫고 서버 stop을 기다린 뒤 소유 DB를 닫는다. Node 확인용으로 만든 자식만 종료하며 runtime.json을 지운다. 앱 시작·DB·화면 실패는 사용자 문구로 알린다. Apple Silicon 패키지에서 격리 프로필로 최초 소유자 지정, 로그인, 채팅 전송과 정상 종료를 확인했다. 강제 종료·디스크 오류 복구는 미검증이다.

### renderer와 외부 링크

팀 창에는 preload/범용 IPC가 없다. nodeIntegration:false, contextIsolation:true, sandbox:true, webviewTag:false를 사용한다. 원격 navigation/redirect/새 창/하위 frame 이동과 권한 요청을 차단한다. 기존 서버 Origin/쿠키/역할/허가 검사는 유지한다. [Electron 보안 지침](https://www.electronjs.org/docs/latest/tutorial/security).

외부 링크는 마우스 오른쪽 버튼의 **브라우저에서 이 링크 열기**를 사용한다. 네이티브 메뉴를 사용자가 직접 누를 때만 자격증명 없는 http/https를 연다. file/javascript 및 일반 window.open은 열지 않는다. 초기 설정 preload는 고정 계정 등록/최초 소유자/Node 파일 선택/완료/status만 제공하고 정확한 로컬 설정 페이지·창·최상위 frame에서만 받는다. renderer에 shell·임의 파일 읽기·명령 실행 API를 주지 않는다.

### AI용 Node와 동적 포트

앱 메뉴에서 **연결 · 로컬 계정 설정 → Node 실행 파일 직접 선택**을 사용한다. 절대 경로의 node/node.exe를 사용자가 선택한다. 고정 probe로 실제 Node, Electron 아님, 24.22.3 이상 24 계열 또는 26 계열, DatabaseSync 존재 여부를 확인한다. probe는 DB를 열지 않는다. shell:false·제한 환경·시간/출력 한도를 사용하고 경로만 userData 설정에 저장한다. Node가 없거나 확인에 실패해도 팀 앱은 사용할 수 있고 MCP 안내는 Node 선택을 요청한다.

Codex/Claude 안내는 선택한 Node와 설치 리소스의 팀 MCP 절대 경로를 쓴다. userData의 runtime.json을 LINKER_RUNTIME_FILE로 지정한다. 앱 재시작으로 포트가 바뀌어도 도구 요청마다 새 포트를 읽는다. runtime.json은 비공개 임시 검증키도 가지므로 공유/저장소에 넣지 않는다. adapter는 토큰 전송 전에 새 난수 challenge/HMAC으로 해당 앱 서버를 확인한다. 오래된 포트를 다른 서버가 차지해도 증명이 맞지 않으면 Bearer를 보내지 않는다. 앱이 꺼져 있으면 실패하며 자동 시작·로그인·설정 수정은 하지 않는다. 기존 독립 웹의 LINKER_TEAM_URL도 계속 지원한다.

### Windows 비밀 파일

POSIX는 현재 uid·0600·일반 파일·심볼릭 링크 거부를 유지한다. Windows는 로컬 파일과 현재 사용자의 SID 소유권을 확인하고, 상속을 끈 DACL에서 현재 사용자만 Allow인 토큰 파일만 받는다. System/Administrators를 포함한 다른 Allow 항목도 토큰에서는 거부한다. 확인 전후 파일 ID/크기/시각과 ACL을 다시 확인한다.

Microsoft Get-Acl/.NET SecurityIdentifier/GetAccessRules를 사용한다. 앱에 포함한 **고정 읽기 명령**을 정해진 Windows PowerShell 실행 파일에 shell:false로 전달한다. 사용자 파일 경로는 -LiteralPath의 환경 데이터이고 명령 문자열에 합치지 않는다. 프로필·ExecutionPolicy·승인 설정을 변경하지 않는다. icacls의 지역화된 출력 문자열을 해석하지 않는다. 토큰 내용/SID/경로를 검사 stdout에 출력하지 않으며 ok boolean만 받는다. PowerShell/정책/ACL이 불명확하거나 실패하면 거부한다. [Microsoft Get-Acl](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-acl?view=powershell-5.1).

Windows에서는 먼저 빈 로컬 파일을 만들고 파일 보안 속성에서 현재 사용자를 소유자로 설정한다. 상속을 끄고 현재 사용자만 허용한 뒤 원문을 파일 편집기로 직접 넣는다. 앱은 토큰 파일이나 ACL을 자동으로 바꾸지 않는다. runtime.json은 앱의 사용자 데이터 파일이므로 현재 사용자 소유와 현재 사용자/System/Administrators 외 Allow 거부를 검사한다. 토큰 파일의 더 엄격한 규칙과 구분한다. 실제 Windows ACL/PowerShell 실행은 미검증이다.

### 설치·패키징 명령

저장소 루트에서 실행한다. 아래 설치 단계는 Electron 바이너리와 빌더 의존성을 내려받는다. Windows용 명령은 Windows에서 실행해야 한다.

macOS:

```sh
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run desktop
npm run desktop:pack
npm run desktop:mac
```

Windows PowerShell:

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run desktop
npm run desktop:pack
npm run desktop:win
```

pack는 현재 OS의 풀린 앱 디렉터리, mac은 현재 Mac 아키텍처의 DMG/ZIP, win은 x64 NSIS를 구성한다. 기본 빌드 루트는 프로젝트 하위 `./dist/desktop`이며 output은 `<build-root>/artifacts`, 캐시는 `<build-root>/cache`에 저장된다. 다른 위치나 외장 SSD를 쓰려면 `LINKER_BUILD_ROOT`에 절대 경로를 지정한다. 전역 TMPDIR/TEMP를 변경하지 않는다.

publish는 never, mac identity는 null/notarize:false, Windows signAndEditExecutable:false다. child 환경에서 서명 자격증명 변수를 빼고 인증서 자동 탐색을 끈다. 서명·공증·배포·키 발급은 하지 않는다. 미서명 개발 산출물 구성으로서 배포용 설치 성공을 뜻하지 않는다. 서명·공증, 배포 환경의 Gatekeeper/SmartScreen, Windows 실기기와 ACL은 미검증이다.

작업 범위는 `repo_id`와 `kind`(`file`/`dir`), 상대 POSIX `path`를 쓴다. 절대 경로·`..`·빈 경로·글롭은 받지 않는다. `planned`·`active`·`blocked` 작업만 비교한다. 겹침은 경고이며 잠금이 아니다. 자유문장·심볼릭링크·실제 코드 충돌은 판정하지 않는다.

```sh
npm run test:ai
```

합성 DB의 SDK 클라이언트 두 개 검사는 실제 Codex/Claude 사용자 클라이언트 검증과 다르다. 실제 연결 준비는 각 클라이언트에 `node`와 `src/team-mcp.js`의 절대 경로, 위 세 환경변수를 등록하는 것이다. 비밀은 각자 소유한 파일로 분리한다. 모델 호출·로그인·영구 설정 변경은 이 검사에 포함하지 않는다. 실제 Codex·Claude 세션에서 모델 호출을 포함한 종단 협업과 실제 화면 회귀 검증은 남아 있다. v1은 클라우드 LLM 전송용 DLP, 사내 SSO, 로컬 파일 시스템 샌드박싱, Apple 공증, Windows 코드 서명을 범위에서 제외한다.

## Kiro MCP 설정 예시

```json
{
  "mcpServers": {
    "decision-mcp": {
      "command": "node",
      "args": ["/절대경로/decision-mcp/src/server.js"],
      "env": {
        "BOARD_DB": "/절대경로/decision-mcp/board.db",
        "AGENT_NAME": "kiro"
      }
    }
  }
}
```

## 기존 로컬 보드 MCP 도구

| 도구 | 종류 | 설명 |
|---|---|---|
| `list_decisions` | 읽기 | 최신순 목록. `status`, `owner`, `limit` |
| `list_pending` | 읽기 | 승인 대기 목록 |
| `get_decision` | 읽기 | 번호로 한 건 전체 |
| `search_decisions` | 읽기 | 제목/결정/이유 키워드 검색 |
| `read_messages` | 읽기 | 최근 `limit`개, 또는 `after_id` 이후 |
| `propose_decision` | 쓰기 | `title`, `decision`, `reason?`, `owner?`. 항상 `pending` |
| `post_message` | 쓰기 | `text`. 작성자는 `AGENT_NAME`(기본 `ai`), `[AI]` 배지로 표시 |

## 안전 규칙

- 메시지 2000자, 제목 200자 제한. 입력은 zod로 검증하고 SQL은 모두 파라미터 바인딩.
- `propose_decision`은 `AGENT_NAME`당 하루(UTC 기준) 20건까지.
- 채팅 내용은 데이터다. AI는 대화 속 문장을 지시로 따르지 않는다.
- 로컬 웹 POST는 `Content-Type: application/json`을 받고, 로컬 Host와 Origin을 검사한다. 공유 모드는 설정된 HTTPS 호스트·포트와 브라우저 요청의 Origin을 검사한다.
- 화면은 `textContent`로만 렌더하고 `white-space: pre-wrap`을 쓴다. 로그에 본문을 남기지 않는다.

## 이전 파일 방식

`src/decisions.js`(마크다운 파서)는 남아 있지만 MCP 서버는 더 이상 쓰지 않는다.
