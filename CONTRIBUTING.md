# 기여하기

이슈와 풀 리퀘스트를 환영합니다. 한국어·영어 모두 괜찮습니다.

Iris-Box 는 **시제품 단계**입니다(CLI 의 두 드라이버, 데스크톱 앱과 Studio 의 코드가 있고, 카카오톡으로는 아직 확인하지 못했습니다). 지금 가장 도움이 되는 것은 [docs/DESIGN.md 의 "아직 확인하지 못한 것"](docs/DESIGN.md#아직-확인하지-못한-것)을
실제 컴퓨터에서 확인한 결과(운영체제, 커널, Docker 버전, 무엇이 되고 안 됐는지)입니다. macOS·Windows 에서 앱으로 따라 할 절차는
[docs/MACOS-TEST.md](docs/MACOS-TEST.md) · [docs/WINDOWS-TEST.md](docs/WINDOWS-TEST.md) 에 있습니다.

## 버그 제보·기능 제안

[GitHub Issues](https://github.com/delivery-junior/Iris-Box/issues) 에 올려 주세요.
운영체제와 버전, CPU 구조, Node.js 버전, 실행한 명령, `iris-box doctor` 출력, 기대한 동작과 실제 동작을 적어 주세요.
**토큰(`IRIS_TOKEN`), 방 ID, 닉네임, 대화 내용, 외부 IP 주소는 지우고** 올려 주세요.

- 데몬 자체의 문제는 [Iris-EX](https://github.com/delivery-junior/Iris-EX/issues) 에,
  봇 라이브러리의 문제는 [node-iris](https://github.com/delivery-junior/node-iris/issues) 에 올려 주세요.
- 보안 문제는 공개 이슈 대신 [SECURITY.md](./SECURITY.md) 의 방법으로 알려 주세요.

## 개발 환경

- Node.js 22.18 이상(nodejs.org 의 공식 배포판 — TypeScript 원본을 빌드 없이 실행), npm.
- 코드는 모두 **TypeScript 패키지**(`packages/*`, `apps/*` — npm workspaces)에 있습니다. CLI 는 [`packages/cli`](packages/cli),
  진입점은 [`bin/iris-box.mjs`](bin/iris-box.mjs) 입니다. 구조는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 에 있습니다.
- CLI 만 실행하려면 설치가 필요 없습니다(`node bin/iris-box.mjs help` — Node 가 TypeScript 원본을 바로 실행). 배포판에 따라
  (예: Ubuntu 의 `nodejs` 패키지) TypeScript 지원을 빼고 빌드한 Node 가 있습니다. 그때는 `npm ci && npm run build` 를 한 번 하면
  빌드한 것으로 돕니다. 테스트·검사를 돌리려면 한 번 설치합니다.

```bash
npm ci                        # 잠금 파일 그대로 설치. 의존성의 설치 스크립트는 실행하지 않습니다 (.npmrc)
npm test                      # 패키지 테스트(vitest). docker·QEMU·네트워크·홈 폴더를 쓰지 않습니다
npm run coverage              # 커버리지. 줄·분기·함수·문장 중 하나라도 100% 미만이면 실패
npm run typecheck             # 패키지 빌드(tsc -b) + 테스트 형 검사
npm run lint                  # ESLint — 일반 규칙과 패키지 사이 의존 방향
npm run format:check          # Prettier (packages/, apps/ 와 설정 파일)
npm run check:coverage-honesty  # 커버리지 무시 주석·제외 설정이 없는지
node bin/iris-box.mjs help    # CLI 실행

# 데스크톱 앱 (Electron 바이너리는 설치 스크립트를 막아 두었으므로 한 번 직접 받습니다)
node node_modules/electron/install.js
npm run build                 # 패키지 빌드 + 화면·preload 빌드
npm start -w @iris-box/desktop  # 창 띄우기
npm run e2e                   # 진짜 Electron 을 띄워 창 ↔ 백엔드 왕복 확인 (화면이 없으면 xvfb-run -a npm run e2e)
for f in image/*.sh; do sh -n "$f"; done   # 이미지 안 셸 스크립트 문법 검사
```

CI([`ci.yml`](./.github/workflows/ci.yml))가 풀 리퀘스트마다 Node 22·24·26 에서 위 명령을 실행합니다.

## DCO (Developer Certificate of Origin)

기여한 코드를 이 프로젝트의 MIT 라이선스로 낼 권리가 있다는 뜻으로, 커밋마다
[DCO 1.1](https://developercertificate.org/) 에 동의하는 `Signed-off-by` 줄을 붙여 주세요.

```bash
git commit -s -m "fix: ..."   # → Signed-off-by: 이름 <이메일>
```

Dependabot 같은 자동화 PR 에는 적용하지 않습니다. 현재 CI 에서 자동 검사하지는 않고, 병합 전에 메인테이너가 확인합니다.

## 풀 리퀘스트

- `main` 에서 브랜치를 만들어 GitHub 풀 리퀘스트로 보내 주세요. 병합은 squash 또는 rebase 로 합니다(선형 이력).
- 한 PR 에는 한 가지 변경만 담아 주세요.
- 동작이나 계획을 바꾸면 `README.md`, `docs/DESIGN.md`, `docs/ROADMAP.md` 를 함께 고쳐 주세요.
- **확인하지 않은 것을 문서에 "된다"고 적지 않습니다.** 실제로 확인했다면 환경(운영체제, 커널, 이미지 태그)을 함께 적어 주세요.
- 실제 토큰, 방 ID, 사용자 ID, 대화 내용, IP 주소를 코드·테스트·이슈에 올리지 마세요.

## 코드 기준

- 패키지(`packages/*`, `apps/*`)의 의존성은 [docs/ARCHITECTURE.md 의 의존성 표](docs/ARCHITECTURE.md#10-의존성-목록과-이유)에 이유와 함께
  적힌 것만 씁니다. 새 의존성은 이슈로 먼저 논의하고, 더하는 PR 이 그 표에 줄을 더합니다.
- 패키지는 서로 정해진 방향으로만 가져다 씁니다([의존 방향 표](docs/ARCHITECTURE.md#의존-방향), `npm run lint` 가 확인).
  여러 작업이 함께 기대는 파일(`packages/*/src/api/`, `packages/contract/`)을 고칠 때는 그것만 담은 PR 을 따로 올립니다
  ([docs/WORK-BREAKDOWN.md](docs/WORK-BREAKDOWN.md#읽는-법)).
- 바깥을 건드리는 일(자식 프로세스, 네트워크, 표준 출력)은 [`packages/core/src/host/system.ts`](./packages/core/src/host/system.ts) 에만 두고,
  명령 로직([`packages/cli`](./packages/cli/src), [`packages/core/src/driver`](./packages/core/src/driver))은 `sys`(`HostSystem`)를 주입받아 씁니다.
- 자식 프로세스는 인자 배열로 실행합니다. 사용자 입력(파일 이름, 설정 값)을 셸 문자열에 끼워 넣지 않습니다.
- 사용자에게 보여 줄 오류는 `IrisBoxError` 로 던집니다(CLI 는 한 줄 메시지 + 종료 코드 1). 그 밖의 예외는 버그로 보고 삼키지 않습니다.
- 접속 토큰을 로그·오류 메시지에 넣지 않습니다(`iris-box token` 만 예외).
- 화면과 오류 메시지의 문구는 [docs/COPY.md](docs/COPY.md) 의 문체·표기·용어표를 따릅니다(합니다체, 조사 붙여 쓰기, "사용 가능 / 사용 불가" 같은 표준 용어).

## 테스트 정책

- **새 기능이나 동작 변경에는 그 동작을 확인하는 테스트를 같은 PR 에 추가합니다.** 버그 수정에는 그 버그를 재현하는 테스트를 넣어 주세요.
- 테스트는 [vitest](https://vitest.dev) 로 각 패키지의 `test/` 에 씁니다(`src/` 밖).
- **커버리지 기준은 줄·분기·함수·문장 100%** 이고 CI 가 강제합니다. 대상은 `packages/*/src` · `apps/*/src` 의
  모든 `.ts` · `.tsx` 입니다 — 테스트가 한 번도 불러오지 않은 파일도 0% 로 잡힙니다. 무시 주석이나 제외 설정으로
  맞추지 않습니다(`npm run check:coverage-honesty` 가 확인). 테스트하기 어려운 코드는 주입받는 구조로 바꿉니다.
  무엇이 대상이고 무엇이 아닌지는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#8-테스트와-커버리지-100) 에 있습니다.
- 테스트는 **실제 `docker` 를 부르지 않고, 아무것도 내려받지 않고, 진짜 홈 폴더를 건드리지 않습니다.**
  [`@iris-box/testkit`](./packages/testkit/src/system) 의 가짜 System(`createFakeSystem`, vm 용 `createVmSystem`)과 임시 폴더를 씁니다.
  실제 자식 프로세스가 필요한 [`packages/core/test/host/system.test.ts`](./packages/core/test/host/system.test.ts) 는 `node` 자신을 실행합니다.
- 단위 테스트는 "명령이 의도한 인자를 만든다"까지만 확인합니다. 실제 안드로이드에서 확인한 내용은 PR 설명에 환경과 함께 적어 주세요.

## 코드 리뷰 기준

모든 변경(메인테이너 자신의 것 포함)은 PR 로 들어가며, 병합 전에 아래를 확인합니다. 병합 조건과 승인 방식은
[GOVERNANCE.md](./GOVERNANCE.md#결정-방식) 에 있습니다.

- CI(Node 22·24·26)와 CodeQL 이 통과했다.
- 동작 변경·버그 수정에 테스트가 있고 커버리지 100% 가 유지되었다.
- 파일 이름·설정 값·자식 프로세스를 다루는 코드에 주입·경로 조작 문제가 없다([SECURITY.md](./SECURITY.md#범위)).
- 문서가 코드와 맞고, 확인하지 않은 것을 사실처럼 적지 않았다.
- 실제 토큰·방 ID·IP 같은 개인 정보가 없다.
- 워크플로를 바꿨다면 액션이 커밋 SHA 로 고정되어 있고 권한이 필요한 만큼만이다.
- 봇이 남긴 리뷰 코멘트는 실제로 고친 뒤에만 해결(resolve) 처리한다.

## 화면 비교 기준 그림

화면을 바꾼 PR 은 `desktop (ubuntu-latest)` 의 화면 비교가 "화면이 기준 그림과 다릅니다" 로 실패합니다. 기준 그림
(`apps/desktop/e2e/visual/*.png`)은 **CI 가 찍은 그림으로만** 고칩니다. 같은 저장소 브랜치의 PR 이면 메인테이너가
`update-visual` 라벨을 붙이고, CI 가 새 그림을 그 PR 에 커밋합니다. 포크 PR 은 실패한 실행의 `visual-actual` 산출물에서
그림을 받아 커밋합니다. 자세한 절차와 보안 조건: [`apps/desktop/e2e/visual/README.md`](./apps/desktop/e2e/visual/README.md#기준-그림을-고치는-법).

## 배너 이미지

README 맨 위 이미지(`.github/assets/og-iris-box.png`, 1280×640)는 [`.github/assets/src/`](./.github/assets/src) 의
HTML·CSS 를 headless Chromium 으로 찍은 것입니다. 문구를 바꾸면 다시 만들어 함께 커밋해 주세요.

```bash
cd .github/assets/src
PLAYWRIGHT_CORE=<playwright-core 의 index.js 경로> node render.mjs   # → ../og-iris-box.png
```

글꼴(Pretendard, JetBrains Mono)은 `src/fonts/` 에 두면 그것을 쓰고, 없으면 CDN 에서 받습니다.
오른쪽의 앱 화면은 화면 비교 기준 그림(`apps/desktop/e2e/visual/home-light.png`)을 잘라 넣은 것이라, 기준 그림이 바뀌면 다시 만듭니다.
저장소 Settings 의 Social preview 는 자동으로 바뀌지 않으므로 메인테이너가 같은 파일을 올립니다.

README 의 [화면](./README.md#화면) 그림(`docs/images/*.png`)도 같은 기준 그림을 잘라 줄인 것입니다. 화면이 바뀌어 기준 그림이
새로 들어오면 함께 바꿔 주세요. 홈·설정 그림은 머리 카드를 빼고 본문만 잘랐습니다.

## 행동 강령

이 프로젝트는 [Contributor Covenant 2.1](./CODE_OF_CONDUCT.md) 을 따릅니다. 운영 방식과 역할은 [GOVERNANCE.md](./GOVERNANCE.md) 에 있습니다.

---

**English summary**: Issues and pull requests are welcome in Korean or English. The project is a prototype (CLI drivers,
desktop app and Studio exist; nothing has been verified with KakaoTalk yet), so
reports of what actually works (or not) on real machines are the most useful contribution. Requirements for a pull
request: one change per PR, sign-off on every commit (`git commit -s`, DCO 1.1), tests for any behaviour change, and
100% line/branch/function/statement coverage of every file in `packages/*/src` + `apps/*/src` (enforced by CI, no ignore comments or excludes). Tests must not call a real
`docker`, download anything or touch the real home directory. Do not state unverified things as fact in the docs, and
never include real tokens, room IDs, chat contents or IP addresses. Report security issues privately (see SECURITY.md).
