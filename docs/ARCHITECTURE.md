# 아키텍처 — 데스크톱 앱과 Studio

> **시제품 — 앱으로는 아직 실기 확인 전입니다.** 이 문서는 데스크톱 앱과 Studio 의 구조입니다. 대부분은 이제 코드로 있고, 무엇이 있는지는
> [맨 아래 표](#지금-있는-것)에 적습니다. 실제 컴퓨터에서 확인한 것은 [VERIFICATION.md](VERIFICATION.md) 에만 적습니다.
> 크기·시간 숫자는 따로 표시하지 않은 한 **추정**입니다.

> **English summary** — Iris-Box grows from a dependency-free CLI into a TypeScript monorepo (npm workspaces) that ships two
> things from the same core: the existing `iris-box` CLI for headless servers, and an Electron desktop app (Vite + React
> renderer, NestJS backend in a `utilityProcess`) that includes **Iris-Box Studio**, a click-to-build editor for node-iris
> bots. Pure packages (`core`, `studio-core`, `contract`) know nothing about Electron, NestJS or React; `backend` wraps them
> as NestJS modules; the renderer talks to the backend over an Electron `MessagePort` using a typed contract (TypeBox schemas,
> validated on the backend), so the desktop app opens **no network port**. The user's bot always runs as a separate child
> process. The Iris-EX token and the KakaoTalk session never reach the renderer or MCP; `/aot` is not callable through our
> client at all. Large or licence-sensitive pieces (QEMU, guest image, redroid image, scrcpy) are downloaded on first run with
> pinned SHA-256, never bundled; the KakaoTalk APK is never bundled or downloaded. Tests: vitest with V8 coverage at 100%
> lines/branches/functions over every file in `packages/*/src` and `apps/*/src` (unloaded files count as 0%, no ignore
> comments, no excludes). The old `lib/` CLI has been moved into `packages/cli` + `packages/core` and deleted (WP-02). Most of this
> design is now implemented (see the "지금 있는 것" table at the end), but **the desktop app has not yet been run against a real Docker,
> VM, Iris-EX or KakaoTalk**. Work packages are in [WORK-BREAKDOWN.md](WORK-BREAKDOWN.md), the
> Studio specification in [STUDIO.md](STUDIO.md).

## 목차

1. [정해진 것과 이 문서가 정하는 것](#1-정해진-것과-이-문서가-정하는-것)
2. [저장소 구조](#2-저장소-구조)
3. [옮기는 순서 (lib → packages)](#3-옮기는-순서-lib--packages)
4. [프로세스 구성](#4-프로세스-구성)
5. [화면 ↔ 백엔드 전송](#5-화면--백엔드-전송)
6. [보안 모델](#6-보안-모델)
7. [포장과 배포](#7-포장과-배포)
8. [테스트와 커버리지 100%](#8-테스트와-커버리지-100)
9. [CI/CD](#9-cicd)
10. [의존성 목록과 이유](#10-의존성-목록과-이유)
11. [지금 있는 것](#지금-있는-것)

---

## 1. 정해진 것과 이 문서가 정하는 것

소유자가 정한 것 (바꾸지 않음):

- Iris-Box 는 **Electron 올인원 데스크톱 앱**이 된다. TypeScript, 화면은 Vite + React(가볍게), 백엔드는 NestJS 를 앱 안에 합친다.
- 디자인은 kochat-web 의 "배차 전표" 규칙을 그대로 따른다.
- 앱 안에 **Iris-Box Studio** 가 있다: 실제 Iris(-EX) 에 node-iris 로 붙어 클릭으로 봇 기능을 만든다. 편집기로 열어 손으로
  개발할 수 있고, 손으로 고친 코드는 "GUI 로 읽을 수 없습니다" 로 표시하며 덮어쓰지도 해석하지도 않는다.
- 실행 드라이버는 direct / vm 두 개, 기기는 태블릿(SM-T970 · Samsung · 1200×1920@240), 화면은 scrcpy, MCP 서버는 기본 읽기 전용.
- 커버리지 100%(숨기는 설정 없이), CodeQL, Scorecard, AI 검토 승인, 액션 SHA 고정, 정직한 상태 표기.
- **지금의 CLI 는 headless 서버용으로 계속 동작한다.**

이 문서가 정하는 것과 이유 (요약):

| 결정 | 고른 것 | 이유 |
|---|---|---|
| 패키지 관리 | **npm workspaces** | 지금 저장소가 npm 이고 도구를 하나 더 요구하지 않는다. Dependabot·`npm ci`·provenance 가 그대로 동작한다. pnpm 의 장점(디스크 절약, 엄격한 격리)은 이 규모에서 크지 않고, 격리는 ESLint 규칙과 프로젝트 참조로 따로 강제한다 |
| 모듈 형식 | ESM, `.ts` 확장자 import, 지울 수 있는 문법만(`erasableSyntaxOnly`) | 빌드 없이 Node 가 원본을 바로 실행할 수 있다(22.18+). CLI 를 옮길 때 "빌드해야 도는 저장소"가 되지 않는다. 데코레이터가 필요한 `backend` 만 예외 |
| 백엔드 위치 | Electron **`utilityProcess`** 하나 | main 이 멈추지 않는다. 백엔드가 죽어도 창은 남아 다시 띄울 수 있다. Node 권한은 여기에만 둔다 |
| 화면 ↔ 백엔드 | **MessagePort + 형이 있는 계약**(TypeBox). HTTP 포트를 열지 않는다 | [5장](#5-화면--백엔드-전송) |
| NestJS 쓰는 범위 | `@nestjs/common` · `core` · `microservices` 만. HTTP 플랫폼(express)은 싣지 않는다 | 열 포트가 없으므로 HTTP 서버가 필요 없다. 모듈·주입·수명 주기·패턴 처리기는 그대로 쓴다 |
| CLI | **core 를 직접 부른다** (NestJS·Electron 을 싣지 않음) | headless 서버에 설치되는 양을 지금처럼 작게 유지한다. 시작이 빠르다 |
| MCP | CLI 와 같은 프로세스에서 **core 를 직접** 부르는 stdio 서버 | 옛 `lib/mcp/` 설계 그대로(지금 `packages/core/src/mcp`). 백엔드를 거치지 않으므로 권한 검사가 한 곳(core 의 경로 정책·전송 정책)에만 있다 |
| 스키마 도구 | **TypeBox** 하나 | JSON Schema 를 그대로 만들고 형도 같이 나온다. `eval` 없이 검사할 수 있어 화면(CSP)에서도 돈다. 의존성이 없다. 기능 모델과 호출 계약에 같은 도구를 쓴다 |
| 테스트 | **vitest**(V8 커버리지). 옛 CLI 의 `node:test` 는 옮기면서 없앴다 | [8장](#8-테스트와-커버리지-100) |
| 포장 | **electron-builder** | NSIS·dmg·AppImage·deb 를 한 도구로, 갱신 파일(`latest*.yml`, sha512)과 서명 검사가 함께 있다 |
| 큰 파일 | 처음 실행할 때 **내려받는다** (QEMU, 게스트 이미지, scrcpy), redroid 이미지는 **pull**, 카카오톡 APK 는 넣지도 받지도 않는다 | 크기와 라이선스. [7장](#7-포장과-배포) |

---

## 2. 저장소 구조

```
iris-box/
├─ bin/iris-box.mjs        CLI 진입점 (packages/cli 를 빌드 없이 부른다). 옛 lib/ test/ 는 3장의 순서로 옮기고 지웠다
├─ image/ compose.yaml      안드로이드 이미지 정의 (그대로)
├─ packages/
│  ├─ core/                 @iris-box/core          드라이버 · Iris-EX 클라이언트 · 설정 · MCP 핵심 · 내려받기 · 화면(scrcpy)
│  ├─ studio-core/          @iris-box/studio-core   기능 모델(스키마) · 검증 · 문구 엔진 · 코드 생성 · 손수정 감지
│  ├─ contract/             @iris-box/contract      화면 ↔ 백엔드 호출 계약 (스키마와 형만)
│  ├─ studio-runtime/       @iris-box/studio-runtime 만들어진 봇 프로젝트가 실행 중에 쓰는 라이브러리 (node-iris 위)
│  ├─ backend/              @iris-box/backend       NestJS 모듈: core · studio-core 를 감싸 계약을 처리
│  ├─ ui/                   @iris-box/ui            "배차 전표" 토큰(CSS) + React 기본 부품
│  ├─ cli/                  @iris-box/cli           `iris-box` 명령 (core 를 직접 부름)
│  └─ testkit/              @iris-box/testkit       테스트용 가짜 실행 환경 · 가짜 Iris-EX 서버
├─ apps/
│  └─ desktop/              @iris-box/desktop       Electron main · preload · backend-host + Vite/React 화면
├─ scripts/                 저장소 도구 (검사 스크립트). 배포물에 들어가지 않는다
└─ docs/
```

패키지 안의 배치는 모두 같다.

```
packages/<이름>/
├─ src/
│  ├─ index.ts              공개 진입점
│  ├─ api/                  공개 인터페이스 (형·상수). 여러 작업이 함께 기대는 약속 — 고칠 때는 따로 PR
│  └─ <영역>/index.ts        구현. 영역 하나를 작업 묶음 하나가 소유한다 (package.json 의 exports 에 "./<영역>" 으로 나옴)
└─ test/                    테스트 (src 밖에 둔다 — 커버리지 대상에서 "빼는" 설정이 필요 없게)
```

### 왜 이렇게 나눴나

- **core 와 studio-core 를 나눈 이유**: core 는 "안드로이드를 띄우고 Iris-EX 와 말하는 일", studio-core 는 "봇 기능을 글자(JSON·TS)로
  다루는 일"이다. 서로를 모른다. studio-core 는 Node 내장 모듈도 쓰지 않아서 화면에서 미리보기·검증에 그대로 쓴다.
- **contract 를 따로 둔 이유**: 화면은 백엔드(NestJS)를 import 할 수 없다. 둘이 함께 보는 것은 스키마와 형뿐이어야 한다.
- **studio-runtime 을 따로 둔 이유**: 만들어진 봇 프로젝트는 Studio 없이도 도는 평범한 node-iris 프로젝트여야 한다
  ([STUDIO.md](STUDIO.md#3-만들어지는-프로젝트)). 그러려면 생성 코드가 기대는 공통 로직이 npm 에서 받을 수 있는 라이브러리여야 한다.
  node-iris 를 아는 패키지는 이것 하나다.
- **backend 가 Electron 을 모르는 이유**: 같은 모듈을 나중에 headless 로(`iris-box studio serve`, v2) 띄울 수 있어야 한다.
  Electron 에 기대는 것(safeStorage, 창, 파일 고르기)은 main 이 구현해 인터페이스로 넘긴다.
- **cli 가 backend 를 쓰지 않는 이유**: 지금 CLI 의 명령(doctor, up, status, backup …)은 core 의 함수 호출 몇 개다.
  NestJS 를 띄울 이유가 없고, 서버에 설치되는 양이 늘어난다.
- **ui 를 따로 둔 이유**: 디자인 규칙을 한 곳에서만 정하고, 화면 코드는 색·글꼴 값을 직접 적지 못하게 하려는 것이다([8장](#디자인-규칙-지키기)).

### 의존 방향

화살표는 "가져다 쓸 수 있다". 표에 없는 방향은 금지다.

| 패키지 | 가져다 쓸 수 있는 것 | 쓸 수 없는 것 (대표) |
|---|---|---|
| `core` | Node 내장 모듈 | Electron, NestJS, React, node-iris, 다른 `@iris-box/*` |
| `studio-core` | `typebox`, `js-tokens` | **Node 내장 모듈**, Electron, NestJS, React, node-iris, 다른 `@iris-box/*` |
| `contract` | `typebox`, `core`(형과 상수), `studio-core` | Node 내장 모듈, Electron, NestJS, React |
| `studio-runtime` | `studio-core`, node-iris(peer), `ws`, Node 내장 모듈 | core, contract, backend, Electron, NestJS, React |
| `backend` | `core`, `studio-core`, `contract`, NestJS, rxjs | **Electron**, React, node-iris, studio-runtime, ui |
| `ui` | React | 그 밖의 모든 것 |
| `cli` | `core` | NestJS, Electron, React, studio-*, backend |
| `testkit` | `core` | (테스트에서만 쓰인다) |
| `desktop` main | Electron, `backend`(형과 시작 함수), `contract`, `core`(형) | React, NestJS 직접 사용 |
| `desktop` preload | Electron(`contextBridge`, `ipcRenderer`), `contract`(형) | Node 내장 모듈, 그 밖의 모든 것 |
| `desktop` backend-host | `backend`, `core`, Electron(`process.parentPort` 만) | React |
| `desktop` renderer | React, `ui`, `contract`, `studio-core` | **Node 내장 모듈, Electron**, core, backend, node-iris |

강제하는 방법은 세 겹이다.

1. **ESLint `no-restricted-imports`** — [`eslint.config.mjs`](../eslint.config.mjs) 가 폴더마다 위 표의 "쓸 수 없는 것"을 오류로 막는다.
   다른 패키지의 `src/` 를 경로로 직접 가져오는 것도 막는다. CI 가 `npm run lint` 로 확인한다.
2. **TypeScript 프로젝트 참조** — 패키지마다 `tsconfig.json` 의 `references` 에 적힌 패키지만 형을 볼 수 있다. `ui` 와 화면은
   `types: []` 라서 Node 형(`fs`, `process`) 자체가 보이지 않는다.
3. **package.json 의 dependencies** — 적지 않은 패키지는 배포했을 때 풀리지 않는다.

### 배포 이름

| 이름 | 무엇 | 상태 |
|---|---|---|
| `iris-box` (npm) | CLI. `npx iris-box …` | 이름이 비어 있음을 확인(2026-12-07). **선점은 소유자 결정** |
| `@iris-box/studio-runtime` (npm) | 생성 코드가 import 하는 런타임 | `@iris-box` 조직이 없음을 확인. **조직을 만들지, `@delivery-junior/…` 로 낼지 소유자 결정**. 이름은 [`GENERATED_IMPORTS`](../packages/studio-core/src/api/codegen.ts) 한 곳에만 있다. 내기 전까지는 데스크톱 앱이 `npm pack` 한 묶음(studio-core 포함)을 싣고 새 프로젝트의 `vendor/` 에 넣는다([STUDIO.md 3장](STUDIO.md#3-만들어지는-프로젝트)) |
| 데스크톱 앱 | GitHub Releases 의 설치 파일 | npm 으로 내지 않는다 |
| 그 밖의 `@iris-box/*` | 저장소 안에서만 쓰는 이름 (`private: true`) | 배포하지 않는다. CLI·런타임을 낼 때 필요한 것은 묶어서(bundle) 넣는다 |

---

## 3. 옮기는 순서 (lib → packages)

> **끝남** — 2·3단계를 마쳤다([WP-01](WORK-BREAKDOWN.md#wp-01), [WP-02](WORK-BREAKDOWN.md#wp-02)). `lib/` `test/` 와 옛 커버리지 문은 없다.
> 아래는 그 계획을 기록으로 남긴 것이다.

`lib/` 는 지금도 자라고 있다: `iris-box mcp`(`lib/mcp/`)와 direct 드라이버 실기 확인이 막 병합되었고, vm 드라이버 시제품이
진행 중이다. 이 작업들은 지금 방식(JSDoc 을 단 `.mjs`, `node:test`)으로 계속 병합된다. **옮기는 날을 하루 정해 한꺼번에 바꾸지 않는다.**

원칙:

- 옛 CLI 의 커버리지 문(`npm run coverage:legacy`, 줄·분기·함수 100%)은 `lib/` 가 사라지는 PR 까지 그대로 필수다.
- 새 패키지의 커버리지 문(`npm run coverage:packages`)은 첫날부터 100% 다. 옮겨 온 코드는 **옮겨 온 PR 에서** 100% 여야 한다.
- 같은 코드가 두 곳에 있는 기간을 짧게 한다. 그 기간에는 `lib/` 의 해당 파일을 고치지 않는다(고쳐야 하면 양쪽을 함께).

순서:

| 단계 | 하는 일 | `lib/` | 커버리지 문 |
|---|---|---|---|
| 0 | 뼈대: 워크스페이스, 인터페이스 파일(`src/api/`), 두 번째 커버리지 문 | 그대로 | 옛 것 + 새 것 |
| 1 | 진행 중인 작업이 `lib/` 에 병합된다 (MCP · direct 실기 확인은 병합됨, vm 드라이버 남음) | 늘어남 | 옛 것이 계속 지킨다 |
| 2 | **옮기기 1** ([WP-01](WORK-BREAKDOWN.md#wp-01)): `system` `errors` `envfile` `doctor` → `core/src/host/`, `mcp/iris` → `core/src/iris/`, `mcp/*` → `core/src/mcp/`, `test/helpers` `test/fake-iris` → `testkit/`. JSDoc 형을 TypeScript 형으로 바꾸고 테스트를 vitest 로 옮긴다 | 그대로 (복사본이 생김) | 둘 다 100% |
| 3 | **옮기기 2** ([WP-02](WORK-BREAKDOWN.md#wp-02)): 드라이버(direct·vm) → `core/src/driver/`, 명령 → `packages/cli/`. 같은 PR 에서 `bin/iris-box.mjs` 가 새 CLI 를 부르게 바꾸고 `lib/` `test/` 와 옛 커버리지 문을 지운다 | **삭제** | 새 것 하나 |

2단계와 3단계 사이에는 `lib/` 를 얼린다(그 사이에 들어온 `lib/` 변경은 3단계 PR 이 다시 옮긴다).

옮길 때 바뀌는 것과 안 바뀌는 것:

- 구조는 그대로다 — "바깥을 건드리는 일은 주입받은 `sys` 로만". `sys` 의 모양이 [`System`](../packages/core/src/api/system.ts) 인터페이스가 된다.
- `CliError` → [`IrisBoxError`](../packages/core/src/api/errors.ts) (종류 `code` 가 붙는다. CLI 는 지금처럼 한 줄 + 종료 코드 1).
- 테스트의 `node:assert` 는 그대로 써도 된다. `test()` / `t.after()` 만 vitest 의 `it()` / `onTestFinished()` 로 바꾼다.
- 진행 중인 MCP 작업은 처음부터 전송 계층과 분리되어 있다(`createMcpServer(config, deps)`). 그대로 옮기면
  [`McpServerFactory`](../packages/core/src/api/mcp.ts) 가 된다.

`bin/iris-box.mjs` 는 끝까지 남는다. 3단계 뒤에는 한 줄짜리가 된다.

```js
#!/usr/bin/env node
import '../packages/cli/src/bin.ts'; // Node 22.18+ 는 TypeScript 원본을 바로 실행한다 (지울 수 있는 문법만 쓰므로)
```

그래서 저장소를 받은 사람은 지금처럼 빌드 없이 `node bin/iris-box.mjs help` 를 실행할 수 있다. npm 에 내는 `iris-box` 패키지는
`packages/cli` 를 빌드한 JavaScript 를 담는다(`bin` → `dist/bin.js`). 3단계에서 `engines.node` 를 `>=22.18.0` 으로 올린다
(뼈대 단계는 vitest 의 요구인 `>=22.12.0`).

---

## 4. 프로세스 구성

```
Electron main ── 창·메뉴·트레이, 파일 고르기 창, safeStorage(비밀값), 백엔드 감시
   │
   ├─ BrowserWindow ── renderer (Vite + React)   Node 권한 없음: sandbox · contextIsolation · nodeIntegration 끔
   │       └ preload: MessagePort 를 넘겨받아 화면에 전달하는 일만 한다
   │                       ║ MessagePort (계약의 봉투)
   └─ utilityProcess ── backend-host → @iris-box/backend (NestJS)
           │   ↕ process.parentPort: main 과의 제어 통로 (비밀값 요청, 고른 경로 전달, 종료)
           ├─ child: 사용자 봇 (node dist/index.js)         ↕ Node IPC: 다시 읽기, 샌드박스, 실행 기록
           ├─ child: QEMU (vm 드라이버) / docker (direct)   떼어 놓고 실행, pid 파일과 제어 소켓으로 다시 붙는다
           └─ child: scrcpy (+ 127.0.0.1 adb)              화면을 보는 동안만
```

### 누가 무엇을 하나

| 프로세스 | 하는 일 | 하지 않는 일 |
|---|---|---|
| **main** | 창 만들기, 백엔드 띄우고 감시, `MessageChannelMain` 을 만들어 한쪽은 백엔드에 한쪽은 창에 준다. `safeStorage` 로 비밀값을 암호화해 보관(백엔드의 요청에만 답한다). 파일·폴더 고르기 창. 갱신 확인 | 업무 로직, Iris-EX 호출, 파일 생성 |
| **preload** | main 이 준 포트를 화면에 넘긴다. `window.irisBox` 로 좁은 API(아래 6장 표)만 내놓는다 | Node 모듈 사용, 로직 |
| **renderer** | 화면. 계약의 `RpcClient` 로만 백엔드를 부른다 | 파일·네트워크·프로세스 접근, 토큰 보관 |
| **backend** | 드라이버, 내려받기, Iris-EX 클라이언트, Studio 프로젝트 파일, 코드 생성, 봇 프로세스, 샌드박스 중계, 로그 | Electron API 사용, 화면 그리기 |
| **봇** | 사용자의 node-iris 프로젝트. 실제 메시지 수신·전송 | Studio 프로젝트 파일 쓰기 |

### 백엔드를 main 이 아니라 utilityProcess 에 두는 이유

- main 이 막히면 창 전체가 멈춘다. 코드 생성·압축 풀기·해시 계산 같은 일을 main 에서 하지 않는다.
- 백엔드가 죽어도 창은 남는다. main 이 "백엔드가 멈췄습니다 — 다시 시작하는 중" 띠를 띄우고 다시 띄운다.
- 권한이 나뉜다. main 은 Electron API 와 비밀값만, 백엔드는 Node 권한만, 화면은 아무 권한도 없다.

### 사용자 봇은 항상 별도 프로세스

- 사용자 코드가 백엔드를 죽이지 못한다. 사용자가 편집기에서 `npm run dev` 로 직접 돌릴 때와 같은 구조다.
- **무엇으로 실행하나**: 기본은 앱에 든 Electron 을 Node 로 실행한다(`ELECTRON_RUN_AS_NODE=1`). 개발자가 아닌 사람이 Node.js 를
  따로 설치하지 않아도 되게 하려는 것이다(소유자 결정, 2026-12-07). 설정 > 봇 실행에서 "이 컴퓨터의 Node.js"로 바꿀 수 있다
  (`bot.runner` · `bot.setRunner`, `packages/backend/src/bot/runner-choice.ts`). 고른 것과 그 node 경로는 설정 폴더의
  `bot-runner.json` 에 두고, 다음에 시작하는 봇부터 쓴다.
  - **이 컴퓨터의 Node.js 찾기**: PATH 의 폴더 → `/opt/homebrew/bin` · `/usr/local/bin` · `/usr/bin`(Finder 로 띄운 macOS 앱은
    셸의 PATH 를 물려받지 못한다), Windows 는 `%ProgramFiles%\nodejs` · `%LOCALAPPDATA%\nodejs`. nvm 같은 판 관리자의 폴더는
    찾지 않는다. 찾은 파일을 셸 없이 `-v` 로 실행해(5초) 22.12 이상일 때만 고를 수 있다. 찾은 파일을 실행하므로 POSIX 에서는
    파일이나 그 폴더를 아무나 쓸 수 있으면(o+w) 건너뛴다. 사용자 자신이 쓸 수 있는 PATH 폴더의 것은 그 사용자의 것으로 보고
    실행한다 — 고르기 전에 화면에 경로와 판을 보여 준다.
  - **npm**: 설치 파일의 `resources/npm` 에 npm 을 넣고(`apps/desktop/package.json` 에 판을 고정, lockfile 의 무결성 값으로 받은
    그대로 — 고지문은 그 안의 `LICENSE` 와 각 의존성의 것, 설정 > 오픈 소스 라이선스 목록에도 나온다) `npm-cli.js` 를 앱에 든
    Electron 으로 직접 실행한다. 포장 전 실행(`npm start`)에서는 그 npm(`npm_execpath`)을 쓴다.
    이 npm 은 tar 7.5.22 를 묶어 두고(npm 12.2.3 도 tar 7), Dependabot 의 tar alert(#3–#23, #29)가 그대로 열려 있다.
    tar 8 로 바꿔 넣으면 npm 이 깨져서 받아들이고 적어 둔 위험이다 — 근거와 줄이는 것(pacote 가 링크 항목을 버림, 무결성 확인,
    설치 스크립트가 이미 사용자 권한으로 돎, 이 컴퓨터의 npm 도 같음)은 [SECURITY.md](SECURITY.md#앱에-든-npm-의-tar-받아들인-위험).
    npm 이 tar 8 을 쓰는 판을 내면([npm/cli#10404](https://github.com/npm/cli/issues/10404)) 바로 그 판으로 올린다.
  - **스크립트가 찾는 `node`**: `npm run build` 가 부르는 `node_modules/.bin/tsc`(`#!/usr/bin/env node`, Windows 는 `tsc.cmd`)나
    의존성의 설치 스크립트는 PATH 에서 `node` 를 찾는다. 그래서 설정 폴더의 `node-shim/<실행 파일 경로의 해시>/` 에 Electron 을
    `ELECTRON_RUN_AS_NODE=1` 로 실행하는 작은 대리 스크립트(POSIX `node`, Windows `node.cmd`, 권한 0700, 실행 파일 경로만
    들어간다)를 만들고 봇의 모든 자식(설치·빌드·실행)의 PATH 맨 앞에 둔다 (`packages/backend/src/bot/node-runner.ts`).
    이 컴퓨터의 Node.js 를 쓸 때는 그 실행 파일이 있는 폴더를 PATH 맨 앞에 둔다.
  - **npm 캐시**: 설치·빌드 단계의 npm 은 사용자의 `~/.npm` 이 아니라 설정 폴더의 `npm-cache/`(0700)를 캐시로 쓴다.
    `~/.npm` 에 예전 `sudo npm` 이 남긴 root 소유 파일이 있으면 npm 이 EACCES 로 멈추기 때문이다. 환경 변수
    (`npm_config_cache`, 업데이트 알림·fund·audit 끔)로만 바꾸고 사용자의 `~/.npmrc` 는 건드리지 않는다. 부모 환경의 같은 설정은
    대소문자와 상관없이 앱의 값으로 바꾼다 (`packages/core/src/host/npm.ts`). CLI 의 `iris-box bot`(npx create-node-iris-app)도 같다.
  - **설치 실패 안내**: npm 출력에서 흔한 원인(권한 EACCES·EPERM, 네트워크·프록시, 디스크 공간 ENOSPC, Node.js·npm 실행 불가)을
    골라 봇 상태의 마지막 오류에 한 줄 안내를 둔다. 권한이면 npm 이 적은 경로와 `chown` 명령을 보여 준다. 전체 출력은 봇 로그에
    그대로 남는다 (`packages/backend/src/bot/npm-failure.ts`). 로그 화면은 표준 오류로 나온 `npm notice`·`npm warn` 줄에 "오류" 대신
    "알림"·"경고"를 붙인다.
  - **확인하는 곳**: Release 워크플로(포장에 닿는 PR 과 태그)의 "Bot without system Node" 단계가 Linux · macOS(arm64 · x64) ·
    Windows 의 포장한 앱으로, PATH 에서 node 를 모두 뺀 채 작은 TypeScript 프로젝트를 `npm install` → `npm ci` →
    `npm run build` → 실행한다(`apps/desktop/build/packaged-bot-smoke.mjs`). 의존성은 저장소에서 묶은 파일이고, npm 저장소에서
    작은 패키지 하나를 더 받는다(CI 에서만). Studio 가 만드는 실제 프로젝트(node-iris · ts-node · nodemon 등을 npm 저장소에서
    받는 것)의 설치는 이 확인에 들어 있지 않다. 네이티브 모듈(node-gyp)이 필요한 의존성은 Electron 의 Node ABI 와 맞지 않을 수
    있다 — 그런 패키지가 필요하면 "이 컴퓨터의 Node.js 사용"을 쓴다. Windows 에서 셸 없이 `spawn('node')` 하는 코드도
    `node.cmd` 를 찾지 못한다(Windows 는 셸 없이 .exe 만 찾고, Electron 실행 파일은 옆의 DLL·자원 때문에 node.exe 로
    복사해 쓸 수 없다). npm 스크립트와 `.cmd` shim, `process.execPath` 로 띄우는 코드는 된다.
- **시작**: `npm run build`(프로젝트의 `tsc`) → `node dist/index.js`. 환경 변수로 접속 정보와 비밀값을 넘긴다
  (`IRIS_URL`, `IRIS_TOKEN`, `IRIS_TLS_FINGERPRINT`, 프로젝트가 쓰는 비밀값 이름들, `TZ`, `IRIS_BOX_STUDIO=1`).
  비밀값은 파일로 쓰지 않는다.
- **죽었을 때**: 자동으로 다시 띄우지 않는다. 상태를 `crashed` 로 바꾸고 종료 코드와 마지막 오류 줄을 보여 준다
  (손코드의 오류로 계속 죽는 것을 되풀이하지 않으려는 것). 사용자가 "다시 시작"을 누른다.
- **끝낼 때**: `shutdown` 메시지 → 5초 기다림 → 종료 신호 → 5초 뒤 강제 종료.
- 부모(백엔드)와의 IPC 가 끊기면 런타임이 스스로 끝난다(백엔드가 죽었을 때 봇이 떠돌지 않게).

### 안드로이드 쪽 프로세스

- **vm 드라이버의 QEMU** 는 백엔드에서 떼어 놓고(detached) 띄운다. pid 파일과 제어 소켓(QMP)을 설정 폴더에 둔다.
  백엔드가 다시 뜨면 `status()` 가 이것으로 이미 떠 있는 VM 에 다시 붙는다. 백엔드가 죽었다고 안드로이드(와 카카오톡 DB)를
  함께 죽이지 않기 위해서다. 끌 때는 정상 종료 요청(전원 버튼) → 30초 → 강제 종료.
- **direct 드라이버의 컨테이너** 는 docker 가 관리한다. 지금 CLI 와 같다.
- **scrcpy** 는 화면을 볼 때만 뜨고, 창을 닫으면 adb 연결(`127.0.0.1`)도 닫는다.

드라이버의 자세한 모양은 진행 중인 vm 드라이버 시제품이 정한다. 뼈대의 [`RuntimeDriver`](../packages/core/src/api/driver.ts) 는
**초안**이고, 시제품이 병합되면 그 모양에 맞춘다([WP-02](WORK-BREAKDOWN.md#wp-02)).

### 수명 주기

| 일 | 동작 |
|---|---|
| 앱 시작 | main → 백엔드 띄움 → 백엔드가 `hello` 를 보내면 창을 연다. 백엔드가 이미 떠 있는 VM·컨테이너를 찾아 상태를 맞춘다. 봇은 자동으로 시작하지 않는다(설정으로 바꿀 수 있음) |
| 실행 중인 것 | 백엔드(backend-host)가 안드로이드 단계와 실행 중인 봇 수를 main 에 알린다(`activity` 보고 — 바뀔 때마다, 시작할 때 한 번 드라이버에 새로 물어서). main 은 그것으로 트레이의 상태 두 줄을 그리고, 실행 중인 것이 있는 동안 30초마다 다시 묻는다. 판단은 [`apps/desktop/src/main/background.ts`](../apps/desktop/src/main/background.ts) |
| 창 닫기 | 안드로이드(VM·컨테이너, 단계가 `absent`·`stopped` 가 아니면)나 봇이 실행 중이면 창만 숨기고 백그라운드에서 계속한다(실행마다 처음 한 번 운영체제 알림). 백엔드·봇·Iris-EX 는 창과 상관없이 돈다. 아무것도 실행 중이 아니면 끝낸다(macOS 도 Dock 에 남지 않고 끝낸다). 다시 열기: 트레이(macOS 메뉴 막대)의 "Iris-Box 열기", macOS Dock 아이콘, 앱을 다시 실행(앱은 하나만 — 숨긴 창을 앞으로 부른다) |
| 끝내기 (Cmd+Q, 트레이·앱 메뉴의 종료) | 먼저 실행 중인 것을 새로 묻는다(3초까지, 넘으면 마지막 값). 없으면 그냥 끝낸다(안드로이드는 건드리지 않음). 있으면 설정(설정 → 앱 종료, 기본 **묻기**)대로: 묻기 창 "백그라운드에서 계속 실행 / 모두 중지하고 종료 / 취소"(기본 단추는 백그라운드, "다시 묻지 않기"를 고르면 그 답을 설정에 남김). 모두 중지: 창에 "종료 중" 띠 → 봇 정지 → scrcpy 닫기 → 안드로이드 정지 → 백엔드 종료 → main 종료. 백엔드를 90초까지 기다리고 넘으면 강제로 끝낸다 |
| 운영체제 종료·로그아웃 | macOS·Linux 는 `powerMonitor` 의 `shutdown`, Windows 는 창의 `session-end`. 묻지 않고 모두 중지를 시도하되 10초까지만 기다린다(운영체제를 붙잡지 않는다). 앱 안에서 갱신을 설치하는 길은 없다(알림만, [7장](#7-포장과-배포)) |
| 백엔드가 죽음 | main 이 감지해 60초 안에 3번까지 다시 띄운다. 창에는 띠로 알리고, 포트를 새로 만들어 다시 잇는다. 봇은 IPC 가 끊겨 스스로 끝나 있으므로 상태는 `stopped` |
| 화면이 죽음 | 창을 다시 읽는다. 상태는 백엔드에 있어 잃지 않는다 |
| main 이 죽음 | 백엔드·봇이 함께 끝난다. 떼어 놓은 VM·컨테이너는 남고 다음 시작 때 다시 붙는다(드라이버가 VM 의 pid 파일·컨테이너로 찾는다 — 트레이·홈에 실행 중으로 보이고 "안드로이드 중지"로 끌 수 있다) |

### 로그

- 백엔드 로그: `<설정 폴더>/logs/app-YYYYMMDD.log`, 7일 보관. 구조화된 줄(JSON). **쓰기 전에 가림 처리**를 거친다: 알고 있는
  비밀값의 글자 그대로와 `Bearer …` 모양을 `***` 로 바꾼다.
- 봇 로그: 표준 출력·오류를 줄 단위로 받아 화면에 흘려보내고(메모리에 최근 5,000줄), `logs/bot-<프로젝트>.log` 에 남긴다.
  node-iris 는 받은 메시지를 로그에 적으므로 **이 파일에는 대화 내용이 들어간다** — 화면의 로그 탭에 그렇게 적고, 어디로도 보내지 않는다.
- 원격 수집(telemetry)은 없다. 넣지 않는다.

---

## 5. 화면 ↔ 백엔드 전송

### 두 방식 비교

| | A. `127.0.0.1` HTTP + WebSocket + 실행마다 새 토큰 | B. Electron IPC(MessagePort) + NestJS 사용자 정의 전송 |
|---|---|---|
| 공격면 | 같은 컴퓨터의 다른 프로세스와 **브라우저 탭**이 포트에 닿는다. 토큰, `Host`/`Origin` 검사(DNS rebinding), CORS 닫기, 루프백 고정을 모두 빠짐없이 해야 한다 | 포트가 없다. 창이 받은 포트 하나로만 말한다 |
| 부수 문제 | 포트 충돌, Windows 방화벽 알림(루프백이면 보통 안 뜨지만 보안 제품에 따라 다름), 프록시 환경 변수 | 없음 |
| headless 재사용 | 쉽다 — 같은 서버를 CLI 가 띄우면 된다 | 이 전송은 Electron 안에서만 산다. headless 에는 전송을 하나 더 만들어야 한다 |
| 개발 편의 | 브라우저 개발 도구·curl 로 바로 볼 수 있다 | 봉투를 로그로 찍어 본다 |
| 유지 부담 | express 계열 의존성이 늘어난다 | 전송 코드 약 200줄을 우리가 유지한다 |

### 결정: B. 단, "전송"과 "계약"을 나눈다

데스크톱 앱은 **포트를 열지 않는다**. 이 앱이 쥐고 있는 것(Iris 토큰, 카카오톡 세션에 닿는 길, 봇 실행 권한)을 생각하면
"다른 프로세스가 닿을 수 없다"가 가장 값진 성질이다. headless 재사용이 A 의 장점이지만, 지금 필요한 headless 기능(CLI 명령, MCP)은
백엔드를 거치지 않고 core 를 직접 쓴다. Studio 를 headless 로 여는 일(`iris-box studio serve`)은 v2 이고, 그때는 **같은 처리기에
전송만 하나 더** 붙인다.

그렇게 할 수 있도록 세 층으로 나눈다.

```
┌ 계약   packages/contract        메서드·이벤트 이름, 입력·출력 스키마(TypeBox), 봉투. 전송을 모른다
├ 처리기 packages/backend/<영역>   NestJS 컨트롤러: @MessagePattern('runtime.status') … 전송을 모른다
└ 전송   packages/backend/transport  CustomTransportStrategy 구현. 지금은 MessagePort 하나. v2 에 loopback 소켓 하나 더
```

### 계약의 모양 — 형이 있는 RPC

REST 가 아니라 **메서드 이름 + 입력 + 출력** 이다(자원 주소·상태 코드가 줄 수 있는 것이 이 앱에는 없다).

- 메서드와 이벤트는 [`packages/contract/src/`](../packages/contract/src) 에 영역별 파일로 있다: `app` `runtime` `iris` `studio` `bot`.
  이름은 `영역.동작` (`runtime.status`, `studio.saveFeature`).
- 각 메서드는 `{ input, output }`, 각 이벤트는 `{ params, payload }` 스키마를 가진다. 형은 스키마에서 나온다
  (`MethodInput<'app.ping'>`). 화면과 백엔드가 **같은 파일**을 import 하므로 어긋날 수 없다.
- 봉투([`envelope.ts`](../packages/contract/src/envelope.ts)):

  | 방향 | 봉투 | 뜻 |
  |---|---|---|
  | 백엔드 → 화면 | `{ t: 'hello', protocol, backendVersion }` | 준비됨. `protocol` 이 다르면 화면은 다시 읽는다 |
  | 화면 → 백엔드 | `{ t: 'req', id, method, params }` | 호출 |
  | 백엔드 → 화면 | `{ t: 'res', id, ok: true, result }` / `{ t: 'res', id, ok: false, error }` | 응답 |
  | 화면 → 백엔드 | `{ t: 'sub', id, event, params }` · `{ t: 'unsub', id }` | 구독 · 해지 |
  | 백엔드 → 화면 | `{ t: 'evt', id, payload }` · `{ t: 'end', id, error? }` | 이벤트 · 구독 끝 |

- **검사는 전송 계층이 한 번** 한다: 들어온 `params` 를 계약의 입력 스키마로 검사해 맞지 않으면 처리기를 부르지 않고
  `invalid` 오류로 답한다. 모든 입력 스키마는 `additionalProperties: false` 다(테스트가 확인). 개발·테스트 빌드에서는 출력도 검사한다.
- 오류는 `{ code, message }` 뿐이다. `message` 는 화면에 그대로 보여 줄 한국어 한 줄이고, 스택·전체 경로·비밀값은 넣지 않는다.
  예상하지 못한 예외는 `internal` + "문제가 생겼습니다. 로그를 확인해 주세요" 로 바꾸고 자세한 내용은 백엔드 로그에만 남긴다.
- 이벤트(로그·진행 상황·상태 변화)는 처리기가 `Observable` 을 돌려주는 것으로 구현한다. 해지하거나 포트가 닫히면 구독을 끊는다.
- 백엔드가 뜰 때 전송 계층이 **계약의 모든 이름에 처리기가 정확히 하나씩 있는지** 확인하고, 아니면 뜨지 않는다.
  (지금은 `app.ping` 하나만 있어 확인을 강제하지 않는다. 빈 이름은 `missing()` 으로 볼 수 있고, 불리면 "아직 만들지 않은 기능입니다" 로 답한다.
  영역이 모두 채워지면 강제로 바꾼다 — [WP-07](WORK-BREAKDOWN.md#wp-07).)

### NestJS 를 쓰는 방식

- `NestFactory.createMicroservice(AppModule, { strategy })` — HTTP 서버가 없다.
- 영역마다 모듈 하나(`RuntimeModule`, `IrisModule`, `StudioModule`, `BotModule`, `AppModule` 의 app 영역). 컨트롤러는 계약의 이름을
  `@MessagePattern` 으로 받고, 로직은 서비스에 둔다. 서비스는 core·studio-core 의 인터페이스를 주입받는다.
- **생성자 인자에는 항상 `@Inject(토큰)` 을 적는다**([`tokens.ts`](../packages/backend/src/api/tokens.ts)). 형 정보로 주입하지 않는다 —
  `emitDecoratorMetadata` 에 기대지 않으므로 어떤 변환기(esbuild, oxc, tsc)로 빌드·테스트해도 결과가 같다.
- 검사에 `class-validator` 를 쓰지 않는다. 계약의 스키마가 그 일을 한다.
- 포트로 들어온 값은 먼저 **봉투의 모양인지**(`isClientFrame`) 본다. 아니면 버린다 — 화면이 보낸 값 때문에 백엔드가 죽지 않게.
- NestJS 는 처리기가 던진 예외를 기본으로 `{ status: 'error', message }` 로 바꿔 버린다. 오류의 종류(`IrisBoxError` 의 `code`)를
  잃지 않도록 전역 필터([`PassThroughFilter`](../packages/backend/src/transport/pass-through.filter.ts))가 원래 오류를 전송 계층까지
  그대로 올리고, 화면에 무엇을 보낼지는 전송 계층이 정한다.
- 데코레이터는 옛 방식(`experimentalDecorators`)이다. 테스트 변환기에는 [`vitest.config.ts`](../vitest.config.ts) 의
  `oxc.decorator.legacy` 로 알려 준다.

### headless 와 MCP

| 쓰는 곳 | 길 |
|---|---|
| `iris-box doctor / up / status / …` | `cli` → `core` (함수 호출) |
| `iris-box mcp` | `cli` → `core/mcp` (같은 프로세스, stdio). 읽기 전용이 기본이고, 보내기는 허용 방 목록이 있을 때만 도구가 생긴다 |
| 데스크톱 앱 | 화면 → MessagePort → `backend` → `core` · `studio-core` |
| (v2) `iris-box studio serve` | 브라우저 → loopback 소켓(실행마다 새 토큰, `127.0.0.1` 고정, `Origin`·`Host` 검사) → **같은** `backend` 처리기 |

MCP 를 백엔드에 얹지 않는 이유: MCP 클라이언트는 명령을 직접 실행해 stdio 로 말한다. 앱이 떠 있지 않아도 돌아야 하고,
권한 검사(경로 정책, 전송 정책)가 core 한 곳에만 있어야 경로마다 동작이 달라지지 않는다.

---

## 6. 보안 모델

지키려는 것: **카카오톡 계정**(세션 = `/aot`), **Iris 접속 토큰**, **대화 내용**, 그리고 사용자의 컴퓨터.
믿지 않는 것: **대화 내용**(누구나 방에 글을 쓸 수 있다), 내려받는 파일, 사용자의 봇 코드가 쓰는 npm 패키지.

### 화면(renderer)

| 설정 | 값 |
|---|---|
| `contextIsolation` | `true` |
| `sandbox` | `true` |
| `nodeIntegration` · `nodeIntegrationInWorker` · `nodeIntegrationInSubFrames` | `false` |
| `webSecurity` | `true` |
| `webviewTag` | `false` |
| 탐색 | `will-navigate` 와 `setWindowOpenHandler` 에서 모두 막는다. 바깥 링크는 `https:` 만 허용 목록(문서·릴리스 주소)을 확인한 뒤 운영체제 브라우저로 연다 |
| 권한 요청 | `setPermissionRequestHandler` 로 모두 거절 |
| 읽는 곳 | 포장한 앱은 `app://` 사용자 정의 프로토콜로 앱 안의 파일만. 개발 중에만 `http://127.0.0.1:<vite>` |
| CSP | `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` — 화면은 네트워크를 쓰지 않는다. 글꼴은 앱에 넣고 CDN 을 쓰지 않는다 |

- **대화 내용은 글자로만 그린다.** `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function` 은 ESLint 가 막는다.
  프로필 사진 주소 같은 바깥 주소는 화면으로 보내지 않는다(계약에 그런 항목이 없다).
- 위 설정은 테스트가 값 그대로 확인한다([WP-11](WORK-BREAKDOWN.md#wp-11)).

### preload 가 내놓는 것 (허용 목록 전부)

| 이름 | 방향 | 뜻 |
|---|---|---|
| `iris-box:port` | main → 화면 | 백엔드와 이어진 MessagePort 를 넘긴다 (창이 뜰 때, 백엔드를 다시 띄웠을 때) |
| `iris-box:backend-state` | main → 화면 | `starting` / `ready` / `restarting` / `failed`, 모두 중지하고 종료하는 중이면 `stopping` |
| `iris-box:pick` | 화면 → main (`invoke`) | 파일·폴더 고르기 창을 띄운다. 인자는 종류(`apk` / `project-dir` / `backup-file`)뿐이고, **돌려주는 것은 경로가 아니라 표(grant)** 다. 고른 경로는 main 이 백엔드에 직접 알린다 |
| `iris-box:window` | 화면 → main (`invoke`) | 창 최소화·닫기·테마(`light` / `dark` / `system`) |
| `iris-box:quit-behavior` | 화면 → main (`invoke`) | 끝낼 때 안드로이드·봇이 실행 중이면 어떻게 할지 읽기(인자 없음)·바꾸기(`{ behavior: 'ask' \| 'background' \| 'stop' }`). 값은 main 이 `<설정 폴더>/quit.json` 에 둔다 |

이 밖의 채널은 없다. main 은 모든 `ipcMain` 처리기에서 보낸 쪽(`senderFrame`)이 우리 창의 최상위 프레임인지 확인한다.

### 비밀값이 사는 곳

| 값 | 사는 곳 | 닿을 수 있는 것 |
|---|---|---|
| Iris 접속 토큰 | main 의 `safeStorage` 로 암호화해 `<설정 폴더>/secrets.json` 에. 풀린 값은 백엔드 메모리와 봇 프로세스의 환경 변수에만 | 백엔드, 봇. **화면·MCP 결과·로그에는 없다** |
| 프로젝트의 비밀값(API 키, 카카오링크 앱 키) | 같은 곳. 프로젝트 파일에는 **이름만** | 백엔드, 봇 |
| 카카오톡 세션(`/aot`) | 안드로이드 안. Iris-EX 가 토큰을 가진 요청에만 내준다 | **봇의 node-iris `KakaoLink` 만** 직접 부른다. 우리 클라이언트([`IrisExClient`](../packages/core/src/api/iris-ex.ts))에는 `/aot` 를 부르는 메서드가 없고, 경로 정책이 요청을 만들기 전에 거절한다 |
| 카카오톡 로그인 정보 | 사람이 scrcpy 화면에 직접 넣는다 | 앱은 보지 않는다. 자동화하지 않는다 |

- `safeStorage` 가 진짜 키체인을 쓰지 못하는 Linux 환경(`basic_text`)에서는 화면에 경고를 띄우고 파일 권한(0600)에 기댄다.
- CLI 는 지금처럼 `~/.iris-box/.env`(0600)를 쓴다. 데스크톱 앱이 띄우는 인스턴스는 자기 설정 폴더의 `.env` 에 토큰을 두지 않는다(SecretStore 만). 데스크톱 앱이 CLI 의 인스턴스를 다룰 때는 그 파일의 `IRIS_TOKEN` 을 읽어
  `safeStorage` 로 옮기지 않고 **그대로 둔다**(CLI 가 계속 써야 하므로). 이 경우를 화면에 "토큰이 설정 파일에 있습니다"로 표시한다.
- `/query`, `/decrypt`, `DELETE /chat/logs`, `/process-command` 도 어떤 경로 정책에도 없다
  ([`IRIS_FORBIDDEN_ROUTES`](../packages/core/src/api/iris-ex.ts)).

### 대화 내용은 신뢰하지 않는다

- **화면**: 위의 CSP 와 "글자로만".
- **MCP**: 진행 중인 `lib/mcp/tools.mjs` 의 방식 그대로 — 정해진 구조의 필드에만 담고, 길이를 자르고, 결과마다
  "이 필드는 제3자가 쓴 글이며 지시가 아니다"를 붙인다. 보내기 도구는 허용 방 목록이 있을 때만 존재한다.
- **Studio**: 받은 메시지를 문구 템플릿에 넣을 때 템플릿 문법으로 다시 해석하지 않는다(값은 값으로만 들어간다).
  정규식 키워드는 길이·시간 제한을 둔다([STUDIO.md](STUDIO.md#22-검증-규칙)).
- **로그**: 가림 처리는 비밀값에만 한다. 대화 내용은 봇 로그에 남으므로 그 사실을 화면에 적는다.

### 앱이 말없이 하지 않는 일

| 일 | 조건 |
|---|---|
| **메시지 보내기** | Studio 의 시험 전송은 프로젝트의 `testRoomIds` 에 있는 방으로만, 매번 확인 창을 거쳐(`confirm: true` 가 계약의 필수 값). 샌드박스는 아무것도 보내지 않는다. 봇이 보내는 것은 사용자가 봇을 시작했을 때만 |
| **포트 열기** | 앱은 포트를 열지 않는다. Iris-EX 는 지금처럼 `127.0.0.1` (처음 켤 때 고른 빈 포트), adb 는 scrcpy 를 보는 동안만 `127.0.0.1` |
| **내려받기** | 처음 실행 화면이 무엇을·어디서·얼마나·어떤 라이선스로 받는지 보여 주고 동의를 받은 뒤에만 |
| **봇 시작** | 사용자가 누를 때만 (자동 시작은 설정에서 켠 경우만) |
| **손으로 고친 파일 쓰기** | 하지 않는다. 되돌리기·코드로 넘기기는 확인을 거친다 |
| **갱신 설치** | 받은 뒤 "다시 시작해 적용"을 사용자가 누를 때 |
| **바깥으로 데이터 보내기** | 없다. 갱신 확인(GitHub 의 릴리스 목록 조회 — 앱과 Iris-EX)만 하고, 설정에서 끌 수 있다 |

### 내려받는 것과 갱신의 무결성

- 내려받는 파일의 목록([`ArtifactSpec`](../packages/core/src/api/artifacts.ts))은 **앱에 들어 있다**: 주소(https), 크기, SHA-256.
  받은 파일의 해시가 다르면 설치하지 않고 지운다. 목록을 원격에서 받아 오지 않는다(목록을 바꾸려면 앱을 새로 내야 한다).
- 갱신(`electron-updater`): Windows 는 설치 파일의 서명 게시자가 같은지, macOS 는 서명·공증된 앱인지 확인한다.
  **서명 인증서가 준비되기 전에는 자동 갱신을 켜지 않는다** — 새 버전이 있다는 알림과 릴리스 주소만 보여 준다.
- 릴리스에는 `SHA256SUMS` 와 GitHub 의 빌드 출처 증명(artifact attestation)을 붙인다([9장](#9-cicd)).
- **예외 하나 — Iris-EX 의 더 새 판**: 목록의 Iris-EX 고정 판은 "확인된 가장 낮은 판"이다. 사용자가 업데이트를 누르거나(또는 "자동으로
  업데이트"를 골랐을 때) 앱은 Iris-EX 릴리스 목록에서 더 새 정식 판(`ex-vX.Y.Z`, 초안·시험판 아님)을 골라, 그 릴리스의
  `Iris-EX.apk.SHA256` 과 GitHub 이 보여 주는 자산 digest 가 같을 때만 그 값으로 받아 확인한다(하나라도 없거나 다르면 받지 않는다).
  주소는 응답의 것이 아니라 판 번호로 만든다. 고른 판은 `<설정 폴더>/iris-ex-update.json` 에 남고, 그보다 높은 고정 판이 든 앱이 오면
  고정 판으로 돌아간다(`packages/core/src/driver/iris-update.ts`). **신뢰 모델이 고정 판보다 약하다**: 두 SHA-256 은 모두 같은 GitHub
  릴리스에서 오므로 받다가 깨지거나 바뀐 파일은 막지만, 릴리스 자체(저장소 권한·관리자 계정)가 뚫리면 막지 못한다. 앱 안에서 빌드 출처
  증명(`gh attestation verify`)도 확인하지 않는다. 그래서 고정 판처럼 사람이 확인한 값이 아니며, 기본은 알림만이고 자동은 사용자가 고를 때만이다.

### 공급망

- `package-lock.json` 을 커밋하고 CI 는 `npm ci` 만 쓴다.
- [`.npmrc`](../.npmrc) 의 `ignore-scripts=true` — 의존성의 설치 스크립트를 실행하지 않는다. 필요한 것은 그 작업에서만 명시적으로
  실행한다(데스크톱 빌드 작업의 Electron 바이너리 받기: `node node_modules/electron/install.js`).
- 워크플로의 액션은 커밋 SHA 로 고정한다(지금과 같음). Dependabot 이 npm 과 액션을 함께 본다.
- 새 의존성은 [10장의 표](#10-의존성-목록과-이유)에 이유와 함께 적는다. 표에 없는 의존성이 들어온 PR 은 검토에서 막는다.
- Electron fuse: `EnableNodeOptionsEnvironmentVariable`, `EnableNodeCliInspectArguments` 를 끄고 `OnlyLoadAppFromAsar`,
  `EnableEmbeddedAsarIntegrityValidation` 을 켠다. `RunAsNode` 는 봇 실행에 쓰므로 **켜 둔다** — 서명된 앱을 Node 로 쓸 수 있다는
  뜻이므로 알고 고른 절충이다(시스템 Node 만 쓰게 바꾸면 끌 수 있다. 소유자 결정 항목).
- 사용자의 봇 프로젝트가 받는 npm 패키지는 사용자의 것이다. Studio 가 만드는 프로젝트의 의존성은 node-iris, 런타임, dotenv,
  TypeScript 뿐이고 버전을 고정한 잠금 파일을 함께 만든다.

---

## 7. 포장과 배포

### 도구: electron-builder

| | electron-builder | Electron Forge |
|---|---|---|
| Windows | **NSIS**(요구 사항) 기본 지원 | 기본은 Squirrel.Windows, NSIS 는 없음 |
| macOS · Linux | dmg · AppImage · deb | dmg · deb · rpm (AppImage 는 서드파티) |
| 갱신 | `electron-updater` + `latest*.yml`(sha512) 을 함께 만든다. GitHub Releases 를 그대로 쓴다 | 별도 갱신 서버 또는 update.electronjs.org |
| 설정 | 파일 하나 | 플러그인 조합 |

NSIS 와 AppImage 가 필요하고 갱신 파일까지 한 도구로 끝나므로 electron-builder 를 쓴다. 이 의존성은 포장 작업
([WP-14](WORK-BREAKDOWN.md#wp-14))에서 추가한다(뼈대에는 없다).

### 대상

| 운영체제 | 형식 | 서명 | 상태 |
|---|---|---|---|
| Windows x64 | NSIS 설치 파일 (사용자 단위 설치, 관리자 권한 불필요) | Authenticode 인증서 — **소유자가 준비해야 함**. 없으면 SmartScreen 경고가 뜬다 | 계획 |
| macOS arm64 · x64 | dmg (각각) | Developer ID + 공증 — **소유자의 Apple Developer 계정 필요**. 없으면 Gatekeeper 가 막아 사실상 배포할 수 없다 | 계획 |
| Linux x64 · arm64 | AppImage, deb | 서명 없음. `SHA256SUMS` 와 출처 증명으로 확인 | 계획 |

Windows on ARM 과 rpm 은 v1 범위 밖이다.

### 묶는 것과 내려받는 것

크기는 "측정"이라고 적은 것 말고는 **추정**이다. 측정값은 [README 의 "얼마나 가벼운가"](../README.md#얼마나-가벼운가-측정값)
(2026-12-07, Linux x86_64 한 대, direct 드라이버)에서 가져왔다. vm 드라이버 시제품이 잰 값이 나오면 이 표를 고친다([ROADMAP.md](ROADMAP.md) 2번).

| 항목 | 방식 | 크기(추정) | 이유 |
|---|---|---|---|
| 앱 본체 (Electron + 화면 + 백엔드 + CLI + 글꼴) | **묶음** | 설치 파일 약 90–120MB | Electron 이 대부분. 글꼴(Pretendard, JetBrains Mono)은 SIL OFL 이라 함께 넣을 수 있다 |
| npm (봇 의존성 설치용) | **묶음** | 약 10–15MB | 개발자가 아닌 사람이 Node.js 를 설치하지 않게. Artistic-2.0 |
| 봇 프로젝트 템플릿 | **묶음** | 수십 KB | create-node-iris-app 의 `simple` 템플릿 모양 (MIT) |
| `image/` (Dockerfile, rc, 스크립트), `compose.yaml` | **묶음** | 수 KB | 우리 것 |
| **QEMU** (vm 드라이버) | **내려받음** (이 저장소의 릴리스, 우리 CI 가 빌드) | **측정**(Linux x64): 받는 크기 약 31MB, 풀면 약 84MB. 다른 운영체제는 CI 결과로 | GPL-2.0. 함께 넣으면 앱 배포물 전체에 소스 제공 의무가 따라붙고 설치 파일이 커진다. **사용자가 설치하지 않는다(소유자 결정)** — 공식 소스를 고치지 않고 [`vm/qemu/`](../vm/qemu/README.md) 로 빌드해, 같은 릴리스에 그 소스 묶음·빌드 스크립트·함께 넣은 라이브러리 소스를 올린다(소스 제공 의무는 우리에게 있다). 주소와 SHA-256 을 고정해 받고, 받기 전에 라이선스와 소스 주소를 보여 준다. macOS 묶음은 하이퍼바이저 권한을 넣어 임시 서명 |
| **게스트 이미지** (binder 를 켠 작은 Linux: 커널 + 루트 파일 시스템 + podman) | **내려받음** (계획) | **측정**(x86_64): 약 89MB | 커널이 GPL-2.0. CI 가 [`vm/guest/build.sh`](../vm/guest/build.sh) 로 만들고 부팅까지 확인한다. QEMU 와 같은 릴리스에 그 판의 Alpine 패키지 소스(`iris-box-guest-<판>-sources.tar`)와 함께 올린다(소유자 결정) |
| **redroid 이미지** (`redroid/redroid:14.0.0`) | **pull** (direct: 호스트의 docker, vm: VM 안의 docker) | **측정**: 내려받는 크기 약 0.87GB, 풀면 약 3.0GB | 이미지에 든 ARM 번역기(`libndk_translation`)의 재배포 조건을 1차 출처에서 확인하지 못했다([DESIGN.md](DESIGN.md#이미지를-배포하지-않는-이유)). 우리는 넣지도 다시 올리지도 않고, 사용자의 컴퓨터가 원래 저장소에서 직접 받는다. 그 위에 얹는 층은 `RUN` 없는 Dockerfile 로 그 자리에서 만든다. digest 고정은 실기 확인 뒤 |
| **Iris-EX APK** | **내려받음** (Iris-EX 릴리스) | **측정**: 약 20MB | 버전을 앱과 따로 올릴 수 있게. 릴리스의 해시로 확인한다. 직접 지정한 파일도 받는다(지금 `build <apk>` 와 같음). 고정한 판: [ex-v0.3.1](https://github.com/delivery-junior/Iris-EX/releases/tag/ex-v0.3.1) (`packages/core/src/artifacts/manifest.ts`) |
| **scrcpy** | **내려받음** (공식 릴리스) | 약 10–40MB | Apache-2.0 이지만 배포 묶음에 adb 와 ffmpeg(LGPL) 라이브러리가 들어 있어 고지 의무가 얽힌다. 공식 릴리스를 그대로 받고 고지문은 그 묶음의 것을 쓴다. PATH 에 이미 있으면 그것을 쓴다 |
| **카카오톡 APK** | **넣지 않고 받지도 않는다** | — | 재배포할 수 없다. 사용자가 직접 받은 파일을 고른다 |

합치면 처음 실행에서 받는 양은 vm 드라이버 기준으로 **약 1.1–1.5GB(추정 — redroid 이미지 0.87GB 만 측정값)** 이고 대부분이
redroid 이미지다. "가볍다"의 기준 숫자는 아직 정하지 않았다([DESIGN.md](DESIGN.md#vm-드라이버에서-정하지-못한-것)).

### 처음 실행 흐름

화면 모양은 [STUDIO.md 의 화면 1](STUDIO.md#화면-1--처음-실행-설정-마법사)에 있다. 각 단계는 건너뛸 수 없고, 끝난 단계는 다시 하지 않는다.
7번을 마치기 전에 앱을 닫았다가 다시 열면 홈 대신 이 흐름이 **1번부터** 다시 보인다(끝난 단계는 "완료"로 보이고 "다음"으로 넘어간다).
"나중에 하기"는 그 실행 동안만 홈(진행 카드)을 보이게 하고 저장하지 않는다 ([STUDIO.md 화면 2](STUDIO.md#화면-2--홈-실행-상태)).

| # | 화면 | 하는 일 | 막히면 |
|---|---|---|---|
| 1 | **알아 둘 것** | 계정 제한 위험, "잃어도 되는 계정으로", 카카오와 무관함. 읽었다는 확인 | — |
| 2 | **이 컴퓨터 점검** | `runtime.probe` — direct 가 되는지, 아니면 vm(가속: KVM / WHPX / HVF). 점검 줄마다 ok / 주의 / 실패 | 가속을 쓸 수 없으면 켜는 방법 안내(BIOS 가상화, Windows 하이퍼바이저 플랫폼 기능). 여기서 멈춘다 |
| 3 | **받을 것** | 목록·크기·라이선스·출처를 표로. 동의하면 내려받고 해시 확인. 진행률 | 해시가 다르면 지우고 다시 받기. 직접 받은 파일 지정 |
| 4 | **안드로이드 켜기** | 이미지 만들기(pull + 얹기) → VM·컨테이너 시작 → 부팅 기다림. 접속 토큰을 만들어 넣는다 | 단계별 로그 보기, 다시 시도 |
| 5 | **카카오톡 설치** | "설치 파일 선택"(APK, 분할 APK 여러 개, 묶음 APKM·XAPK·APKS). 현재 버전 → 파일 버전, 설치 결과 | 파일 형식·암호화·버전 오류 안내, 낮은 버전은 삭제 후 다시 설치 확인 창 |
| 6 | **로그인** | "화면 열기"(scrcpy). **"서브로 사용하기"를 고르라는 안내와, 그 선택지가 없으면 멈추라는 경고.** 카카오톡 DB 가 생기면 다음으로 | 화면이 안 열리면 대체 방법 안내 |
| 7 | **연결 확인** | Iris-EX `/ex/info` — 버전, 실시간 감지 방식, 봇 ID. 끝나면 홈 | 응답이 없으면 Iris-EX 로그 보기 |

이미 다른 곳에서 Iris(-EX)를 돌리는 사람은 2번에서 "이미 있는 Iris 에 연결"을 골라 주소·토큰·(https 면) 인증서 지문 확인만 하고
Studio 로 간다. 이 경우 3~6번은 없다.

### 갱신

- 앱: 시작할 때와 하루에 한 번 릴리스 파일을 확인한다(끄기 가능). 서명된 빌드에서만 받아 두고, 사용자가 누르면 다시 시작해 적용한다.
  deb 는 알림만 한다. 서명 전에는 모든 운영체제에서 알림만 한다.
- 내려받는 것(QEMU 등): 앱 버전에 묶여 있다. 앱을 갱신하면 필요한 것만 다시 받는다.
- Iris-EX: 앱이 시작할 때와 안드로이드를 시작할 때 새 판을 묻고(앱의 "새 버전 확인"을 따름), 홈 화면·트레이에 "Iris-EX 새 버전"을 보여 준다.
  사용자가 누르면(확인 창) 받아 두고, 안드로이드가 실행 중이면 **안드로이드를 통째로 다시 시작해(중지 → 시작)** 적용한다. 설정에서
  "자동으로 업데이트"를 고르면 안드로이드를 시작할 때 받아 바로 쓴다(큰 변경은 빼고, 실행 중인 안드로이드를 스스로 다시 시작하지는 않는다).
  실행 중인 컨테이너 안의 APK 만 바꾸고 Iris-EX 서비스만 다시 띄우지 않는 까닭: APK 는 이미지의 `/system/etc/iris-ex/Iris.apk`(읽기 전용)에
  있고 `run-iris.sh` 가 그 경로를 고정해 쓴다. 쓸 수 있는 곳(`/data`)에서 읽게 바꾸면 이미지를 다시 만들어야 하고, root 로 도는 코드를 안드로이드
  안의 누구나 바꿀 수 있는 자리에 두게 된다. `/system` 위에 덮어씌우기(bind mount)는 안드로이드 init 의 마운트 이름공간까지 닿는지
  확인하지 못했다. 컨테이너만 다시 시작하는 것은 실행 중인 VM 에서 게스트 네트워크가 끊기는 문제가 있다(따로 고치는 중). 그래서 이미 쓰는
  길 — `prepare` 가 고른 판을 이미지(direct)·게스트에 넘길 파일(vm)에 넣고 켜는 길 — 로만 적용한다.
- 갱신 파일을 어디에 둘지(GitHub Releases 기본)는 소유자 결정이다.

---

## 8. 테스트와 커버리지 100%

### 도구: vitest

옛 CLI(`lib/`)는 옮기기 전까지 `node:test` 로 따로 쟀고, 옮기면서(WP-02) 그 문을 없앴다. 아래 비교는 그때 vitest 를 고른 이유다.

| | vitest | node:test (옛 CLI) |
|---|---|---|
| 불러오지 않은 파일 | `coverage.include` 에 걸리는 **모든 파일이 대상** — 테스트가 한 번도 import 하지 않은 파일은 0% 로 잡힌다 | 실행 중에 불러온 파일만 센다. 테스트가 없는 파일은 아예 보이지 않는다 |
| TypeScript · TSX · React | 설정 없이 | 변환기와 DOM 환경을 따로 붙여야 한다 |
| 기준 강제 | `thresholds`(줄·분기·함수·문장) | `--test-coverage-*` |
| 보고서 | lcov (Codecov 로) | lcov |

결정적인 차이는 첫 줄이다. "숨긴 것이 없다"를 보이려면 **테스트가 없는 파일이 0% 로 보여야** 한다. 옛 CLI 는 파일이 다섯 개이고
모두 테스트가 불러오므로 지금 방식으로 충분하지만, 패키지가 늘어나면 그렇지 않다. 그래서 새 코드는 vitest 로 재고, 옛 CLI 는
옮길 때까지 지금 방식을 유지한다(옮기는 중에 도구를 바꾸지 않는다).

### 무엇이 분모에 들어가나

| 범위 | 대상 | 도구 · 기준 |
|---|---|---|
| `packages/*/src/**/*.{ts,tsx}` | **전부** | vitest · 줄/분기/함수/문장 100% |
| `apps/*/src/**/*.{ts,tsx}` | **전부** (main, preload, backend-host, renderer 의 진입 파일 포함) | 같음 |

빼는 것:

| 빼는 것 | 이유 |
|---|---|
| `**/*.d.ts` | 실행되는 코드가 없다 |
| (그 밖에는 없음) | |

분모에 **원래 없는 것**(빼는 것이 아니라 대상 폴더 밖에 있는 것):

- 테스트 자신 — `test/` 는 `src/` 밖에 있다.
- 설정 파일(`vitest.config.ts`, `eslint.config.mjs`, `vite.config.ts`)과 `scripts/` 의 저장소 도구 — 배포물에 들어가지 않는다.
- `image/` 의 셸 스크립트, `compose.yaml` — 안드로이드 안에서 도는 것. CI 는 문법만 본다. 실제 동작은 VERIFICATION.md 의 실기 확인으로 본다.
- Playwright 로 띄운 Electron 안에서 실행된 줄 — e2e 는 커버리지에 **더하지 않는다**(단위 테스트만으로 100% 여야 한다).

숨기지 않았다는 것을 CI 가 확인한다([`scripts/check-coverage-honesty.mjs`](../scripts/check-coverage-honesty.mjs)):

1. 소스에 커버리지 무시 주석(`v8 ignore`, `istanbul ignore`, `c8 ignore`, `node:coverage ignore`)이 하나도 없다.
2. `vitest.config.ts` 의 `coverage.exclude` 가 `'**/*.d.ts'` 하나뿐이다.
3. `package.json` 의 스크립트가 커버리지 대상을 바꾸는 옵션을 쓰지 않는다.

이 스크립트는 글자를 찾는 단순한 검사다. 마음먹고 돌아가려면 돌아갈 수 있고, 스크립트 자신은 커버리지 대상이 아니다
(`scripts/` 는 저장소 도구). 실수로 들어오는 것을 막는 문이지 검토를 대신하지 않는다 — `vitest.config.ts` 와 이 스크립트를
바꾸는 PR 은 검토에서 따로 본다.

**형만 있는 파일**(인터페이스·형 선언만 있는 `.ts`)은 대상에 들어가지만 변환하면 실행할 문장이 0개라서 보고서에 "빈 파일"로
나오고 비율에 영향을 주지 않는다. 빼는 설정을 두지 않는다 — 그런 파일에 함수나 상수가 생기는 순간 자동으로 세어진다.
(뼈대에서 확인: 불러오지 않는 파일에 함수를 하나 넣으면 0% 로 잡히고 기준 미달로 실패한다.)

### 층별 방법

| 층 | 방법 | 가짜 |
|---|---|---|
| `core` | 지금과 같다 — 바깥은 주입받은 `System` · `ProcessHost` · `fetch` · `WebSocket` 으로만 | `testkit` 의 가짜 System, **127.0.0.1 에만 여는 가짜 Iris-EX**(진행 중인 `test/fake-iris.mjs`), 자식 프로세스가 필요하면 `node` 자신 |
| `studio-core` | 순수 함수. 표로 된 입력 → 기대 출력. 코드 생성은 기대 파일(golden)과 글자 비교 + **생성 결과를 실제 TypeScript 로 형 검사**(node-iris 의 형에 대고) | 없음 |
| `studio-runtime` | node-iris 의 `ChatContext.fromFrame` 으로 만든 진짜 컨텍스트 + 기록용 API | 가짜 `IIrisAPI`, 가짜 시계, 임시 폴더 |
| `backend` | NestJS 의 `Test.createTestingModule` 로 모듈을 조립하고 core 구현을 가짜로 바꾼다. 전송 계층은 메모리 포트 한 쌍으로 | 메모리 `BackendPort`, 가짜 드라이버, 가짜 Iris-EX |
| `ui` · renderer | `@testing-library/react` + jsdom. 화면은 가짜 `RpcClient` 를 받는다 | 가짜 `RpcClient` |
| `desktop` main · preload · backend-host | 로직은 **`electron` 을 인자로 받는 함수**에 둔다(`createMainApp(electronApi, deps)`). 진입 파일은 그 함수를 부르는 몇 줄이고, 테스트에서 `vi.mock('electron')` 으로 불러 실행한다 | 가짜 `app` · `BrowserWindow` · `utilityProcess` · `safeStorage` |

테스트가 하지 않는 일(지금 규칙 그대로): 실제 docker·QEMU 를 부르지 않고, 아무것도 내려받지 않고, 진짜 홈 폴더를 건드리지 않고,
카카오나 실제 Iris 에 연결하지 않는다.

### e2e — Playwright 로 Electron 띄우기

- `playwright-core` 의 `_electron.launch()` 로 포장 전 앱을 띄운다([`apps/desktop/e2e/smoke.mjs`](../apps/desktop/e2e/smoke.mjs)).
  Linux CI 에서는 `xvfb-run`. Chromium sandbox 를 끄지 않고 돌린다(Ubuntu 실행기에서는 사용자 네임스페이스 제한만 푼다).
- 백엔드는 진짜, 그 아래는 가짜: 드라이버는 환경 변수로 고른 가짜 드라이버, Iris-EX 는 `testkit` 의 가짜 서버.
- 보는 것: 창이 뜬다 → `app.ping` 왕복 → (기능이 생기는 대로) 처음 실행 흐름, 기능 만들기 → 코드 생성 → 손수정 감지,
  샌드박스. **보안 설정도 여기서 한 번 더 확인**한다: 화면에서 `require`·`process` 가 없고, 바깥 주소로의 탐색이 막힌다.
- 지금 있는 것은 앞의 둘과 보안 확인이다: 창 → preload → MessagePort → utilityProcess 의 NestJS 까지 `app.ping` 왕복, 화면에
  `require` · `process` 없음, 인라인 스크립트와 바깥 요청이 CSP 로 막힘, 바깥 주소로 이동·새 창 막힘, 창 설정 값,
  백엔드 프로세스를 죽이면 화면이 연결 끊김을 알아차리고 main 이 다시 띄워 다시 이어짐, 화면이 받는 상태에 비밀값이 없음,
  고르기 창의 종류 검사, 두 번째 실행은 바로 끝남, 끝낼 때 창 위치를 남김.
- e2e 는 "붙였을 때 돈다"를 보는 것이고, 커버리지 숫자에는 들어가지 않는다.

### 디자인 규칙 지키기

"배차 전표" 규칙에서 벗어나지 않게 세 겹으로 막는다.

1. **형으로**: `@iris-box/ui` 부품의 선택지가 규칙을 담는다. 상태색 `Tone` 에는 `accent` 가 없다(주황은 상태색이 아니다).
   버튼은 `ink` / `line` / `accent` 뿐이다.
2. **검사 스크립트로**(`scripts/check-design-rules.mjs`, [WP-10](WORK-BREAKDOWN.md#wp-10)): `apps/desktop/src/renderer` 와
   `packages/ui/src` 의 `.tsx` 에서 다음을 찾으면 실패한다 — 색 값 직접 쓰기(`#rgb`, `rgb(`, `hsl(`), `style={{ … }}` 안의
   색·글꼴·모서리, `border-radius` 가 0 이 아닌 값(상태 점의 `999px` 만 예외), `box-shadow`, 토큰에 없는 `var(--…)`.
   CSS 는 `packages/ui/src` 에만 둔다(화면 폴더에 `.css` 가 있으면 실패).
3. **화면 비교로**: Playwright 로 주요 화면(홈, 기능 목록, 기능 편집, 샌드박스, "직접 수정됨" 카드, 빈·오류·불러오는 중 상태)을
   밝은·어두운 테마로 찍어 저장소의 기준 그림과 비교한다. 글꼴 렌더링이 운영체제마다 달라 **Linux CI 에서만** 찍고 비교한다.
   화면은 가짜 `RpcClient` 로 고정된 데이터를 받는다. 기준 그림을 바꾸는 PR 은 그림이 diff 에 보이므로 검토에서 걸린다.
   **지금 있는 것**: 부품 모음(`packages/ui/test/gallery`)을 Electron 의 Chromium 으로 찍는 6장(모음 전체·서랍·모달 × 밝은·어두운),
   실행 화면(WP-12: 홈 정상·빈, 처음 설정 3단계, 화면 보기, 설정 × 밝은·어두운) 10장과
   `desktop (ubuntu-latest)` 작업의 비교([`apps/desktop/e2e/visual.mjs`](../apps/desktop/e2e/visual.mjs)). Studio 화면(WP-13)의 그림은 그 화면이
   생길 때 더한다. 기준 그림을 고치는 법: [`apps/desktop/e2e/visual/README.md`](../apps/desktop/e2e/visual/README.md).

주기적으로 [status.jr.delivery](https://status.jr.delivery) (같은 규칙으로 만든 공개 화면)와 나란히 놓고 눈으로 비교한다 —
자동화하지 않는다.

---

## 9. CI/CD

### 워크플로

| 워크플로 · 작업 | 언제 | 하는 일 | 필수 |
|---|---|---|---|
| `CI` · `test (22)` `test (24)` `test (26)` | PR, main | `npm ci` → 형 검사(`tsc -b` + 테스트 형 검사) → lint → 서식 검사 → 커버리지 정직성 검사 → 패키지 테스트. 24 에서만 커버리지(lcov)를 재고 기준 미달이면 실패. 이미지·게스트 셸 문법, CLI help(빌드 없이) | **필수** (이름을 바꾸지 않는다) |
| `CI` · `codecov` | 위가 끝난 뒤 | 두 lcov 를 올린다 | — |
| `CI` · `desktop (ubuntu-latest / windows-latest / macos-latest)` | PR, main | Electron 바이너리 받기 → 화면·main·백엔드 빌드 → e2e(ubuntu 는 `xvfb-run`). 화면 비교는 [WP-11](WORK-BREAKDOWN.md#wp-11) 에서 더한다 | 있음. **아직 필수가 아니다** — 안정되면 `desktop (ubuntu-latest)` 를 필수로 올린다(ruleset 변경은 그때) |
| `Visual baseline update` | PR 에 `update-visual` 라벨(같은 저장소 PR, 쓰기 권한자) | 화면을 찍어(읽기 권한) 달라진 기준 그림 PNG 만 검사해 PR 브랜치에 커밋(`contents: write`, PR 코드 실행 없음) → 봇 계정으로 PR 을 닫았다 열어 검사를 다시 부름 → 라벨 뗌. [`apps/desktop/e2e/visual/README.md`](../apps/desktop/e2e/visual/README.md) | — |
| `CodeQL` · `Analyze (javascript-typescript)` `Analyze (actions)` | PR, main, 매주 | 그대로. TypeScript 도 같은 언어 묶음이라 설정을 바꾸지 않는다 | **필수** |
| `Scorecard` | main, 매주 | 그대로 | — |
| `AI review` | PR | 그대로. 검토 기준 글은 아직 저장소를 "의존성 없는 CLI"로 설명한다 — 새 구조(패키지, 의존성 표, 커버리지 범위)에 맞게 고치는 일은 **소유자가 한다**(검토받는 쪽이 검토 기준을 고치지 않는다) | 승인 1건 필수 |
| `Release` | `v*` 태그 | 아래 | [WP-14](WORK-BREAKDOWN.md#wp-14) |

Node 는 22 · 24 · 26 (지금과 같음). 데스크톱 빌드는 Electron 이 자기 Node 를 쓰므로 호스트 Node 는 24 하나로 한다.

### 시간 목표

| 작업 | 목표 | 넘으면 |
|---|---|---|
| `test (N)` | 4분 이하 | 테스트를 패키지별로 나눠 병렬로 |
| `desktop (os)` | 12분 이하 | e2e 를 ubuntu 에서만, 다른 운영체제는 빌드와 "창이 뜬다"만 |
| `CodeQL` | 10분 이하 | — |
| PR 전체 | 15분 이하 | — |

### 릴리스

1. `v*` 태그 → 운영체제별 작업이 electron-builder 로 설치 파일을 만든다(서명 비밀값이 있으면 서명·공증).
2. 모든 파일의 `SHA256SUMS` 를 만든다.
3. `actions/attest-build-provenance` 로 설치 파일의 빌드 출처 증명을 만든다(`gh attestation verify` 로 확인할 수 있다).
4. **초안** 릴리스를 만들고 파일을 올린다. 공개는 소유자가 직접 누른다.
5. npm (`iris-box`, 런타임): `npm publish --provenance`. 지금은 OTP 가 필요해 소유자가 직접 한다. OIDC 신뢰 게시로 바꿀지는 소유자 결정.

릴리스 작업의 권한은 그 작업에만 준다(`contents: write`, `id-token: write`, `attestations: write`). 서명 비밀값은 `release`
환경에 두고 태그에서만 쓸 수 있게 한다.

---

## 10. 의존성 목록과 이유

"런타임"은 배포물에 들어가는 것, "개발"은 저장소에서만 쓰는 것이다. 새 의존성을 더하는 PR 은 이 표에 줄을 더한다.

| 패키지 | 쓰는 곳 | 종류 | 이유 | 설치 스크립트 |
|---|---|---|---|---|
| `typebox` | studio-core, contract | 런타임 | 스키마 하나로 JSON Schema 파일·형·검사를 함께. 의존성 없음, `eval` 없이 검사 가능 | 없음 |
| `js-tokens` | studio-core | 런타임 | 손수정 감지의 정규화 해시에 쓰는 토큰 나누기. 의존성 없음, 수 KB. TypeScript 컴파일러(수십 MB)를 앱에 싣지 않으려는 것 | 없음 |
| `@nestjs/common` `@nestjs/core` `@nestjs/microservices` | backend | 런타임 | 소유자 결정(NestJS). 모듈·주입·수명 주기·패턴 처리기. HTTP 플랫폼은 싣지 않는다 | 없음 |
| `reflect-metadata` `rxjs` | backend | 런타임 | NestJS 가 요구 | 없음 |
| `react` `react-dom` | ui, desktop | 런타임 | 소유자 결정 | 없음 |
| `lucide-react` | desktop (화면) | 런타임 | 사이드바와 상태 표시의 선 아이콘(가독성). kochat-web 과 같은 묶음. 아이콘을 하나씩 이름으로 가져와 빌드가 쓰는 것만 싣는다(`sideEffects: false`). ISC — 설정 > 오픈 소스 라이선스 목록(`licenses.data.ts`)에 들어간다. 의존성 없음 | 없음 |
| `electron` | desktop | 개발(포장할 때 앱에 들어감) | 소유자 결정 | **있음**(바이너리 받기) — `.npmrc` 로 막고 데스크톱 작업에서만 명시적으로 실행 |
| `vite` `@vitejs/plugin-react` | desktop | 개발 | 소유자 결정. 화면 빌드와 개발 서버 | 없음 |
| `typescript` (6.x) | 전체 | 개발 | 형 검사와 빌드. 6.x 인 이유: typescript-eslint 가 아직 7 을 지원하지 않고, 다른 저장소(node-iris)와 같은 판 | 없음 |
| `vitest` `@vitest/coverage-v8` | 전체 | 개발 | [8장](#8-테스트와-커버리지-100) | 없음 |
| `jsdom` `@testing-library/react` `@testing-library/dom` | ui, desktop | 개발 | React 부품 테스트 | 없음 |
| `eslint` `typescript-eslint` `eslint-plugin-react-hooks` `globals` | 전체 | 개발 | 의존 방향 강제와 일반 규칙 | 없음 |
| `prettier` | 전체 | 개발 | 서식. 설정은 node-iris 와 같다 | 없음 |
| `@types/node` `@types/react` `@types/react-dom` | 전체 | 개발 | 형 | 없음 |
| `electron-builder` (26.18.0 고정) | desktop | 개발 | 설치 파일(dmg · NSIS · deb · AppImage)과 fuse 고정, macOS 임시 서명([7장](#7-포장과-배포), [RELEASING.md](RELEASING.md)). 딸린 의존성에 npm audit 의 moderate 경고(glob · minimatch, 포장할 때만 씀)가 있다 | `electron-winstaller` 에 있음(Squirrel.Windows 용, 쓰지 않음) — `.npmrc` 로 막혀 실행되지 않는다 |
| `@electron/fuses` (1.8.0 고정) | desktop | 개발 | 포장한 앱의 fuse 를 읽어 문서의 표와 같은지 확인(`apps/desktop/build/check-fuses.mjs`). electron-builder 가 이미 쓰는 판과 같다 | 없음 |
| `npm` (11.21.3 고정 — Electron 45 의 Node 24.23 과 함께 나오는 판) | desktop | 런타임(파일 — `resources/npm`) | 봇 의존성 설치·빌드. 앱에 묶지 않고 `apps/desktop/build/stage.mjs` 가 설치 파일의 `resources/npm` 으로 옮긴다. Artistic-2.0, 함께 든 의존성은 각자의 고지문과 함께. 저장소의 `node_modules/.bin/npm` 이 생겨 저장소 안의 `npm run` 스크립트가 부르는 `npm` 도 이 판이 된다 | 없음 (함께 든 의존성 포함) |
| `playwright-core` | desktop | 개발 | e2e 에서 Electron 을 띄워 조작. 브라우저를 받지 않는 `-core` 만 쓴다 | 없음 |
| `@delivery-junior/node-iris` (1.9.0 고정) | studio-core | 개발 | 테스트에서만: 생성 코드를 실제 node-iris 의 형에 대고 형 검사한다(WP-05). 소스는 import 하지 않는다(의존 방향 규칙) | 없음 — 딸린 의존성 포함, 잠금 파일의 `hasInstallScript` 로 확인 |
| `ws` (^8.23.1) | studio-runtime | 런타임 (봇 프로젝트에 설치됨) | `studio.onNicknameChange` 가 Iris-EX 의 `/ws` 에 따로 붙는다. 토큰을 `Authorization` 헤더로 보내고 연결 실패의 HTTP 상태를 읽으려고 쓴다(Node 의 전역 WebSocket 은 둘 다 표준 API 가 없다). node-iris 가 이미 같은 판을 의존성으로 가지므로 봇 프로젝트에 새로 생기는 패키지는 없다. MIT, 의존성 없음 | 없음 |
| 글꼴 파일 Pretendard 1.3.9 (가변 woff2) · JetBrains Mono (가변 woff2, latin · latin-ext) | ui | 런타임(파일) | 화면 글꼴을 앱에 넣고 CDN 을 쓰지 않는다. npm 패키지가 아니라 `pretendard@1.3.9` · `@fontsource-variable/jetbrains-mono@5.3.1` 에서 고치지 않고 꺼낸 파일과 SIL OFL 1.1 고지문(`packages/ui/src/fonts/`). sha256 은 `fonts.css` 에 적었다 | 해당 없음 |

나중에 그 작업에서 더할 것(뼈대에는 없다): `electron-updater`(서명을 붙이고 자동 갱신을 켜기로 할 때 — 지금은 알림만이라 넣지 않았다, WP-14),
`@delivery-junior/node-iris` 를 studio-runtime 의 peer·개발 의존성으로(WP-06).

쓰지 않기로 한 것: `express` 계열(포트를 열지 않음), `class-validator` · `class-transformer`(계약의 스키마가 대신함),
상태 관리·UI 프레임워크·차트 라이브러리("가볍게"), `ts-morph` 같은 AST 도구(손코드를 해석하지 않음), `electron-vite` 같은
묶음 도구(Vite 설정 두 개면 된다).

---

## 지금 있는 것

| 항목 | 상태 |
|---|---|
| 이 문서, [STUDIO.md](STUDIO.md), [WORK-BREAKDOWN.md](WORK-BREAKDOWN.md) | 있음 (계획) |
| 기능 모델: TypeBox 원본([`model.ts`](../packages/studio-core/src/api/model.ts))과 거기서 만든 JSON Schema ([`schema/`](../packages/studio-core/schema)) | 있음. 예제 다섯 개와 거절해야 하는 예 열 개를 테스트가 확인 |
| 워크스페이스 뼈대: 패키지 8개 + 앱 1개의 자리, 인터페이스 파일(`src/api/`), 호출 계약(`packages/contract`), 의존 방향 lint, 두 번째 커버리지 문 | 있음. 영역마다의 구현은 아래 줄들 |
| `@iris-box/ui` 의 토큰(CSS)·글꼴과 WP-10 의 부품 전부, 디자인 규칙 검사(`scripts/check-design-rules.mjs`, 같은 검사를 테스트가 CI 에서 돌린다), 부품 모음(`packages/ui/test/gallery`) | 있음 (jsdom 테스트, 대비 계산 테스트). 부품 모음을 Linux 의 Chromium 에서 기준 디자인 페이지와 나란히 찍어 눈으로 비교했다. 실행 화면(WP-12)·Studio 화면(WP-13)이 이 부품을 쓴다 |
| 포장·릴리스: [`apps/desktop/electron-builder.yml`](../apps/desktop/electron-builder.yml), `.github/workflows/release.yml` (WP-14) | 있음. 포장에 닿는 PR 과 `app-v*` 태그마다 linux-x64 · mac-arm64 · mac-x64 · win-x64 를 포장하고, 포장한 앱을 띄워 보고, 시스템 Node 없이 봇을 설치·빌드·실행해 본다(GitHub 실행기). 태그는 **초안** 릴리스를 만든다 — 시험판 `0.0.1-rc.1`·`rc.2` 는 아직 공개 전. 순서는 [RELEASING.md](RELEASING.md) |
| Iris-EX 클라이언트·MCP 서버 핵심의 TypeScript 구현 | 있음 (`packages/core/src/{iris,mcp}`, [WP-01](WORK-BREAKDOWN.md#wp-01)). 단위 테스트 100%, MCP 는 옛 `lib/mcp` 로 기록한 세션과 글자 단위로 같음을 테스트가 확인. `iris-box mcp` 명령도 이것을 쓴다(WP-02). 실제 Iris-EX 에 대고 확인한 것은 없음 |
| 드라이버·CLI 의 TypeScript 구현 | 있음 (`packages/core/src/{host,driver}`, `packages/cli`, [WP-02](WORK-BREAKDOWN.md#wp-02)). `bin/iris-box.mjs` 가 이것을 빌드 없이 부르고, 옛 `lib/` `test/` 는 지웠다. direct·vm 드라이버를 `RuntimeDriver` 로도 감쌌다(데스크톱용). 두 드라이버의 `openAdb`, vm 의 `backup`/`restore`, `logs` 의 흘려 읽기(`-f`)도 있고 실기에서 돌려 봤다([VERIFICATION.md](VERIFICATION.md#새-cli-로-처음-돌려-본-명령-2026-12-07-core-남은-것)). 단위 테스트 100%, 새 CLI 가 옛 `lib/cli.mjs` 로 기록한 82개 시나리오와 같은 종료 코드·출력·docker/QEMU 인자를 내는지 테스트가 비교한다(일부러 바꾼 것: Iris-EX APK 고정 해시, 바깥으로 열린 주소 경고) |
| 최소 실행 틀: Electron 창 하나 + preload + utilityProcess 의 NestJS 백엔드 + 둘을 잇는 MessagePort 전송, `app.ping` 왕복 | 있음. 단위 테스트 100% + CI 의 e2e(세 운영체제의 GitHub 실행기에서 포장 전 앱을 띄움). 포장한 앱의 기동은 위 포장 작업이 확인 |
| 화면 틀: 사이드바(STUDIO.md 7장의 순서), 위 막대(백엔드 상태 점, 테마), 백엔드 상태 띠(다시 시작 중·멈춤, 비밀값 보호가 약함), 상태 하나로 길 찾기 | 있음 (jsdom 테스트, e2e 에서 화면 옮기기). 홈·화면 보기·설정은 실행 화면(WP-12), 기능·샌드박스·로그는 Studio 화면(WP-13), 나머지는 자리 표시 |
| 실행 화면(WP-12): 처음 설정 7단계, 홈, 화면 보기, 설정(테마·실행 방식·연결과 지문 확인·허용 주소·비밀값 보호·편집기·오픈 소스 라이선스) | 있음. 가짜 `RpcClient`(계약의 스키마로 입출력 검사)로 jsdom 테스트 100%, 화면 비교 그림. **실제 백엔드 처리기와 붙여 확인한 것은 e2e 의 연결·대기 안내뿐이다** — 실제 docker·VM 을 켜는 흐름은 데스크톱에서 돌려 본 적이 없다. 백엔드에 아직 없는 메서드는 "아직 없음" 안내를 보인다. 허용 주소 확인은 백엔드가 기억하고(`studio.acknowledgeAllowedHosts`, 확인 전이면 `bot.start` 가 거절) 화면은 `studio.project` 의 `allowedHostsAcknowledged` 로만 판단한다 |
| 백엔드 runtime · iris 처리기와 데스크톱 연결: backend-host 가 core 의 드라이버(`createRuntimeDrivers`)·내려받기·화면 보기(scrcpy, `createProcessHost`)·Iris-EX 클라이언트를 꽂고, 고른 APK 경로는 main → backend-host 의 표로만 오가며, `runtime.up` 뒤 그 인스턴스를 `local` 접속 정보로 등록(토큰은 비밀값 통로로) | 있음. 단위 테스트 100%(가짜 드라이버, 127.0.0.1 의 가짜 Iris-EX). **실제 docker·VM·Iris-EX 로 데스크톱에서 켜 본 적은 없다.** 데스크톱이 띄운 인스턴스의 토큰은 SecretStore(main 의 safeStorage)에만 두고 드라이버에 넘긴다 — `<설정 폴더>/.env` 에는 토큰이 없고, 예전 `.env` 에 남은 토큰은 처음 쓸 때 옮긴 뒤 지운다. 비밀값을 암호화할 수 없는 컴퓨터에서는 이 인스턴스를 켤 수 없다(config 오류). 이미지 만들기·켜기·끄기의 docker 명령은 백엔드를 막지 않는 자식 프로세스로 돈다 |
| 검증·문구 엔진·코드 생성·손수정 감지(WP-04·05), Studio 런타임(WP-06), studio·bot 처리기(WP-09) | 있음. 단위 테스트 100%. Studio 는 새 봇 프로젝트 만들기(새 폴더)와 이미 있는 프로젝트 열기(`studio.createProject` · `studio.openProject`), 새 프로젝트의 `vendor/` 에 앱에 든 Studio 런타임 묶음(`.tgz`) 넣기([STUDIO.md 3장](STUDIO.md#3-만들어지는-프로젝트)). 봇은 앱에 든 Node·npm(기본) 또는 이 컴퓨터의 Node.js 로 설치·빌드·실행(`bot.runner` · `bot.setRunner`, [4장](#4-프로세스-구성)). 묶음으로 만든 프로젝트를 빌드·실행하고 샌드박스로 답을 보는 끝에서 끝 시험이 있다. **실제 Iris-EX·카카오톡과는 미확인** |
| 가상화 가속과 Windows 의 vm 제어 채널: `runtime.accelerator` · `runtime.enableAccelerator`, `runtime.controlChannel` · `runtime.setControlChannel`, 설정·처음 설정 점검 화면의 두 칸, CLI 의 `iris-box accel [enable]` · `iris-box init --tcp-control` | 있음. 단위 테스트 100%, 화면 비교. `accel` 은 Linux 에서만 실행. **Windows·macOS 에서는 아무도 돌려 보지 않았다** (절차: [WINDOWS-TEST.md](WINDOWS-TEST.md), [MACOS-TEST.md](MACOS-TEST.md)) |
| main 의 나머지: 백엔드 다시 띄우기(60초 안 3번, 1·2·4초 뒤)와 상태 채널, 앱 하나만, 창 위치 기억, 트레이(열기·실행 상태·안드로이드 중지·종료), 비밀값(safeStorage, `secrets.json`)과 main ↔ 백엔드 제어 통로, 파일 고르기 창과 표(grant), 보낸 쪽 확인, 끝낼 때 백엔드를 기다림 | 있음. 단위 테스트 100% + e2e(포장 전 앱). `safeStorage` 는 가짜로만 확인했다 — 실제 키체인(macOS Keychain, Windows DPAPI, Linux libsecret)에 쓰고 읽어 본 적은 없다(CI 의 Linux 실행기는 암호화를 쓸 수 없는 환경). 비밀값 통로는 backend-host 가 백엔드의 저장소 자리에 `channelSecretStore` 로 잇는다. e2e 가 화면에서 넣은 접속 토큰이 main 으로만 가고 화면으로 돌아온 봉투·DOM·로그·설정 폴더의 파일·프로세스 출력에 글자 그대로 없음을 확인한다(암호화할 수 없는 환경에서는 저장하지 않고 config 오류 한 문장). 창 닫기·끝내기 판단(실행 중이면 백그라운드에 남기, 끝낼 때 묻기, 운영체제 종료)은 단위 테스트로만 확인했다 — 실제 트레이·메뉴 막대·묻기 창을 Mac·Windows·Linux 실기에서 본 적은 아직 없다 |
| 갱신 확인 (WP-14) | 있음 — **알림만**: 시작할 때와 24시간마다 GitHub Releases 를 보고 새 판이면 트레이·알림으로 알리고 Releases 페이지를 연다(끌 수 있음). 받거나 설치하지 않는다 |
| 서명, 자동 갱신 | **없음** |
| 실제 컴퓨터에서의 확인 | 이 문서가 새로 정한 것(앱, Studio, 패키지 구조) 가운데 실기에서 확인한 것은 **없음**. 소유자가 앱으로 따라 할 절차는 [MACOS-TEST.md](MACOS-TEST.md) · [WINDOWS-TEST.md](WINDOWS-TEST.md). CLI 의 두 드라이버 확인 결과는 [VERIFICATION.md](VERIFICATION.md) 에 있다 |
