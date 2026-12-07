# 작업 묶음 — 데스크톱 앱과 Studio

> **실기 확인 전입니다.** 아래는 구현을 나눈 계획입니다. 끝난 묶음은 이 문서에서 지우지 않고 "끝남"으로 표시합니다.
> 2026-12-07 현재 WP-01~14 모두 첫 구현이 main 에 병합되었습니다(아래 "지금 시작" 칸은 계획할 때의 순서입니다). 무엇이 있는지는
> [ARCHITECTURE.md 의 "지금 있는 것"](ARCHITECTURE.md#지금-있는-것), 실기에서 확인한 것은 [VERIFICATION.md](VERIFICATION.md) 에만 있습니다.

> **English summary** — The implementation plan for [ARCHITECTURE.md](ARCHITECTURE.md) and [STUDIO.md](STUDIO.md), cut into
> 14 work packages sized for one contributor (or one coding agent) each. Every package owns a set of directories that no
> other package touches, implements interfaces that already exist under `src/api/` or `packages/contract/`, and must land with
> 100% coverage of what it adds. Eight packages can start immediately (including the first half of the `lib/` move, now that
> the MCP server and the direct-driver verification are merged); the second half waits for the vm driver prototype.

## 읽는 법

- 묶음 하나는 한 사람(또는 코딩 에이전트 하나)이 맡는 크기다. PR 은 여러 개로 나눠도 된다.
- **소유 폴더** 는 그 묶음만 고친다. 다른 묶음의 폴더는 읽기만 한다.
- **공유 약속** 은 아무 묶음도 자기 PR 안에서 고치지 않는다. 고쳐야 하면 그것만 담은 작은 PR 을 따로 먼저 올린다
  (제목에 `api:`). 공유 약속은 다음이다:
  - `packages/*/src/api/**`, `packages/*/src/index.ts`, `packages/contract/**`, `packages/studio-core/schema/**`
  - 최상위 설정: `package.json`, `package-lock.json`, `tsconfig*.json`, `vitest.config.ts`, `eslint.config.mjs`, `.npmrc`, `.github/**`
  - 각 패키지의 `package.json`, `tsconfig.json`
- **의존성 추가**: 뼈대가 대부분 미리 넣어 두었다. 묶음에 "더할 의존성"이 적혀 있으면 그 묶음이 `package.json` 과
  `package-lock.json` 을 고쳐도 된다(그것만 담은 커밋으로). 그 밖의 의존성은 먼저 이슈로 논의하고
  [ARCHITECTURE.md 의 의존성 표](ARCHITECTURE.md#10-의존성-목록과-이유)에 줄을 더한다.
- **모든 묶음에 공통인 완료 조건**
  1. `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run check:coverage-honesty` 통과.
  2. `npm run coverage:packages` 가 줄·분기·함수·문장 100% (무시 주석·제외 없이). 옮기기 전까지 `npm run coverage:legacy` 도 100%.
  3. 테스트는 실제 docker·QEMU 를 부르지 않고, 아무것도 내려받지 않고, 진짜 홈 폴더를 건드리지 않고, 카카오나 실제 Iris 에 연결하지 않는다.
  4. 문서가 코드와 맞다. 실기에서 확인하지 않은 것을 "된다"고 적지 않는다. 확인한 것은 [VERIFICATION.md](VERIFICATION.md) 에만.
  5. 화면에 보이는 글은 한국어, [STUDIO.md 의 글 규칙](STUDIO.md#글)을 따른다.

## 한눈에

| # | 묶음 | 소유 폴더 | 먼저 끝나야 하는 것 | 지금 시작 |
|---|---|---|---|---|
| [WP-01](#wp-01) | core 옮기기 1: 실행 환경 · Iris-EX 클라이언트 · MCP · testkit | `packages/core/src/{host,iris,mcp}`, `packages/testkit` | — (MCP 와 direct 실기 확인은 병합됨) | 예 — `iris` · `mcp` · `testkit` 부터. `host` 는 vm 드라이버 시제품이 `lib/system.mjs` · `doctor.mjs` 를 고칠 수 있으므로 마지막에 |
| [WP-02](#wp-02) | core 옮기기 2: 드라이버 · CLI · 옛 것 지우기 | `packages/core/src/driver`, `packages/cli`, `bin/`, (삭제) `lib/` `test/` | WP-01, vm 드라이버 시제품 병합 | **끝남** |
| [WP-03](#wp-03) | 내려받기 · 화면(scrcpy) | `packages/core/src/{artifacts,screen}` | — | 예 |
| [WP-04](#wp-04) | 문구 엔진 · 검증 | `packages/studio-core/src/{template,validate}` | — | 예 |
| [WP-05](#wp-05) | 코드 생성 · 손수정 감지 · 프로젝트 틀 | `packages/studio-core/src/{codegen,managed}`, `packages/studio-core/templates` | — | 예 |
| [WP-06](#wp-06) | Studio 런타임 | `packages/studio-runtime` | WP-04 (문구 엔진. 인터페이스로 먼저 시작할 수 있음) | 예 |
| [WP-07](#wp-07) | 백엔드 기반: 전송 · app 영역 · 로그 | `packages/backend/src/{transport,app,logging}` | — | 예 |
| [WP-08](#wp-08) | 백엔드: runtime · iris 영역 | `packages/backend/src/{runtime,iris}` | WP-07 (구현은 가짜 core 로 먼저, 진짜 연결은 WP-01·02·03 뒤) | WP-07 뒤 |
| [WP-09](#wp-09) | 백엔드: studio · bot 영역 | `packages/backend/src/{studio,bot}` | WP-07, WP-04, WP-05 | WP-07 뒤 |
| [WP-10](#wp-10) | 디자인 부품 · 디자인 규칙 검사 | `packages/ui`, `scripts/check-design-rules.mjs` | — | 예 |
| [WP-11](#wp-11) | 데스크톱 틀: main · preload · backend-host · 화면 틀 · e2e | `apps/desktop/src/{main,preload,backend-host}`, `apps/desktop/src/renderer/{shell,rpc}`, `apps/desktop/e2e` | WP-07 (ping 까지만 있으면 됨) | 예 (WP-07 과 함께) |
| [WP-12](#wp-12) | 화면: 처음 실행 · 홈 · 화면 보기 · 설정 | `apps/desktop/src/renderer/runtime` | WP-10, WP-11 | 그 뒤 |
| [WP-13](#wp-13) | 화면: Studio (기능 · 편집 · 샌드박스 · 로그) | `apps/desktop/src/renderer/studio` | WP-10, WP-11 | 그 뒤 |
| [WP-14](#wp-14) | 포장 · 릴리스 · 갱신 | `apps/desktop/build`, `apps/desktop/electron-builder.yml`, `.github/workflows/release.yml` | WP-11 | 그 뒤 |

```
지금:      WP-01   WP-03   WP-04   WP-05   WP-06   WP-07 ─┬─ WP-08        WP-10 ─┐
             │               │       │       ▲      │     └─ WP-09 ◀ 04·05       ├─ WP-12
             │               └───────┴───────┘      └─ WP-11 ───────────────────┬┴─ WP-13
vm 병합 뒤:  └─ WP-02                                                            └─ WP-14
```

화면 묶음(WP-12·13)은 백엔드 묶음(WP-08·09)을 기다리지 않는다 — 계약(`packages/contract`)이 이미 있으므로 가짜 `RpcClient` 로 만든다.

---

## WP-01

**core 옮기기 1 — 실행 환경, Iris-EX 클라이언트, MCP, testkit**

- **목표**: `lib/` 의 드라이버 아닌 부분을 TypeScript 로 옮긴다. 동작은 바꾸지 않는다.
  [옮기는 순서](ARCHITECTURE.md#3-옮기는-순서-lib--packages)의 2단계.
- **소유 폴더**: `packages/core/src/host/`, `packages/core/src/iris/`, `packages/core/src/mcp/`,
  `packages/core/test/{host,iris,mcp}/`, `packages/testkit/`
- **구현할 인터페이스**: [`System` · `ProcessHost`](../packages/core/src/api/system.ts)(`createSystem`, `createProcessHost`),
  [`SecretStore`](../packages/core/src/api/config.ts)(0600 파일 구현), [`IrisExClient` · `IrisExClientFactory`](../packages/core/src/api/iris-ex.ts),
  [`McpServerFactory`](../packages/core/src/api/mcp.ts), [`FakeSystem` · `FakeIris`](../packages/testkit/src/index.ts)
- **옮기는 것**: `lib/system.mjs` `errors.mjs` `envfile.mjs` `doctor.mjs` → `host/`. `lib/mcp/iris.mjs` → `iris/`(경로 정책을
  `mcp` / `studio` 둘로 넓히고, 형이 있는 메서드를 얹는다). `lib/mcp/{jsonrpc,send,tools,server,stdio}.mjs` → `mcp/`.
  `test/helpers.mjs` · `test/fake-iris.mjs` → `testkit/`. 로그 가림(`redact(text, secrets)`)을 `host/` 에 새로 둔다.
- **완료 확인**
  - 옮긴 파일마다 옛 테스트와 같은 경우를 vitest 로 가진다(경우 수가 줄지 않는다).
  - `IrisExClient` 로 `/aot` `/query` `/decrypt` `DELETE /chat/logs` `/process-command` 를 부를 방법이 없다 — 형으로도(메서드 없음)
    실행 중에도(정책이 요청을 만들기 전에 거절, 가짜 Iris 의 요청 기록이 0건).
  - 64비트 ID 가 문자열로 보존된다(가짜 Iris 가 JSON 숫자로 줘도).
  - `testkit` 의 가짜 서버는 `127.0.0.1` 에만 연다.
- **건드리지 않는 것**: `lib/`, `test/`, `bin/` (복사만 하고 원본은 둔다. 지우는 것은 WP-02), `packages/core/src/driver/`.
- **먼저 끝나야 하는 것**: 없음 — MCP(`lib/mcp/`)와 direct 드라이버 실기 확인은 main 에 병합되었다. 순서는 `iris` → `mcp` → `testkit` → `host`.
  옮긴 파일은 그때부터 `lib/` 쪽을 얼린다(고쳐야 하면 양쪽을 함께). `host`(`system` · `doctor`)는 vm 드라이버 시제품이 고칠 수 있으므로
  그 병합을 보고 마지막에 옮긴다.
- **위험**: 옮기는 동안 `lib/` 가 또 바뀐다 → 시작할 때의 커밋을 PR 에 적고, 병합 전에 그 뒤의 `lib/` 변경을 다시 본다.

## WP-02

**core 옮기기 2 — 드라이버, CLI, 옛 것 지우기** — **끝남** (실기 확인은 [VERIFICATION.md](VERIFICATION.md) 의 기록만 믿는다)

- **목표**: direct · vm 드라이버를 `RuntimeDriver` 로 맞추고, CLI 를 `packages/cli` 로 옮긴 뒤 `lib/` 를 없앤다. 3단계.
- **소유 폴더**: `packages/core/src/driver/`, `packages/core/test/driver/`, `packages/cli/`, `bin/`, 그리고 **지울 것** `lib/`, `test/`
- **구현할 인터페이스**: [`RuntimeDriver` · `DriverSelector`](../packages/core/src/api/driver.ts),
  [`CliCommands`](../packages/cli/src/index.ts)
- **공유 약속을 고쳐도 되는 곳**(이 묶음만): `packages/core/src/api/driver.ts`(시제품의 실제 모양에 맞추기 — `api:` PR 로 먼저),
  최상위 `package.json` 의 `*:legacy` 스크립트와 `engines`(`>=22.18.0`), `.github/workflows/ci.yml` 의 옛 CLI 단계, `codecov.yml`.
- **완료 확인**
  - `node bin/iris-box.mjs help` 가 빌드 없이 돈다. 지금 있는 모든 명령(+ `mcp`)이 같은 인자·같은 출력·같은 종료 코드로 돈다 —
    옛 `test/cli.test.mjs` 의 경우를 그대로 옮겨 확인한다.
  - `doctor` 가 direct 를 쓸 수 없으면 vm 을 본다(`DriverSelector`).
  - `lib/` `test/` 와 옛 커버리지 문이 **같은 PR 에서** 사라진다. 그 PR 의 `coverage:packages` 는 100%.
  - README · CONTRIBUTING · DESIGN 의 "CLI 구조" 표가 새 위치를 가리킨다.
- **건드리지 않는 것**: `image/`, `compose.yaml`(경로만 참조), 다른 패키지.
- **먼저 끝나야 하는 것**: WP-01, vm 드라이버 시제품 병합.
- **위험**: 시제품의 드라이버 모양이 뼈대 초안과 다르다 → 초안이 틀린 것이다. 시제품에 맞춘다. 실기 확인 결과가 코드를 바꾼다 →
  그 변경이 병합된 뒤에 옮긴다.

## WP-03

**내려받기와 화면(scrcpy)**

- **목표**: 처음 실행 때 받는 것들을 안전하게 받고, scrcpy 로 화면을 연다.
- **소유 폴더**: `packages/core/src/artifacts/`, `packages/core/src/screen/`, `packages/core/test/{artifacts,screen}/`
- **구현할 인터페이스**: [`ArtifactStore`](../packages/core/src/api/artifacts.ts), [`ScreenViewer`](../packages/core/src/api/screen.ts).
  쓰는 것: `System`, `ProcessHost`, `RuntimeDriver.openAdb()`(가짜로).
- **완료 확인**
  - 받은 파일의 SHA-256 이 다르면 설치 위치에 아무것도 남지 않는다. 받다 끊기면 임시 파일을 지운다. `https:` 가 아닌 주소는 거절한다.
  - 압축을 풀 때 경로를 벗어나는 항목(`../`, 절대 경로, 심볼릭 링크)을 거절한다.
  - `ScreenViewer.open()` 은 adb 를 `127.0.0.1` 로만 열고, scrcpy 가 끝나면(정상·비정상 모두) adb 를 닫는다.
  - 목록(`required()`)은 운영체제·CPU 에 맞는 것만 준다. **목록의 실제 주소·해시는 비워 두지 않고 "미정" 표시로 실패하게** 한다
    (검증된 값이 생길 때까지 내려받기가 실수로 돌지 않게).
- **건드리지 않는 것**: `driver/`(가짜 드라이버는 테스트 폴더에).
- **먼저 끝나야 하는 것**: 없음.
- **위험**: QEMU·게스트 이미지를 어디서 받을지 정해지지 않았다(소유자 결정) → 받는 로직만 만들고 목록은 주입받는다.
  scrcpy 가 소프트웨어 렌더링 redroid 에서 되는지 미확인([DESIGN.md 가정 9](DESIGN.md#아직-확인하지-못한-것)).

## WP-04

**문구 엔진과 검증**

- **목표**: [STUDIO.md 2.2](STUDIO.md#22-문구와-변수) 의 문구 문법과 [2.4](STUDIO.md#24-검증-규칙) 의 검증 규칙 전부.
- **소유 폴더**: `packages/studio-core/src/template/`, `packages/studio-core/src/validate/`, `packages/studio-core/test/{template,validate}/`
- **구현할 인터페이스**: [`TemplateEngine`](../packages/studio-core/src/api/template.ts), [`Validator`](../packages/studio-core/src/api/validate.ts)
- **완료 확인**
  - 서식 표의 모든 예가 테스트에 있다(`mask` 의 네 가지 이름 포함). 날짜는 시간대를 인자로 받아 고정된 시각으로 확인한다.
  - 값에 든 중괄호는 다시 해석되지 않는다(`{args}` 의 값이 `{now}` 여도 글자 그대로 나온다).
  - 오류 번호마다 "걸리는 예"와 "걸리지 않는 가장 가까운 예"가 하나씩 있다. 문구는 STUDIO.md 의 표와 글자가 같다.
  - `packages/studio-core/test/fixtures.ts` 의 예제 다섯 개는 오류 0.
  - Node 내장 모듈을 쓰지 않는다(화면에서 돈다) — lint 가 확인.
  - 정규식 검사(F008)는 정규식을 실행하지 않고 모양만 본다.
- **건드리지 않는 것**: `src/api/`, `schema/`.
- **먼저 끝나야 하는 것**: 없음.
- **위험**: 스키마 오류(S001)를 사람이 읽을 문장으로 바꾸는 일이 생각보다 넓다 → TypeBox 의 오류(`instancePath`, `keyword`)를
  표로 옮기고, 표에 없는 조합은 "값이 올바르지 않습니다" 로 떨어지게 한다.

## WP-05

**코드 생성, 손수정 감지, 프로젝트 틀**

- **목표**: [STUDIO.md 4장](STUDIO.md#4-코드-생성과-손수정-감지) 전부와 [3장](STUDIO.md#3-만들어지는-프로젝트)의 프로젝트 틀.
- **소유 폴더**: `packages/studio-core/src/codegen/`, `packages/studio-core/src/managed/`, `packages/studio-core/templates/`,
  `packages/studio-core/test/{codegen,managed}/`
- **구현할 인터페이스**: [`CodeGenerator`](../packages/studio-core/src/api/codegen.ts), [`ManagedFiles`](../packages/studio-core/src/api/managed.ts).
  파일을 읽고 쓰지 않는다(글자를 받아 글자를 돌려주는 순수 함수). 실제 쓰기는 WP-09. 다만 "쓰기 직전 다시 판정 + 임시 파일 +
  심볼릭 링크 거절" 절차(`writeManagedFile` · `writeFileIfAbsent`)는 파일 시스템을 주입받는 함수로 여기 둔다 — WP-09 는 `node:fs` 를 꽂는다.
- **더할 의존성**: `@delivery-junior/node-iris`(개발 — 생성 결과의 형 검사용), 테스트에서만.
- **완료 확인**
  - STUDIO.md 의 예제 세 개(네 기능)의 생성 결과가 문서의 코드와 **글자까지 같다**(머리의 해시 값 제외). 문서와 다르면 둘 중 하나를 고친다.
  - 생성 결과를 node-iris 의 형에 대고 `tsc --noEmit` 으로 검사하는 테스트가 통과한다(런타임은 인터페이스 선언으로 대신).
  - 생성 결과가 Prettier 3 기본값의 `--check` 를 통과한다.
  - 정규화 해시: STUDIO.md 4.3 의 표 한 줄마다 "같다고 봐야 하는 쌍"과 "다르다고 봐야 하는 쌍". 특히 — 공백만 바꿈(같음),
    CRLF(같음), 따옴표 종류(같음), 끝 쉼표(같음), `return` 뒤 줄바꿈(**다름**), 주석 한 글자(**다름**), 문자열 안 공백(**다름**),
    세미콜론 삭제(**다름**), `[a,,]` 의 쉼표(**다름**).
  - 속성 기반 테스트: 생성 결과에 임의의 "의미 있는 글자 하나"를 넣거나 빼면 항상 `modified`.
  - 상태 판정 여섯 가지 각각. `WRITABLE_STATES` 밖의 상태에서는 "쓸 글자"를 돌려주지 않는다.
  - eject 형태(내용을 글자로 박아 넣은 코드)의 기대 파일.
  - 프로젝트 틀: `templates/` 의 파일이 create-node-iris-app 의 `simple` 템플릿에서 달라진 곳은 STUDIO.md 3장에 적힌 것뿐이다.
- **건드리지 않는 것**: `src/template/`, `src/validate/`, `packages/studio-runtime/`.
- **먼저 끝나야 하는 것**: 없음.
- **위험**: `js-tokens` 가 TypeScript 의 일부 문법(제네릭 뒤의 정규식 모양 등)을 다르게 나눌 수 있다 → 나누는 방식이 달라도 결과가
  **결정적**이면 되고, 버리는 글자는 공백 토큰뿐이라는 것을 테스트로 고정한다(생성 결과에 `Invalid` 토큰이 `@` 말고 없다는 것도).
  node-iris 의 버전이 올라가 이름이 바뀐다 → 형 검사 테스트가 잡는다.

## WP-06

**Studio 런타임**

- **목표**: 생성 코드가 기대는 실행 라이브러리. [STUDIO.md 5장](STUDIO.md#5-실행-중인-iris-와-봇)의 봇 쪽 절반.
- **소유 폴더**: `packages/studio-runtime/` (전부)
- **구현할 인터페이스**: [`StudioRuntime` · `FeatureHandle`](../packages/studio-runtime/src/index.ts)(`export const studio`),
  [`ToBot` · `FromBot`](../packages/studio-core/src/api/sandbox.ts) 의 봇 쪽. 쓰는 것: `TemplateEngine`(WP-04), 스키마.
- **더할 의존성**: `@delivery-junior/node-iris`(peer + 개발).
- **하는 일**: JSON 읽기·검증·통째로 바꾸기(다시 읽기), 방별 켜짐·범위, 역할, 횟수 제한·하루 한도(`.studio/` 의 파일 저장소,
  원자적 쓰기), 스케줄 시각 계산(프로젝트 시간대, cron 5칸), 방별 대화 수 세기, 카드 보내기 + 폴백 + 연속 실패 차단, HTTP 단계
  (시간 제한, 사설망 차단, 응답 크기 제한), 코드 함수 부르기, 실행 기록, 부모와의 IPC, 샌드박스 전용 진입점.
- **완료 확인**
  - node-iris 의 `ChatContext.fromFrame` 으로 만든 진짜 컨텍스트 + 기록용 API 로, STUDIO.md 예제 네 기능이 기대한 답을 낸다.
  - 내용만 바꾼 JSON 을 다시 읽으면 다음 메시지부터 반영된다. 검증에 실패한 JSON 은 반영하지 않고 옛 것을 유지한다.
  - 횟수 제한이 런타임을 다시 만들어도 유지된다. 하루 한도가 프로젝트 시간대의 자정에 초기화된다(가짜 시계).
  - 스케줄: 같은 분에 두 번 실행하지 않는다. 제외 시간대, 최소 대화 수, 같은 내용 건너뛰기.
  - 카드 실패 → 폴백이 나간다. 연속 2번 실패 → 그날은 바로 폴백.
  - 샌드박스에서는 어떤 경우에도 `api.reply` 계열과 `KakaoLink.send` 가 불리지 않는다(기록만). POST 를 보내지 않는다.
  - 부모와의 IPC 가 끊기면 끝난다. `IRIS_BOX_STUDIO` 가 없으면 IPC 없이 폴더 변경을 보고 다시 읽는다.
  - 비밀값이 로그·실행 기록·오류 메시지에 나오지 않는다.
- **건드리지 않는 것**: 다른 패키지. node-iris 의 비공개 필드·메서드(공개 API 만 쓴다).
- **먼저 끝나야 하는 것**: WP-04 의 문구 엔진(없으면 인터페이스에 가짜를 꽂아 시작하고 나중에 바꾼다).
- **위험**: 배포 형식 — 봇 프로젝트는 CommonJS 다. 런타임은 CommonJS 로도 읽혀야 한다(묶어서 내기). 배포 이름이 정해지지 않았다
  (소유자 결정). node-iris#38 이 없으므로 샌드박스는 Studio 기능만.

## WP-07

**백엔드 기반 — 전송, app 영역, 로그**

- **이미 있는 것**(출발점): `createBackend`, 전송 계층 [`PortServer`](../packages/backend/src/transport/port-server.ts)(req/res · sub/evt/unsub/end,
  입력 검사, 오류 바꾸기, `missing()`), [`PassThroughFilter`](../packages/backend/src/transport/pass-through.filter.ts), `app.ping` 처리기와 그 테스트.
  이 묶음은 아래에서 **남은 것**을 한다: `app.editors` · `app.openInEditor` · `app.log`, 파일 로그와 가림, 출력 검사(개발 빌드),
  자리 표시 모듈, 모든 영역이 채워진 뒤 `missing()` 강제.
- **목표**: NestJS 앱을 띄우고 계약의 봉투를 처리기에 잇는다. `app.ping` 이 메모리 포트로 왕복한다.
- **소유 폴더**: `packages/backend/src/transport/`, `packages/backend/src/app/`, `packages/backend/src/logging/`,
  `packages/backend/src/create-backend.ts`, `packages/backend/test/{transport,app,logging}/`
- **구현할 인터페이스**: [`Backend` · `BackendPort` · `HandlersFor<'app'>` · `SourcesFor<'app'>`](../packages/backend/src/api/backend.ts),
  `createBackend(environment, overrides?)`. 쓰는 것: 계약 전체, [`TOKENS`](../packages/backend/src/api/tokens.ts).
- **하는 일**: `CustomTransportStrategy` 구현(req/res, sub/evt/unsub/end), 입력 검사(TypeBox `Value.Check`), 오류를
  `{ code, message }` 로 바꾸기, 시작할 때 "계약의 모든 이름에 처리기가 하나씩"을 확인, 영역 모듈 조립(아직 없는 영역은
  `unknown-method` 가 아니라 "아직 만들지 않았습니다" 오류를 내는 자리 표시 모듈 — WP-08·09 가 자기 폴더에서 바꾼다),
  `app.ping` · `app.editors` · `app.openInEditor`([STUDIO.md 6장](STUDIO.md#6-편집기로-열기)) · `app.log`, 파일 로그와 가림 처리.
- **완료 확인**
  - 메모리 포트 한 쌍으로: 올바른 호출, 모양이 틀린 호출(`invalid`, 처리기는 불리지 않음), 모르는 메서드, 처리기가 던진
    `IrisBoxError`(그 `code`), 그 밖의 예외(`internal`, 메시지에 원래 오류의 글이 없음), 구독·해지·포트 닫힘 때 정리.
  - 편집기 찾기는 가짜 `System` 으로 운영체제별 경우를 확인한다. 프로젝트 폴더 밖 경로는 거절한다. 셸을 쓰지 않는다.
  - 모든 생성자 인자에 `@Inject` 가 있다 — 테스트가 vitest(메타데이터 없는 변환기)에서 모듈을 조립해 확인한다.
  - 로그에 비밀값이 글자 그대로 나오지 않는다.
- **건드리지 않는 것**: `src/{runtime,iris,studio,bot}/`(자리 표시 `index.ts` 한 줄만 둔다), Electron(`import` 금지 — lint).
- **먼저 끝나야 하는 것**: 없음.
- **위험**: NestJS 의 사용자 정의 전송이 스트림 응답을 다루는 방식에 맞춰야 한다 → 처리기는 `Observable` 을 돌려주고 전송이
  구독을 관리한다. 맞지 않으면 구독만 전송 계층이 직접 다룬다(처리기 모양은 그대로).

## WP-08

**백엔드 — runtime · iris 영역**

- **목표**: 계약의 `runtime.*` · `iris.*` 를 core 로 구현한다.
- **소유 폴더**: `packages/backend/src/runtime/`, `packages/backend/src/iris/`, `packages/backend/test/{runtime,iris}/`
- **구현할 인터페이스**: `HandlersFor<'runtime'>` · `SourcesFor<'runtime'>` · `HandlersFor<'iris'>` · `SourcesFor<'iris'>`.
  쓰는 것: `DriverSelector` · `RuntimeDriver` · `ArtifactStore` · `ScreenViewer` · `IrisExClientFactory` · `SecretStore`(모두 주입).
- **완료 확인**
  - 가짜 드라이버로 `runtime.up` 의 진행 이벤트 순서와 상태 변화. 실패한 단계에서 멈추고 상태가 `error` + 한 줄 메시지.
  - `runtime.installKakaoTalk` 은 main 이 알려 준 표(grant)에 있는 경로만 받는다. 표에 없는 값은 `denied`.
  - `iris.saveConnection`: 토큰은 `SecretStore` 로만 가고 응답·이벤트·로그에 없다. `https` 인데 지문이 없으면 저장하지 않고
    `confirmFingerprint` 를 돌려준다.
  - 가짜 Iris-EX 로 방·멤버·최근 메시지. 글은 2,000자로 자른다. 프로필 사진 주소는 응답에 없다.
  - `iris.message` 구독이 끊기면 `/ws` 연결도 닫는다.
- **건드리지 않는 것**: `packages/core`(필요한 것이 없으면 `api:` PR 로 요청).
- **먼저 끝나야 하는 것**: WP-07. 진짜 core 구현(WP-01·02·03)은 없어도 된다 — 인터페이스에 가짜를 꽂아 만든다.
  진짜를 꽂는 것은 `create-backend.ts` 의 한 곳(WP-07 소유)이라 그때 작은 PR 로.
- **위험**: 드라이버 인터페이스가 WP-02 에서 바뀐다 → 처리기는 인터페이스의 좁은 부분(`probe` `up` `down` `status` `installApk`
  `logs`)만 쓴다.

## WP-09

**백엔드 — studio · bot 영역**

- **목표**: 계약의 `studio.*` · `bot.*`. 프로젝트 파일, 코드 쓰기, 봇 프로세스, 샌드박스 중계, 시험 전송.
- **소유 폴더**: `packages/backend/src/studio/`, `packages/backend/src/bot/`, `packages/backend/test/{studio,bot}/`
- **구현할 인터페이스**: `HandlersFor<'studio'>` · `HandlersFor<'bot'>` · `SourcesFor<'bot'>`, `ToBot` · `FromBot` 의 백엔드 쪽.
  쓰는 것: `Validator`(WP-04), `CodeGenerator` · `ManagedFiles`(WP-05), `ProcessHost`, `IrisExClient`, `SecretStore`.
- **더할 의존성**: `npm`(봇 의존성 설치용. 앱에 함께 넣는다) — 넣기 전에 [ARCHITECTURE.md 의 미확인 가정](ARCHITECTURE.md#사용자-봇은-항상-별도-프로세스)을
  먼저 확인하고, 안 되면 넣지 않고 "Node.js 설치 안내"로 간다.
- **완료 확인** (모두 임시 폴더에서)
  - **쓰는 곳은 `studio/` 와 `src/studio/generated/` 뿐이다**: 임시 프로젝트에서 모든 `studio.*` 를 부른 뒤 그 밖의 파일이 글자까지
    같다(프로젝트 만들기와 `src/hooks/` 의 새 틀 한 번은 예외로 따로 확인).
  - **손으로 고친 파일을 덮어쓰지 않는다**: 생성 → 파일에 글자 하나 추가 → `studio.generate` → 파일이 그대로이고 결과가 `skipped`.
    판정과 쓰기 사이에 파일이 바뀌는 경우(쓰기 직전 다시 읽기)도.
  - `studio.revert` · `studio.eject` · `studio.testSend` 는 `confirm: true` 없이는 계약 단계에서 거절된다. 되돌리기 전 내용이
    `.studio/trash/` 에 남는다.
  - `studio.testSend` 는 `testRoomIds` 밖의 방을 거절한다. 가짜 Iris 가 받은 `/reply` 가 정확히 1건이고, `/ws` 로 돌아온 메시지로
    `delivered` 를 정한다.
  - `studio.sandbox` 중에는 가짜 Iris 가 받은 `/reply` 가 0건이다.
  - 경로: `featureId` · `file` 에 `..` · 절대 경로 · 심볼릭 링크가 들어와도 프로젝트 폴더 밖을 읽거나 쓰지 않는다.
  - 봇: 상태 전이 전부, 빌드 실패 → `crashed`, 죽어도 다시 띄우지 않음, 정지의 단계(메시지 → 신호 → 강제), 비밀값은 환경 변수로만.
    자식 프로세스는 `node` 자신으로 만든 가짜 봇.
- **건드리지 않는 것**: `packages/studio-core`, `packages/studio-runtime`.
- **먼저 끝나야 하는 것**: WP-07, WP-04, WP-05 (인터페이스에 가짜를 꽂아 먼저 시작할 수 있다).
- **위험**: Electron 을 Node 로 실행해 봇을 설치·빌드·실행하는 것이 세 운영체제에서 되는지 미확인. Windows 의 경로 길이·권한.

## WP-10

**디자인 부품과 디자인 규칙 검사**

- **목표**: kochat-web 의 "배차 전표" 부품을 같은 모양·같은 이름으로. [STUDIO.md 7장](STUDIO.md#7-화면)의 부품 전부.
- **소유 폴더**: `packages/ui/` (전부 — `src/primitives.tsx` · `tokens.css` · `base.css` 포함), `scripts/check-design-rules.mjs`
- **만드는 것**: `TabHeader`, `SegmentedTabs`, `SettingSection` · `SettingRow` · `SettingSegment` · `SettingChoiceList` ·
  `SettingSearchInput` · `SettingEmpty` · `SettingHelp`, `ToggleSwitch`, `Field`(입력·고르기, 높이 36px), `Table`, `Modal` · `Drawer`
  (+ 저장 전 닫기 막기, 저장 줄), `SaveStateTag`, `Toast`, `Skeleton`, `KpiGrid`, `Meter`, `LongJobProgress`, `LiveDot`,
  Studio 용 `BlockRow` · `VariableChip` · `DiffView` · `HandEditedCard`. 글꼴 파일(Pretendard, JetBrains Mono — SIL OFL, 고지문 포함).
- **더할 의존성**: 글꼴 패키지 또는 파일(라이선스 고지와 함께). 그 밖에는 없다(UI 프레임워크·아이콘 묶음을 넣지 않는다).
- **완료 확인**
  - 부품마다 testing-library 테스트: 역할(role)·이름·키보드(탭, 화살표, Esc, 포커스 가두기와 돌려주기)·상태 속성.
  - `Tone` 에 `accent` 가 없다. `HandEditedCard` 의 태그는 `warn` 이다.
  - `scripts/check-design-rules.mjs` 가 [ARCHITECTURE.md 의 규칙](ARCHITECTURE.md#디자인-규칙-지키기)을 검사하고, 규칙마다
    "걸리는 예" 테스트가 있다(스크립트의 판정 함수는 `packages/ui/src` 에 두어 커버리지 대상이 되게 한다).
  - 토큰의 글자 대비(밝은·어두운)를 계산해 4.5:1 이상인지 확인하는 테스트.
  - 토큰 값이 뼈대의 것(= kochat-web 의 값)에서 바뀌지 않았다.
- **건드리지 않는 것**: `apps/desktop/`. kochat-web 은 비공개 저장소다 — **모양과 규칙만** 옮기고 업무 내용·문구를 옮기지 않는다.
- **먼저 끝나야 하는 것**: 없음.
- **위험**: 원본 부품은 Tailwind 로 쓰여 있다. 여기서는 Tailwind 를 넣지 않고 `dj-*` 클래스와 CSS 로 옮긴다 → 화면 비교(WP-11 의
  기준 그림)로 어긋남을 본다.

## WP-11

**데스크톱 틀 — main, preload, backend-host, 화면 틀, e2e**

- **이미 있는 것**(출발점): [`startMain`](../apps/desktop/src/main/app.ts)(창 하나, 보안 설정, `app://` 주소, 탐색·새 창·권한 막기, 포트 넘기기),
  [preload 의 `installBridge`](../apps/desktop/src/preload/bridge.ts), [`startBackendHost`](../apps/desktop/src/backend-host/host.ts),
  화면 쪽 [`createRpcClient`](../apps/desktop/src/renderer/rpc/client.ts) · `listenForPort`, 자리 표시 홈, e2e 한 개, CI 의 `desktop` 작업.
  이 묶음은 **남은 것**을 한다: 백엔드가 죽었을 때 다시 띄우기와 상태 채널, 끝낼 때 순서(봇·VM), 트레이, `safeStorage` 비밀값과 main ↔ 백엔드
  제어 통로, 파일 고르기 창과 경로 표(grant), `ipcMain` 처리기의 보낸 쪽 확인, 화면 틀(사이드바·위 막대), 화면 비교.
- **목표**: 창이 뜨고, 화면이 백엔드와 `app.ping` 을 왕복하고, [보안 설정](ARCHITECTURE.md#6-보안-모델)이 테스트로 고정된다.
- **소유 폴더**: `apps/desktop/src/main/`, `apps/desktop/src/preload/`, `apps/desktop/src/backend-host/`,
  `apps/desktop/src/renderer/shell/`, `apps/desktop/src/renderer/rpc/`, `apps/desktop/src/renderer/main.tsx`, `apps/desktop/index.html`,
  `apps/desktop/test/`, `apps/desktop/e2e/`, `apps/desktop/vite.*.config.ts`, `apps/desktop/tsconfig*.json`
- **구현할 인터페이스**: [`RpcClient`](../packages/contract/src/index.ts)(MessagePort 구현), `BackendPort`(MessagePort 구현),
  `SecretStore`(safeStorage 구현 + main ↔ 백엔드 제어 통로), 경로 표(grant).
- **더할 의존성**: 없음(`playwright-core` 는 이미 있다). 화면 비교를 넣을 때 CI 의 `desktop` 작업을 고친다(공유 약속 `.github/workflows/ci.yml` 을 고쳐도 되는 묶음).
- **완료 확인**
  - 단위: `createMainApp(electronApi, deps)` 를 가짜 Electron 으로 — 창 옵션이 표의 값 그대로, 탐색·새 창·권한 요청이 막힘,
    IPC 채널이 표의 넷뿐, 보낸 쪽 확인, 백엔드가 죽으면 60초 안 3번까지 다시 띄움, 끝낼 때 순서.
  - 단위: preload 가 내놓는 것이 표의 것뿐이다.
  - 단위: `RpcClient` — 응답 짝짓기, 오류, 구독·해지, 포트가 바뀌었을 때(백엔드 다시 뜸) 걸려 있던 호출은 오류로 끝남.
  - e2e(ubuntu, `xvfb-run`): 창이 뜬다 → 홈에 "설계 단계" 와 `app.ping` 결과가 보인다 → 화면에서 `window.require` · `process`
    가 없다 → 바깥 주소로 이동이 막힌다.
  - 화면 비교 기준 그림(밝은·어두운)이 저장소에 있고 CI 가 비교한다.
  - 화면 틀: 사이드바(화면 목록은 STUDIO.md 7장), 위 막대, 백엔드 상태 띠, 길 찾기(router 라이브러리 없이 상태 하나로).
- **건드리지 않는 것**: `renderer/runtime/`, `renderer/studio/`(빈 자리 표시만), `packages/backend`.
- **먼저 끝나야 하는 것**: WP-07 의 `createBackend` + `app.ping`.
- **위험**: CI 의 Windows·macOS 에서 Electron 을 띄우는 e2e 가 불안정하다 → 그 둘은 빌드와 "창이 뜬다"만. 포장 전 실행과 포장 후
  실행의 경로 차이(`app://`) → 포장 후 확인은 WP-14.

## WP-12

**화면 — 처음 실행, 홈, 화면 보기, 설정**

- **목표**: [STUDIO.md 의 화면 1·2·3·9](STUDIO.md#화면-목록).
- **소유 폴더**: `apps/desktop/src/renderer/runtime/`, `apps/desktop/test/renderer/runtime/`
- **쓰는 것**: `RpcClient`(가짜로 테스트), `@iris-box/ui`, 계약의 `runtime.*` · `iris.*` · `app.editors`.
- **완료 확인**
  - 처음 실행 일곱 단계: 각 단계의 정상·오류·진행 중. 6단계에 "서브로 사용하기" 경고가 있다. 카카오톡 APK 를 받는 버튼이 없다.
  - 받을 것 표에 크기·라이선스·출처가 있고, 동의 전에는 `runtime.up` 을 부르지 않는다.
  - 홈: 빈·불러오는 중·오류·정상. 상태 태그의 색이 표와 같다.
  - 토큰 입력 칸은 저장 뒤 값을 다시 보여 주지 않는다.
  - 키보드만으로 처음 실행을 끝낼 수 있다.
  - 화면 비교 기준 그림: 처음 실행 3단계, 홈(정상·빈), 설정.
- **건드리지 않는 것**: `renderer/shell/`, `renderer/studio/`, `packages/ui`(없는 부품은 `api:` 가 아니라 WP-10 에 요청).
- **먼저 끝나야 하는 것**: WP-10, WP-11.
- **위험**: 백엔드(WP-08)가 아직 없을 때 만든 화면이 실제 응답과 어긋난다 → 가짜 응답을 계약의 스키마로 검사하는 도우미를 쓴다.

## WP-13

**화면 — Studio**

- **목표**: [STUDIO.md 의 화면 4·5·6·7·8](STUDIO.md#화면-목록).
- **소유 폴더**: `apps/desktop/src/renderer/studio/`, `apps/desktop/test/renderer/studio/`
- **쓰는 것**: `RpcClient`, `@iris-box/ui`, `@iris-box/studio-core`(형, 블록 목록 상수, 문구 엔진으로 미리보기), 계약의 `studio.*` · `bot.*`.
- **완료 확인**
  - 기능 목록: 여섯 상태의 태그와 색. "직접 수정됨"은 `warn`.
  - 기능 편집: 블록 종류마다(트리거 5, 조건 6, 동작 7) 입력 → 만들어지는 JSON 이 스키마에 맞는다(테스트가 `Value.Check`).
    카드의 폴백이 비면 저장할 수 없다. 저장 전 닫기를 막는다.
  - `modified` 기능: 구조 입력이 잠기고 카드가 보인다. 네 버튼이 각각 맞는 호출을 한다. 되돌리기·넘기기는 확인 창을 거치고
    취소가 기본 포커스다.
  - 샌드박스: 결과 표, 막힌 이유, "손으로 쓴 코드는 포함되지 않습니다". 실제 전송은 확인 창 뒤에만 `studio.testSend` 를 부른다.
  - 대화 내용·닉네임에 `<script>` 나 HTML 이 들어 있어도 글자로만 보인다(테스트).
  - 화면 비교 기준 그림: 기능 목록, 기능 편집(동작 구획), 샌드박스, "직접 수정됨" 카드, 로그.
- **건드리지 않는 것**: `renderer/shell/`, `renderer/runtime/`, `packages/ui`.
- **먼저 끝나야 하는 것**: WP-10, WP-11. (WP-04 의 문구 엔진이 있으면 미리보기를 붙인다.)
- **위험**: 기능 편집 화면이 가장 크다 → 구획(언제·조건·동작·문구·방)마다 PR 을 나눈다.

## WP-14

**포장, 릴리스, 갱신**

- **목표**: [ARCHITECTURE.md 7장](ARCHITECTURE.md#7-포장과-배포)과 [9장의 릴리스](ARCHITECTURE.md#릴리스).
- **소유 폴더**: `apps/desktop/electron-builder.yml`, `apps/desktop/build/`(아이콘, 설치 화면 자원, 권한 파일),
  `.github/workflows/release.yml`, `apps/desktop/src/main/update/`(WP-11 과 합의한 한 폴더), `docs/RELEASING.md`
- **더할 의존성**: `electron-builder`, `electron-updater`, `@electron/fuses`.
- **완료 확인**
  - 세 운영체제에서 서명 없이 설치 파일이 만들어진다(CI 산출물). 서명 비밀값이 없으면 실패하지 않고 서명만 건너뛴다.
  - 포장한 앱이 `app://` 로 화면을 읽고 `app.ping` 이 된다(ubuntu 에서 AppImage 를 풀어 e2e 한 번).
  - fuse 값이 문서의 표와 같다(포장 뒤 읽어 확인).
  - 릴리스 작업: `SHA256SUMS`, 출처 증명, **초안** 릴리스. 태그가 아닌 곳에서는 비밀값에 닿지 못한다.
  - 갱신: 서명되지 않은 빌드에서는 받지 않고 알림만(단위 테스트). 확인을 끌 수 있다.
  - 앱에 든 라이선스 고지(의존성, 글꼴)와 내려받는 것의 출처 표시.
  - CLI 를 앱에 함께 넣고 "MCP 설정에 넣을 명령"을 설정 화면에 줄 수 있게 경로를 내놓는다.
- **건드리지 않는 것**: 그 밖의 `apps/desktop/src/`.
- **먼저 끝나야 하는 것**: WP-11. 서명·공증은 **소유자가 인증서·계정을 준비한 뒤** — 그 전에는 "서명 없음"으로 끝낸다.
- **위험**: macOS 는 서명·공증 없이는 사실상 배포할 수 없다. Windows 는 SmartScreen 경고. 앱 식별자·갱신 파일 위치가
  정해지지 않았다(소유자 결정) — 한 번 정하면 바꾸기 어렵다.

---

## 소유자가 정해야 하는 것

| 항목 | 왜 필요한가 | 막히는 묶음 |
|---|---|---|
| Apple Developer 계정(Developer ID 인증서, 공증) | macOS 배포 | WP-14 |
| Windows 코드 서명 인증서 | SmartScreen 경고 없이 설치, 자동 갱신 | WP-14 |
| npm 이름: `iris-box`(CLI) 선점, `@iris-box` 조직을 만들지 `@delivery-junior/…` 로 낼지 | 생성 코드가 import 하는 런타임의 이름 | WP-06 의 배포, WP-05 의 상수 한 줄 |
| 앱 식별자(예: `delivery.jr.iris-box`)와 표시 이름 | 설치 위치·갱신·키체인 항목 이름. 나중에 바꾸기 어렵다 | WP-14 |
| 갱신 파일을 둘 곳(GitHub Releases 기본) | 자동 갱신 | WP-14 |
| QEMU·게스트 이미지를 어디서 받게 할지(공식 배포처 / 우리가 빌드해 올림 — 뒤쪽은 GPL 소스 제공 의무) | 처음 실행의 내려받기 목록 | WP-03 의 목록, WP-02 |
| 봇을 앱에 든 Node 로 돌릴지(`RunAsNode` fuse 를 켜 둠) 시스템 Node 만 쓸지 | 설치 편의와 보안 절충 | WP-09, WP-14 |
| npm 게시를 OIDC 신뢰 게시로 바꿀지(지금은 OTP 로 직접) | 릴리스 자동화 범위 | WP-14 |
| AI 자동 검토의 기준 글(`.github/workflows/ai-review.yml`)을 새 구조에 맞게 고치기 — 지금 글은 "의존성 없는 CLI"를 전제로 한다 | 의존성이 들어오는 PR 이 기준과 어긋난다. 검토받는 쪽이 고칠 수 없는 파일이다 | 뼈대와 그 뒤의 모든 묶음 |
