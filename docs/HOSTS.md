# 돌릴 수 있는 곳 (direct 드라이버)

> **설계 단계 — 아직 동작 확인 전입니다.** 이 문서는 안드로이드 컨테이너를 **호스트에서 직접** 돌리는 방식
> (direct 드라이버)의 조건을 조사한 것입니다. 아래 내용은 각 프로젝트의 문서·이슈·커널 설정을 읽어 정리한 것이고,
> 우리가 직접 띄워 확인한 것은 아닙니다. 조건을 만족하지 않는 환경(기본 Windows·macOS 등)은 CLI 가 작은 Linux VM 을
> 직접 띄우는 vm 드라이버로 다룰 계획입니다 ([DESIGN.md](DESIGN.md#방향-전환-실행-방식을-드라이버로-나눈다)).

redroid 는 가상 머신이 아니라 **호스트의 Linux 커널을 그대로 쓰는 컨테이너**입니다. 그래서 커널에
안드로이드용 기능이 있어야 합니다 ([redroid 배포 문서](https://github.com/remote-android/redroid-doc/blob/master/deploy/README.md)).

필요한 것: binder(binderfs), memfd 또는 ashmem, IPv6, DMA-BUF heaps 또는 ION, **4KB 메모리 페이지**,
그리고 특권 컨테이너(`--privileged`). KVM·중첩 가상화는 필요 없습니다.

`iris-box doctor` 가 아래 내용 중 Docker, binder, 페이지 크기, Rust binder 드라이버, DMA-BUF heap 을 점검합니다.

## Linux

| 배포판 | 방법 |
|---|---|
| Ubuntu 22.04 / 24.04 | `sudo apt install linux-modules-extra-$(uname -r)` → `sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"`. 부팅 때마다 올리려면 `/etc/modules-load.d/` 에 등록 |
| Debian 11 / 12 | binderfs 가 꺼져 있어 `/dev/binderN` 을 수동으로 넘겨야 합니다. 지금 iris-box 는 지원하지 않습니다 |
| Fedora | 모듈 없이 동작하지만 호스트 SELinux 를 꺼야 합니다 |
| Arch | `linux-zen` 커널. 6.18 부터 기본 커널이 Rust binder 드라이버로 바뀌어 문제가 보고되어 있습니다 |

클라우드: AWS 의 Ubuntu ARM 에서 redroid 12~15 가 동작한다는 보고가 있습니다. 16K 페이지 커널
(Raspberry Pi 5 기본 커널 등)에서는 안 됩니다.

ARM64 를 권합니다. 카카오톡 APK 에는 ARM 용 네이티브 라이브러리만 있어서, x86_64 에서는 redroid 에 들어 있는
번역기(`libndk_translation`)를 거쳐 실행됩니다.

## Windows

**WSL2 의 공식 커널에는 binder 가 없습니다** (Microsoft 의 `config-wsl`: 5.15 `# CONFIG_ANDROID is not set`,
6.6·6.18 `# CONFIG_ANDROID_BINDER_IPC is not set`). Docker Desktop 의 기본 설정으로도 되지 않습니다.

되게 하려면 binder 를 켠 WSL2 커널을 직접 빌드해 `%UserProfile%\.wslconfig` 의 `kernel=` 에 지정합니다
([redroid 의 WSL 안내](https://github.com/remote-android/redroid-doc/blob/master/deploy/wsl.md)).
켜야 하는 옵션: `CONFIG_ANDROID_BINDER_IPC=y`, `CONFIG_ANDROID_BINDERFS=y`, x86_64 는 `CONFIG_DMABUF_HEAPS=y` 도.
그 다음 WSL 안의 Docker(또는 그 WSL 을 백엔드로 쓰는 Docker Desktop)에서 실행합니다.

direct 드라이버로는 "명령 하나"가 되지 않는 환경입니다. 그래서 Windows 는 vm 드라이버의 대상입니다.

## macOS

Docker Desktop 과 OrbStack 의 VM 커널로는 redroid 가 뜨지 않습니다
([redroid-doc#526](https://github.com/remote-android/redroid-doc/issues/526),
[orbstack#1309](https://github.com/orbstack/orbstack/issues/1309)).

Apple Silicon 에서는 [Lima](https://lima-vm.io) 로 Ubuntu 24.04 (aarch64) VM 을 만들고, 그 안에서 Linux 와
같은 방법으로 씁니다 (VM 안에 `linux-modules-extra` 설치 + `modprobe binder_linux`). 이 구성으로 실계정까지
검증했다는 [선행 사례](https://github.com/rokrokss/kakaotalk-bridge/blob/main/deploy/lima.yaml)가 있습니다.
Intel Mac 은 확인된 자료가 없습니다.

이것도 사용자가 VM 을 따로 꾸며야 하는 방법이라, macOS 역시 vm 드라이버의 대상입니다.

## 보안상 권장

- 다른 서비스와 섞지 말고 전용 서버나 VM 에서 돌립니다 (특권 컨테이너 + 오래된 안드로이드).
- 포트는 기본값(`127.0.0.1`)을 유지하고, 봇이 다른 서버에 있으면 Iris-EX 의 TLS 와 지문 고정을 씁니다.
- adb 포트는 열지 않습니다.
