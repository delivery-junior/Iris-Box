# 로드맵 (2027-12 까지)

> **시제품 단계.** 아래는 계획이고, 끝난 항목은 "한 것"에만 적습니다. 무엇을 실제로 돌려 확인했는지는
> [VERIFICATION.md](VERIFICATION.md) 에 있습니다.

메인테이너 한 명이 여유 시간에 운영하는 프로젝트라 날짜는 약속하지 않습니다. 순서는 우선순위입니다.
설계의 근거와 열려 있는 질문은 [DESIGN.md](DESIGN.md) 에 있습니다.

## 한 것

- 호스트 조건 조사 ([HOSTS.md](HOSTS.md)), v0 설계 ([DESIGN.md](DESIGN.md)).
- 이미지 정의(`image/`, `compose.yaml`) 작성. redroid 이미지를 digest 로 고정.
- direct 드라이버 CLI 시제품과 단위 테스트(줄·분기·함수 커버리지 100%, CI 가 강제).
- **direct 드라이버 실기 확인 (카카오톡 없이 할 수 있는 데까지)** — 2026-12-07, Ubuntu 26.04 · 커널 7.0 · x86_64 에서
  빌드, 부팅, init 서비스, APK 설치, 백업·복원을 실제로 돌리고 찾은 문제 7가지를 고침.
  [DESIGN.md 의 가정](DESIGN.md#아직-확인하지-못한-것) 1·2·4 확인, 3·6 일부, 5 는 남음.
- 저장소 기본 틀: CI, CodeQL, Scorecard, Dependabot, 보안 제보 절차, 운영 문서.
- MCP 서버 `iris-box mcp` ([MCP.md](MCP.md)) — stdio, 읽기 도구 8개와 허용 목록 기반 `send_message`. 단위 테스트와 Claude Code 실제 연결(가짜 Iris-EX 상대)로 확인, 실제 Iris-EX·카카오톡으로는 미확인.
- 데스크톱 앱과 Studio 의 설계 문서([ARCHITECTURE.md](ARCHITECTURE.md), [STUDIO.md](STUDIO.md),
  [WORK-BREAKDOWN.md](WORK-BREAKDOWN.md))와 Studio 기능 모델의 JSON Schema — 문서와 스키마뿐이고 구현은 없음.
- 패키지 뼈대(`packages/*`, `apps/*`): 인터페이스 파일, 화면 ↔ 백엔드 호출 계약, 의존 방향 lint, 패키지용 커버리지 문(100%) —
  자리와 약속만 있고 구현은 비어 있음.
- 데스크톱 앱의 최소 실행 틀: Electron 창 + NestJS 백엔드(utilityProcess) + 둘을 잇는 MessagePort 전송, `app.ping` 왕복 —
  단위 테스트와 CI 의 e2e 로 확인. 기능은 없음.

## 할 것

1. **direct 드라이버 실기 확인의 나머지** — 카카오톡 계정으로 설치·보조 기기 로그인·수신·전송을 확인하고
   ([VERIFICATION.md](VERIFICATION.md) 의 6~8, [DESIGN.md 의 가정](DESIGN.md#아직-확인하지-못한-것) 3·5·6),
   ARM64 Linux 에서 같은 확인을 합니다. 여러 파일로 된 분할 APK 설치도 이때 확인합니다.
2. **vm 드라이버 시제품** — binder 를 켠 작은 Linux VM 을 QEMU 로 띄우는 가장 단순한 형태를 한 운영체제에서 먼저
   만들고(가정 7·8·10), 부팅 시간·메모리·내려받는 크기를 잽니다. 그 숫자로 "가볍다"의 기준을 정합니다.
3. **드라이버 자동 선택** — `doctor` 가 direct 를 쓸 수 있는지 판정하고, 아니면 vm 으로 넘어갑니다. 여기까지 되면
   세 운영체제에서 `iris-box up` 하나로 안드로이드가 뜨는 것이 목표입니다.
4. **scrcpy 연결** — adb 를 `127.0.0.1` 에만, 필요할 때만 여는 방법은 정했고(`RuntimeDriver.openAdb`, DESIGN.md 2) 두 드라이버에서 확인했습니다.
   남은 것은 `iris-box screen`(가칭)으로 화면을 여는 명령입니다(가정 9).
   이 단계가 되어야 로그인까지 한 흐름으로 이어집니다.
5. **MCP 서버 보강** — 실제 Iris-EX·카카오톡으로 도구와 전송 확인(`/ws` 메아리)을 확인하고, Claude Desktop 에서 확인.
   그다음 Streamable HTTP 전송(원격 클라이언트용 — 인증 설계가 먼저), 자체 서명 인증서 지문 고정, 컨테이너·VM 상태 도구(`doctor`·`status` 결과).
6. **봇 연결** — `iris-box bot` 이 만든 프로젝트에 주소와 토큰을 자동으로 넣기.
7. **백업 보강** — 백업 암호화, direct 백업에도 메타데이터(이미지 digest·속성·아키텍처)와 복원 시 불일치 검사 (vm 백업에는 있음).
8. **배포** — npm 배포(`npx iris-box …`), 릴리스 서명·출처 증명. 이미지·VM 이미지를 배포할 수 있는지는
   재배포 조건([DESIGN.md](DESIGN.md#이미지를-배포하지-않는-이유))을 확인한 뒤에 정합니다.
9. **데스크톱 앱** — 위 1~8 을 CLI 로 확인해 가면서, 같은 기능을 앱 하나로 묶습니다(Electron, TypeScript, 화면은
   Vite + React, 백엔드는 NestJS). 순서: 저장소를 패키지로 나누기(뼈대) → `lib/` 를 TypeScript 패키지로 옮기기 →
   창과 백엔드 틀 → 처음 실행 흐름(점검, 내려받기, 켜기, 카카오톡 설치, 로그인 안내) → 설치 파일.
   구조와 이유는 [ARCHITECTURE.md](ARCHITECTURE.md), 작업 단위는 [WORK-BREAKDOWN.md](WORK-BREAKDOWN.md) 에 있습니다.
10. **Iris-Box Studio** — 앱 안에서 클릭으로 봇 기능 만들기: 키워드·명령 답장, 방별 켜짐과 역할, 입장·퇴장 문구, 정해진 시각 공지,
    횟수 제한, 카카오링크 카드(글 폴백 필수), HTTP 요청, 코드 함수 호출. 보내지 않고 시험하는 샌드박스. 손으로 고친 코드는
    덮어쓰지도 해석하지도 않습니다. 명세는 [STUDIO.md](STUDIO.md).
11. **aarch64 게스트 이미지의 RTC** — `iris-box-guest-1` aarch64 에는 RTC(PL031) 드라이버가 없어 게스트 시계가 1970년에서 시작하고
    `hwclock` 이 실패합니다. 호스트가 켤 때 `date` 로 맞추므로 rc.3 을 막지는 않지만, 다음 게스트 이미지에서 `rtc-pl031` 을 넣거나 불러오게
    합니다(`vm/guest/provision.sh`). 원인 기록: [VERIFICATION.md](VERIFICATION.md#apple-silicon-mac-첫-실기--rc2-2026-12-07).

계속 지키는 것: 줄·분기·함수 커버리지 100%(CI 가 강제, 무시 주석·제외 없이), CLI 의 런타임 의존성 없음 또는 최소
(앱의 의존성은 [ARCHITECTURE.md 의 표](ARCHITECTURE.md#10-의존성-목록과-이유)에 이유와 함께), 확인하지 않은 것을 문서에 "된다"고 적지 않기.

## 하지 않을 것

- 카카오톡 APK 를 넣거나 대신 내려받는 것.
- 로그인(인증번호 입력)을 자동화하는 것.
- 기기 속성을 upstream 관행(SM-T970, Samsung, tablet) 이상으로 위장하는 것.
- adb 포트나 Iris-EX 포트를 기본으로 `127.0.0.1` 밖에 여는 것.
- MCP 로 허용 목록 없이 메시지를 보내게 하는 것.
- Iris-EX·node-iris 의 기능을 이 저장소에 다시 구현하는 것.
- 손으로 쓴 봇 코드를 GUI 로 되돌려 읽거나 자동으로 고치는 것.
- 앱이 네트워크 포트를 여는 것, 사용 기록을 바깥으로 보내는 것.

---

**English summary** (through 2027-12, no fixed dates; **KakaoTalk login and messaging are not verified yet**): done so far —
host research, the v0 design, an image definition, a unit-tested CLI prototype of the *direct* driver, and a real run
of that driver on one Linux x86_64 host without KakaoTalk (boot, init service, APK install, backup/restore). Next, in
order: finish verifying the direct driver with a KakaoTalk account and on ARM64; prototype the *vm* driver (a small Linux VM with binder
booted by the CLI through QEMU with KVM/WHPX/HVF); pick the driver automatically so that one command works on Windows,
macOS and Linux; connect scrcpy for the login screen; harden the MCP server (`iris-box mcp`, already implemented over stdio: read-only tools plus an allow-listed
`send_message`; still to verify against a live Iris-EX, then Streamable HTTP); wire up bot projects; harden backups; publish to npm; then wrap the same core in an Electron desktop app that
includes Iris-Box Studio, a click-to-build editor for node-iris bots (design in ARCHITECTURE.md / STUDIO.md, no code yet).
**Not planned**: bundling or
downloading the KakaoTalk APK, automating login, spoofing device properties beyond upstream practice, opening adb or
Iris-EX ports beyond 127.0.0.1 by default, sending messages through MCP without an allow-list.
