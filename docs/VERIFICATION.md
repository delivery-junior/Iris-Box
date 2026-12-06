# 실행 검증 현황

어떤 환경에서 무엇을 **실제로 돌려 보고** 확인했는지 적는 문서입니다. 설계나 조사로 "될 것 같다"는 내용은
여기에 넣지 않습니다 — 그런 것은 [DESIGN.md](DESIGN.md) 와 [HOSTS.md](HOSTS.md) 에 있습니다.

표기: **검증됨** = 아래 "확인 항목"을 그 환경에서 직접 실행해 통과함 (날짜·환경 기록) ·
**일부** = 통과한 항목과 남은 항목이 함께 있음 · **진행 중** · **미검증** = 아직 아무도 돌려 보지 않음 ·
**불가** = 구조상 안 됨 (이유 기록).

## 현황표

| 운영체제 | 실행 방식 | 상태 | 확인한 날 · 환경 | 비고 |
|---|---|---|---|---|
| Linux (x86_64) | direct — 호스트 커널의 binder 로 안드로이드 컨테이너를 바로 실행 | 진행 중 | — | Ubuntu 26.04, 커널 7.0 에서 확인 중 |
| Linux (x86_64) | vm — CLI 가 띄운 작은 Linux VM(QEMU + KVM) 안에서 실행 | 진행 중 | — | Ubuntu 24.04, 중첩 KVM 에서 시제품 확인 중 |
| Linux (ARM64) | direct | 미검증 | — | 카카오톡이 번역기 없이 도는 환경 |
| macOS (Apple Silicon) | vm — QEMU + Hypervisor.framework | 미검증 | — | 시제품이 나오면 메인테이너의 Mac 에서 확인 예정 |
| macOS (Intel) | vm | 미검증 | — | |
| macOS | Docker Desktop · OrbStack 에서 direct | **불가** | — | VM 커널에 binder 가 없음 ([HOSTS.md](HOSTS.md#macos)) |
| Windows 10/11 | vm — QEMU + Windows 하이퍼바이저 플랫폼(WHPX) | 미검증 | — | 메인테이너가 확인 예정 |
| Windows | WSL2 기본 커널의 Docker · Docker Desktop 에서 direct | **불가** | — | WSL2 공식 커널에 binder 가 없음 ([HOSTS.md](HOSTS.md#windows)) |
| Windows | binder 를 넣어 직접 빌드한 WSL2 커널에서 direct | 미검증 | — | 사용자가 커널을 바꿔야 해서 권하는 방식은 아님 |

카카오톡 로그인이 필요한 항목(아래 6~8)은 어느 환경에서도 아직 확인하지 못했습니다.

## 확인 항목

환경 하나를 "검증됨"으로 적으려면 아래를 순서대로 통과해야 합니다.

| # | 항목 | 확인 방법 |
|---|---|---|
| 1 | `iris-box doctor` 가 그 환경을 올바르게 판정한다 | 출력 |
| 2 | 안드로이드가 부팅된다 | `iris-box status` 의 "안드로이드 부팅: 완료" |
| 3 | 태블릿으로 보인다 | `getprop ro.product.model` = `SM-T970`, `ro.product.brand` = `Samsung`, `wm size` = `1200x1920`, `wm density` = `240` |
| 4 | Iris-EX 가 부팅 때 자동으로 뜨고 죽으면 다시 뜬다 | `getprop init.svc.iris-ex`, 호스트에서 `/healthz` |
| 5 | 껐다 켜도 데이터가 남는다 | `down` → `up` 뒤 설치한 앱과 데이터 확인, `backup` → `restore` |
| 6 | 카카오톡을 설치하고 보조 기기("서브로 사용하기")로 로그인할 수 있다 | 화면에서 직접 |
| 7 | 메시지를 받는다 | Iris-EX `/ws` 로 실제 메시지 수신 |
| 8 | 메시지를 보낸다 | `/reply` 뒤 방에 실제로 표시 |

1~5 는 카카오톡 계정 없이 확인할 수 있습니다. 6~8 은 계정과 휴대폰이 필요합니다.

## 내 환경에서 확인해 주기

직접 돌려 보셨다면 결과를 [실기 확인 결과 이슈](https://github.com/delivery-junior/Iris-Box/issues/new?template=field-report.yml)로
알려 주세요. 통과한 항목 번호, 운영체제와 버전, CPU(x86_64/ARM64), 커널 버전(`uname -r`), `iris-box doctor` 출력,
막힌 곳의 로그가 있으면 됩니다. 토큰이나 대화 내용은 붙이지 마세요.
