# 링커 팀 서버 셀프호스팅 안내

이 문서는 누구나 Docker, 클라우드(Fly.io / Render), 또는 Tailscale Serve로 링커 팀 서버를 띄우고 브라우저에서 최초 소유자 생성·초대 링크·원격 HTTP MCP 연결까지 마치는 절차를 정리합니다.

## 0. 30초 빠른 시작 (`linker init` → `linker up`)

```sh
npm run team:init
npm run team:up
```

- `npm run team:init`은 Tailscale MagicDNS 주소를 자동 감지하고 `LINKER_BOOTSTRAP_TOKEN`이 담긴 `0600` 권한 `.env`를 생성합니다(Tailscale이 없으면 모드와 HTTPS 주소를 입력받거나 `--mode caddy|proxy --origin https://... --yes`로 바로 생성합니다).
- `npm run team:up`은 `.env`를 불러와 `TEAM_DB` 상위 폴더를 자동 생성한 뒤 서버를 실행합니다.
- 서버 로그의 `bootstrap_url: https://<주소>/#bootstrap=<토큰>`을 브라우저로 열면 토큰 입력 없이 최초 소유자 계정을 바로 만들 수 있습니다.
- 이후 팀원에게는 **AI 연결** 탭 발급 카드에 표시되는 **저장소 클론 없이 바로 연결** 명령·JSON 스니펫(5종 클라이언트 지원)을 그대로 복사해 안내하면 됩니다.

## 1. Docker Compose + Caddy (자동 HTTPS, 도메인 있음)

1. `.env.example`을 `.env`로 복사하고 값을 채웁니다.
   ```sh
   cp .env.example .env
   ```
   - `LINKER_SHARED_ORIGIN=https://linker.example.com` (끝 슬래시 제외)
   - `LINKER_DOMAIN=linker.example.com`
   - 필요하면 `LINKER_BOOTSTRAP_TOKEN`을 16~256자의 긴 임의 문자열로 지정합니다. 비워 두면 첫 기동 시 64자 16진수 토큰이 서버 로그(`stderr`)에 한 번 출력됩니다.
2. 서버를 띄웁니다.
   ```sh
   docker compose --profile caddy up -d --build
   ```
3. 로그에서 `bootstrap_token:` 값을 확인합니다(`LINKER_BOOTSTRAP_TOKEN`을 비운 경우).
   ```sh
   docker compose logs linker
   ```
4. 브라우저에서 `https://linker.example.com`을 열면 **최초 소유자 설정** 화면이 표시됩니다. 부트스트랩 토큰, 계정 이름, 12자 이상 비밀번호를 입력하면 소유자 계정이 만들어지고 부트스트랩 엔드포인트는 영구 비활성화됩니다.

## 2. 도메인 없이 무료 HTTPS (Tailscale Serve)

1. `.env`에 Tailscale MagicDNS 주소를 넣습니다.
   ```sh
   LINKER_SHARED_ORIGIN=https://<machine>.<tailnet>.ts.net
   ```
2. 기본 프로필로 컨테이너를 띄웁니다(`127.0.0.1:4177`에만 바인딩됩니다).
   ```sh
   docker compose up -d --build
   ```
3. 같은 머신에서 Tailscale Serve로 HTTPS를 연결합니다.
   ```sh
   tailscale serve --bg http://127.0.0.1:4177
   ```
4. `docker compose logs linker`에서 `bootstrap_token:`을 확인한 뒤 브라우저로 `https://<machine>.<tailnet>.ts.net`에 접속해 소유자 계정을 생성합니다.

## 3. 클라우드 배포 (Fly.io / Render / Railway)

앞단 프록시가 TLS를 종단하는 환경에서는 다음 환경변수를 설정합니다.

- `LINKER_TRUST_PROXY=1`
- `LINKER_BIND=0.0.0.0`
- `PORT=4177`
- `TEAM_DB=/data/team.db` (영속 볼륨 마운트 필수)
- `LINKER_SHARED_ORIGIN=https://<배포-도메인>`
- 선택: `LINKER_BOOTSTRAP_TOKEN=<긴-임의-비밀>`

> `LINKER_TRUST_PROXY=1` 모드에서는 `LINKER_TLS_KEY`와 `LINKER_TLS_CERT`를 함께 지정할 수 없습니다. 헬스체크 경로는 `GET /healthz`이며 DB 연결이 정상이면 `200 {"ok":true}`를 반환합니다. `Host`와 `Origin`은 `LINKER_SHARED_ORIGIN`과 정확히 일치해야 합니다(`X-Forwarded-Host`는 신뢰하지 않습니다).

- **Fly.io**: `fly.toml.example`을 `fly.toml`로 복사해 앱 이름과 `LINKER_SHARED_ORIGIN`을 수정하고 볼륨 `linker_data`를 생성한 뒤 `fly deploy`를 실행합니다.
- **Render**: 저장소 루트의 `render.yaml` 블루프린트를 연결하고 `LINKER_SHARED_ORIGIN`을 입력합니다. `LINKER_BOOTSTRAP_TOKEN`은 자동 생성됩니다.

## 4. 팀원 초대와 원격 HTTP MCP 연결

1. 소유자는 **팀 · 소속 관리**에서 프로젝트별 1회용 초대 링크(`/#invite=<token>`, 24시간 유효)를 발급합니다.
2. 팀원은 브라우저로 초대 링크를 열어 계정을 생성합니다(데스크톱 앱이나 로컬 Node 설치 불필요).
3. 프로젝트의 **AI 연결** 탭에서 연결 토큰을 발급하면 기본으로 **원격 HTTP (`--transport http`)** 연결 명령이 표시됩니다.
   - Codex:
     ```sh
     export LINKER_TOKEN_<NAME>="<토큰>" && codex mcp add <name> --url https://<도메인>/mcp/projects/<id> --bearer-token-env-var LINKER_TOKEN_<NAME>
     ```
   - Claude Code:
     ```sh
     claude mcp add --transport http --scope local <name> https://<도메인>/mcp/projects/<id> --header "Authorization: Bearer <토큰>"
     ```
   - Gemini CLI:
     ```sh
     gemini mcp add --scope user --transport http -H "Authorization: Bearer <토큰>" <name> https://<도메인>/mcp/projects/<id>
     ```
   - Cursor (`~/.cursor/mcp.json`): `url`과 `headers.Authorization`을 지정합니다.
   - OpenCode (`~/.config/opencode/opencode.json`): `type: "remote"`, `url`, `headers.Authorization`, `oauth: false`를 지정합니다.
   - 또는 `npm run team:connect -- --url https://<도메인> --project <id> --client all --transport http`로 설치된 5종 클라이언트를 한 번에 등록할 수 있습니다.
4. 로컬 Git 변경 경로 자동 감지가 필요한 팀원만 **로컬 stdio** 모드를 선택해 사용합니다.

## 5. 세션·백업 보안

- 로그인 세션은 토큰 원문이 아니라 `SHA-256` 해시로 SQLite(`team_sessions`)에 저장되어 컨테이너 재배포 후에도 유지됩니다.
- 로그아웃하거나 계정을 팀에서 해제하면 해당 세션은 즉시 삭제됩니다.
- 백업/복원은 `npm run team:backup -- create|verify|restore`를 사용합니다.
