# 데스크톱 앱 릴리스

데스크톱 앱(`apps/desktop`)의 설치 파일을 만들고 내는 법. 사용자용 설치 안내는 [INSTALL.md](INSTALL.md).
설계와 이유: [ARCHITECTURE.md 7장 "포장과 배포"](ARCHITECTURE.md#7-포장과-배포), [9장 "릴리스"](ARCHITECTURE.md#릴리스).

## 정해진 것 (소유자 결정, 2026-12-07)

| 항목 | 값 |
|---|---|
| 앱 식별자 | `delivery.jr.iris-box` — **바꾸지 않습니다** (설정 폴더, 키체인 항목, Windows 설치 GUID 가 여기서 나옴) |
| 사용자가 보는 이름 | `Iris-Box` (창 제목, 설치 파일, 시작 메뉴·응용 프로그램·런처, Dock·작업 표시줄, 릴리스 파일 이름) |
| 게시자 (회사 이름이 필요한 칸) | 딜리버리 막내 |
| 서명 | **하지 않음.** macOS 는 임시(ad-hoc) 서명만, 하드닝 런타임 끔. Windows NSIS 와 Linux 는 서명 없음 |
| 대상 | macOS arm64 · x64 (dmg), Windows x64 (NSIS, 사용자 단위 설치), Linux x64 (deb 권장 + AppImage) |
| 갱신 | 자동 갱신 없음. 앱이 GitHub Releases 를 조회해 "새 버전 있음" + 릴리스 페이지 주소만 보여 줌 (`apps/desktop/src/main/update/`) |
| 태그 | `app-v<판>` (예: `app-v0.1.0`, 시험판 `app-v0.2.0-rc.1`). 같은 저장소의 Iris-EX 는 `ex-v…` 를 씁니다 |

## 무엇이 앱에 들어가나

`electron-builder.yml` 이 정합니다.

- `app.asar`: `build/bundle.config.ts` 로 의존성(NestJS, `@iris-box/*`)까지 묶은 main·backend-host 파일 하나씩, 화면(`out/renderer`), preload. **node_modules 는 넣지 않습니다.**
- `resources/iris-box/compose.yaml`, `resources/iris-box/image/{Dockerfile,NOTICE,*.sh,*.rc}` — 드라이버가 쓰는 파일. backend-host 는 `resources/iris-box/compose.yaml` 이 있으면 이 폴더를 씁니다.
- `resources/tray/` — 트레이 그림, `resources/LICENSE.txt`, Electron 이 넣는 `LICENSE.electron.txt` · `LICENSES.chromium.html`.
- **넣지 않는 것**: QEMU, 게스트 이미지, redroid 이미지, scrcpy, Iris-EX APK(앱이 처음 실행 때 주소·크기·SHA-256 을 고정해 받음), 카카오톡 APK(받지도 않음).
- Electron fuse: `RunAsNode` 켬, `EnableNodeOptionsEnvironmentVariable` 끔, `EnableNodeCliInspectArguments` 끔,
  `EnableEmbeddedAsarIntegrityValidation` 켬, `OnlyLoadAppFromAsar` 켬. `build/check-fuses.mjs` 가 포장 뒤 읽어 확인합니다.

## 아이콘

원본은 `apps/desktop/build/icon.svg` 하나입니다 (32 칸 격자의 네모만, 색은 `packages/ui/src/tokens.css` 의 ink · paper · accent).
고친 뒤 `node apps/desktop/build/icons.mjs` 로 모든 크기·형식을 다시 그리고 함께 커밋합니다. 같은 원본이면 같은 바이트가 나오며,
CI(`Release` 워크플로의 Linux 작업)가 `--check` 로 원본과 그림이 맞는지 봅니다. 검토용 미리보기: `apps/desktop/build/preview/icon-preview.png`.

## 내 컴퓨터에서 만들기

```bash
npm ci
npm run build                                   # 화면·main·백엔드
node apps/desktop/build/package.mjs --linux --x64   # 또는 --mac --arm64, --win --x64
# 결과: apps/desktop/out/release/
node apps/desktop/build/check-fuses.mjs apps/desktop/out/release/linux-unpacked/iris-box
xvfb-run -a node apps/desktop/build/packaged-smoke.mjs apps/desktop/out/release/linux-unpacked/iris-box
```

- 판 번호는 `IRIS_BOX_VERSION=0.1.0` 으로 줍니다 (없으면 `apps/desktop/package.json` 의 판).
- macOS 설치 파일은 macOS 에서, Windows 설치 파일은 Windows 에서 만듭니다 (CI 와 같음).
- `packaged-smoke.mjs` 는 포장한 앱을 띄워 화면이 `app://` 로 읽히고 "백엔드 연결됨"(app.ping 왕복)이 되는지 봅니다.
  fuse 로 `--inspect` 를 끊었기 때문에 Playwright 의 Electron 띄우기 대신 `--remote-debugging-port`(127.0.0.1)로 화면에만 붙습니다.

## CI

`.github/workflows/release.yml` 하나가 두 가지를 합니다.

| 언제 | 하는 일 |
|---|---|
| 포장에 닿는 PR (`electron-builder.yml`, `apps/desktop/build/**`, `apps/desktop/package.json`, `package-lock.json`, 이 워크플로) | `package (linux-x64 / mac-arm64 / mac-x64 / win-x64)`: 빌드 → 포장 → fuse·임시 서명 확인 → 포장한 앱 띄우기(Linux 는 deb 를 실제로 설치해서, AppImage 는 풀어서) → 설치 파일을 작업 산출물로 7일. **릴리스는 만들지 않습니다** |
| `app-v*` 태그 | 위와 같은 빌드 → `release` 작업: `SHA256SUMS` → 빌드 출처 증명(`actions/attest-build-provenance`) → **초안** 릴리스 |

- 쓰기 권한(`contents: write`, `id-token: write`, `attestations: write`)은 `release` 작업에만 있고 그 작업은 태그에서만 돕니다.
- 서명 비밀값은 어디서도 읽지 않습니다. 서명을 붙일 때 `release` 환경(태그에서만 쓰게 제한)을 만들어 그 안에 둡니다 — 아래.
- 필수 검사가 아닙니다.

## 릴리스 순서

1. `apps/desktop/package.json` 의 `version` 을 올리는 PR 을 병합합니다 (태그와 같은 판).
2. main 의 그 커밋에 태그를 겁니다: `git tag app-v0.1.0 && git push origin app-v0.1.0`. main 에 없는 커밋의 태그면 `release` 작업이 멈춥니다.
3. `Release` 워크플로가 끝나면 **초안** 릴리스가 생깁니다. 파일: dmg 2개, setup.exe, deb, AppImage, `SHA256SUMS`.
   설명에는 운영체제별 경고 넘기는 법이 이미 들어 있습니다(`apps/desktop/build/release-notes.md`). "바뀐 것"은 [CHANGELOG.md](../CHANGELOG.md) 의 그 판 절에서 옮깁니다.
   태그를 걸기 전에 CHANGELOG 에 그 판의 절을 더하는 PR 을 병합해 둡니다.
4. 받아서 확인: `sha256sum -c SHA256SUMS`, `gh attestation verify <파일> -R delivery-junior/Iris-Box`.
5. 소유자가 GitHub 화면에서 **공개**를 누릅니다. 시험판(`-rc.N`)은 "pre-release"로 표시됩니다.
   공개하기 전에는 앱의 "새 버전 있음" 확인에 보이지 않습니다(초안은 건너뜀). 시험판은 시험판을 쓰는 사람에게만 알립니다.

## 나중에 서명을 붙일 때

자세한 비용·절차는 소유자 메모에 있습니다. 바꿀 곳만 적습니다.

- **macOS (Developer ID + 공증)**: `release` 환경에 `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`.
  `electron-builder.yml` 의 `mac.identity` 를 지우고(인증서에서 찾게), `hardenedRuntime: true`, `notarize: true`.
  패키지 작업의 `CSC_IDENTITY_AUTO_DISCOVERY: 'false'` 를 서명할 때는 빼고, 그 작업에 `environment: release` 를 답니다(태그에서만).
  macOS 자동 갱신을 켜려면 `mac.target` 에 `zip` 을 더해야 합니다(Squirrel.Mac).
- **Windows**: Azure Artifact Signing(OIDC) 또는 OV 클라우드 인증서. 설치 파일·제거 프로그램·내부 실행 파일 모두 서명, 시각 도장.
- 서명이 생겨도 **자동 갱신은 따로 결정**합니다. 켜려면 `electron-updater` 를 더하고 `publish` 를 GitHub 으로 되돌립니다.

## 알아 둘 것

- macOS 임시 서명 판은 판마다 서명이 달라 "그래도 열기"와 키체인 접근 확인이 다시 뜰 수 있습니다 (실기 확인 전).
- Linux AppImage 는 Ubuntu 24.04 이상에서 AppArmor 때문에 샌드박스가 뜨지 않을 수 있습니다. deb 는 AppArmor 프로필을 함께 설치합니다.
- macOS x64 판은 시험할 기계가 없으면 "확인하지 않은 판"으로 냅니다.
