# 링커 v1 설치·운영 런북

**언어:** [English](linker-dogfood.md) | 한국어

2~3명이 프로젝트 하나를 공유하는 기준이다. 한 사람이 macOS 또는 Linux에서 HTTPS 서버와 팀 DB를 관리하고, 팀원들은 브라우저 또는 데스크톱 앱으로 접속한다. 처음에는 합성 작업과 결정으로 로그인부터 인계·복원까지 확인한다.

<a id="v02"></a>

## 두 사람이 협업하기

서버와 앱을 함께 v0.4.3으로 업데이트한다. 아래 1절의 공유 HTTPS 서버와 최초 소유자 계정이 필요하다.

1. 소유자가 **팀원 초대**에서 프로젝트를 고르고 링크를 만든다. 링크를 받을 사람에게만 전달한다. 24시간 안에 한 번 쓸 수 있고 가입 전에는 취소할 수 있다. 받은 사람은 로그아웃한 브라우저에서 새 계정과 비밀번호(12~256자)를 입력한다. 선택한 프로젝트와 기존 팀 공용 보드가 보인다. 기존 계정은 소속 관리에서 추가한다.
2. 각자 데스크톱에서 해당 서버를 열고 **내 AI 연결**에서 허가할 근거를 확인한 뒤 토큰을 발급한다. 앱 메뉴 **연결 · 로컬 계정 설정 → AI 도구 연결**에서 프로젝트 번호와 도구를 고르고 토큰을 붙여 넣는다. 지원 Node와 선택한 CLI가 필요하다. Claude Code는 작업 폴더를 지정한다. 등록 후 AI 도구를 다시 연다.
3. Git 변경 경로를 공유할 때만 저장소 최상위 폴더를 선택하고 공유를 켠다. 두 사람이 같은 저장소 ID(예: `shop`)를 쓴다. CLI로는 3절의 등록 명령에 `--git-root "$PWD" --repo-id shop`을 추가한다. 이때 Claude의 프로젝트 공유 설정은 사용할 수 없다.
4. AI에게 “구현 전에 `start_work`로 shop의 src/cart.js 작업을 등록하고 겹침을 확인해 줘. 끝나면 검사 결과와 남은 일을 `finish_work`에 기록해 줘.”라고 요청한다. 다른 팀원은 개요에서 변경 경로와 겹침을 확인한다. 인계를 받으면 `get_task_brief`로 원작업을 읽고 인계 기록 번호를 `source_handoff_id`로 전달한다.

자동 감지를 시험하려면 3단계에서 `--auto-detect`도 추가한다. MCP가 실행된 뒤 새 파일을 만들고 작업 화면에서 감지된 경로를 새 작업에 추가해 본다. 목표 · 문서에서 승인자가 공유 문서를 공통 기억에 고정하면 해당 문서에 접근할 수 있는 AI의 작업 요약에 표시된다. 문서를 편집한 뒤 다시 고정하기 전까지는 공통 기억에서 빠지는지 확인한다.

경로가 겹치면 팀 보드는 등록을 보류하고 작업 번호, 담당자와 경로를 보여 준다. 예를 들어 같은 프로젝트에서 다른 팀원이 `shop dir src/cart`를 진행 중이면 `shop file src/cart/total.js`를 시작하기 전에 조율한다. 팀 MCP가 `SCOPE_CONFLICT`를 반환하면 편집을 멈춘다. 범위를 조정하거나 사용자 승인 후 같은 요청에 반환된 `confirm_overlap`을 추가한다.

Git 경로 공유는 기본으로 꺼져 있다. 로컬 stdio에서 저장소 ID가 일치하는 `start_work` 이후 약 5초마다 새 변경 경로를 확인하고 바뀐 목록만 보낸다. 시작 전부터 변경된 경로, 일부 민감한 이름과 Git이 무시하는 미추적 파일은 빠진다. 내용과 diff는 보내지 않는다. 이름 필터에는 한계가 있고 같은 폴더에서 동시에 편집한 다른 작업도 포함될 수 있다. 별도 작업 트리를 권장한다.

표시는 마지막 보고 시점의 상대 경로 최대 100개다. 커밋하거나 되돌리면 다음 보고에서 빠질 수 있다. 연결당 한 작업을 최대 2시간 관찰한다. 새 작업 시작, 해당 작업 수정·종료, 어댑터 종료나 오류로 관찰이 멈출 수 있다. AI가 종료 도구를 호출하지 않으면 완료로 처리하지 않는다. HTTP 직접 연결은 로컬 Git을 읽지 않는다.

<a id="v03"></a>

## 작업과 리뷰 요청하기

1. **작업 → 팀원에게 요청**에서 받을 팀원과 제목을 고르고 범위를 한 줄에 하나씩 적는다. 예를 들어 `shop file src/cart.js`를 입력한다. 리뷰는 **리뷰 대상**을 선택하고 범위를 비우면 원작업의 등록 경로를 쓴다.
2. **먼저 완료할 작업**을 지정하면 그 작업이 완료될 때까지 수락할 수 없다. 보내기 전에 요청 내용과 응답을 프로젝트 팀원과 연결된 AI가 읽을 수 있다는 점을 확인한다.
3. 받는 사람은 개요의 **내가 볼 다음 일**에서 요청을 열어 수락하거나 거절한다. 보드에서 수락하면 보드에서 직접 작업을 관리한다. 결과를 AI가 기록하려면 그 AI에 응답을 지시한다. 수락하면 새 진행 작업이 하나 생긴다. 중복으로 `start_work`를 호출하지 않는다. 수락으로 Git 공유를 시작하지는 않는다.
4. 리뷰를 맡았다면 새 작업의 **리뷰 결과 작성**에서 결과를 공유하고 리뷰를 완료한다. 요청자는 원작업과 **최근 보낸 요청**에서 결과를 본다. 원작업 상태는 그대로다. 대기 중인 요청은 보낸 사람이 취소할 수 있다.

알림은 앱 안에서 표시된다. 개요는 자동 갱신하며 입력 화면에서는 새로 읽기 안내를 표시한다. 최근 보낸 요청은 최대 3건이며 전체 내역은 작업 화면에서 볼 수 있다.

<a id="v04"></a>

## 팀 규칙과 변경된 결정 확인하기

1. 소유자나 승인자가 **목표 · 문서**에서 문서를 열고 **팀 규칙으로 지정**을 누른다. 연결한 AI에 해당 문서의 읽기 권한이 있어야 규칙이 전달된다. 문서를 수정하거나 복원하면 규칙 적용이 멈춘다. 새 내용을 검토하고 **이 버전을 규칙으로 승인**하거나 규칙을 해제한다.
2. 작업의 종류별 근거에 실제 결정 번호를 적는다. 예를 들어 `decision 3`을 입력한다. AI가 `start_work`로 시작하거나 `respond_work_request`로 요청을 수락하면 `brief`에 허가된 근거, 규칙, 관련 작업의 최근 결과가 담긴다. 도중에 변경된 내용은 `get_task_brief`로 다시 읽는다.
3. 다른 결정이 승인되어 기존 결정을 대체하면 **개요**에 검토할 미완료 작업이 나타난다. 작업에서 변경 전후 결정을 열거나 결정에서 관련 작업으로 이동할 수 있다. 작업 상태와 기존 근거는 그대로 유지된다.
4. 작업이나 결과의 **근거 링크**에 `https://github.com/OWNER/REPO/pull/42` 또는 `https://github.com/OWNER/REPO/issues/7` 형식으로 저장한다. 작업을 열고 **공개 상태 조회**를 누르면 서버가 GitHub에 저장소 이름과 번호를 보낸다. 팀과 연결된 AI는 저장된 제목·상태·확인 시각을 볼 수 있다. 최신 상태가 필요하면 **상태 갱신**을 누른다. 비공개 저장소와 자동 동기화는 지원하지 않는다.

## 0. 1분 체험

저장소 루트에서 지원 Node로 처음 한 번 `npm ci`를 실행한 뒤 `npm run demo`를 실행한다. 터미널에 표시된 주소를 브라우저 시크릿 창에서 열고 `demo-receiver`와 화면에 나온 비밀번호로 로그인한다. **팀원별 현황**에서 담당 작업을 보고 **내가 볼 다음 일**에서 받은 인계를 연다. 보낸 사람 화면은 `demo-sender`로 다시 로그인해 확인한다.

영어 체험은 `npm run demo:en`, `LINKER_LANG=en npm run demo`, `node src/team-demo.js --lang en` 중 하나로 실행한다. 두 언어에서 계정 이름은 같다. 브라우저 헤더의 **KO | EN**으로 UI 언어를 바꿀 수 있다. [언어 선택과 API 동작](../README.ko.md#지원-언어)을 참고한다.

체험 서버는 현재 컴퓨터에서만 접속할 수 있다. 기존 팀 DB를 사용하지 않으며 `Ctrl+C`로 종료하면 체험 중 기록도 사라진다.

## 1. 공유 HTTPS 서버와 계정 설정

서버에 Node **`^24.22.3 || ^26.0.0`**을 설치하고 저장소 루트에서 `npm ci`를 실행한다. 팀원 기기에서 접속할 수 있는 사설망 IP와 DNS 이름을 준비한다. TLS 인증서의 호스트 이름은 접속 이름과 일치해야 하며, 브라우저·데스크톱 앱·MCP를 실행하는 Node 모두에서 인증서 체인을 신뢰해야 한다.

아래 DB 경로는 운영자가 쓰기 권한을 가진 비공개 디렉터리로 바꾼다. 같은 `TEAM_DB`를 계정 명령과 웹 서버에 사용한다. 계정마다 서로 다른 12~256자 비밀번호를 한 줄로 입력한다. 2인 팀은 아래 예시에서 `carol`을 빼면 된다.

```bash
umask 077
export TEAM_DB="$HOME/.local/share/linker-team/team.db"
mkdir -p "$(dirname "$TEAM_DB")"

for person in alice bob carol; do
  read -r -s -p "$person 비밀번호: " linker_account_password
  printf '\n'
  printf '%s\n' "$linker_account_password" | node src/team-account.js "$person" || break
done
unset linker_account_password
node src/team-account.js owner-init alice
```

`owner-init`은 활성 계정에 한 번만 실행한다. 신규 계정은 `member`로 등록되고 기본 채널 `general`(번호 1)에 참여한다. 소유자로 로그인한 Alice는 **팀 · 채널 · 소속 관리**에서 Bob을 `approver`로 지정하고 Carol은 `member`로 둔다. `owner`는 역할과 소속을 관리하고, `owner`와 `approver`는 소속 프로젝트의 제안을 승인·반려할 수 있다. `member`는 작업과 제안을 등록할 수 있다. 역할 변경은 웹 관리 화면에서 한다.

채널 하나가 프로젝트 하나다. `general`만으로 시작할 수 있고, 별도 프로젝트가 필요하면 소유자가 웹에서 채널과 소속을 관리하거나 서버에서 아래 명령을 실행한다. 생성 결과의 채널 번호를 확인한 뒤 예시의 `2`를 바꾼다. 생성자는 자동 참여한다.

```bash
node src/team-account.js channel-create release --owner alice
node src/team-account.js channel-add 2 bob --owner alice
node src/team-account.js channel-add 2 carol --owner alice
# 프로젝트에서 한 사람의 소속을 철회할 때만 실행
node src/team-account.js channel-remove 2 carol --owner alice
```

아래는 서버 기동 예시다. IP, 이름, 인증서·개인키 경로를 실제 값으로 바꾼다. 서버를 재시작할 때는 같은 DB와 HTTPS 설정으로 웹 명령만 실행한다.

```bash
TEAM_DB="$TEAM_DB" \
LINKER_SHARED_ORIGIN=https://linker.example.test:8443 \
LINKER_BIND=192.0.2.10 \
LINKER_TLS_CERT=/absolute/path/fullchain.pem \
LINKER_TLS_KEY=/absolute/path/privkey.pem \
PORT=8443 npm run web
```

- `LINKER_SHARED_ORIGIN`은 경로나 끝 슬래시가 없는 정확한 HTTPS origin이다. `PORT`의 기본값은 4177이므로 예시처럼 origin의 포트와 함께 지정한다. `LINKER_BIND`에는 실제 바인드 IP를 넣는다. 생략하면 `127.0.0.1`이라 다른 기기에서 접속할 수 없다.
- 서버는 인증서와 키를 직접 읽고 TLS 1.2 이상을 사용한다. 공유 모드에서는 `Host`가 설정된 호스트·포트여야 하며, 브라우저 쓰기 요청의 `Origin`도 공유 origin과 일치해야 한다. 팀원에게 설정된 주소를 그대로 전달한다.
- 팀원 각자가 자신의 계정으로 로그인해서 같은 프로젝트를 연다. 기본 프로젝트에 바로 접속하려면 공유 주소에 `/?project=1`을 붙인다. 넓은 데스크톱(`> 1080px`)에서는 보드 오른쪽의 **팀 채팅** 분할 패널을 열어 두고 현재 보드 프로젝트를 바꾸지 않은 채 다른 채널 채팅을 독립적으로 전환해 확인할 수 있다. 다른 채널에 추가된 뒤에는 **목록 갱신**에서 프로젝트를 확인한다.

## 2. Electron 데스크톱 앱 패키징과 연결

패키징은 대상 OS에서 실행한다. 기본 빌드 루트는 `./dist/desktop`이며 출력은 `<build-root>/artifacts`, 캐시는 `<build-root>/cache`에 저장한다. 다른 위치에 저장하려면 `LINKER_BUILD_ROOT`에 절대 경로를 지정한다.

macOS에서 지원 Node로 실행한다. DMG와 ZIP이 생성된다.

```bash
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run desktop:mac
```

Windows PowerShell에서는 아래 순서로 실행한다. 출력은 x64 NSIS 설치 파일이다.

```powershell
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run desktop:win
```

1. 설치한 앱의 **링커 연결 설정**에서 **팀 서버 HTTPS 주소**에 관리자가 준 origin을 입력한 뒤 **연결 테스트**로 TLS·서버 응답을 먼저 확인하고 **팀 서버 주소 저장**을 누른다. 저장이 끝나면 **지금 다시 시작**을 눌러 바로 재시작한다(또는 앱을 종료했다가 다시 연다). 이미 로컬 팀이 열렸다면 **링커 → 연결 · 로컬 계정 설정**에서 같은 화면을 연다.
2. 서버에서 발급된 팀 계정으로 로그인한다. 서버 접속에 실패하면 설정 화면에서 주소와 인증서 신뢰를 확인한다. 로컬 모드로 돌아가려면 **다시 열 때 로컬 팀 사용**을 선택하고 재시작한다. 두 모드는 DB가 분리되어 있고 계정·대화는 자동 이전되지 않는다.
3. 팀 화면은 Electron에 포함된 Node로 실행된다. 프로젝트 MCP는 별도 Node **`^24.22.3 || ^26.0.0`**을 사용한다. 공유 모드는 `npm run team:connect`(또는 아래 수동 CLI 등록)로 팀원 PC의 Node 경로를 등록한다. 데스크톱 로컬 모드에서는 앱을 켜고 화면에서 복사한 `--runtime-file` 명령을 실행한다. 수동 설정은 **AI 연결용 Node → Node 자동 찾기** 또는 **Node 실행 파일 직접 선택**으로 실행 파일을 지정한다.

데스크톱 앱 메뉴와 초기 설정 창은 OS/Electron 로캘이 `ko`로 시작하면 한국어, 그 외에는 영어를 기본으로 사용한다. 앱 메뉴 **Language / 언어**와 초기 설정 창에서 **한국어**(KO) 또는 **English**(EN)를 선택할 수 있다.

v1은 미서명 개발 빌드를 제공한다. Apple 공증, Windows 코드 서명, 사내 SSO, 클라우드 LLM 전송용 DLP, 로컬 파일 샌드박스는 지원 범위에서 제외한다.

## 3. Codex / Claude MCP 연결

각 팀원은 자기 PC에 지원 Node와 이 저장소의 소스를 준비하고 저장소 루트에서 `npm ci`를 실행한다. 공유 보드의 **프로젝트 설정 → 내 AI 연결**에서 연결 이름, 만료 시각(최대 30일), AI에 허가할 문서·결정을 지정한다. 발급 전에 프로젝트 번호와 함께 공유되는 목표·작업·인계 범위를 확인하고 **확인한 범위로 연결 발급**을 누른다.

토큰은 발급할 때 한 번만 표시된다. **2단계 빠른 연결**에서 복사한 명령을 저장소 루트에서 실행하고 숨김 입력란에 토큰을 붙여 넣는다. CLI는 `GET /api/projects/<id>/connection-summary`로 권한과 허용 항목 수를 확인한다. 구버전 서버에서 404가 나오면 서버도 업데이트한다. 사설 인증서는 `--ca <cert.pem>`으로 지정한다.

기본 등록 이름은 `linker-project-<id>-<key>`다. 서버 주소 또는 데스크톱 런타임 파일 절대 경로의 SHA-256 앞 16자리를 키로 쓴다. 데스크톱은 실행할 때마다 포트가 달라질 수 있어 `--url` 대신 `--runtime-file`을 사용한다. 어댑터는 매번 런타임 파일을 읽고 앱의 응답을 검증한다.

토큰은 기본적으로 `~/.local/share/linker/<key>/project-<id>.token`(POSIX `0600`) 또는 `%LOCALAPPDATA%\Linker\<key>\project-<id>.token`(Windows 사용자 전용 ACL)에 저장된다. 기존 경로와 등록은 자동 이전하지 않는다.

- `--force`는 같은 설정을 유지하면서 토큰을 교체한다. 다른 설정과 이름이 겹치면 새 `--name`과 `--token-file`을 지정한다.
- 등록 오류가 나면 기존 토큰은 그대로 둔다. 이번에 추가한 등록은 설정이 일치할 때만 취소하며, 자동 취소에 실패하면 해당 클라이언트를 직접 확인한다.
- `--print-only`도 토큰을 저장하지만 등록 명령은 출력만 한다. 최초 연결 때 CLI가 없으면 해당 클라이언트의 수동 명령이 표시된다.

```bash
# 1줄 보안 연결 (실행 후 프롬프트에 토큰 붙여 넣기; --token 인수 금지)
npm run team:connect -- --url https://linker.example.test:8443 --project 2 --client both

# 저장된 토큰 파일과 서버 연결 재확인
npm run team:connect -- verify \
  --url https://linker.example.test:8443 \
  --project 2 \
  --token-file "$HOME/.local/share/linker/35edc51673ee11db/project-2.token"
```

직접 파일과 클라이언트 설정을 다루려면 각 연결마다 본인 소유의 개별 파일에 저장한다. macOS/Linux에서는 다음처럼 새 파일을 만든 뒤 편집기로 원문 한 줄을 넣는다. 저장 후에도 파일이 본인 소유의 `0600` 일반 파일인지 확인한다. 토큰을 명령 인수, 환경변수, 설정 원문, 채팅 또는 저장소에 넣지 않는다.

```bash
umask 077
mkdir -p "$HOME/.local/share/linker"
token_file="$HOME/.local/share/linker/release.token"
(set -o noclobber; : > "$token_file") && ls -l "$token_file"
```

Windows에서는 로컬 일반 파일의 소유자를 현재 사용자로 설정하고 ACL 상속을 끈 뒤 현재 사용자에게만 허용 권한을 준다. 두 OS 모두 심볼릭 링크는 받지 않는다.

팀원 PC의 Node·어댑터·토큰 파일은 절대 경로를 쓴다. 아래 예시는 Bash용이다. `LINKER_TEAM_URL`은 공유 HTTPS 주소, `LINKER_PROJECT_ID`는 발급 화면의 실제 프로젝트 번호다. Claude Code 명령은 링커를 사용할 작업 저장소에서 실행한다. [Codex MCP 설정](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [Claude Code MCP 설정](https://code.claude.com/docs/en/mcp).

```bash
linker_node=/absolute/path/to/node
linker_mcp=/absolute/path/to/decision-mcp/src/team-mcp.js
linker_url=https://linker.example.test:8443
linker_project=2
linker_token="$HOME/.local/share/linker/release.token"

codex mcp add linker-team \
  --env "LINKER_TEAM_URL=$linker_url" \
  --env "LINKER_PROJECT_ID=$linker_project" \
  --env "LINKER_TOKEN_FILE=$linker_token" \
  -- "$linker_node" "$linker_mcp"

claude mcp add --transport stdio --scope local linker-team \
  --env "LINKER_TEAM_URL=$linker_url" \
  --env "LINKER_PROJECT_ID=$linker_project" \
  --env "LINKER_TOKEN_FILE=$linker_token" \
  -- "$linker_node" "$linker_mcp"
```

Windows PowerShell에서는 실제 경로로 바꾼 뒤 같은 인자를 넘긴다.

```powershell
$linkerNode = 'C:\Program Files\nodejs\node.exe'
$linkerMcp = 'E:\decision-mcp\src\team-mcp.js'
$linkerToken = 'E:\LinkerSecrets\release.token'
$linkerOptions = @(
  '--env', 'LINKER_TEAM_URL=https://linker.example.test:8443',
  '--env', 'LINKER_PROJECT_ID=2',
  '--env', "LINKER_TOKEN_FILE=$linkerToken",
  '--', $linkerNode, $linkerMcp
)
codex mcp add linker-team @linkerOptions
claude mcp add --transport stdio --scope local linker-team @linkerOptions
```

새 클라이언트 세션에서 연결을 열고 `get_project_context`로 허가된 프로젝트가 반환되는지 확인한다. 현재 소스의 팀 MCP 도구는 14개다.

| 도구 | 쓰임 |
|---|---|
| `get_project_context` | 허가된 목표·문서·결정·작업 맥락 확인 |
| `get_context_document` | 허가된 공유 문서 한 건 조회 |
| `get_decision` | 허가된 결정의 교체 이력과 관련 작업 조회 |
| `list_tasks` | 공유 작업·기록·인계와 작업 요청 조회 |
| `request_work` | 팀원에게 작업 또는 리뷰 요청 |
| `respond_work_request` | 받은 요청 수락과 작업 맥락 조회, 거절 또는 보낸 요청 취소 |
| `get_task_brief` | 팀 규칙·근거·결정 변경·관련 작업·저장된 GitHub 상태 조회 |
| `start_work` | 작업을 시작하고 작업 맥락과 경로 겹침 확인 |
| `finish_work` | 결과와 상태를 함께 저장하고 필요하면 인계 |
| `create_task` | 자기 작업 또는 받은 인계의 후속 작업 등록 |
| `update_task` | 자기 연결의 작업 갱신 |
| `append_task_entry` | 자기 연결의 작업에 기록 또는 인계 추가 |
| `check_scope_overlap` | 저장소와 파일·디렉터리 범위의 겹침 확인 |
| `propose_change` | 목표·문서·결정 변경 제안 등록 |

stdio 어댑터의 도구 설명과 오류 언어는 `LINKER_LANG=ko` 또는 `LINKER_LANG=en`으로 선택한다. 클라이언트가 직접 연결을 지원하면 공유 서버의 `/mcp/projects/:id`에 Streamable HTTP로 연결할 수 있다. 프로젝트 연결 토큰을 `Authorization: Bearer …` 헤더로 보내고 `X-Linker-Lang` 또는 `Accept-Language`로 언어를 선택한다.

자체 서명 로컬 공유 HTTPS(`NODE_EXTRA_CA_CERTS`)와 `src/team-mcp.js`를 이용한 네이티브 Codex·Claude Code(로컬 OpenCodex 경유) 종단 협업은 검증을 마쳤다. 다만 OpenCodex를 거치지 않는 직접 Anthropic API Claude Code 세션, 다중 기기 실팀 파일럿, 개인 Windows 기기 검증은 남아 있다. Windows x64 CI에서는 설치와 PowerShell 파일 권한 검사, 연결 확인을 마쳤다.

연결을 바로 끊으려면 같은 화면에서 **연결 폐기**를 누른다. 다음 요청부터 거부된다. 원문을 잃었거나 만료된 연결을 교체할 때는 새 연결을 발급하고 해당 로컬 파일과 등록 경로를 갱신한다.

## 4. 작업·인계·결정

1. 보내는 사람이 **작업 등록 · 전체 작업**에서 담당 작업을 등록한다. 저장소와 파일·디렉터리 범위를 입력하고 진행 중 작업과 겹치는지 확인한다.
2. 작업의 **공유 인계 준비**에서 결과, 남은 일, 막힌 점, 다음 담당, 근거를 적고 **인계 공유**를 누른다. AI는 자기 연결의 작업에 `append_task_entry`로 `kind=handoff`와 `handoff` 객체를 제출한다.
3. 지정된 다음 담당이 **내가 볼 다음 일**에서 받은 인계를 열고 **내 후속 작업 준비**로 자기 작업을 등록한다. AI는 `create_task`에 원작업 번호 대신 인계 기록 번호를 `source_handoff_id`로 넣는다. 원작업의 담당과 기록은 그대로 남는다.
4. AI가 `propose_change`로 결정 제안을 올리면 **결정 · 제안**에서 소유자 또는 승인자가 내용을 확인하고 확정 이유를 남긴다. 담당자를 지정하려면 사람이 **결정 제안 추가** 또는 기존 결정의 **교체 제안**에서 **결정 담당자**를 선택해 제출하고 승인한다. AI 제안 승인 양식은 확정 이유만 받는다.
5. **결정 다운로드 (Markdown)** 또는 **결정 다운로드 (JSON)**로 프로젝트의 승인·교체 결정을 저장한다. 화면 검색 조건과 관계없이 해당 프로젝트의 승인·교체 결정 전체가 내려온다. Markdown의 제목과 레이블은 요청 언어에 따라 표시되며 사용자가 작성한 내용은 그대로 내려온다.

## 5. 백업·복원과 장애·탈퇴 대응

macOS 또는 Linux의 서버 저장소에서 실행한다. 서버가 DB를 연 상태에서도 SQLite 백업을 만들 수 있다. 대상은 기존 파일과 SQLite 보조 파일이 없는 새 경로여야 한다. 생성·복원 파일은 `0600`이며, 검사는 팀 스키마와 SQLite 무결성·참조 관계를 확인한다.

```bash
umask 077
backup_dir="$HOME/.local/share/linker-backups"
mkdir -p "$backup_dir"
backup_stamp=$(date +%Y%m%d-%H%M%S)
snapshot="$backup_dir/team-$backup_stamp.db"
restored="$backup_dir/team-restore-$backup_stamp.db"
npm run team:backup -- create "$TEAM_DB" "$snapshot"
npm run team:backup -- verify "$snapshot"
npm run team:backup -- restore "$snapshot" "$restored"
```

복원은 원본이나 백업을 덮어쓰지 않는다. 복원본에서 기존 AI 연결을 폐기하므로 필요한 연결만 새로 발급한다. 먼저 공유 HTTPS 환경 변수가 없는 별도 셸에서 `TEAM_DB=/absolute/path/team-restore.db PORT=4179 npm run web`으로 복원본을 열어 결정·작업·인계를 확인한다. 예시 DB 경로는 실제 복원 파일 경로로 바꾼다. 운영 전환 시 기존 서버를 멈추고 1절의 공유 HTTPS 명령에서 `TEAM_DB`를 복원본으로 바꿔 재기동한다.

- **접속 장애**가 나면 서버의 실행 상태, 바인드 IP·포트, 접속 URL과 인증서 호스트명·체인 신뢰를 확인한다. MCP만 실패하면 프로젝트 번호, 소속, 연결 만료·폐기 상태, 토큰 파일의 소유자·권한을 확인한다.
- **팀원이 이탈**하면 소유자가 **팀 · 채널 · 소속 관리**에서 해당 계정의 **팀 소속**을 **해제**로 저장한다. 계정의 모든 프로젝트 AI 연결이 일괄 폐기된다. 프로젝트 하나만 떠나는 경우 그 채널 소속을 철회하면 해당 프로젝트의 연결이 일괄 폐기된다. 마지막 소유자가 떠날 때는 먼저 남는 팀원에게 소유자 역할을 부여한다.
- **토큰 유출이 의심**되면 해당 연결을 즉시 폐기한다. 노출된 연결을 특정할 수 없으면 소유자가 해당 계정의 프로젝트 또는 팀 소속을 철회해 관련 연결을 일괄 폐기한다. 재가입으로 기존 연결이 되살아나지 않으므로 소속을 다시 부여한 뒤 필요한 연결만 새로 발급한다.
