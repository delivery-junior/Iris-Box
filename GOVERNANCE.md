# 운영 방식 (Governance)

Iris-Box 는 **메인테이너 한 명**이 개발을 맡고, 두 번째 메인테이너 계정이 권한을 함께 가진 프로젝트입니다. 이 문서는 결정 방식,
역할, 그리고 메인테이너가 활동할 수 없을 때 어떻게 되는지를 사실대로 적습니다.

프로젝트는 **설계 단계**이고 아직 릴리스가 없습니다([README](./README.md), [docs/ROADMAP.md](./docs/ROADMAP.md)).

## 역할

| 역할 | 누구 | 하는 일 |
|---|---|---|
| 메인테이너 | [@delivery-jr](https://github.com/delivery-jr) (딜리버리 막내) | 개발, 이슈·PR 검토와 병합, 보안 제보 처리([SECURITY.md](./SECURITY.md)), CI 관리, 행동 강령 집행 |
| 두 번째 메인테이너 계정 | [@delivery-jr-automate](https://github.com/delivery-jr-automate) — 회사 대표와 유지보수 팀이 함께 쓰는 공동 관리 계정 | GitHub 조직 owner. 메인테이너가 활동할 수 없을 때 병합·보안 제보 처리를 이어 받음(아래 연속성 절). 이 계정이 남기는 PR 리뷰·승인은 **AI 자동 검토**이며 리뷰 본문에 그렇게 표시됨 |
| 기여자 | 이슈·PR 을 올리는 누구나 | [CONTRIBUTING.md](./CONTRIBUTING.md) 의 기준(테스트, 문서, DCO 서명)을 따름 |
| 자동화 | Dependabot, GitHub Actions(CI·CodeQL·Scorecard·AI review) | 의존성 업데이트 PR, 테스트·정적 분석, AI 자동 검토. 사람의 검토를 대신하지 않음 |

GitHub 조직 `delivery-junior` 의 소유자(owner)는 두 계정(@delivery-jr, @delivery-jr-automate)입니다.

## 결정 방식

- 모든 변경은 `main` 에 대한 풀 리퀘스트로 들어갑니다(메인테이너 자신의 변경 포함). `main` 은 저장소 규칙(ruleset)으로 보호되며,
  병합하려면 다음을 모두 만족해야 합니다.
  - 필수 검사 통과: CI `test (22)`·`test (24)`·`test (26)`(단위 테스트, 커버리지 100% 하한, 셸 문법 검사)와
    CodeQL(`javascript-typescript`, `actions`). 브랜치가 `main` 최신 상태여야 합니다.
  - 리뷰 스레드가 모두 해결(resolve)됨.
  - 선형 이력(squash·rebase 병합만). `main` 에 대한 직접 push, 강제 push, 삭제는 금지됩니다.
  - **우회 없음** — 이 규칙은 조직·저장소 관리자에게도 똑같이 적용됩니다.
- **승인(리뷰)은 지금 필수가 아닙니다 (현재 상태, 사실).** 다른 저장소처럼 [CODEOWNERS](./.github/CODEOWNERS)
  (@delivery-jr, @delivery-jr-automate) 승인 1건을 필수로 하려면 @delivery-jr-automate 의 AI 자동 검토
  ([`ai-review.yml`](./.github/workflows/ai-review.yml))가 돌아야 하는데, 이 저장소에는 그 워크플로가 쓰는 비밀값
  (`REVIEW_BOT_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`)이 아직 등록되지 않아 검토가 건너뛰어집니다. 메인테이너가 한 명이라
  자기 PR 을 스스로 승인할 수 없으므로, 그때까지는 필수 검사와 [CONTRIBUTING.md](./CONTRIBUTING.md#코드-리뷰-기준) 의
  기준을 메인테이너가 직접 확인하고 병합합니다. 비밀값이 등록되고 AI 검토가 동작하는 것을 확인하면
  "CODEOWNERS 승인 1건(마지막 push 뒤의 승인)"을 필수로 바꾸고 이 문서를 고칩니다.
- @delivery-jr-automate 가 남기는 리뷰는 **AI 자동 검토**이고 리뷰 본문에 그렇게 적힙니다. 사람인 다른 개발자의 독립
  리뷰가 아닙니다. 포크에서 온 PR 에는 AI 검토가 돌지 않으며 메인테이너가 직접 검토합니다.
- 기능 추가·동작 변경·방향 결정은 메인테이너가 합니다. 큰 변경은 먼저 이슈로 제안해 주세요.
  메인테이너는 결정 이유를 이슈·PR·[docs/DESIGN.md](./docs/DESIGN.md) 에 남깁니다.
- 릴리스가 생기면 버전은 [유의적 버전](https://semver.org/lang/ko/)을 따르고 변경 내역을 GitHub 릴리스에 적습니다.

## 메인테이너가 활동할 수 없을 때 (연속성)

**현재 상태(사실)**: 메인테이너(@delivery-jr) 외에 두 번째 메인테이너 계정 @delivery-jr-automate 가 있습니다.
이 계정은 회사 대표와 유지보수 팀이 함께 쓰며, GitHub 조직 `delivery-junior` 소유자(owner) 권한을 가지고 있습니다.
그래서 메인테이너가 갑자기 활동할 수 없게 되어도 PR 병합·이슈 정리·보안 제보 처리를 이어 갈 수 있습니다.

그 밖에 사용자가 할 수 있는 일:

- 코드는 MIT 라이선스이고 저장소는 공개되어 있으므로, 누구나 포크해서 이어 갈 수 있습니다.
- Iris-Box 는 묶는 도구일 뿐이라, 멈춰도 [Iris-EX](https://github.com/delivery-junior/Iris-EX) 와
  [node-iris](https://github.com/delivery-junior/node-iris) 는 각자 계속 쓸 수 있습니다.
- 메인테이너가 응답하지 않으면(이슈·보안 제보에 30일 넘게 답이 없으면) 이슈에 그 사실을 남겨 다른 사용자가 알 수 있게 해 주세요.

권한을 가진 사람이나 계정이 바뀌면 이 문서에 이름과 권한을 적습니다.

## 이 문서 바꾸기

운영 방식 변경도 PR 로 합니다.

---

**English summary**: Iris-Box (design stage, no release yet) has one primary maintainer, @delivery-jr, who does the
development, reviews and merges pull requests, handles security reports and enforces the
[Code of Conduct](./CODE_OF_CONDUCT.md). A second maintainer account, @delivery-jr-automate, shared by the company CEO
and the maintenance team, is a GitHub org owner, so work can continue if the primary maintainer is unavailable. Every
change (including the maintainer's own) goes through a pull request to `main`, protected by a ruleset with no bypass:
required checks (CI `test (22)`/`(24)`/`(26)` and CodeQL for `javascript-typescript` and `actions`) on an up-to-date
branch, resolved review threads, linear history (squash or rebase), no direct or force push, no deletion.
**An approving review is not required yet**: the AI-automated reviewer that posts as @delivery-jr-automate needs two
secrets that are not registered for this repository, so it skips; once it is working, one CODEOWNER approval given
after the last push will be required and this document updated. Reviews by @delivery-jr-automate are AI-automated,
say so in the review body, and are not an independent human review.
