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
<a href="#화면">화면</a> · <a href="#목표">목표</a> · <a href="docs/DESIGN.md">설계</a> · <a href="docs/ROADMAP.md">로드맵</a> · <a href="docs/VERIFICATION.md">검증 현황</a> · <a href="#데스크톱-앱--studio">데스크톱 앱 · Studio</a> · <a href="docs/HOSTS.md">돌릴 수 있는 곳</a> · <a href="https://github.com/delivery-junior/Iris-EX">Iris-EX</a> · <a href="https://github.com/delivery-junior/node-iris">node-iris</a> · <a href="#출처참고">출처·참고</a>
</p>

## 화면

<p align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/home-dark.png">
  <img src="docs/images/home-light.png" alt="Iris-Box 데스크톱 앱 홈: 안드로이드·카카오톡·Iris-EX·봇 상태 카드, 연결, 점검 결과, 활동 기록" width="100%">
</picture>
</p>

<p align="center"><sub>홈 — 안드로이드, 카카오톡, Iris-EX, 봇의 상태와 연결, 점검 결과, 활동 기록을 한 화면에서 봅니다.</sub></p>

| 초기 설정 | 초기 설정 단계 |
|---|---|
| <img src="docs/images/setup-progress.png" alt="홈의 초기 설정 카드: 7단계 목록과 초기 설정 시작 버튼"> | <img src="docs/images/setup-steps.png" alt="초기 설정 3단계 파일 다운로드: 단계 표시줄"> |
| 초기 설정을 "나중에 하기"로 미루면 홈에 7단계 진행 카드가 나옵니다. | 시스템 점검부터 연결 확인까지 단계별로 안내합니다. |
| **Studio — 기능** | **Studio — 샌드박스** |
| <img src="docs/images/studio-features.png" alt="Studio 기능 목록: 이름, 언제, 켜진 방, 상태"> | <img src="docs/images/studio-sandbox.png" alt="Studio 샌드박스: 테스트 입력과 단계별 결과"> |
| 화면에서 만든 기능과 코드로 작성한 기능을 함께 관리합니다. | 메시지를 보내지 않고 봇이 어떻게 동작하는지 확인합니다. |

<details>
<summary>화면 더 보기 (기능 편집, 직접 수정한 코드, 화면 보기, 설정)</summary>

| 기능 편집 | 직접 수정한 코드 |
|---|---|
| <img src="docs/images/studio-editor.png" alt="기능 편집의 동작 탭: HTTP 요청 단계"> | <img src="docs/images/studio-hand-edited.png" alt="직접 수정됨 카드: 이 코드는 GUI로 읽을 수 없습니다"> |
| 언제 · 조건 · 동작 · 문구 · 방을 탭으로 나눠 편집합니다. | 손으로 고친 코드는 덮어쓰지 않고 편집기로 엽니다. |
| **화면 보기** | **설정 (어두운 테마)** |
| <img src="docs/images/screen.png" alt="화면 보기: scrcpy 창 열기"> | <img src="docs/images/settings-dark.png" alt="설정: 테마, 실행 방식, 가상화 가속"> |
| 안드로이드 화면을 scrcpy 창으로 열어 직접 조작합니다. | 실행 방식(`direct` · `vm`), 가상화 가속, 테마를 정합니다. |

</details>

<sub>CI의 화면 비교 테스트가 고정된 예시 데이터로 찍은 앱 화면입니다(기준 그림: [`apps/desktop/e2e/visual`](apps/desktop/e2e/visual)). 봇·방·사람 이름과 주소는 모두 예시입니다.</sub>

> **시제품 단계 — 카카오톡으로는 아직 확인하지 못했습니다.**
> 이 저장소에는 설계 문서, 이미지 정의, CLI 시제품(0.0.1), 데스크톱 앱 시제품(시험판 `0.0.1-rc.N`은 아직 공개 전)이 있습니다. Linux(x86_64)에서
> direct·vm 두 방식으로 안드로이드 부팅, Iris-EX 자동 실행, APK 설치, 백업·복원까지는 실제로 돌려 확인했습니다
> ([docs/VERIFICATION.md](docs/VERIFICATION.md)). **카카오톡 로그인, 메시지 수신·전송은 아직 확인하지 못했습니다.**
> 운영에 쓰지 마세요. 남은 가정은 [docs/DESIGN.md](docs/DESIGN.md#아직-확인하지-못한-것)에, 순서는 [docs/ROADMAP.md](docs/ROADMAP.md)에 있습니다.

> **English** — Iris-Box aims to bring up everything a KakaoTalk bot needs (an Android instance,
> the Iris-EX daemon and a bot project) with one command on Windows,
> macOS and Linux. **It is a prototype.** On Linux x86_64, with both the *direct* and the *vm* driver, booting Android,
> auto-starting Iris-EX, installing an APK and backup/restore have been run for real ([docs/VERIFICATION.md](docs/VERIFICATION.md));
> **logging in to KakaoTalk and receiving or sending messages have not been verified.** The repository
> holds the design, an image definition, a CLI prototype (the *direct* driver for Linux hosts whose kernel has binder, and a
> *vm* driver prototype that boots a small Linux VM with QEMU), a read-only-by-default
> MCP server (`iris-box mcp`, see [docs/MCP.md](docs/MCP.md)) not yet tried against a live Iris-EX, and a desktop app
> prototype (Electron) with Iris-Box Studio whose release candidates are not public yet and which has not been run against a
> real Docker or VM from the app. The screenshots above come from the app's visual regression tests with sample data.
> The rest of this README is in Korean; issues, pull requests and security reports in English are welcome
> (see [CONTRIBUTING.md](./CONTRIBUTING.md) and [SECURITY.md](./SECURITY.md)). Upstream projects and references are listed
> under [출처·참고](#출처참고).

## 목표

카카오톡 봇을 돌리려면 안드로이드 기기(또는 가상 기기), 그 안의 카카오톡, 메시지를 읽고 보내는 데몬
([Iris-EX](https://github.com/delivery-junior/Iris-EX)), 그리고 봇 프로젝트([node-iris](https://github.com/delivery-junior/node-iris))가
필요합니다. 지금은 이걸 `adb connect`, `adb push`, 수동 실행으로 하나씩 맞춥니다. Iris-Box는 이 과정을 묶으려는 도구입니다.

- **명령 하나** — Windows, macOS, Linux 어디서나 같은 명령으로.
- **가능한 한 가볍게** — 필요한 것만 띄우고, 무거운 개발 도구(Android SDK 등)를 요구하지 않습니다.
- **실제 태블릿처럼** — 안드로이드 인스턴스는 upstream Iris의 `iris_control`처럼 태블릿으로 보입니다
  (`ro.product.model=SM-T970`, `ro.product.brand=Samsung`, 태블릿 특성).
- **화면은 scrcpy로** — 로그인처럼 사람이 해야 하는 일은 scrcpy로 화면을 보고 조작합니다.
- **MCP 서버** — `iris-box mcp`로 AI 도구가 상태를 볼 수 있게 합니다. 기본은 읽기 전용이고, 메시지 전송은
  명시적으로 허용한 대상(allow-list)에만 합니다.

위 다섯 가지는 **계획**입니다. 아래 표가 지금 저장소에 실제로 있는 것입니다.

## 지금 있는 것과 없는 것

| 항목 | 상태 |
|---|---|
| 설계 문서 ([DESIGN](docs/DESIGN.md), [HOSTS](docs/HOSTS.md), [ROADMAP](docs/ROADMAP.md)) | 있음. 조사한 사실에는 출처를 적었습니다 |
| 이미지 정의 ([`image/`](image), [`compose.yaml`](compose.yaml)) — redroid 14 + Iris-EX + init 서비스 | Linux x86_64 한 곳에서 빌드·부팅·자동 실행 확인 ([검증 현황](docs/VERIFICATION.md)). ARM64 미확인 |
| CLI 시제품 ([`bin/`](bin), [`packages/cli`](packages/cli), [`packages/core`](packages/core)) — *direct 드라이버*: 호스트 Linux 커널에 binder가 있을 때 docker로 직접 실행 | 단위 테스트(커버리지 100%) + 같은 곳에서 모든 명령을 실제로 실행(옮기기 전의 `lib/`로). 옮긴 CLI로는 `doctor`·`up`·`status`·`down`만 다시 돌림([기록](docs/VERIFICATION.md)). **카카오톡 설치·로그인은 미확인** |
| *vm 드라이버* — binder가 있는 작은 Linux VM을 CLI가 직접 띄워 그 안에서 같은 컨테이너 실행 (Windows·macOS·binder 없는 Linux용) | **시제품** (`--driver vm`으로 직접 골라야 켜짐). Linux x86_64 + KVM 한 곳에서 확인 항목 1~5 통과 ([검증 현황](docs/VERIFICATION.md)). QEMU·게스트 이미지는 처음 켤 때 [릴리스](https://github.com/delivery-junior/Iris-Box/releases/tag/qemu-v11.1.4-irisbox.2)에서 받음(SHA-256 확인, [`vm/guest/build.sh`](vm/guest/build.sh)로 직접 만들 수도 있음). macOS·Windows 미검증 — 앱으로 확인하는 절차: [macOS](docs/MACOS-TEST.md), [Windows](docs/WINDOWS-TEST.md) |
| `iris-box mcp` — AI 도구용 MCP 서버 (stdio, 기본 읽기 전용) | 있음. 단위 테스트(가짜 Iris-EX)와 Claude Code 실제 연결로 확인. **실제 Iris-EX·카카오톡으로는 미확인** |
| `iris-box screen` — scrcpy 창으로 안드로이드 화면 보기 (adbd는 보는 동안만 켜고, 호스트에는 `127.0.0.1`로만 넘기며, 붙으려면 이 설치의 키가 있어야 함. direct에서는 그동안 같은 Docker 네트워크의 컨테이너와 이 호스트의 프로세스도 컨테이너 주소로 닿지만 키 없이는 `unauthorized` — [docs/SECURITY.md](docs/SECURITY.md#adb)) | 있음. Linux x86_64의 두 드라이버에서 화면 없이(offscreen) 띄워 확인 ([기록](docs/VERIFICATION.md)). scrcpy는 CLI에서는 PATH의 것, 앱은 고정한 판을 받고 받아 둔 것이 없으면 PATH의 것(그때는 해시를 확인하지 않음). 사람이 화면을 보며 로그인하는 것은 **미확인** |
| `iris-box accel [enable]` — vm 드라이버의 가상화 가속 상태 / Windows에서 켜기 | 있음. Linux(WSL2, 중첩 가상화 없음)와 Linux + KVM에서만 실행. **Windows·macOS 미검증** |
| 데스크톱 앱 ([`apps/desktop`](apps/desktop)) — 초기 설정·홈·화면 보기·설정, Studio(봇 프로젝트 만들기·열기, 기능, 샌드박스, 로그), 앱에 든 Node·npm으로 봇 실행 | **시제품.** 단위 테스트·e2e(포장 전 앱)·포장한 앱의 기동·봇 실행 확인은 CI에서. **앱에서 실제 docker·VM을 켜 본 적은 없습니다** — 확인 절차: [macOS](docs/MACOS-TEST.md), [Windows](docs/WINDOWS-TEST.md) |
| 설치 파일 (dmg · setup.exe · deb · AppImage) | 시험판(`app-v0.0.1-rc.N`)을 릴리스 워크플로가 **초안**으로 만듦. 아직 공개 전, 서명 없음 ([설치 안내](docs/INSTALL.md)) |
| npm 배포, 미리 빌드한 안드로이드 이미지 | **없음** |

## 실행 검증 현황

실제로 돌려 보고 확인한 것만 "검증됨"으로 적습니다. 항목과 기준은 [docs/VERIFICATION.md](docs/VERIFICATION.md)에 있습니다.

| 운영체제 | 실행 방식 | 상태 |
|---|---|---|
| Linux (x86_64) | direct (호스트 커널의 binder) | **일부** — 확인 항목 1~5 통과 (2026-12-07, Ubuntu 26.04 · 커널 7.0), 6~8 남음 |
| Linux (x86_64) | vm (QEMU + KVM) | **일부** — 확인 항목 1~5 통과 (2026-12-07, Ubuntu 24.04 · 중첩 KVM), 6~8 남음 |
| Linux (ARM64) | direct | 미검증 |
| macOS (Apple Silicon · Intel) | vm (QEMU + Hypervisor.framework) | 미검증 |
| Windows 10/11 | vm (QEMU + WHPX) | 미검증 |
| macOS — Docker Desktop · OrbStack | direct | **불가** (VM 커널에 binder 없음) |
| Windows — WSL2 기본 커널 · Docker Desktop | direct | **불가** (WSL2 공식 커널에 binder 없음) |

카카오톡 로그인·메시지 수신·전송은 어느 환경에서도 아직 확인하지 못했습니다.

## 실행 방식

안드로이드 컨테이너(redroid)는 가상 머신이 아니라 호스트의 Linux 커널을
그대로 쓰므로, 커널에 binder가 있어야 합니다. 그런데 기본 WSL2 커널, Docker Desktop, macOS에는 binder가 없습니다
([docs/HOSTS.md](docs/HOSTS.md)). 그래서 "호스트에서 redroid를 직접 실행"만으로는 목표(어디서나 명령 하나)를 이룰 수 없고,
실행 방식을 두 가지 **드라이버**로 나눕니다.

| 드라이버 | 언제 | 하는 일 | 상태 |
|---|---|---|---|
| `direct` | 호스트가 Linux이고 커널에 binder가 있을 때 | 안드로이드 컨테이너를 호스트의 docker로 직접 실행 | CLI 시제품 있음. Linux x86_64에서 카카오톡 없이 할 수 있는 데까지 확인 |
| `vm` | 그 밖의 모든 경우 (Windows, macOS, binder 없는 Linux) | CLI가 binder를 넣은 작은 Linux VM을 QEMU(KVM / WHPX / HVF 가속)로 띄우고 그 안에서 같은 컨테이너를 실행 | 시제품 (`--driver vm`으로 직접 골라야 켜짐). Linux x86_64 + KVM에서 확인, macOS·Windows 미검증 |

공식 Android Emulator를 쓰는 방법도 검토했지만, 시스템 이미지를 고치지 않고는 기기 모델을 바꿀 수 없고 재배포에
라이선스 제약이 있다는 조사 결론에 따라 1순위에서 뺐습니다. 이유와 남은 질문은 [docs/DESIGN.md](docs/DESIGN.md)에 있습니다.

## CLI 시제품

지금 있는 명령입니다. 기본은 direct 드라이버이고, `--driver vm`(또는 `iris-box init --driver vm`)이면 같은 명령이 vm 드라이버로 갑니다.
Linux x86_64에서 실제로 실행해 봤습니다 (`install-kakao`는 카카오톡이 아닌 다른 APK로, `bot`과 `init --tcp-control`은 제외).
확인한 범위는 [docs/VERIFICATION.md](docs/VERIFICATION.md)에 있습니다.

```bash
node bin/iris-box.mjs help            # 아직 npm 에 배포하지 않았습니다

iris-box doctor                       # 이 컴퓨터에서 direct 드라이버로 돌릴 수 있는지 확인
iris-box init                         # 설정과 접속 토큰 만들기 (~/.iris-box)
iris-box build                        # redroid + Iris-EX 이미지 만들기 (Iris-EX 0.3.0 APK 를 받아 고정한 SHA-256 으로 확인. 직접 받은 APK 를 줄 수도 있음: build Iris-EX.apk)
iris-box up                           # 안드로이드 켜기 (Iris-EX 는 부팅 때 자동 실행)
iris-box install-kakao KakaoTalk.apk  # 내가 받은 카카오톡 설치 (APK, 분할 APK 여러 개, 묶음 파일 .apkm·.xapk·.apks 모두 가능)
iris-box open                         # 대시보드 주소
iris-box screen                       # 안드로이드 화면 보기 (PATH 의 scrcpy, Ctrl+C 로 끝)
iris-box bot my-bot                   # 이 환경에 연결된 봇 프로젝트 만들기
```

그 밖에 `status`, `token`, `logs`, `shell`, `iris-restart`, `update-iris`, `backup`, `restore`, `down`, `restart`, `accel`, `mcp`가 있습니다
(전체 목록과 옵션: `iris-box help`). 상태를 바꾸는 명령(`build` · `up` · `down` · `restart` · `iris-restart` · `install-kakao` · `backup` · `restore`)은
같은 설정 폴더에서 데스크톱 앱까지 통틀어 한 번에 하나만 돕니다 — 다른 작업이 하고 있으면 기다리지 않고 거절합니다.
`iris-box update-iris --check`는 Iris-EX 새 버전이 있는지 GitHub 릴리스에 묻고, `--check` 없이 실행하면 그 판을 받아 릴리스의 SHA-256 두 곳
(`Iris-EX.apk.SHA256` 파일과 GitHub 이 보여 주는 자산 digest)과 맞춰 본 뒤 설정 폴더에 둡니다. 안드로이드를 다시 시작할 때 적용됩니다
(vm: `restart`, direct: `build` 뒤 `down`·`up`). 큰 변경(0.x 의 minor, 그 밖의 major)은 `--yes`를 붙여야 받습니다.
`iris-box accel`은 vm 드라이버의 가상화 가속(KVM · WHPX · HVF)을 쓸 수 있는지, 없으면 왜인지 알려 주고, Windows에서는
`iris-box accel enable`이 관리자 권한 창(UAC)을 띄워 "Windows 하이퍼바이저 플랫폼"을 켭니다(켠 뒤 다시 시작).
`accel`은 Linux(WSL2의 중첩 가상화 없는 환경, KVM이 있는 호스트)에서만 실행해 봤고, Windows·macOS에서는 아직 아무도 실행해 보지 않았습니다.

Windows의 vm 드라이버는 QEMU 제어 채널을 인증 없는 `127.0.0.1` TCP 포트로 열어야 해서, 사용자가 직접 허용해야 켜집니다:
`iris-box init --tcp-control` (거두기: `--no-tcp-control`). 혼자 쓰는 PC에서만 켜세요 — 위험 설명은 [docs/SECURITY.md](docs/SECURITY.md)에 있습니다.
Windows가 아닌 곳에서는 필요 없어 거절합니다. Windows에서 이 통로로 VM을 켜는 것은 아직 아무도 해 보지 않았습니다.
`init`은 `--driver`, `--tcp-control`, `--no-tcp-control` 말고 다른 인자를 받으면 아무것도 쓰지 않고 오류로 끝납니다(예전에는 조용히 무시했습니다).

- **이미지 하나.** `redroid/redroid:14.0.0` (digest로 고정) 위에 Iris-EX APK와 안드로이드 init 서비스 정의를 얹습니다.
- **포트는 `127.0.0.1`의 하나** — 처음 켤 때 빈 포트를 골라 설정에 적고 `iris-box status`가 보여 줍니다 (직접 정하기: `iris-box init --port <번호>`). Iris-EX의 토큰은 `init` 때 만들어 컨테이너에 넣습니다.
- **데이터는 docker 볼륨 하나**(`/data`). `backup`/`restore`가 통째로 다룹니다.
- Node.js 22.18 이상이면 설치 없이 돕니다: [`bin/iris-box.mjs`](bin/iris-box.mjs)가 [`packages/cli`](packages/cli)의 TypeScript 원본을 빌드 없이 실행합니다.
  바깥 npm 의존성은 없습니다. TypeScript 지원을 빼고 빌드한 Node(예: Ubuntu의 `nodejs` 패키지)라면 `npm ci && npm run build`를 한 번 하세요.

### 얼마나 가벼운가 (측정값)

2026-12-07, Ubuntu 26.04 · 커널 7.0 · x86_64 (32 vCPU, KVM 없는 Hyper-V 게스트), 카카오톡을 설치하지 않은 상태에서 잰 값입니다.
카카오톡을 설치하고 로그인하면 더 늘어납니다 (그 값은 아직 재지 못했습니다).

| 항목 | 값 |
|---|---|
| 이미지 | 내려받는 크기 약 0.87 GB, 풀린 크기 약 3.0 GB (redroid 2.98 GB + Iris-EX APK 20 MB) |
| 이미지 빌드 (`iris-box build`) | 약 2초 (`RUN`이 없어 복사만 함) |
| 부팅 (`docker run` → `sys.boot_completed=1`) | 8.3 ~ 8.6초 (새 볼륨, 3회) |
| 가만히 있을 때 메모리 | 약 725 MiB (그중 프로세스 메모리 약 495 MiB) |
| 가만히 있을 때 CPU | 코어 하나의 약 0.5% |
| 첫 부팅 뒤 데이터 볼륨 | 약 30 MB |
| Iris-EX 데몬 | 약 160 MiB (위 메모리와 별도, 카카오톡 DB가 생긴 뒤에 뜸) |

쓰지 않는 기본 앱 18개를 꺼 보았지만 메모리가 약 35 MiB(5%) 줄어드는 데 그쳐 기본 설정에 넣지 않았습니다.

## MCP 서버 (`iris-box mcp`)

AI 도구(Claude Code 등)가 Iris-EX를 도구 호출로 읽을 수 있게 하는 MCP(Model Context Protocol) 서버입니다.
기본은 읽기 전용(상태, 방, 메시지 읽기·검색, 새 메시지 기다리기)이고, 메시지 전송은 `--allow-send`와 허용 방
목록(`--send-room`)이 있을 때만 생깁니다. 채팅 내용은 신뢰할 수 없는 데이터로 다룹니다.

```bash
claude mcp add --transport stdio iris-box -- node /path/to/Iris-Box/bin/iris-box.mjs mcp
```

**아직 실제 Iris-EX + 로그인한 카카오톡으로는 확인하지 않았습니다.** 도구 목록, 안전장치, 남는 위험은 [docs/MCP.md](docs/MCP.md)에 있습니다.

## 데스크톱 앱 · Studio

CLI와 같은 core 위에 **데스크톱 앱 하나**를 만들고 있습니다(Electron, TypeScript, 화면 React, 백엔드 NestJS). 앱 안에는 실행 중인 Iris에 붙어
클릭으로 봇 기능을 만드는 **Iris-Box Studio**가 들어갑니다. 만든 기능은 평범한 node-iris
프로젝트의 코드가 되고, 언제든 편집기로 열어 손으로 이어서 개발할 수 있습니다. 손으로 고친 코드는 Studio가 덮어쓰지도
해석하지도 않습니다. 지금의 CLI는 headless 서버용으로 그대로 남습니다. 화면은 [위](#화면)에 있습니다.

**시제품입니다.** 코드는 있고 단위 테스트(커버리지 100%)·e2e·화면 비교, 포장한 앱의 기동과 시스템 Node 없는 봇 설치·빌드·실행을 CI가 확인합니다.
그러나 **앱에서 실제 docker·VM을 켜고 카카오톡·Iris-EX와 이어 본 적은 없습니다.** 소유자가 앱으로 따라 할 실기 절차는
[docs/MACOS-TEST.md](docs/MACOS-TEST.md) · [docs/WINDOWS-TEST.md](docs/WINDOWS-TEST.md)에 있고, 결과는 [VERIFICATION.md](docs/VERIFICATION.md)에 적습니다.

지금 앱에 있는 것 (모두 실기 미검증):

- **실행 화면** — 초기 설정(점검, 다운로드할 파일과 라이선스 고지, 안드로이드 시작, 카카오톡 설치, 로그인 안내), 홈, 화면 보기, 설정.
  설정에는 실행 방식, **가상화 가속** 칸(Windows에서 "가속 켜기" — 관리자 권한 창), **제어 채널** 칸(Windows에서만, 체크 하나로 허용 —
  CLI의 `init --tcp-control`과 같은 값), 연결·지문, 허용 주소, 비밀값 보호, 편집기, **봇 실행**(앱에 든 Node / 이 컴퓨터의 Node.js), 화면 테마가 있습니다.
- **vm이 받을 것을 스스로 받음** — QEMU·게스트 이미지는 [`qemu-v11.1.4-irisbox.2`](https://github.com/delivery-junior/Iris-Box/releases/tag/qemu-v11.1.4-irisbox.2) 릴리스에서,
  scrcpy·Iris-EX는 각 공식 릴리스에서, 모두 고정한 SHA-256으로 확인한 뒤 씁니다. 다만 받아 둔 scrcpy가 없으면 화면 보기는 PATH의 scrcpy를 쓰고,
  그 파일은 Iris-Box가 확인하지 않습니다. 받기 전 화면에 항목마다 라이선스·소스 고지를 보여 줍니다.
- **Studio** — 빈 화면의 "새 봇 만들기"·"프로젝트 열기", 기능 편집, 보내지 않고 시험하는 샌드박스, 로그. 새 프로젝트에는 앱에 든 Studio 런타임 묶음(`.tgz`)을
  프로젝트의 `vendor/`에 넣어, npm에 아직 내지 않은 런타임을 프로젝트 폴더만으로 설치할 수 있게 합니다. 틀의 node-iris는 `^1.9.0`입니다.
- **봇 실행** — 기본은 앱에 든 Node와 npm(따로 Node.js를 설치하지 않아도 됨). 앱에 든 npm의 tar에 대한 Dependabot 경고는
  고칠 판이 없어 받아들인 위험으로 열어 두고 지켜봅니다 — 이유: [docs/SECURITY.md](docs/SECURITY.md#앱에-든-npm-의-tar-받아들인-위험).

| 문서 | 내용 | 상태 |
|---|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 저장소 구조, 프로세스 구성, 보안 모델, 포장·배포, 테스트 | 설계와 지금 있는 것 |
| [docs/STUDIO.md](docs/STUDIO.md) | Studio 명세: 기능 모델, 코드 생성과 손수정 감지, 샌드박스, 화면 | 설계와 지금 있는 것 |
| [docs/WORK-BREAKDOWN.md](docs/WORK-BREAKDOWN.md) | 구현을 나눈 작업 묶음 14개 | 모두 구현 병합됨, 실기 확인 전 |
| [docs/INSTALL.md](docs/INSTALL.md) · [docs/RELEASING.md](docs/RELEASING.md) | 설치 파일 받기·경고 넘기기 · 릴리스 순서 | 시험판은 아직 공개 전 |
| [docs/COPY.md](docs/COPY.md) | 화면 문구 규칙과 용어표 | 있음 |
| [`packages/studio-core/schema/`](packages/studio-core/schema) | Studio 기능 모델의 JSON Schema (v1) | 있음 |

## 꼭 알아야 할 것

- **카카오톡 APK는 들어 있지 않습니다.** 재배포할 수 없으므로 직접 받은 파일을 넣습니다.
- **로그인은 사람이 합니다.** 보조 기기 로그인은 휴대폰 카카오톡에 뜨는 인증번호가 필요합니다. 로그인 화면에서
  반드시 **"서브로 사용하기"** 를 고르세요. 이 선택지가 보이지 않으면 멈추세요 — 휴대폰이 로그아웃될 수 있습니다.
- **계정 제한 위험.** 카카오톡 데이터를 읽고 자동으로 메시지를 보내는 일은 카카오 운영정책에 어긋날 수 있습니다.
  잃어도 되는 계정으로 시작하세요. 이 프로젝트는 카카오와 관계가 없습니다.
- **전용 서버나 VM을 권합니다.** 안드로이드 컨테이너는 특권(`--privileged`) 컨테이너이고, redroid 14 이미지는
  2024-05 이후 보안 패치가 없습니다. 범위와 제보 방법은 [SECURITY.md](SECURITY.md)에 있습니다.
- **호스트 커널 보호.** 특권 컨테이너라서 안드로이드가 호스트의 커널 설정을 바꾸거나, 재부팅이 늦어지면 호스트 커널을 멈출 수 있었습니다.
  다음 판부터 이미지가 안드로이드보다 먼저 이 경로(`/proc/sysrq-trigger`, `/proc/sys/kernel`, `/proc/sys/vm`)를 막습니다.
  남는 변화는 `kernel.kptr_restrict`(더 엄격해짐)와 x86_64 의 `binfmt_misc` 등록 정도입니다
  ([docs/HOSTS.md](docs/HOSTS.md#안드로이드가-호스트에-남기는-것)). rc.4 까지의 이미지로 한 번 켠 호스트는 재부팅해야 원래 값으로 돌아옵니다.
  그래도 컨테이너 안의 root 는 호스트에 큰 권한을 가지므로 direct 드라이버는 이 용도로만 쓰는 전용 서버나 VM에서 돌리세요.
  vm 드라이버(시제품)는 안드로이드를 VM 안에서 돌리므로 이런 일이 VM(게스트) 안에서만 생깁니다.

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

README 맨 위 이미지는 [CONTRIBUTING.md](CONTRIBUTING.md#배너-이미지)의 방법으로 다시 만들고, [화면](#화면)의 그림은
화면 비교 기준 그림([`apps/desktop/e2e/visual`](apps/desktop/e2e/visual))을 잘라 줄인 것입니다.

기여 방법은 [CONTRIBUTING.md](CONTRIBUTING.md), 운영 방식은 [GOVERNANCE.md](GOVERNANCE.md),
행동 강령은 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)에 있습니다.

## 라이선스

[MIT](LICENSE). 만들어지는 이미지는 redroid(Apache-2.0, AOSP 서드파티 포함)를 바탕으로 하며,
지금은 이미지를 배포하지 않고 각자 컴퓨터에서 빌드합니다 ([docs/DESIGN.md](docs/DESIGN.md#이미지를-배포하지-않는-이유)).
설치 파일·내려받는 파일의 라이선스는 앱의 "오픈 소스 라이선스" 화면과 [출처·참고](#출처참고)에 있습니다.

## 출처·참고

Iris-Box가 바탕으로 삼거나 함께 쓰거나 참고한 프로젝트입니다. 이 프로젝트는 카카오와 관계가 없습니다.

| 프로젝트 | 관계 |
|---|---|
| [dolidolih/Iris](https://github.com/dolidolih/Iris) | 카카오톡 봇 데몬 Iris의 원본(upstream). 태블릿 속성(`SM-T970` · `Samsung`)은 Iris의 `iris_control`(`install_redroid`)이 쓰는 값과 같습니다 |
| [delivery-junior/Iris-EX](https://github.com/delivery-junior/Iris-EX) | Iris의 fork. Iris-Box가 안드로이드 안에서 자동 실행하는 데몬입니다(고정한 0.3.0 APK) |
| [delivery-junior/node-iris](https://github.com/delivery-junior/node-iris) | Studio가 만드는 봇 프로젝트의 Node.js 라이브러리 |
| [redroid](https://github.com/remote-android/redroid-doc) (`redroid/redroid:14.0.0`) | 안드로이드 컨테이너 이미지(Apache-2.0). Iris-Box 이미지의 바탕 |
| [QEMU](https://www.qemu.org) | vm 드라이버의 가상 머신(GPL-2.0). Iris-Box가 빌드한 판을 [`qemu-v11.1.4-irisbox.2`](https://github.com/delivery-junior/Iris-Box/releases/tag/qemu-v11.1.4-irisbox.2) 릴리스로 소스와 함께 배포합니다 |
| [Alpine Linux](https://alpinelinux.org) · [Podman](https://podman.io) | vm 게스트 이미지의 바탕과 그 안의 컨테이너 실행기([`vm/guest/build.sh`](vm/guest/build.sh)) |
| [scrcpy](https://github.com/Genymobile/scrcpy) | 안드로이드 화면 보기·조작(Apache-2.0) |
| [Model Context Protocol](https://modelcontextprotocol.io) | `iris-box mcp`가 따르는 규격 |
| [rokrokss/kakaotalk-bridge](https://github.com/rokrokss/kakaotalk-bridge) | 설계 때 비교한 선행 사례([docs/DESIGN.md](docs/DESIGN.md#선행-사례)) |
| [Electron](https://www.electronjs.org) · [React](https://react.dev) · [NestJS](https://nestjs.com) · [Vite](https://vite.dev) | 데스크톱 앱의 틀, 화면, 백엔드, 빌드 도구 |
| [Pretendard](https://github.com/orioncactus/pretendard) · [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | 앱과 헤더 이미지의 글꼴 |
