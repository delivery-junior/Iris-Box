<div align="center">

<img src="https://raw.githubusercontent.com/delivery-junior/Iris-Box/main/.github/assets/og-iris-box.png" alt="Iris-Box — 카카오톡 봇 환경을 명령 하나로" width="100%">

# Iris-Box

**카카오톡 봇 환경을 명령 하나로**

</div>

<p align="center">
<a href="https://github.com/delivery-junior/Iris-Box/actions/workflows/ci.yml"><img src="https://github.com/delivery-junior/Iris-Box/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="https://github.com/delivery-junior/Iris-Box/actions/workflows/codeql.yml"><img src="https://github.com/delivery-junior/Iris-Box/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
<a href="https://codecov.io/gh/delivery-junior/Iris-Box"><img src="https://codecov.io/gh/delivery-junior/Iris-Box/graph/badge.svg" alt="codecov"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/delivery-junior/Iris-Box"><img src="https://api.scorecard.dev/projects/github.com/delivery-junior/Iris-Box/badge" alt="OpenSSF Scorecard"></a>
<a href="./LICENSE"><img src="https://img.shields.io/github/license/delivery-junior/Iris-Box" alt="license"></a>
</p>

<p align="center">
<a href="#목표">목표</a> · <a href="docs/DESIGN.md">설계</a> · <a href="docs/ROADMAP.md">로드맵</a> · <a href="docs/VERIFICATION.md">검증 현황</a> · <a href="#앱--studio-계획">앱 · Studio 계획</a> · <a href="docs/HOSTS.md">돌릴 수 있는 곳</a> · <a href="https://github.com/delivery-junior/Iris-EX">Iris-EX</a> · <a href="https://github.com/delivery-junior/node-iris">node-iris</a>
</p>

> **시제품 단계 — 카카오톡으로는 아직 확인하지 못했습니다.**
> 이 저장소에는 설계 문서, 이미지 정의, CLI 시제품(0.0.1)이 있습니다. binder 가 있는 Linux(x86_64) 한 곳에서
> 안드로이드 부팅, Iris-EX 자동 실행, APK 설치, 백업·복원까지는 실제로 돌려 확인했습니다
> ([docs/VERIFICATION.md](docs/VERIFICATION.md)). **카카오톡 로그인, 메시지 수신·전송은 아직 확인하지 못했습니다.**
> 운영에 쓰지 마세요. 남은 가정은 [docs/DESIGN.md](docs/DESIGN.md#아직-확인하지-못한-것) 에, 순서는 [docs/ROADMAP.md](docs/ROADMAP.md) 에 있습니다.

> **English** — Iris-Box aims to bring up everything a KakaoTalk bot needs (an Android instance,
> the [Iris-EX](https://github.com/delivery-junior/Iris-EX) daemon and a bot project) with one command on Windows,
> macOS and Linux. **It is a prototype.** On one Linux x86_64 host with binder, booting Android, auto-starting Iris-EX,
> installing an APK and backup/restore have been run for real ([docs/VERIFICATION.md](docs/VERIFICATION.md));
> **logging in to KakaoTalk and receiving or sending messages have not been verified.** The repository
> holds the design, an image definition, a CLI prototype for Linux hosts whose kernel has binder, and a read-only-by-default
> MCP server (`iris-box mcp`, see [docs/MCP.md](docs/MCP.md)) not yet tried against a live Iris-EX. The rest of this
> README is in Korean; issues, pull requests and security reports in English are welcome
> (see [CONTRIBUTING.md](./CONTRIBUTING.md) and [SECURITY.md](./SECURITY.md)).

## 목표

카카오톡 봇을 돌리려면 안드로이드 기기(또는 가상 기기), 그 안의 카카오톡, 메시지를 읽고 보내는 데몬
([Iris-EX](https://github.com/delivery-junior/Iris-EX)), 그리고 봇 프로젝트([node-iris](https://github.com/delivery-junior/node-iris))가
필요합니다. 지금은 이걸 `adb connect`, `adb push`, 수동 실행으로 하나씩 맞춥니다. Iris-Box 는 이 과정을 묶으려는 도구입니다.

- **명령 하나** — Windows, macOS, Linux 어디서나 같은 명령으로.
- **가능한 한 가볍게** — 필요한 것만 띄우고, 무거운 개발 도구(Android SDK 등)를 요구하지 않습니다.
- **실제 태블릿처럼** — 안드로이드 인스턴스는 upstream Iris 의 `iris_control` 처럼 태블릿으로 보입니다
  (`ro.product.model=SM-T970`, `ro.product.brand=Samsung`, 태블릿 특성).
- **화면은 scrcpy 로** — 로그인처럼 사람이 해야 하는 일은 [scrcpy](https://github.com/Genymobile/scrcpy) 로 화면을 보고 조작합니다.
- **MCP 서버** — `iris-box mcp` 로 AI 도구가 상태를 볼 수 있게 합니다. 기본은 읽기 전용이고, 메시지 전송은
  명시적으로 허용한 대상(allow-list)에만 합니다.

위 다섯 가지는 **계획**입니다. 아래 표가 지금 저장소에 실제로 있는 것입니다.

## 지금 있는 것과 없는 것

| 항목 | 상태 |
|---|---|
| 설계 문서 ([DESIGN](docs/DESIGN.md), [HOSTS](docs/HOSTS.md), [ROADMAP](docs/ROADMAP.md)) | 있음. 조사한 사실에는 출처를 적었습니다 |
| 이미지 정의 ([`image/`](image), [`compose.yaml`](compose.yaml)) — redroid 14 + Iris-EX + init 서비스 | Linux x86_64 한 곳에서 빌드·부팅·자동 실행 확인 ([검증 현황](docs/VERIFICATION.md)). ARM64 미확인 |
| CLI 시제품 ([`bin/`](bin), [`packages/cli`](packages/cli), [`packages/core`](packages/core)) — *direct 드라이버*: 호스트 Linux 커널에 binder 가 있을 때 docker 로 직접 실행 | 단위 테스트(커버리지 100%) + 같은 곳에서 모든 명령을 실제로 실행(옮기기 전의 `lib/` 로). 옮긴 CLI 로는 `doctor`·`up`·`status`·`down` 만 다시 돌림([기록](docs/VERIFICATION.md)). **카카오톡 설치·로그인은 미확인** |
| *vm 드라이버* — binder 가 있는 작은 Linux VM 을 CLI 가 직접 띄워 그 안에서 같은 컨테이너 실행 (Windows·macOS·binder 없는 Linux 용) | **시제품** (`--driver vm` 으로 직접 골라야 켜짐). Linux x86_64 + KVM 한 곳에서 확인 항목 1~4 통과 ([검증 현황](docs/VERIFICATION.md)). QEMU·게스트 이미지는 처음 켤 때 [릴리스](https://github.com/delivery-junior/Iris-Box/releases/tag/qemu-v11.1.4-irisbox.1)에서 받음(SHA-256 확인, [`vm/guest/build.sh`](vm/guest/build.sh) 로 직접 만들 수도 있음). macOS·Windows 미검증 — 앱으로 확인하는 절차: [macOS](docs/MACOS-TEST.md), [Windows](docs/WINDOWS-TEST.md) |
| `iris-box mcp` — AI 도구용 MCP 서버 (stdio, 기본 읽기 전용) | 있음. 단위 테스트(가짜 Iris-EX)와 Claude Code 실제 연결로 확인. **실제 Iris-EX·카카오톡으로는 미확인** |
| scrcpy 연결 | **없음** (설계만) |
| npm 배포, 미리 빌드한 이미지 | **없음** |

## 실행 검증 현황

실제로 돌려 보고 확인한 것만 "검증됨"으로 적습니다. 항목과 기준은 [docs/VERIFICATION.md](docs/VERIFICATION.md) 에 있습니다.

| 운영체제 | 실행 방식 | 상태 |
|---|---|---|
| Linux (x86_64) | direct (호스트 커널의 binder) | **일부** — 확인 항목 1~5 통과 (2026-12-07, Ubuntu 26.04 · 커널 7.0), 6~8 남음 |
| Linux (x86_64) | vm (QEMU + KVM) | 진행 중 |
| Linux (ARM64) | direct | 미검증 |
| macOS (Apple Silicon · Intel) | vm (QEMU + Hypervisor.framework) | 미검증 |
| Windows 10/11 | vm (QEMU + WHPX) | 미검증 |
| macOS — Docker Desktop · OrbStack | direct | **불가** (VM 커널에 binder 없음) |
| Windows — WSL2 기본 커널 · Docker Desktop | direct | **불가** (WSL2 공식 커널에 binder 없음) |

카카오톡 로그인·메시지 수신·전송은 어느 환경에서도 아직 확인하지 못했습니다.

## 실행 방식 (계획)

안드로이드 컨테이너([redroid](https://github.com/remote-android/redroid-doc))는 가상 머신이 아니라 호스트의 Linux 커널을
그대로 쓰므로, 커널에 binder 가 있어야 합니다. 그런데 기본 WSL2 커널, Docker Desktop, macOS 에는 binder 가 없습니다
([docs/HOSTS.md](docs/HOSTS.md)). 그래서 "호스트에서 redroid 를 직접 실행"만으로는 목표(어디서나 명령 하나)를 이룰 수 없고,
실행 방식을 두 가지 **드라이버**로 나눕니다.

| 드라이버 | 언제 | 하는 일 | 상태 |
|---|---|---|---|
| `direct` | 호스트가 Linux 이고 커널에 binder 가 있을 때 | 안드로이드 컨테이너를 호스트의 docker 로 직접 실행 | CLI 시제품 있음. Linux x86_64 에서 카카오톡 없이 할 수 있는 데까지 확인 |
| `vm` | 그 밖의 모든 경우 (Windows, macOS, binder 없는 Linux) | CLI 가 binder 를 넣은 작은 Linux VM 을 QEMU(KVM / WHPX / HVF 가속)로 띄우고 그 안에서 같은 컨테이너를 실행 | 설계만 |

공식 Android Emulator 를 쓰는 방법도 검토했지만, 시스템 이미지를 고치지 않고는 기기 모델을 바꿀 수 없고 재배포에
라이선스 제약이 있다는 조사 결론에 따라 1순위에서 뺐습니다. 이유와 남은 질문은 [docs/DESIGN.md](docs/DESIGN.md) 에 있습니다.

## CLI 시제품 (direct 드라이버)

지금 있는 명령입니다. Linux x86_64 한 곳에서 모두 실제로 실행해 봤습니다 (`install-kakao` 는 카카오톡이 아닌 다른 APK 로,
`bot` 은 제외). 확인한 범위는 [docs/VERIFICATION.md](docs/VERIFICATION.md) 에 있습니다.

```bash
node bin/iris-box.mjs help            # 아직 npm 에 배포하지 않았습니다

iris-box doctor                       # 이 컴퓨터에서 direct 드라이버로 돌릴 수 있는지 확인
iris-box init                         # 설정과 접속 토큰 만들기 (~/.iris-box)
iris-box build                        # redroid + Iris-EX 이미지 만들기 (Iris-EX 0.1.0 APK 를 받아 고정한 SHA-256 으로 확인. 직접 받은 APK 를 줄 수도 있음: build Iris-EX.apk)
iris-box up                           # 안드로이드 켜기 (Iris-EX 는 부팅 때 자동 실행)
iris-box install-kakao KakaoTalk.apk  # 내가 받은 카카오톡 APK 설치
iris-box open                         # 대시보드 주소
iris-box bot my-bot                   # 이 환경에 연결된 봇 프로젝트 만들기
```

그 밖에 `status`, `token`, `logs`, `shell`, `iris-restart`, `backup`, `restore`, `down`, `restart`, `mcp` 가 있습니다.
`iris-box accel` 은 vm 드라이버의 가상화 가속(KVM · WHPX · HVF)을 쓸 수 있는지, 없으면 왜인지 알려 주고, Windows 에서는
`iris-box accel enable` 이 관리자 권한 창(UAC)을 띄워 "Windows 하이퍼바이저 플랫폼"을 켭니다(켠 뒤 다시 시작).
`accel` 은 Linux(WSL2, 중첩 가상화 없음)에서만 실행해 봤고, Windows·macOS 에서는 아직 아무도 실행해 보지 않았습니다.

- **이미지 하나.** `redroid/redroid:14.0.0` (digest 로 고정) 위에 Iris-EX APK 와 안드로이드 init 서비스 정의를 얹습니다.
- **포트는 `127.0.0.1:3000` 하나.** Iris-EX 의 토큰은 `init` 때 만들어 컨테이너에 넣습니다.
- **데이터는 docker 볼륨 하나**(`/data`). `backup`/`restore` 가 통째로 다룹니다.
- 의존성이 없는 Node.js(22.12 이상) 스크립트입니다. (저장소의 `packages/` 는 다음 단계를 위한 것이고 CLI 는 쓰지 않습니다.)

### 얼마나 가벼운가 (측정값)

2026-12-07, Ubuntu 26.04 · 커널 7.0 · x86_64 (32 vCPU, KVM 없는 Hyper-V 게스트), 카카오톡을 설치하지 않은 상태에서 잰 값입니다.
카카오톡을 설치하고 로그인하면 더 늘어납니다 (그 값은 아직 재지 못했습니다).

| 항목 | 값 |
|---|---|
| 이미지 | 내려받는 크기 약 0.87 GB, 풀린 크기 약 3.0 GB (redroid 2.98 GB + Iris-EX APK 20 MB) |
| 이미지 빌드 (`iris-box build`) | 약 2초 (`RUN` 이 없어 복사만 함) |
| 부팅 (`docker run` → `sys.boot_completed=1`) | 8.3 ~ 8.6초 (새 볼륨, 3회) |
| 가만히 있을 때 메모리 | 약 725 MiB (그중 프로세스 메모리 약 495 MiB) |
| 가만히 있을 때 CPU | 코어 하나의 약 0.5% |
| 첫 부팅 뒤 데이터 볼륨 | 약 30 MB |
| Iris-EX 데몬 | 약 160 MiB (위 메모리와 별도, 카카오톡 DB 가 생긴 뒤에 뜸) |

쓰지 않는 기본 앱 18개를 꺼 보았지만 메모리가 약 35 MiB(5%) 줄어드는 데 그쳐 기본 설정에 넣지 않았습니다.

## MCP 서버 (`iris-box mcp`)

AI 도구(Claude Code 등)가 Iris-EX 를 도구 호출로 읽을 수 있게 하는 [MCP](https://modelcontextprotocol.io) 서버입니다.
기본은 읽기 전용(상태, 방, 메시지 읽기·검색, 새 메시지 기다리기)이고, 메시지 전송은 `--allow-send` 와 허용 방
목록(`--send-room`)이 있을 때만 생깁니다. 채팅 내용은 신뢰할 수 없는 데이터로 다룹니다.

```bash
claude mcp add --transport stdio iris-box -- node /path/to/Iris-Box/bin/iris-box.mjs mcp
```

**아직 실제 Iris-EX + 로그인한 카카오톡으로는 확인하지 않았습니다.** 도구 목록, 안전장치, 남는 위험은 [docs/MCP.md](docs/MCP.md) 에 있습니다.

## 앱 · Studio 계획

다음 단계는 Iris-Box 를 **데스크톱 앱 하나**로 만드는 것입니다(Electron, TypeScript). 앱 안에는 실행 중인 Iris 에 붙어
클릭으로 봇 기능을 만드는 **Iris-Box Studio** 가 들어갑니다. 만든 기능은 평범한 [node-iris](https://github.com/delivery-junior/node-iris)
프로젝트의 코드가 되고, 언제든 편집기로 열어 손으로 이어서 개발할 수 있습니다. 손으로 고친 코드는 Studio 가 덮어쓰지도
해석하지도 않습니다. 지금의 CLI 는 headless 서버용으로 그대로 남습니다.

**아직 계획입니다.** 앱도 Studio 도 코드가 없고, 문서에 적힌 동작은 어느 것도 실제로 확인하지 않았습니다.

| 문서 | 내용 | 상태 |
|---|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 저장소 구조, 프로세스 구성, 보안 모델, 포장·배포, 테스트 | 계획 |
| [docs/STUDIO.md](docs/STUDIO.md) | Studio 명세: 기능 모델, 코드 생성과 손수정 감지, 샌드박스, 화면 | 계획 |
| [docs/WORK-BREAKDOWN.md](docs/WORK-BREAKDOWN.md) | 구현을 나눈 작업 묶음 14개 | 계획 |
| [`packages/studio-core/schema/`](packages/studio-core/schema) | Studio 기능 모델의 JSON Schema (v1) | 있음 |
| [`packages/`](packages) | TypeScript 패키지의 자리와 인터페이스(형·상수), 화면 ↔ 백엔드 호출 계약 | 뼈대만 있음 — **구현은 대부분 비어 있습니다** |
| [`apps/desktop`](apps/desktop) | 최소 실행 틀: 창 하나에 "설계 단계" 화면이 뜨고 백엔드와 한 번 왕복(`app.ping`)합니다 | 있음. CI 가 세 운영체제에서 포장 전 앱을 띄워 확인합니다. **기능은 없습니다** |

## 꼭 알아야 할 것

- **카카오톡 APK 는 들어 있지 않습니다.** 재배포할 수 없으므로 직접 받은 파일을 넣습니다.
- **로그인은 사람이 합니다.** 보조 기기 로그인은 휴대폰 카카오톡에 뜨는 인증번호가 필요합니다. 로그인 화면에서
  반드시 **"서브로 사용하기"** 를 고르세요. 이 선택지가 보이지 않으면 멈추세요 — 휴대폰이 로그아웃될 수 있습니다.
- **계정 제한 위험.** 카카오톡 데이터를 읽고 자동으로 메시지를 보내는 일은 카카오 운영정책에 어긋날 수 있습니다.
  잃어도 되는 계정으로 시작하세요. 이 프로젝트는 카카오와 관계가 없습니다.
- **전용 서버나 VM 을 권합니다.** 안드로이드 컨테이너는 특권(`--privileged`) 컨테이너이고, redroid 14 이미지는
  2024-05 이후 보안 패치가 없습니다. 또 안드로이드가 부팅하면서 **호스트의 커널 설정을 바꿉니다** (모듈 자동 적재 끔,
  `perf`·BPF 제한 풀림 등 — [docs/HOSTS.md](docs/HOSTS.md#안드로이드가-호스트에-남기는-것)). 범위와 제보 방법은 [SECURITY.md](SECURITY.md) 에 있습니다.
- **호스트에 남는 변화.** direct 드라이버로 한 번 켜면 `kernel.modprobe`(비워짐), `perf_event_paranoid`, `unprivileged_bpf_disabled`,
  `panic_on_oops`, `vm.overcommit_memory`, `binfmt_misc` 등록 같은 호스트 설정이 바뀌고, 컨테이너를 꺼도 **호스트를 재부팅할 때까지**
  그대로입니다 (전체 표: [docs/HOSTS.md](docs/HOSTS.md#안드로이드가-호스트에-남기는-것)). 그래서 direct 드라이버는 이 용도로만 쓰는
  전용 서버나 VM 에서 돌리세요. vm 드라이버(시제품)는 안드로이드를 VM 안에서 돌리므로 이 변화가 VM(게스트) 안에만 생깁니다.

## 개발

```bash
npm ci              # 테스트·검사에 필요한 개발 의존성 설치 (CLI 실행만 할 때는 필요 없습니다)
npm test            # 단위 테스트(vitest). docker·QEMU·네트워크·홈 폴더를 쓰지 않습니다
npm run coverage    # 커버리지 보고. 줄·분기·함수·문장 중 하나라도 100% 미만이면 실패
npm run typecheck && npm run lint && npm run format:check

# 데스크톱 앱 틀을 띄워 보려면 (Electron 바이너리를 한 번 받습니다)
node node_modules/electron/install.js
npm run build && npm start -w @iris-box/desktop
```

기여 방법은 [CONTRIBUTING.md](CONTRIBUTING.md), 운영 방식은 [GOVERNANCE.md](GOVERNANCE.md),
행동 강령은 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) 에 있습니다.

## 라이선스

[MIT](LICENSE). 만들어지는 이미지는 redroid(Apache-2.0, AOSP 서드파티 포함)를 바탕으로 하며,
지금은 이미지를 배포하지 않고 각자 컴퓨터에서 빌드합니다 ([docs/DESIGN.md](docs/DESIGN.md#이미지를-배포하지-않는-이유)).
