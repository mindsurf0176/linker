# 브리지 배포

데스크톱 버전과 GitHub의 최신 데스크톱 릴리스는 그대로 둔다. 일반 `npm run bridge:pack`은 계속 비공개 개발용 패키지를 만든다. 다음 절차는 저장소 루트에서 실행한다.

## 로컬 준비

1. 정식판은 [파일럿 완료 조건](v0.5-handoff-bridge.md#7-검증-및-전환-로드맵)을 먼저 검토한다. 이 검토는 릴리스 담당자가 직접 한다.
2. `CHANGELOG.md`의 `Unreleased`에 변경 사항을 적고 다음 명령을 실행한다. 예시 버전은 실제 배포할 버전으로 바꾼다.

```sh
npm ci --ignore-scripts
npm run bridge:prepare -- 0.5.0-beta.2
git diff
npm test
npm run bridge:pack:release
```

준비 명령은 브리지 메타데이터, 한영 README와 변경 이력을 수정한다. 개발판 안내를 제거하고 버전과 날짜를 넣는다. 새 버전은 이전보다 높아야 하며 `X.Y.Z-beta.N`, `X.Y.Z-rc.N`, `X.Y.Z` 중 하나여야 한다. 배포용 패키징은 미반영 변경 이력이나 개발판 표시가 남으면 중단한다. `dist/release/`에 공개 가능한 압축 파일 한 개와 `SHA256SUMS.txt`, `release-notes.md`를 생성한다. 이 명령들은 게시하거나 태그를 만들지 않는다.

## GitHub Actions

- 최초 설정 시 GitHub의 `bridge-release` 환경에 승인 검토자와 `main` 제한을 설정한다. npm의 [신뢰할 수 있는 게시자](https://docs.npmjs.com/trusted-publishers/)에 GitHub Actions, `mindsurf0176/linker`, `bridge-release.yml`, 환경 `bridge-release`를 등록하고 직접 게시를 허용한다. 워크플로는 OIDC를 사용한다. 장기 npm 토큰을 저장하지 않는다.
- 준비한 변경을 검토하고 병합한 뒤 일반 CI의 Node 24·26 및 Windows 결과를 확인한다. **Actions → Bridge release → Run workflow**에서 `main`과 준비한 버전(v 제외)을 선택한다. 기본값은 검증만 수행한다. 내려받은 `bridge` 산출물에서 내용과 체크섬을 확인한다.
- 실제 공개할 때만 `publish`를 선택하고 환경 승인을 진행한다. 배포 작업은 같은 실행에서 테스트한 압축 파일을 npm에 게시하고, 공개본과 바이트가 일치한 뒤 GitHub에 같은 파일과 체크섬을 올린다. 베타와 RC는 각각 `beta`, `rc` 태그와 GitHub 사전 릴리스로 게시한다. 정식판은 npm의 `latest`로 게시한다. GitHub에서는 항상 `--latest=false`를 사용한다.
- 실패 시 먼저 npm 버전과 GitHub 태그 존재 여부를 확인한다. npm에만 이미 게시된 경우 같은 커밋에서 재실행하면 npm 게시를 건너뛰고 압축 파일과 배포 태그를 대조한다. 기존 Git 태그가 있거나 내용이 다르면 중단한다. 기존 버전을 덮어쓰거나 태그를 삭제하지 말고 공개본과 로그를 확인한다. GitHub 업로드 후 검증만 실패했다면 해당 릴리스 파일을 직접 내려받아 원본과 비교한다.
