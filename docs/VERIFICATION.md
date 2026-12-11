# 실행 검증 현황

어떤 환경에서 무엇을 **실제로 돌려 보고** 확인했는지 적는 문서입니다. 설계나 조사로 "될 것 같다"는 내용은
여기에 넣지 않습니다 — 그런 것은 [DESIGN.md](DESIGN.md) 와 [HOSTS.md](HOSTS.md) 에 있습니다.

표기: **검증됨** = 아래 "확인 항목"을 그 환경에서 직접 실행해 통과함 (날짜·환경 기록) ·
**일부** = 통과한 항목과 남은 항목이 함께 있음 · **진행 중** · **미검증** = 아직 아무도 돌려 보지 않음 ·
**불가** = 구조상 안 됨 (이유 기록).

## 현황표

| 운영체제 | 실행 방식 | 상태 | 확인한 날 · 환경 | 비고 |
|---|---|---|---|---|
| Linux (x86_64) | direct — 호스트 커널의 binder 로 안드로이드 컨테이너를 바로 실행 | **일부** (1~5 통과, 6~8 남음) | 2026-12-07 · Ubuntu 26.04, 커널 7.0.0-44-generic, Docker 29.1.3, redroid 14 `sha256:a3e654caad74faed03cd5ead057a989e06f507778cda678e5d3b9772e0092f1c` | 32 vCPU Hyper-V 게스트(KVM 없음). 같은 날 #10 의 정상 종료·볼륨 라벨·로그 회전·busybox digest 도 확인. 자세한 결과는 [아래](#linux-x86_64--direct-2026-12-07) |
| Linux (x86_64) | vm — CLI 가 띄운 작은 Linux VM(QEMU + KVM) 안에서 실행 | **일부** (1~5 통과, 6~8 남음) | 2026-12-07 · Ubuntu 24.04.5, 커널 7.0.0-1021-gcp (GCP, 중첩 KVM), QEMU 8.2.2, 게스트 Alpine 3.23.8 / linux-lts 6.18.66 / podman 5.7.0, redroid 14 `sha256:a3e654ca…0092f1c` | 5 의 `backup`→`restore` 는 같은 날 새 CLI 로 확인([아래](#새-cli-로-처음-돌려-본-명령-2026-12-07-core-남은-것)). 자세한 결과는 [아래](#linux-x86_64--vm-2026-12-07) |
| Linux (ARM64) | direct | 미검증 | — | 카카오톡이 번역기 없이 도는 환경. 확인 항목은 아직 돌리지 않았지만, 2026-12-07 GCP C4A(Neoverse V2, AArch32 없음) Ubuntu 24.04 · 커널 7.0 에서 64비트 전용 이미지로 안드로이드 부팅까지는 확인([아래](#apple-silicon-mac--안드로이드가-부팅을-마치지-못함-2026-12-07-rc3)). 2026-12-08 같은 서버에서 실패하는 이미지가 호스트를 재부팅시키지 않는 것도 확인([아래](#특권-컨테이너에서-커널-지키기-2026-12-08)) |
| macOS (Apple Silicon) | vm — QEMU + Hypervisor.framework | 미검증 | 2026-12-07 · 기종·macOS 버전 모름, rc.2 | 첫 실기에서 두 가지로 멈춤: 포트 3000 을 다른 프로그램이 쓰고 있었음([아래](#macos-apple-silicon--vm-첫-실기-2026-12-07-rc2)), 그 뒤 HVF 로 게스트 부팅까지 됐지만 "게스트가 응답하지 않았습니다"(aarch64 게스트에 RTC 가 없어 시계 맞추기가 실패, [아래](#apple-silicon-mac--게스트-에이전트-응답-없음-2026-12-07-rc2)). 둘 다 고친 판(rc.3)에서는 게스트까지 부팅했지만 안드로이드가 부팅을 마치지 못함: 기본 redroid 이미지의 32비트 ARM 프로그램을 Apple Silicon 이 실행하지 못함([아래](#apple-silicon-mac--안드로이드가-부팅을-마치지-못함-2026-12-07-rc3), rc.4 에서 64비트 전용 이미지로 바꿈, Mac 실기 미확인). 확인 절차: [MACOS-TEST.md](MACOS-TEST.md). 같은 aarch64 게스트 이미지를 x86_64 호스트에서 **가속 없이(TCG)** 띄워 안드로이드 부팅·태블릿 속성까지 본 적은 있음(약 16분) ([아래](#linux-x86_64--vm-2026-12-07)) — 고친 판을 HVF 로는 아무도 돌려 보지 않음 |
| macOS (Intel) | vm — QEMU + Hypervisor.framework | 미검증 | — | 확인 절차: [MACOS-TEST.md 의 "Intel Mac 에서 할 때"](MACOS-TEST.md#intel-mac-에서-할-때) |
| macOS | Docker Desktop · OrbStack 에서 direct | **불가** | — | VM 커널에 binder 가 없음 ([HOSTS.md](HOSTS.md#macos)) |
| Windows 10/11 | vm — QEMU + Windows 하이퍼바이저 플랫폼(WHPX) | 미검증 | — | 소유자가 확인 예정. 확인 절차: [WINDOWS-TEST.md](WINDOWS-TEST.md) |
| Windows | WSL2 기본 커널의 Docker · Docker Desktop 에서 direct | **불가** | — | WSL2 공식 커널에 binder 가 없음 ([HOSTS.md](HOSTS.md#windows)) |
| Windows | binder 를 넣어 직접 빌드한 WSL2 커널에서 direct | 미검증 | — | 사용자가 커널을 바꿔야 해서 권하는 방식은 아님 |

카카오톡 로그인이 필요한 항목(아래 6~8)은 어느 환경에서도 아직 확인하지 못했습니다.

## 확인 항목

환경 하나를 "검증됨"으로 적으려면 아래를 순서대로 통과해야 합니다.

| # | 항목 | 확인 방법 |
|---|---|---|
| 1 | `iris-box doctor` 가 그 환경을 올바르게 판정한다 | 출력 |
| 2 | 안드로이드가 부팅된다 | `iris-box status` 의 "안드로이드 부팅: 완료" |
| 3 | 태블릿으로 보인다 | `echo '…' \| iris-box shell` 로 `getprop ro.product.model` = `SM-T970`, `ro.product.brand` = `Samsung`, `wm size` = `1200x1920`, `wm density` = `240` |
| 4 | Iris-EX 가 부팅 때 자동으로 뜨고 죽으면 다시 뜬다 | `getprop init.svc.iris-ex`, 호스트에서 `/healthz` |
| 5 | 껐다 켜도 데이터가 남는다 | `down` → `up` 뒤 설치한 앱과 데이터 확인, `backup` → `restore` |
| 6 | 카카오톡을 설치하고 보조 기기("서브로 사용하기")로 로그인할 수 있다 | 화면에서 직접 |
| 7 | 메시지를 받는다 | Iris-EX `/ws` 로 실제 메시지 수신 |
| 8 | 메시지를 보낸다 | `/reply` 뒤 방에 실제로 표시 |

1~5 는 카카오톡 계정 없이 확인할 수 있습니다. 6~8 은 계정과 휴대폰이 필요합니다.

## 확인 기록

### Linux x86_64 · direct (2026-12-07)

환경: Ubuntu 26.04.1, 커널 7.0.0-44-generic (`binder_linux` 모듈, binderfs), x86_64, Docker 29.1.3 + Compose,
redroid 14 (`redroid/redroid@sha256:a3e654ca…0092f1c`, 2024-05-27 빌드), Iris-EX 0.1.0 개발판(CI 빌드).
카카오톡 계정이 없는 환경이라 6~8 은 하지 못했습니다.

| # | 결과 | 본 것 |
|---|---|---|
| 1 | 통과 | `doctor`: Docker·binderfs·4KB 페이지 확인, x86_64 주의 한 줄, "실행할 수 있습니다" |
| 2 | 통과 | `up` 뒤 8.3~8.6초에 `sys.boot_completed=1`, `status` 에 "안드로이드 부팅: 완료" |
| 3 | 통과 (속성만) | `ro.product.model=SM-T970`, `ro.product.brand=Samsung`, `ro.build.characteristics=tablet`, `wm size` 1200x1920, `wm density` 240. 단 `ro.product.manufacturer` 는 `redroid`, `ro.product.device` 는 `redroid_x86_64`, `ro.product.system.model` 은 `redroid14_x86_64` 그대로임. 카카오톡이 이것을 태블릿으로 받아들이는지는 6번에서 확인해야 함 |
| 4 | 통과 | 부팅 뒤 `init.svc.iris-firstboot=stopped`(한 번 실행), `init.svc.iris-ex=running`. 카카오톡 DB 폴더가 생기면 Iris-EX 가 뜨고(가짜 데이터로 확인) 호스트의 `127.0.0.1:3000/healthz` 가 200, `status` 에 "Iris-EX 0.1.0 · 감지 방식 inotify". 데몬을 `kill -9` 하면 약 1.5초 뒤 다시 응답. `iris-restart` 동작 |
| 5 | 통과 (카카오톡 제외) | `down` → `up` 뒤 설치한 앱 2개·앱 데이터 파일·`android_id`·`/data/iris-ex` 유지, 첫 부팅 설정은 다시 실행되지 않음. `backup` → 컨테이너와 볼륨 삭제 → `restore --yes` 뒤에도 같음 (`/data/misc/keystore/persistent.sqlite` 의 해시 포함). 카카오톡 로그인과 그 키가 복원 뒤에도 쓰이는지는 미확인 |
| 6~8 | 미확인 | 카카오톡 계정 필요 |

함께 확인한 것:

- **APK 흘려 넣기**: `docker exec -i … pm install -r -S <크기>` 로 F-Droid 클라이언트(12.8 MB)를 약 1초에 설치.
  분할 APK 경로의 명령(`pm install-create` → `install-write -S … -` → `install-commit`)도 같은 APK 한 개로 실행해 성공.
  **실제 분할 APK 묶음(여러 파일)은 구하지 못해 시험하지 못했습니다.** 묶음 파일(APKM·XAPK·APKS·zip) 읽기·분할 고르기·버전 비교·삭제 후 다시 설치는
  작은 가짜 APK(테스트가 만든 AndroidManifest.xml)로만 확인했습니다 — 실제 카카오톡 파일과 실기의 `pm` 으로는 아직 확인하지 않았습니다.
- **ARM 번역기**: arm64 전용 APK(VLC 3.7.2 arm64-v8a, F-Droid)가 `primaryCpuAbi=arm64-v8a` 로 설치되고 첫 화면까지 뜸
  (`ndk_translation: Initialized NDK translation (aarch64)`). 카카오톡 자체는 시험하지 못했습니다.
- **Iris-EX 쪽**(inotify 지연, TLS, 인증, 대시보드)은 Iris-EX 저장소의
  [기기 검증](https://github.com/delivery-junior/Iris-EX/blob/main/docs/VERIFICATION.md) 에 있습니다.

돌려 보고 고친 것:

- `up` 이 컨테이너를 켠 직후 토큰을 넣다가 실패했습니다 (`exec /system/bin/sh: no such file or directory` — 켠 뒤 약 0.3초 동안은
  안드로이드가 셸을 실행할 준비가 안 됨). 될 때까지 다시 시도하게 했습니다.
- `restore` 가 컨테이너를 지운 뒤에는 "되돌렸습니다"라고 하고도 켜지 못했습니다 (`compose start` 는 없는 컨테이너를 만들지 않음).
  `up -d` 로 켜고 실패하면 알립니다.
- 백업 파일이 root 소유에 누구나 읽을 수 있는 권한(644)으로 만들어졌습니다. 실행한 사용자 소유, 600 으로 만듭니다.
- `backup` 은 꺼져 있던 컨테이너를 켜 버렸습니다. 켜져 있던 경우에만 다시 켭니다.
- `shell` 이 터미널이 아닌 곳(파이프, `ssh 호스트 명령`)에서 실패했습니다. 그때는 `-t` 없이 실행합니다.
- `logs` 가 카카오톡 로그인 전에는 `tail` 오류를 냈습니다. 안내를 보여 줍니다.
- `install-kakao` 가 카카오톡이 아닌 APK 를 설치하고도 "카카오톡을 설치했습니다"라고 했습니다. 설치 뒤 패키지를 확인합니다.

알게 된 것 (고치지 않았거나 고칠 수 없는 것):

- 안드로이드가 부팅하면서 호스트의 커널 설정을 바꿉니다. 목록은 [HOSTS.md](HOSTS.md#안드로이드가-호스트에-남기는-것).
- `down` 은 약 10초 걸립니다. 안드로이드의 init 이 종료 신호(SIGTERM)를 무시해서 docker 가 10초 뒤 강제로 끝냅니다.
  호스트 커널은 살아 있으므로 이미 쓴 데이터는 남습니다.
  → 이 기록 뒤에 `down`·`restart`·`backup` 이 안드로이드에 먼저 정상 종료(`setprop sys.powerctl shutdown`)를 요청하게 바꿨고
  ([DESIGN.md](DESIGN.md#5-데이터는-named-volume-하나-백업은-통째로)), 아래 "후속 확인"에서 확인했습니다.
- 설치되지 않은 패키지의 데이터 폴더는 안드로이드가 부팅 때 지웁니다. 가짜 카카오톡 데이터는 다시 켜면 사라집니다.
- 복원한 볼륨으로 켜면 Compose 가 "volume … was not created by Docker Compose" 경고를 냅니다. 동작에는 영향이 없습니다.
  → `restore` 가 볼륨을 `docker compose create` 로 먼저 만들게 바꿨고, 아래 "후속 확인"에서 확인했습니다.
  이미 라벨 없이 만들어진 볼륨에는 경고가 남습니다(없애는 순서는 DESIGN.md).
- Iris-EX 로그(`/data/iris-ex/iris.log`)는 계속 쌓이기만 합니다.
  → 시작할 때 5 MB 를 넘으면 `iris.log.1` 로 넘기게 했고(실행 중에는 돌리지 않음), 아래 "후속 확인"에서 확인했습니다.

후속 확인 (2026-12-07 KST, 같은 호스트 · 같은 redroid · Iris-EX 0.1.0 개발판, [#10](https://github.com/delivery-junior/Iris-Box/pull/10) 의 이미지로 다시 빌드):

- **정상 종료**: `time iris-box down` 2.6~2.7초(전에는 약 10초), 종료 코드 **130**(강제 종료면 137), `OOMKilled=false`.
  호스트 `dmesg` 에 `init: Received sys.powerctl='shutdown'` → `Stopping 89 services by sending SIGTERM` → `sync() before umount`
  → `powerctl_shutdown_time_ms:330` → `Reboot ending, jumping to kernel`. logcat 은 logd 가 먼저 꺼져서 종료 과정이 남지 않고
  (`ShutdownThread` 는 프레임워크 종료 경로라 이 방식에서는 나오지 않음), 기록은 `dmesg` 에서 봅니다.
  `down` → `up` 5번 모두 15초 뒤에도 꺼진 채(`RestartCount=0`). `restart` 약 3초, 한 번만 다시 켜지고 데이터 유지.
  `docker stop` 없이 `setprop sys.powerctl shutdown` 만 하면 재시작 정책 때문에 다시 켜짐(`RestartCount=1`) — `docker stop` 이 꼭 필요합니다.
  요청을 늦추지 않고(`sleep 0`) 바로 `compose stop` 을 해도 5번 모두 다시 켜지지 않았습니다(docker 의 SIGTERM 이 요청 뒤 약 0.15초에 도착,
  안드로이드 종료는 약 0.5초). 2초 지연은 느린 호스트를 위한 여유입니다. 비교로 `svc power shutdown` 은 30초 안에 끝나지 않아 강제 종료(137)됐습니다.
- **볼륨 경고**: `backup b.tar` → `docker compose -p iris-box down` → `docker volume rm iris-box_android-data` → `restore --yes b.tar` 뒤
  볼륨 라벨에 `com.docker.compose.project=iris-box`, 그 뒤 `down` → `up` 에 "not created by Docker Compose" 경고 없음
  (같은 볼륨으로 이 PR 전에 복원했을 때는 경고가 났음).
- **복원 뒤 데이터**: 설치한 앱 2개, `/data` 에 만든 표시 파일, `android_id`, `keystore/persistent.sqlite` 의 md5 가 같고,
  `stat -c '%u:%g %a'` 가 `/data/misc/keystore`(1017:1017 700), 그 안의 `persistent.sqlite`(1017:1017 600),
  앱 데이터 폴더 두 개(10088·10089, 700), `/data/system/packages.xml`(1000:1000 660) 등 7곳 모두 백업 전과 같음.
  데이터가 있는 볼륨에 다시 `restore --yes` 하면 백업 뒤에 만든 파일이 사라짐(`find -delete`).
- **busybox**: `docker images --digests busybox` 의 digest 가 `HELPER_IMAGE` 의 `sha256:a46257e0…6e5fa4` 와 같고, 그 이미지는 `BusyBox v1.38.0`.
- **로그 회전**(안드로이드의 `/system/bin/sh` 로 도는 init 서비스): Iris-EX 저장소의 픽스처로 카카오톡 DB 폴더를 만들어 Iris-EX 를 띄운 뒤,
  12 KB 일 때 `iris-restart` → 돌리지 않고 이어 씀. `head -c 6000000 /dev/zero >> iris.log` → `iris-restart` → `iris.log.1` 6,012,083 바이트와
  새 `iris.log`(1.7 KB), 데몬의 표준 출력은 새 `iris.log`, `iris-box logs` 가 새 파일을 보여 줌, `/healthz` 200.

### Linux x86_64 · vm (2026-12-07)

환경: GCP 의 Ubuntu 24.04.5 VM(8 vCPU, 31 GB), 커널 7.0.0-1021-gcp, **중첩 KVM**(`/dev/kvm`), QEMU 8.2.2, Node 26.14.
게스트는 [#12](https://github.com/delivery-junior/Iris-Box/pull/12) 의 `vm/guest/build.sh` 로 같은 날 만든 x86_64 이미지
(Alpine 3.23.8, linux-lts 6.18.66, podman 5.7.0 · vmlinuz 14.6 MB + initramfs 6.0 MB + rootfs.qcow2 68 MB, 빌드 18초),
CLI 는 #12 와 [#13](https://github.com/delivery-junior/Iris-Box/pull/13) 을 합친 상태(이 기록 뒤에 바뀐 코드는 `shell` 의 CRLF 처리뿐), Iris-EX 0.1.0 개발판(CI 빌드).
바탕 이미지는 따로 정하지 않아 `image/Dockerfile` 의 digest 고정 값(direct 와 같은 `redroid/redroid@sha256:a3e654ca…`)을 받았습니다.
설정은 `iris-box init --driver vm` 뒤 `IRIS_BOX_VM_GUEST` 와 `IRIS_BOX_PORT=3100` 만 더했습니다. 카카오톡 계정이 없어 6~8 은 하지 못했습니다.
이 호스트는 binder 도 있어서 direct 도 쓸 수 있는 곳입니다 — "binder 가 없어 vm 을 권하는" 판정은 단위 테스트로만 확인했습니다.

| # | 결과 | 본 것 |
|---|---|---|
| 1 | 통과 | `doctor` 가 두 드라이버를 따로 점검: direct(Docker·binderfs·4KB 페이지) 와 vm(QEMU 8.2.2 · 가상화 가속 KVM · 게스트 이미지) 모두 "실행할 수 있습니다", "권장: direct", 종료 코드 0 |
| 2 | 통과 | 첫 `up` 은 5.8초에 돌아오고(게스트 에이전트 응답까지), `status` 가 준비 중 → 이미지 받는 중(7초~) → 이미지 만드는 중(40초) → 안드로이드 부팅 중(41초) → **실행 중(51초)**, "안드로이드 부팅: 완료". 두 번째부터 `up`→실행 중 11.8~12.5초, `restart` 24초, `down` 9.1~9.6초 |
| 3 | 통과 (속성만) | `echo '…' \| iris-box shell` 로 `SM-T970` · `Samsung` · `tablet` · `wm size` 1200x1920 · `wm density` 240. `ro.product.manufacturer` 는 direct 와 같이 `redroid` 그대로 |
| 4 | 통과 | `init.svc.iris-firstboot=stopped`, Iris-EX 저장소의 픽스처로 카카오톡 DB 폴더를 만들자 약 5초 뒤 호스트의 `127.0.0.1:3100/healthz` 200, `init.svc.iris-ex=running`, `status` 에 "Iris-EX 0.1.0 · 감지 방식 inotify". 데몬을 `kill -9` 하면 약 2초 뒤 다시 200(로그의 시작 줄 2번), `iris-restart` 뒤에도 200 |
| 5 | 통과 (카카오톡 제외) | `down` → `up` 두 번 모두 표시 파일·`android_id`·설치한 앱 목록이 같고, 끌 때마다 `qemu-img check` 깨끗함, 콘솔에 "Unmounting Iris-Box data disk … ok". 이 기록 때는 vm 에 `backup`·`restore` 가 없었고, 같은 날 뒤에 새 CLI 로 `backup` → `restore --yes` 를 확인했습니다([아래](#새-cli-로-처음-돌려-본-명령-2026-12-07-core-남은-것)) |
| 6~8 | 미확인 | 카카오톡 계정 필요 |

함께 확인한 것:

- **열린 포트**: `ss -ltnp` 에 QEMU 는 `127.0.0.1:3100` 하나뿐. adb(5555)·3000 은 호스트에 열리지 않음.
- **안드로이드가 스스로 재부팅**(`reboot`)하면 게스트의 감시 스크립트가 컨테이너를 다시 띄움: `restarting` → 9초 뒤 `running`, `sys.boot_completed=1`.
- **남은 pid 파일**: `qemu.pid` 를 전혀 다른 프로세스(`sleep`)의 번호로 바꿔 두면 `status` 는 "꺼짐", `down` 은 "이미 꺼져 있습니다" 이고 그 프로세스는 살아 있음.
- **시계**: `up` 뒤 호스트와 게스트의 `date -u +%s` 가 같음.
- **자원**: 메모리 3G 로 띄운 QEMU 의 RSS 2.6 GB, 게스트 안 사용 메모리 약 1 GB, 데이터 디스크 사용 2.1 GB(`data.qcow2` 파일 3.1 GB).
- **QEMU 를 `kill -9`**(전원을 뽑은 것과 같음) — 안드로이드 안에서 SQLite(WAL)에 계속 쓰던 중:
  다시 켜면 데이터 디스크의 저널을 되돌리고(`recovering journal`, `Clearing orphaned inode`), SQLite `integrity_check` ok, 끄기 직전 567행 → 다시 켠 뒤 571행.
  **그러나 fsync 하지 않은 최근 쓰기는 잃습니다**: 끄기 약 12초 전에 만든 스크립트 파일이 0바이트가 되었고, 몇 초 전에 다시 설치한 APK 는
  사라졌습니다(`/data/app` 이 빔). 게스트 커널이 아직 디스크로 내보내지 않은 내용이 함께 없어지기 때문이며, 실제 기기의 전원을 뽑은 것과 같습니다.
  `iris-box down` 으로 끄면 생기지 않습니다.
- **aarch64 게스트(가속 없음)**: 같은 날 같은 호스트에서 #12 리뷰 반영 뒤 스크립트로 `ARCH=aarch64` 게스트(binfmt, 47초)를 만들고,
  `IRIS_BOX_VM_ACCEL=tcg`·`IRIS_BOX_VM_CPU=max` 로(x86_64 에서 ARM CPU 를 흉내 내어) 빈 설정 폴더에서 켰습니다.
  `up` 은 게스트 에이전트가 3분 안에 답하지 않아 시간 초과 오류로 끝났지만 VM 은 계속 부팅했고, 이미지 받기(139~534초)·만들기를 거쳐
  **975초에 "안드로이드 실행 중"**, `SM-T970` · `Samsung` · `arm64-v8a` · 1200x1920 · 240 을 봤습니다.
  게스트 이미지·커널·안드로이드가 ARM64 에서도 뜬다는 뜻일 뿐 속도는 의미가 없고, **HVF(Apple Silicon)로는 아무도 돌려 보지 않았습니다.**

돌려 보고 고친 것:

- `install-kakao` 가 카카오톡이 아닌 APK(Iris-EX)를 설치하고도 "카카오톡을 설치했습니다"라고 했습니다 (direct 에서 고친 것과 같은 문제). 설치 뒤 패키지를 확인합니다.
- vm 에는 `shell` 이 없어 확인 항목 3·4 를 사용자가 돌릴 방법이 없었습니다. 파이프로 넘긴 스크립트를 실행하게 했습니다(`echo … | iris-box shell`, 대화형은 아직 없음).

이 기록 뒤에 고쳤지만 **이 환경에서 그 경로를 일부러 일으켜 보지는 않은 것** (#12 리뷰 반영):
데이터 디스크의 `e2fsck` 가 고치지 못하면(종료 코드 4 이상) 붙이지 않고 멈추는 것, 읽기 오류를 빈 디스크로 보지 않는 것,
끌 때 받던 중인 이미지(pull)의 podman 을 정리하는 것. 정상 경로(빈 디스크 포맷·붙이기·끄기)는 위 기록에서 지나갔고,
판정 함수는 `packages/core/test/driver/vm-guest.test.ts`(옛 `test/vm-guest.test.mjs`)가 가짜 `/sys` 와 임시 파일로 시험합니다.

### 옮긴 CLI(packages/cli) 로 다시 돌려 본 것 (2026-12-07, WP-02)

`lib/` 를 `packages/core`·`packages/cli` 로 옮긴 뒤(`bin/iris-box.mjs` 가 TypeScript 원본을 빌드 없이 실행, Node 26.14 공식 배포판)
위 두 환경에서 `doctor` · `up` · `status` · `down` 만 다시 돌렸습니다. **현황표의 상태는 바꾸지 않습니다** — 확인 항목을 새로 통과시킨 것이
아니라, 옮긴 뒤에도 같은 명령이 같은 결과를 내는지 본 것입니다.

| 환경 | 본 것 |
|---|---|
| direct (위 Ubuntu 26.04 · 커널 7.0.0-44 호스트, 기존 설정·이미지) | `doctor`: direct 는 Docker·binderfs·4KB 페이지·x86_64 주의, vm 은 QEMU·KVM·게스트 이미지 없음으로 [불가] 3개, "권장: direct", 종료 코드 0. `up` 1.4초 → 12초 안에 `status` "안드로이드 부팅: 완료"(카카오톡 없음, Iris-EX 응답 없음 — 카카오톡이 없어 Iris-EX 가 뜨지 않는 정상 상태). 열린 포트는 `127.0.0.1:3000` 하나(5555 없음). `down` 2.8초("정상 종료합니다"), 뒤의 `status` "컨테이너: 꺼짐". 모두 종료 코드 0. 끝난 뒤 호스트를 재부팅 |
| vm (위 GCP 중첩 KVM 호스트, 새 설정 폴더, 기존 게스트 이미지·Iris-EX APK 를 직접 지정) | `doctor`: 두 드라이버 모두 "실행할 수 있습니다", "권장: direct", 종료 코드 0. 첫 `up` 6.1초(게스트 에이전트 응답까지) → 약 50초 안에 "상태: 안드로이드 실행 중", "안드로이드 부팅: 완료". 열린 포트는 `127.0.0.1:3100` 하나. `down` 10.1초, 뒤의 `status` "VM: 꺼짐", QEMU 프로세스 없음 |

확인하지 않은 것: `restart`·`logs`·`shell`·`install-kakao`·`backup`·`restore`·`mcp` 를 새 CLI 로 실기에서 돌려 보지 않았습니다
(단위 테스트와, 옛 CLI 로 기록한 82개 시나리오와의 비교로만 봤습니다) → 같은 날 [아래](#새-cli-로-처음-돌려-본-명령-2026-12-07-core-남은-것)에서 돌렸습니다. Iris-EX APK 를 고정 해시로 내려받는 경로는 2026-12-07 에 `fetchIrisApk`(목록의 0.1.0 값)를 진짜
GitHub 에 대고 한 번 돌려, 넘겨주기를 거쳐 20,336,713 바이트를 받고 SHA-256 이 맞는 것까지만 봤습니다. `build`·`vm up` 명령 전체로는
돌려 보지 않았습니다. 고정한 판을 0.2.0 으로 올린 뒤(2026-12-07)에는 같은 `fetchIrisApk` 를 새 값으로 다시 돌려 20,435,017 바이트를 받고 SHA-256 이 맞는 것,
`gh attestation verify` 가 통과하는 것만 확인했습니다. 0.3.0 으로 올린 뒤(2026-12-08)에도 받은 APK 가 20,457,217 바이트이고 SHA-256 이 릴리스의
`Iris-EX.apk.SHA256` 과 같은 것, `gh attestation verify` 가 통과하는 것(출처 `refs/tags/ex-v0.3.0` @ `030c5e4`)만 확인했습니다.
0.3.1 로 올린 뒤(2026-12-11)에도 받은 APK 가 20,473,601 바이트이고 SHA-256 이 릴리스의 `Iris-EX.apk.SHA256`·자산 digest 와 같은 것,
`gh attestation verify` 가 통과하는 것(출처 `refs/tags/ex-v0.3.1` @ `49c7e9b`)만 확인했습니다.
이 문서의 실기 기록은 [아래 C4A 의 direct 확인](#apple-silicon-mac--안드로이드가-부팅을-마치지-못함-2026-12-07-rc3)(0.2.0, 카카오톡 없이 데몬이 뜨는 데까지)을 빼면 모두 Iris-EX 0.1.0 으로 한 것이고,
0.3.0 을 얹은 이미지는 rc.5 전에 x86_64 KVM 시험 서버의 vm 방식에서 안드로이드 부팅까지만 켜 보았고(카카오톡이 없어 Iris-EX 는 응답 없음),
0.3.1 을 얹은 이미지는 이 변경 시점에는 아직 켜 보지 않았습니다.

### 새 CLI 로 처음 돌려 본 명령 (2026-12-07, core 남은 것)

위 WP-02 기록에서 "확인하지 않은 것"으로 남은 명령과, 이번에 더한 것(두 드라이버의 `openAdb` · vm 의 `backup`/`restore` · `logs -f`)을
같은 두 호스트에서 새 CLI(`bin/iris-box.mjs`, Node 26.14)로 돌렸습니다. 코드는 이 기록을 더한 PR 의 것이고, 그 PR 에서 실기 뒤에 고친 것
(vm 복원이 실패하면 켜져 있던 VM 을 다시 켬, 메타데이터의 키 순서와 이미지 기록, `logs -f` 가 안드로이드에 묻지 못하면 멈춤, logcat 의 같은 줄 세기)은
아래에 따로 적은 것 말고는 단위 테스트로만 봤습니다. 카카오톡은 쓰지 않았습니다 —
`install-kakao` 에는 F-Droid 클라이언트 APK(12.8 MB, `sha256:dac55a0d…c47959`)를, Iris-EX 를 띄우는 데는 Iris-EX 저장소의
`tools/fixture`(가짜 카카오톡 DB)를 썼습니다.

| 명령 | direct (Ubuntu 26.04 · Docker 29.1.3) | vm (GCP 중첩 KVM · QEMU 8.2.2, 기존 설정 폴더와 데이터 디스크) |
|---|---|---|
| `restart` | 3.1초, "정상 종료합니다" 뒤 다시 켜짐, `RestartCount=0`, 12초 뒤 "부팅: 완료" | 14.4초("VM 을 다시 켰습니다"), 뒤의 `status` "안드로이드 실행 중" |
| `install-kakao <F-Droid.apk>` | 1.3초에 `pm` 이 Success, 종료 코드 1 과 "APK 는 설치됐지만 카카오톡(com.kakao.talk)이 아닙니다" — 의도한 동작. `pm list packages` 에 `org.fdroid.fdroid` | 2.3초, 같은 오류 문구와 종료 코드 1, 패키지 설치됨 |
| `shell` (파이프) | `getprop ro.product.model` = `SM-T970`, 표시 파일 쓰기·읽기, `settings get secure android_id` | 같음 |
| `logs` · `logs --android` | 종료 코드 0, iris.log 46줄 · logcat 396줄 | 종료 코드 0 |
| `logs -f` | 따라 읽는 동안 `iris.log` 에 덧붙인 줄과 `iris-restart` 뒤의 새 시작 줄이 1~2초 안에 나옴 (46줄 → 70줄) | 같음 (80줄 → 104줄) |
| `logs --android -f` | `log -t VERIFY …` 로 쓴 줄이 한 번 나옴, 겹친 줄 0 (`sort \| uniq -d`) | 같음, 5초 동안 416줄 |
| `backup` | 켜진 채로 4.2초 (끄고 → 묶고 → 다시 켬), 240 MB, 600. 소켓 파일 2개는 tar 가 건너뜀(`socket ignored`) | 켜진 채로 25초 (게스트 정상 종료 → `qemu-img convert` → 다시 켬), `data.qcow2` 3.2 GB → 백업 2.56 GB, 600. `tar -tvf` 에 `iris-box-backup.json` 과 `data.qcow2`, 메타데이터에 `x86_64` · redroid digest · 기기 속성 · SHA-256 |
| `restore` (`--yes` 없이) | 종료 코드 1, "계속하려면 --yes" — 아무것도 바뀌지 않음 | 같음 |
| `restore --yes` | 12초. 백업 뒤에 지운 표시 파일과 F-Droid 가 돌아오고, 백업 뒤에 만든 파일은 사라짐, `android_id` 같음 | 23초. 같은 세 가지 확인. 되돌린 뒤 켜진 VM 의 `data.qcow2` 는 QEMU 가 잠가 `qemu-img info` 가 "Failed to get shared "write" lock" — 켜진 VM 의 디스크를 묶거나 바꾸지 못하게 하는 두 번째 안전장치가 실제로 동작 |
| `restore` 거절 | — | 설정에 `IRIS_BOX_VM_ANDROID_IMAGE` 를 다른 값으로 두면 "안드로이드 이미지가 다릅니다 (백업 …, 지금 …). 데이터는 그대로입니다", VM 은 켜진 그대로. 백업 파일 중간 3바이트를 바꾸면 VM 을 끈 뒤 꺼내다가 "SHA-256 이 메타데이터와 다릅니다", `data.qcow2` 그대로(이때 VM 이 꺼진 채 남아 다시 켜도록 고쳤음 — 위 단위 테스트로만 확인) |
| `mcp` | `initialize`(2025-11-25) → `tools/list` 8개(전송 꺼짐) → `get_status`: Iris-EX 0.1.0, `reachable`, `realtime.mode=inotify`, `send_enabled=false`. 표준 출력·오류에 접속 토큰 없음 | 같음 (`http://127.0.0.1:3100`) |

**화면 보기의 adb** (`openAdb` + `ScreenViewer`): 저장소에 넣지 않은 작은 스크립트로 새 core 의 `createScreenViewer` 에 드라이버를 넘기고,
목록에 고정한 scrcpy v5.0.1(linux-x86_64, SHA-256 확인)을 화면 없이(`SDL_VIDEODRIVER=offscreen`) 띄웠습니다. 두 드라이버 모두
scrcpy 가 `127.0.0.1:<빈 포트>` 로 붙어 `[redroid] Samsung SM-T970 (Android 14)`, `Texture: 1200x1920` 까지 갔고, 같은 adb 서버로
`adb shell getprop ro.product.model` 이 `SM-T970`. `ss -ltnp` 로 본 열린 포트:

- 도는 동안: direct 는 `127.0.0.1:<포트>`(이 프로세스의 중계 — node), vm 은 `127.0.0.1:<포트>`(QEMU 의 hostfwd), 그리고 이 화면만 쓰는 adb 서버
  `127.0.0.1:47123`. 0.0.0.0·`::` 에 열린 것은 없고 5555 는 호스트에 열리지 않음.
- 끝난 뒤(`session.close()`): 세 포트 모두 사라지고 adb·scrcpy 프로세스가 남지 않음 (`adb disconnect` → `adb kill-server` → lease close).
- vm: 닫지 못하고 끝난 지난 화면 보기의 전달을 흉내 내어 QMP 로 `127.0.0.1:45555 → 5555` 를 미리 더해 두면, 다음 화면 보기가
  `info usernet` 에서 찾아 빼고(도는 동안 45555 없음) 새 포트로 엶.

리뷰 반영 뒤 vm 에서 `backup` 을 한 번 더 돌려, 디스크 복사본이 백업 옆의 새 폴더(`.iris-box-backup-*`, 700) 안에 만들어지고 끝나면 폴더째
사라지는 것을 봤습니다.

알게 된 것:

- direct 의 중계는 그 프로세스의 이벤트 루프에서 돕니다. 같은 프로세스가 동기 호출(`spawnSync` 등 — 지금 `HostSystem.capture`)로 오래 멈추면
  그동안 화면이 멈춥니다. 확인 스크립트가 처음에 `execSync` 로 `adb shell` 을 불렀다가 10초 시간 초과로 실패했고, 비동기로 바꾸자 됐습니다.
- 컨테이너 안의 adbd 는 컨테이너 네트워크의 `[::]:5555` 에서 늘 듣고 있습니다(`ro.adb.secure=0`). 호스트에 내보내지는 않지만 같은 Docker 네트워크의
  다른 컨테이너와 이 호스트의 프로세스는 컨테이너 주소(예: `172.18.0.2:5555`)로 닿을 수 있습니다 — 이번 변경 전부터 그랬습니다.
- 파이프로 받는 쪽이 먼저 끝나면(`iris-box status | head -2`) CLI 가 EPIPE 로 죽으며 스택을 찍습니다 (이번 변경과 무관, 고치지 않음).

끝난 뒤 vm 은 `down`(8.8초), direct 는 `down` 뒤 호스트를 재부팅했습니다(남은 열린 포트·컨테이너 없음 확인).

### adb 를 화면 보기 동안만, 이 설치의 키로만 (2026-12-07, core 후속)

[SECURITY.md 의 adb](SECURITY.md#adb) 변경을 같은 두 호스트에서 봤습니다. direct 는 `iris-box build` 로 새 `iris-ex.rc` 를 넣은 이미지를 만들고
`up`(컨테이너가 `ro.adb.secure=1` 로 다시 만들어짐), vm 은 이 브랜치의 `vm/guest/build.sh` 로 게스트를 새로 만들고 기존 데이터 디스크의 복사본으로 `up`.
화면 보기는 저장소에 넣지 않은 스크립트로 `createScreenViewer` + `createProcessHost` 에 각 드라이버를 넘겨, 목록에 고정한 scrcpy v5.0.1 을
화면 없이(`SDL_VIDEODRIVER=offscreen`) 띄웠습니다. 다른 adb 는 같은 묶음의 adb 37.0.1 을 새 HOME(다른 키)으로 썼습니다.

| 확인 | direct (컨테이너 `172.18.0.2`) | vm |
|---|---|---|
| 부팅 중 5555 | `up` 직후부터 부팅 완료까지 0.2초마다 `nc -z 172.18.0.2 5555` 28번 — 한 번도 열리지 않음. adbd 는 켜졌다가(0.2초 안) 꺼짐 | `down` → `up` 하며 게스트 안 `netstat -ltn` 을 1초마다 — 한 번도 없음 |
| 부팅 뒤 속성 | `init.svc.adbd=stopped` · `iris.adb.session=0` · `ro.adb.secure=1` | 같음 |
| 화면 보기 전 | 호스트 `nc` · 기본 브리지의 다른 컨테이너 · `iris-box_default` 에 붙인 컨테이너 · `--network host` 컨테이너 모두 `closed` | 호스트에는 `127.0.0.1:3100`(QEMU) 만 |
| 화면 보기 중 | scrcpy 의 adb 서버에 `127.0.0.1:<포트> device`, 안드로이드에 scrcpy-server 가 돎. 호스트·`iris-box_default`·host 네트워크 컨테이너는 5555 에 닿지만(기본 브리지 컨테이너는 못 닿음) 다른 키의 adb 는 중계로도 컨테이너 주소로도 `unauthorized`. 이 설치의 키(`ADB_VENDOR_KEYS`)로는 `SM-T970` | 호스트에 `127.0.0.1:<포트>`(QEMU) 와 이 화면의 adb 서버. 다른 키의 adb 는 `unauthorized`, 이 설치의 키로는 `SM-T970`, scrcpy 연결됨 |
| 화면 보기 뒤 | 다시 모두 `closed`, `init.svc.adbd=stopped` | 포트 전달 사라짐, 게스트 5555 없음, `init.svc.adbd=stopped` |

그 밖에 본 것: `service.adb.listen_addrs=tcp:127.0.0.1:5555` 로 주소를 좁히면 redroid 14 의 adbd 는 떠 있지만 아무 데서도 듣지 않았습니다(그래서 쓰지 않음).
키가 없는 adb 가 붙으면 `dumpsys adb` 의 `last_key_received` 에 그 키가 남습니다 — 안드로이드가 확인 창을 띄울 수 있다는 뜻이라 문서에 적었습니다.

### 작업 잠금 · `iris-box screen` · direct 백업 메타데이터 · EPIPE (2026-12-07, core 후속)

이 묶음의 PR 들(잠금 · `screen` · direct 백업 메타데이터 · EPIPE, 그리고 adb 변경)을 합친 작업 사본을 두 호스트에서 새 CLI(Node 26.14)로 돌렸습니다.

| 확인 | direct | vm |
|---|---|---|
| 작업 잠금 | `backup` 을 뒤에서 돌리는 동안 `driver.lock` 에 그 pid·`backup`, 그때 `up` 은 종료 코드 1 과 "다른 작업(백업, pid …, … 시작)이 진행 중입니다" — 아무것도 실행하지 않음. 백업은 0 으로 끝나고 잠금 파일이 남지 않음 | 같은 방법으로 `restart` · `install-kakao` 가 같은 안내로 1, 백업은 0, 잠금 남지 않음 |
| `iris-box screen` | scrcpy 5.0.1(PATH, `SDL_VIDEODRIVER=offscreen`)이 `--tcpip=127.0.0.1:<포트>` 로 뜨고, 도는 동안 열린 것은 `127.0.0.1` 의 중계(node)와 이 화면의 adb 서버뿐. node 에 SIGINT → 종료 코드 0, "화면 보기를 닫았습니다", 포트·scrcpy·adb 서버 사라짐, `init.svc.adbd=stopped` | 같음 (전달은 QEMU 의 `127.0.0.1:<포트>`) |
| direct 백업 메타데이터 | 켜진 채 `backup` 3.7초, 25 MB, 600. `tar -tvf` 첫 항목 `iris-box-backup.json`(amd64 · Dockerfile 의 redroid digest · 기기 속성 · SHA-256), 그 뒤 `./…`. `restore --yes` 11.8초 — 백업 뒤 지운 표시 파일이 돌아오고 뒤에 만든 파일은 사라지며 `/data/iris-box-backup.json` 은 남지 않음 | — (vm 은 #64 에서 확인) |
| 거절 (모두 종료 코드 1, 데이터 그대로 — 컨테이너를 끄지도 않음) | 중간 3바이트를 바꾼 백업 → "내용의 SHA-256 이 메타데이터와 다릅니다". 0 으로 찬 100 KB 파일 → "빈 tar 입니다". `image/Dockerfile` 의 바탕 이미지를 바꾸면 → "안드로이드 이미지가 다릅니다 (백업 …, 지금 …)". 설정의 이미지를 `FROM scratch` 로 만든 arm64 이미지로 → "CPU 구조가 다릅니다 (백업 amd64, 지금 arm64)" | — |
| 옛 형식 백업 | busybox tar 로 볼륨만 묶은 파일 → "주의: 메타데이터가 없는 옛 형식의 백업이라 …" 를 찍고 되돌림, 표시 파일 확인 | — |
| 잘린 옛 형식 · 링크 · 자리 (리뷰 반영 뒤) | busybox 로 묶은 26 MB 옛 형식을 머리 경계(3584 · 절반) · 내용 중간 · 끝 표시 바로 앞에서 자른 네 파일 → 모두 "tar 가 끝 표시 전에 끝납니다", 컨테이너는 켜진 채, `/data` 그대로. 자르지 않은 것은 되돌림. 심볼릭 링크로 준 백업 → 되돌림(표시 파일 확인, `/data/iris-box-backup.json` 없음). 폴더 → "보통 파일이 아닙니다". 없는 폴더에 `backup` → "백업 파일을 만들지 못했습니다 (ENOENT …)", 컨테이너는 켜진 채 | — |
| EPIPE | `iris-box status \| head -1` · `logs --android \| head -2` → 스택 없이 0. `restart \| head -1` 은 node 는 조용했지만 출력을 물려받은 `docker compose` 가 255 로 끝남(범위 밖) | — |

이 확인 중 한 번, 고치기 전의 코드가 0 으로 찬 파일을 "메타데이터가 없는 옛 백업"으로 받아 시험 컨테이너의 `/data` 를 지웠습니다(카카오톡 없는 시험 데이터).
그래서 옛 형식도 첫 머리가 올바른 tar 일 때만 받도록 고쳤고, 위 표의 "빈 tar" 거절은 고친 뒤의 결과입니다.
그 뒤 리뷰에 따라 잘린 옛 형식을 도우미의 `tar -tf` 로 거르려 했으나, 머리 경계에서 자른 파일을 busybox 의 `tar -tf` · `tar -xOf` 가 모두
성공으로 끝내 한 번 더 시험 데이터가 지워졌습니다(역시 카카오톡 없음, 바로 앞의 백업으로 되돌림). 그래서 Node 가 tar 머리를 끝까지
따라가 확인하도록 바꿨고, 표의 "잘린 옛 형식" 줄이 그 결과입니다.

### 공개한 QEMU·게스트 이미지를 vm 이 스스로 받는지 (2026-12-07, main `99e16f0`)

[#107](https://github.com/delivery-junior/Iris-Box/pull/107) 로 목록에 넣은 릴리스
[`qemu-v11.1.4-irisbox.1`](https://github.com/delivery-junior/Iris-Box/releases/tag/qemu-v11.1.4-irisbox.1) 의 QEMU·게스트 이미지를,
`IRIS_BOX_VM_GUEST`·`IRIS_BOX_VM_QEMU_DIR` 없이 **빈 설정 폴더**에서 CLI 가 직접 받아 켜는지 메인테이너가 봤습니다.
환경: GCP 의 Linux x86_64 호스트, KVM(`/dev/kvm`). 카카오톡은 쓰지 않았습니다. **현황표의 상태는 바꾸지 않습니다** — 확인 항목을 새로 통과시킨 것이
아니라, 처음 켤 때의 자동 받기 경로를 본 것입니다.

- `accel` → "[확인] 가상화 가속: KVM".
- `doctor`: QEMU 와 게스트 이미지 줄이 모두 "처음 켤 때 Iris-Box 가 받습니다: …" 이고, 각각 GPL 고지와 소스 주소(위 릴리스 페이지)를 보여 줌.
- `up`: 위 릴리스에서 `qemu-11.1.4-irisbox.1-linux-x64.tar.gz`(29 MB)와 `iris-box-guest-1-x86_64.tar.gz`(84 MB)를, Iris-EX 릴리스에서 Iris-EX 0.1.0 을
  받아 SHA-256 을 확인한 뒤 켬. QEMU 는 `-accel kvm -cpu host -smp 4 -m 3G` 로 실행.
- VM 안에서 안드로이드 이미지(redroid)를 받았고, `up` 뒤 약 1분에 `status` 가 "안드로이드 실행 중", "안드로이드 부팅: 완료"
  (카카오톡 없음, "Iris-EX: 응답 없음" — 카카오톡이 없어 Iris-EX 가 뜨지 않는 정상 상태).
- 열린 포트는 `127.0.0.1:3000` 하나 (5555 없음).
- `down` 9초, 종료 코드 0. 뒤의 `status` "VM: 꺼짐", 남은 QEMU 프로세스 없음.

macOS·Windows 에서 같은 받기는 아직 아무도 돌려 보지 않았습니다. 데스크톱 앱으로 확인하는 절차: [MACOS-TEST.md](MACOS-TEST.md), [WINDOWS-TEST.md](WINDOWS-TEST.md).
그 절차에 든 두 가지도 아직 아무도 실제로 돌려 보지 않았습니다: Windows 에서 앱의 "제어 채널" 체크 칸([#116](https://github.com/delivery-junior/Iris-Box/pull/116))으로 켠
통로로 VM 을 켜는 것, Studio 에서 새 봇을 만들어([#117](https://github.com/delivery-junior/Iris-Box/pull/117)·[#118](https://github.com/delivery-junior/Iris-Box/pull/118)) 앱에 든 Node 로 켜고 샌드박스로 확인하는 것.

### macOS (Apple Silicon) · vm 첫 실기 (2026-12-07, rc.2)

소유자의 Mac(Apple Silicon. 기종·macOS 버전 모름)에서 데스크톱 앱 rc.2 로 [MACOS-TEST.md](MACOS-TEST.md) 를 따라 했습니다. 확인 항목은 하나도 통과하지 못했습니다.

- 앱 열기·점검·받기는 지나갔고, "안드로이드 켜기" 에서 "QEMU 가 바로 끝났습니다" 로 멈춤.
- `qemu.log`: `Could not set up host forwarding rule 'tcp:127.0.0.1:3000-:3000'` — 그 Mac 의 3000 번 포트를 다른 프로그램이 쓰고 있었음.
  (같은 로그의 `'-mon' is deprecated` 는 경고일 뿐 멈춘 까닭이 아님.)
- 고친 것: rc.2 까지는 Iris-EX 포트가 3000 으로 고정이었음. 이제 켜기 전에 포트를 확인하고, 앱이 고른 포트(예전 판이 적은 3000 포함)가 막혀 있으면 빈 포트로 바꿔
  설정에 적고, 직접 정한 포트면 쉬운 말로 알려 줌. QEMU 가 같은 까닭으로 끝나도 그 포트를 이름으로 알려 줌. 고친 판으로는 아직 다시 돌려 보지 않았음.

### Apple Silicon Mac · 게스트 에이전트 응답 없음 (2026-12-07, rc.2)

같은 Mac 에서 포트 3000 이 비어 있던 다른 실행(데스크톱 앱 rc.2)입니다.
QEMU `11.1.4-irisbox.1` darwin-arm64, `-accel hvf -cpu host`, 게스트 `iris-box-guest-1` aarch64.

- **된 것**: QEMU 가 HVF 로 떴고, 콘솔 로그에서 OpenRC 부팅이 끝까지 진행됨("Starting QEMU Guest Agent ... ok" 까지).
  QMP 는 답했고, `query-chardev` 에서 에이전트 포트가 게스트 쪽에서 열려 있었음(`frontend-open: true`).
- **안 된 것**: 앱이 약 3분 기다린 뒤 "게스트가 응답하지 않았습니다"로 멈춤. 다시 시도하면 "안드로이드가 켜지지 않았습니다".
  손으로 `nc -U` 로 보낸 `guest-ping` 에도 답이 없었음.

**원인 (재현함, Mac 은 아님)**: 같은 릴리스의 aarch64 게스트를 드라이버와 같은 인자로 **가속 없이(TCG)** 띄워 에이전트에 직접 물었습니다 —
GitHub Actions 의 `ubuntu-24.04-arm`·`macos-15`(둘 다 KVM·HVF 를 쓸 수 없어 TCG), 그리고 x86_64 KVM 호스트의 TCG.
- `guest-ping` 은 부팅 뒤 바로 답함 (에이전트·virtio-serial 은 정상).
- `guest-set-time` 은 곧바로 오류: `hwclock: can't open '/dev/misc/rtc': No such file or directory`. aarch64 게스트에는 RTC 장치가 없음
  (`/dev/rtc*` 없음, `modprobe rtc-pl031` → 모듈 없음). 그래서 게스트 시계가 1970년으로 시작함(콘솔의 "clock skew detected").
  x86_64 게스트는 CMOS RTC 가 있어 이 오류가 나지 않음.
- 오류 뒤에도 `guest-ping` 은 계속 답함 — 에이전트가 멈춘 것이 **아님**.
- rc.2 의 `start()` 는 ping 과 `guest-set-time` 을 한 `try` 에 넣고 오류를 삼킨 뒤 다시 물었으므로, 매번 같은 오류로 끝까지 기다리다 실패했음.
- 손으로 한 `nc` 시험에 답이 없던 것은 macOS 의 `nc` 가 입력이 끝나면 쓰기 쪽을 닫고, QEMU 가 그때 연결을 끊어 게스트의 답을 버리기 때문 —
  `macos-15` 러너에서 `printf … | nc -U -w 3` 은 답이 없고 Linux 의 `nc` 는 답을 받음. 에이전트가 멈췄다는 증거가 아니었음.

**고친 것 (rc.3 용, 호스트 쪽, Mac 에서 아직 확인하지 않음)**: 에이전트가 동기화에 답하면 게스트가 켜진 것으로 보고, 시계는
`guest-set-time` 대신 `guest-exec` 로 `date -u -s @초` 를 실행해 맞춤(실패해도 부팅은 성공 — TCG 재현에서 busybox `date -s @초` 가 시계를 맞추는 것을 확인).
에이전트 채널을 열 때 0xFF + `guest-sync-delimited` 로 파서를 되돌리고 늦은 답을 버림. 끝내 답이 없으면 마지막 오류를 함께 보여 줌.
게스트 이미지에 RTC 드라이버를 넣는 것은 새 게스트 이미지가 필요해 [ROADMAP](ROADMAP.md) 의 후속으로 남깁니다.
"다시 시도하면 안드로이드가 켜지지 않았습니다"가 같은 원인인지(첫 실패로 흐름이 끊긴 뒤의 일인지)는 아직 모릅니다 — rc.3 로 Mac 에서 다시 확인해야 합니다.

### Apple Silicon Mac · 안드로이드가 부팅을 마치지 못함 (2026-12-07, rc.3)

같은 Mac 에서 rc.3(`3daadd7`)의 vm 방식, HVF. 게스트 Linux(Alpine `6.18.66-0-lts` aarch64, 페이지 4096)는 정상 부팅했고
`/proc/filesystems` 에 `nodev binder` 가 있었습니다. 안드로이드 이미지는 arm64 판(`redroid_arm64:14/UD2A.240505.001.W1`).

- **안 된 것**: 컨테이너 안의 서비스들이 `ProcessState: Binder driver '/dev/binder' could not be opened … No such file or directory`,
  `hw-ProcessState: Opening '/dev/hwbinder' failed` 로 끝나고 컨테이너는 `Exited (129)`. `sys.boot_completed` 가 1 이 되지 않아
  android-up 이 5분 뒤 `error: android did not finish booting` 을 적었지만 같은 초에 `restarting` 으로 덮어써, 앱은 40분 동안 "안드로이드 시작 중"만 보였습니다.

**원인 (재현함, Mac 은 아님)**: binderfs 는 게스트가 아니라 컨테이너 안의 안드로이드 init 이 직접 붙입니다 — x86_64 에서도 게스트에는
`/dev/binder*` 가 없고, 컨테이너 안에서 `init.rc` 의 `on init` 이 `mount binder binder /dev/binderfs` 와 `/vendor/bin/binder_alloc` 으로 만듭니다.
arm64 이미지에도 같은 줄과 64비트 `binder_alloc` 이 있습니다. 문제는 그보다 앞:
- 기본 이미지(`14.0.0-latest`)의 arm64 판은 32비트 ARM 을 함께 싣습니다(`ro.product.cpu.abilist=arm64-v8a,armeabi-v7a,armeabi`, `ro.zygote=zygote64_32`).
  `/vendor/etc/init/boringssl_self_test.rc` 가 **early-init** 에서 32비트 `/vendor/bin/boringssl_self_test32` 를 실행하고, 실패하면 재부팅합니다(`reboot_on_failure`).
- Apple Silicon(M1 이후)은 32비트(AArch32) 프로그램을 실행하지 못합니다. 그래서 이 시험이 실패해 init 이 `on init` 에 닿기 전에(binderfs 를 붙이기 전에) 재부팅하고,
  그사이 떠 있던 servicemanager·hwservicemanager·vold 가 `/dev/binder` 를 열지 못해 끝납니다. 컨테이너 안의 재부팅은 129(SIGHUP)로 끝납니다.
- **실제 ARM 에서 확인**: GCP C4A(Neoverse V2, AArch32 없음 — `--platform linux/arm/v7` 컨테이너가 `exec format error`) Ubuntu 24.04,
  커널 7.0, 호스트 binder(`binder_linux`) + Docker 29.1.3 에서 direct 로 돌렸습니다(이 CPU 에는 중첩 가상화가 없어 vm 은 못 돌림).
  기본 이미지를 그대로 띄우면 init 이 `cannot execv('/vendor/bin/boringssl_self_test32') … Exec format error` →
  `Service boringssl_self_test32_vendor has 'reboot_on_failure' option and failed` → `Reboot start, reason: reboot,boringssl-self-check-failed`
  를 남기고 컨테이너가 `Exited (129)`. 64비트 전용 이미지는 9초 만에 `sys.boot_completed=1`(`abilist=arm64-v8a`, `zygote64`).
- 재현: x86_64 KVM 호스트에서 같은 aarch64 게스트를 TCG 로 띄웠습니다. `-cpu max`(32비트 실행 가능)에서는 같은 이미지가 부팅을 완료했고,
  32비트를 실행하지 못하는 `-cpu a64fx` 에서는 Mac 과 같은 줄(`ProcessState: … could not be opened`, `hw-ProcessState: Opening '/dev/hwbinder' failed`,
  `Abort message: 'Binder driver could not be opened. Terminating.'`)이 게스트의 `dmesg` 에 남고, 컨테이너 안에 `/dev/binderfs` 가 아예 없었습니다.

**고친 것 (rc.4 용, 호스트 쪽만, Mac 에서 아직 확인하지 않음)**: ARM64 에서는 64비트 전용 이미지
`redroid/redroid:14.0.0_64only-latest@sha256:0a611199ba2e0b5d60af39b3327a517f6407231f4352114ed3bd3cbfe2be69aa`(같은 날 빌드, amd64·arm64)를 씁니다.
`image/Dockerfile` 의 `REDROID_IMAGE_ARM64` 에 고정하고, vm 은 payload 의 `config`(`IMAGE=…`)로, direct 는 `--build-arg REDROID_IMAGE=…` 로 넘깁니다.
게스트 스크립트는 이미 `IMAGE=` 를 받으므로 게스트 이미지는 그대로입니다. 바탕 이미지 쪽에서 binderfs 를 먼저 붙이는 방법(진입 래퍼)이나 게스트가 binderfs 를
붙여 넘기는 방법은 이 문제를 고치지 못합니다 — 재부팅은 binder 와 상관없이 32비트 시험에서 일어납니다.
- 확인: 이 고침으로 실제 CLI 를 arm64 호스트처럼(`process.arch=arm64`) 돌려, 같은 x86_64 호스트에서 TCG `-cpu a64fx` 로 켰습니다.
  payload 의 `config` 가 `IMAGE=redroid/redroid:14.0.0_64only-latest@sha256:0a61…` 이고, 컨테이너 안에 `/dev/binder`·`/dev/hwbinder`·`/dev/vndbinder` 가 생겼으며,
  `ProcessState` 오류 없이 `ro.product.cpu.abilist=arm64-v8a`, `ro.zygote=zygote64` 로 부팅을 완료했습니다(컨테이너 시작 약 4분 30초 뒤 `running`, 가속 없는 TCG).
  fingerprint `redroid_arm64_only:14/UD2A.240505.001.W1`, `iris-box status` 의 "안드로이드 부팅: 완료", `shell` 로 `SM-T970` · `wm size` 1200x1920.
- 같은 C4A 에서 이 브랜치의 CLI 로 direct `init`·`build`·`up`·`status`: `build` 가 `FROM …14.0.0_64only-latest@sha256:0a61…` 로 만들고(arm64),
  `status` 가 "안드로이드 부팅: 완료". Iris-EX 0.2.0 은 `app_process` 로 떠서 작업 폴더 로그(`/data/iris-ex/work/logs/iris.log`)를 쓰고,
  카카오톡이 없어 DB 를 열지 못해 끝남(예상대로 — 카카오톡 없이 확인할 수 있는 데까지).
  Ubuntu 의 `docker.io` 만으로는 `docker compose`(`docker-compose-v2`)와 BuildKit(`docker-buildx`, `COPY --chmod` 에 필요)이 없어 따로 설치했습니다.
- x86_64 + KVM 의 vm 은 그대로 부팅함(이 고침으로 다시 켜서 `up` 뒤 약 20초에 `running`, Dockerfile 이 바뀌어 이미지를 한 번 다시 만듦).

**덧붙여 찾은 것 — 게스트 커널 패닉**: 같은 재현에서 컨테이너 시작 약 6분 뒤, 재부팅이 늦어진 안드로이드 init 이 `/proc/sysrq-trigger` 에
`l`·`w`·`c` 를 써서 **게스트 커널이 패닉**했습니다(`Kernel panic - not syncing: sysrq triggered crash`, `Comm: init`). 컨테이너가 `--privileged` 라
`/proc/sysrq-trigger` 가 가려지지 않기 때문입니다. 그러면 VM 이 통째로 다시 부팅해 android-up 이 `preparing` 부터 다시 적습니다.
64비트 전용 이미지에서는 이 재부팅이 일어나지 않지만, 컨테이너가 게스트 커널을 멈출 수 있는 것 자체는 게스트 스크립트에서 막아야 합니다
(예: `podman run --security-opt mask=/proc/sysrq-trigger`) — 게스트 이미지를 새로 만들어야 하므로 이 판에서는 고치지 않았습니다.
direct 도 같습니다: 위 C4A 에서 기본 이미지를 direct(`restart: unless-stopped`)로 띄우자 몇 분 뒤 **호스트가 다시 부팅**했고(커널 로그가 갑자기 끊김),
다시 뜬 Docker 가 컨테이너를 또 띄워 같은 일이 되풀이될 참이었습니다. 64비트 전용 이미지에서는 일어나지 않지만, direct 의 compose 와 vm 의 android-up 에서
`/proc/sysrq-trigger` 를 가리는 일은 따로 해야 합니다. → 다음 판에서 이미지 쪽에서 고침([아래](#특권-컨테이너에서-커널-지키기-2026-12-08) — 런타임의 가리기는 init 이 `/proc` 를 새로 붙여 소용없었음).

**부팅 실패를 바로 알림 (rc.4 용, 호스트 쪽만)**: 앱의 기다리기가 게스트 상태에서 다른 상태 뒤의 `restarting`, 또는 `starting` 뒤의 `preparing`(VM 이 다시 부팅함)을 보면 부팅 실패로 판단해
"안드로이드가 부팅을 완료하지 못하고 다시 시작되었습니다. 로그 보기에서 VM 로그의 마지막 부분을 확인하세요." 로 멈추고, 그 뒤 상태도 오류로 둡니다.
앱의 VM 로그는 콘솔 끝부분 뒤에 게스트의 `/var/log/iris-box.log` 와 `dmesg` 끝부분을 붙입니다(위 `ProcessState` 줄이 여기에 나옵니다).
`qemu.log` 는 실행마다 `=== <시각> QEMU 시작: …` 줄로 시작합니다.
단위 시험으로 확인했습니다. 실제 VM 으로는 TCG(`a64fx`)에서 기본 이미지를 이 판의 앱 코드로 기다리게 했는데, 컨테이너 시작 약 5분 뒤 게스트 커널 패닉으로
상태가 "게스트 부팅 중"으로 바뀐 데서 시험을 멈췄습니다(`preparing` 을 보고 멈추는 데까지는 보지 못함). Mac(HVF)과 Windows 에서는 아직 아무도 돌려 보지 않았습니다.

### 특권 컨테이너에서 커널 지키기 (2026-12-08)

이미지가 안드로이드 init 보다 먼저 `/proc/sysrq-trigger` 를 가리고 `/proc/sys/kernel`·`/proc/sys/vm` 을 읽기 전용으로 붙이는 판
([DESIGN.md 의 8](DESIGN.md#8-특권-컨테이너에서-막는-것)). 이 브랜치의 CLI 로 돌렸습니다.

**막기 전에 본 것**

- 런타임 옵션으로는 안 됨: 컨테이너 안의 mountinfo 에 `/proc` 가 두 번(두 번째는 init 이 붙인 `hidepid=invisible`). docker 는
  `-v /dev/null:/proc/sysrq-trigger:ro` 자체를 거절.
- 처음 시도처럼 `/proc/sys/vm` 을 `early-init` 에 막으면 init 이 `Cannot open for writing: /proc/sys/vm/mmap_rnd_bits` →
  `InitFatalReboot` 로 스스로 멈춤. `/proc/sys/kernel` 만 막으면 bpfloader 가 `unprivileged_bpf_disabled` 를 쓰지 못해
  `reboot,bpfloader-failed`. 둘 다 고친 것이 지금의 rc 입니다(vm 은 `init` 단계, bpf 자리에는 쓰기 가능한 빈 파일).

**x86_64 · direct** — GCP Ubuntu 24.04 · 커널 7.0, Docker 29.1.3, 기본 이미지(`ro.zygote=zygote64_32`)

- `build`·`up` 뒤 약 9초에 "안드로이드 부팅: 완료", `init.svc.iris-ex=running`, `SM-T970`, `1200x1920`. `down` 2.6초(종료 코드 130).
- 컨테이너 안에서 `/proc/sysrq-trigger`, `/proc/sys/kernel/panic_on_oops`, `/proc/sys/vm/overcommit_memory` 쓰기 → `Read-only file system`.
  컨테이너의 `pid_max` 는 65535, 호스트는 4194304 그대로(커널 7.0 은 PID 이름공간마다 따로).
- 켜기 전과 부팅 뒤 호스트 `sysctl -a`(kernel·vm) 차이: `kernel.kptr_restrict` 1→2 하나뿐(이미 2 이면 차이 없음).
  예전 이미지로는 같은 호스트에서 `kernel.modprobe` 가 비고 `panic_on_oops=1`, `sysrq=0` 이 되어 있었습니다.
- 재시작 정책(`on-failure:3`): `setprop sys.powerctl reboot` 를 네 번 넣자 1~3번은 다시 켜지고(`RestartCount` 1·2·3) 네 번째에 `Exited (129)` 로 멈춤.
  `up` 하면 `RestartCount=0` 으로 다시 켜짐. `down` 은 다시 켜지지 않음. `systemctl restart docker` 뒤에는 켜져 있던 컨테이너가 다시 뜸(healthy).

**x86_64 · vm** — 같은 호스트 + KVM, 게스트 이미지 그대로(Alpine 3.23, podman 5.7)

- `up` 뒤 14~18초에 "안드로이드 부팅: 완료", `iris-ex` running, `SM-T970`. 게스트의 mountinfo 에 `/proc/sysrq-trigger ro`, `/proc/sys/kernel ro`, `/proc/sys/vm ro`.
  게스트의 `kernel.modprobe` 는 `/sbin/modprobe`, `panic_on_oops=0`, `overcommit_memory=0` 그대로. `restart` 뒤 26초에 다시 부팅 완료.
- 실패하는 이미지로 VM 이 다시 부팅하지 않는지는 vm 에서 돌려 보지 않았습니다(같은 이미지 재료를 쓰므로 아래 direct 결과와 같을 것으로 봄).

**ARM64 · direct** — GCP C4A(Neoverse V2, AArch32 없음) Ubuntu 24.04 · 커널 7.0

- 64비트 전용 이미지: `build`·`up` 뒤 약 9초에 부팅 완료, `arm64-v8a`, `iris-ex` running, `SM-T970`. 호스트 `sysctl` 차이 없음. `down` 2.6초, `restart` 2.7초.
- **일부러 실패하는 기존 이미지**(`redroid/redroid:14.0.0-latest`, 32비트 자체 시험 실패로 재부팅) — PR #133 조사 때 이 이미지가 **호스트를 재부팅**시킨 서버입니다.
  - sysrq 만 막은 첫 판: init 이 약 5분 뒤 `Reboot thread timed out` → `Trigger crash at last!` 를 썼지만 **호스트는 그대로**(부팅 시각 변화 없음,
    커널의 `sysrq:` 줄 없음). 다만 종료 절차가 `vdc volume abort_fuse` 에서 멈춰 컨테이너가 끝나지 않은 채 남음.
  - 종료 감시(`iris-shutdown-guard`)를 더한 지금 판: 한 번에 약 26초 만에 `Reboot ending` → 129 로 끝나고, 세 번 다시 켠 뒤 `Exited (129)` 로 멈춤
    (`up` 뒤 약 2분). 그동안 호스트의 부팅 시각은 그대로였고, 커널이 처리한 sysrq 는 없었으며, 호스트 `kernel.modprobe`·`panic_on_oops`·`sysrq`·`overcommit_memory` 도 그대로.
- 막기가 실패했을 때 멈추는지: rc 에서 `sysrq-trigger` 또는 `/proc/sys/vm` 의 읽기 전용 줄을 뺀 이미지를 만들어 띄우자, 둘 다 `init` 단계의 확인에서
  멈춰 35초 뒤에도 `sys.boot_completed` 가 비어 있었습니다. 지금 rc 로는 그대로 부팅(x86_64 기본 이미지도 약 10초).

### 게스트 2 — 게스트 커널에 dma-buf heap (2026-12-08)

Apple Silicon Mac 의 vm 방식에서 화면 보기가 바로 닫히던 원인(64비트 전용 ARM64 이미지에 영상 인코더가 없음 — redroid 는
`/dev/dma_heap/system` 이 있을 때만 Codec2 를 켠다)을 고친 게스트를 시험 서버에서 직접 빌드해 확인했습니다.
게스트: `vm/guest/build.sh` (커널 `linux-irisbox` = aports `a2e37e2f` 의 linux-lts 6.18.67-r0 + `irisbox.config`, 커널 판 `6.18.67-0-irisbox`).
빌드 시간: x86_64 8코어 1시간 23분, aarch64 4코어(GCP C4A) 2시간 32분. CI 의 `guest (aarch64)` 는 1시간 47분.

- 빌드된 설정은 linux-lts 를 `olddefconfig` 한 것과 `CONFIG_DMABUF_HEAPS=y`·`CONFIG_DMABUF_HEAPS_SYSTEM=y`(aarch64 는 `# CONFIG_DMABUF_HEAPS_CMA is not set` 한 줄 더)만
  다릅니다. `DMA_SHARED_BUFFER`·binder·binderfs 는 그대로 `=y`. `guest-srclist.py` 가 커널을 `linux-irisbox 6.18.67-r0 a2e37e2f…` 로 뽑습니다.
- **x86_64 · vm · KVM** (Ubuntu 24.04, 중첩 KVM, rc.5 CLI 에 `IRIS_BOX_VM_GUEST`, 기존 데이터 디스크): 부팅 19초. 게스트와 컨테이너 안에
  `/dev/dma_heap/system` (컨테이너에서 `cr--r--r-- system system` — redroid rc 가 바꾼 권한). x86_64 이미지(`a3e654ca…`)에는
  `ro.boot.use_redroid_c2` 가 없어 `ccodec=0` 그대로이고, `iris-box screen`(scrcpy 5.0.1)은 전처럼 `OMX.google.h264.encoder` 로 8초 3.8 MB.
  `ccodec=4` 로 바꾸고 미디어 서비스를 다시 띄우면 예전에는 실패하던(“work failed 14”) `c2.android.avc.encoder` 로 screenrecord 가 됩니다.
- **aarch64 · vm · TCG** (GCP C4A, 중첩 가상화 없음 → `IRIS_BOX_VM_ACCEL=tcg`, `IRIS_BOX_VM_CPU=max`, 이 브랜치 CLI, 새 홈):
  64비트 전용 이미지(`0a611199…`)를 받아 만들고 388초에 "안드로이드 부팅: 완료". `ro.boot.use_redroid_c2=1`, `debug.stagefright.ccodec=4`,
  logcat `DMABUFHEAPS: Using DMA-BUF heap named: system`. screenrecord 26 KB(TCG 라 5초에 2프레임). `iris-box screen` 을 배포판 scrcpy 1.25
  (Linux arm64 공식 파일이 없음)로 열어 `Using encoder: 'c2.android.avc.encoder'`, 25초 녹화 240 KB.
- 확인하지 못한 것: Apple Silicon Mac(HVF)에서 실제 창으로 화면 보기, scrcpy 5.0.1 을 ARM64 게스트에 붙이는 것, CI 의 QEMU 묶음으로 새 게스트 부팅(이 PR 의 `QEMU` 워크플로).

## 내 환경에서 확인해 주기

직접 돌려 보셨다면 결과를 [실기 확인 결과 이슈](https://github.com/delivery-junior/Iris-Box/issues/new?template=field-report.yml)로
알려 주세요. 통과한 항목 번호, 운영체제와 버전, CPU(x86_64/ARM64), 커널 버전(`uname -r`), `iris-box doctor` 출력,
막힌 곳의 로그가 있으면 됩니다. 토큰이나 대화 내용은 붙이지 마세요.
