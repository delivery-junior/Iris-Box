# @iris-box/backend

NestJS 백엔드. 계약(`@iris-box/contract`)의 메서드·이벤트를 처리기에 잇고, 모든 영역이 함께 쓰는 기반 부품을 준다.
HTTP 서버는 없다 — 포트(`BackendPort`) 하나로만 말한다. Electron 을 import 하지 않는다: 데스크톱은 utilityProcess
(`apps/desktop/src/backend-host`)가, headless 는 CLI 가 같은 `createBackend` 를 부른다.

## 폴더

| 폴더                             | 하는 일                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `src/create-backend.ts`          | 조립: 기반 → NestJS 모듈 → "계약의 이름마다 처리기 하나" 확인 → 빈 영역은 자리 표시. `headlessEnvironment`               |
| `src/foundation.ts`              | 기반 서비스의 주입 토큰(`FOUNDATION`)과 전역 모듈. `TOKENS`(src/api/tokens.ts)도 여기서 채운다                           |
| `src/transport/`                 | `PortServer`(req/res, sub/evt/unsub/end, 입력 검사, 개발 빌드의 출력 검사), 오류 바꾸기(`errors.ts`)                     |
| `src/app/`                       | `app.ping` · `app.editors` · `app.openInEditor` · `app.log`                                                              |
| `src/logging/`                   | `Logger`(구조화된 줄) → `Redactor`(가림) → 받는 곳: 파일(`FileLogSink`), 로그 탭(`LogHub`)                               |
| `src/secrets/`                   | `SecretStore` 감싸기: 이름 검사 + 읽고 쓴 값을 가림에 기억(`rememberSecrets`), main 으로 가는 통로(`channelSecretStore`) |
| `src/events/`                    | `EventBus` — 계약의 이벤트를 서비스에서 처리기로                                                                         |
| `src/lifecycle/`                 | `Lifecycle`(끝내기 순서), `ChildSupervisor`(자식 프로세스 띄우고 지켜보기, 주입받은 `ProcessHost` 로)                    |
| `src/config/`                    | `BackendFiles`(설정 폴더 밖은 거절), `JsonStateStore`(스키마로 검사하는 작은 상태 파일, 비밀값 거절)                     |
| `src/{runtime,iris,studio,bot}/` | 영역 자리 (WP-08 · WP-09)                                                                                                |

## 영역을 꽂는 곳 (WP-08 · WP-09)

영역은 NestJS 모듈 하나다. `createBackend` 의 `areas` 로 넘긴다.

```ts
const backend = await createBackend(environment, {
  areas: { runtime: RuntimeModule, iris: IrisModule }, // WP-08
  // areas: { studio: StudioModule, bot: BotModule },  // WP-09
  secrets,
  system,
  processHost, // core 구현 (데스크톱의 backend-host 가 넘긴다)
});
```

- 넘긴 영역은 **그 영역의 계약 이름 모두**에 처리기가 하나씩 있어야 한다. 빈 이름이 있거나 같은 이름이 두 번 등록되면
  `createBackend` 가 거절한다 (어느 이름인지 메시지에 적는다). 넘기지 않은 영역은 모든 이름이 `not-implemented` 로 답한다.
- 처리기: 메서드는 값(또는 Promise)을, 이벤트는 `Observable` 을 돌려준다. 구독·해지·포트 닫힘 때 정리는 전송 계층이 한다.
- **생성자 인자마다 `@Inject(토큰)`** 을 적는다. 형 정보로 주입하지 않는다 (테스트 변환기는 메타데이터를 내보내지 않는다).

### 주입받을 수 있는 것

| 토큰                    | 값                   | 쓰는 법                                                                                                 |
| ----------------------- | -------------------- | ------------------------------------------------------------------------------------------------------- |
| `TOKENS.environment`    | `BackendEnvironment` | 설정 폴더(`homeDir`), 리소스 폴더, 운영체제                                                             |
| `TOKENS.clock`          | `() => number`       | 지금 시각 (테스트에서 바꾼다)                                                                           |
| `TOKENS.secrets`        | `SecretStore`        | 토큰 등. 읽고 쓴 값은 그 뒤 모든 로그에서 `***` 로 가려진다. 없으면 `config` 오류                       |
| `TOKENS.processHost`    | `ProcessHost`        | 보통은 직접 쓰지 않고 `FOUNDATION.supervisor` 로. 없으면 `host` 오류                                    |
| `TOKENS.system`         | `System`             | 주어졌을 때만 있다. 기대하는 모듈이 있는데 없으면 `createBackend` 가 거절한다                           |
| `FOUNDATION.logger`     | `Logger`             | `logger.for('runtime')` 처럼 출처를 붙여 쓴다. 대화 내용은 적지 않는다                                  |
| `FOUNDATION.events`     | `EventBus`           | `publish('runtime.progress', …)`, 상태 이벤트는 `{ retain: true }`, 구독 인자가 있으면 `scope`          |
| `FOUNDATION.lifecycle`  | `Lifecycle`          | `onShutdown({ name, order: SHUTDOWN_ORDER.runtime, run })`                                              |
| `FOUNDATION.supervisor` | `ChildSupervisor`    | `start(name, spec, { stop: { message }, order, onLine })`. 다시 띄우지 않는다. 출력 줄은 가린 뒤 받는다 |
| `FOUNDATION.files`      | `BackendFiles`       | 설정 폴더 안의 파일만. 상태 파일은 `new JsonStateStore({ files, dir: environment.homeDir, … })`         |
| `FOUNDATION.logHub`     | `LogHub`             | 로그 탭 (보통은 쓸 일이 없다)                                                                           |
| `FOUNDATION.projects`   | `ProjectDirectory`   | Studio 프로젝트 id → 폴더. **WP-09 가 채운다**: `createBackend(…, { projects })`                        |
| `FOUNDATION.redactor`   | `Redactor`           | 보통은 쓸 일이 없다 (`SecretStore` 가 자동으로 등록한다)                                                |

### 오류

사용자에게 보일 실패는 `IrisBoxError(code, '한국어 한 줄')`(`@iris-box/core`)로 던진다. 화면에는 그 `code` 와 문구가 그대로
간다. 그 밖의 예외는 화면에 `internal` 과 정해진 문구만 가고, 원래 오류는 백엔드 로그(`transport`)에만 남는다
(`src/transport/errors.ts` 의 표). 문구에는 비밀값·전체 경로·스택을 넣지 않는다.

### 끝내기 순서

`backend.close()` 는 한 번만 돈다: `SHUTDOWN_ORDER` 의 작은 수부터 — 봇(10) → 화면(20) → 그 밖의 자식(30) → 런타임(40) →
이벤트·로그 탭 구독 끝(90) — 그다음 NestJS 를 닫는다. 같은 순서의 일은 함께 돌고, 일마다 시간 제한이 있다.

### 비밀값

토큰은 평문 파일이나 로그에 쓰지 않는다. 진짜 저장소(운영체제 키체인 / Electron `safeStorage`)는 Electron main 에 있고,
백엔드는 `channelSecretStore(request)` 로 요청만 보낸다 (요청·답의 모양은 `src/secrets/channel.ts`). 데스크톱 쪽 연결은 아직
없다 — 그때까지 `createBackend` 는 저장소가 없으면 쓰려 할 때 `config` 오류를 낸다.

## headless

```ts
const environment = headlessEnvironment({ version, resourcesDir }); // 설정 폴더: IRIS_BOX_HOME, 없으면 ~/.iris-box
const backend = await createBackend(environment, { logSinks: [stderrSink] });
```

## 테스트

`test/memory-port.ts` 의 메모리 포트로 왕복한다. 진짜 파일 대신 `memoryFiles()`, 편집기는 `test/app/fake-editor-host.ts`.
