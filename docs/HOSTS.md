# 돌릴 수 있는 곳 (direct 드라이버)

> 이 문서는 안드로이드 컨테이너를 **호스트에서 직접** 돌리는 방식(direct 드라이버)의 조건을 조사한 것입니다.
> 아래 내용은 각 프로젝트의 문서·이슈·커널 설정을 읽어 정리한 것이고, 우리가 직접 띄워 확인한 것은
> "직접 확인"이라고 적은 곳뿐입니다 (Ubuntu 26.04 · x86_64 한 곳, [VERIFICATION.md](VERIFICATION.md)). 조건을 만족하지 않는 환경(기본 Windows·macOS 등)은 CLI·앱이 작은 Linux VM 을
> 직접 띄우는 vm 드라이버(시제품 — Linux + KVM 에서만 확인)로 다룹니다 ([DESIGN.md](DESIGN.md#방향-전환-실행-방식을-드라이버로-나눈다)).
> vm 드라이버의 가속(KVM · WHPX · HVF) 상태는 `iris-box accel` 이 알려 줍니다.

redroid 는 가상 머신이 아니라 **호스트의 Linux 커널을 그대로 쓰는 컨테이너**입니다. 그래서 커널에
안드로이드용 기능이 있어야 합니다 ([redroid 배포 문서](https://github.com/remote-android/redroid-doc/blob/master/deploy/README.md)).

필요한 것: binder(binderfs), memfd 또는 ashmem, IPv6, DMA-BUF heaps 또는 ION, **4KB 메모리 페이지**,
그리고 특권 컨테이너(`--privileged`). KVM·중첩 가상화는 필요 없습니다.

`iris-box doctor` 가 아래 내용 중 Docker, binder, 페이지 크기, Rust binder 드라이버, DMA-BUF heap, 포트 연결에 필요한 모듈을 점검합니다.

## Linux

| 배포판 | 방법 |
|---|---|
| Ubuntu 22.04 / 24.04 | `sudo apt install linux-modules-extra-$(uname -r)` → `sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"`. 부팅 때마다 올리려면 `/etc/modules-load.d/` 에 등록 |
| Ubuntu 26.04 (커널 7.0, x86_64) | **직접 확인** (2026-12-07): `binder_linux` 모듈을 올리면 binderfs 로 redroid 14 가 약 8.5초에 부팅. `/dev/dma_heap/system` 있음 |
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

## 안드로이드가 호스트에 남기는 것

**다음 판부터** 이미지가 안드로이드보다 먼저 `/proc/sys/kernel`·`/proc/sys/vm` 을 읽기 전용으로 막고, `/proc/sysrq-trigger` 를 가립니다
([DESIGN.md 의 8](DESIGN.md#8-특권-컨테이너에서-막는-것)). 그래서 아래 표의 변화는 생기지 않고, 남는 것은 이것뿐입니다.

| 설정 | 전 | 후 | 뜻 |
|---|---|---|---|
| `kernel.kptr_restrict` | `1` | `2` | 커널 주소 숨김이 더 엄격해짐. init 이 rc 를 읽기 전에 쓰고, 실패하면 init 이 멈추므로 막지 않음 |
| `vm.mmap_rnd_bits` | 배포판 값 | 최댓값 | 주소 무작위화가 강해짐. 같은 이유로 막지 않음 (위 Ubuntu 에서는 이미 최댓값이라 바뀌지 않았음) |
| `fs.binfmt_misc` | — | ARM 실행 파일 4종 등록 | x86_64 에서만. 아래 표와 같음 |
| `kernel.pid_max` | 배포판 값 | `65535` | 32비트 프로그램이 든 이미지(x86_64 기본)에서, **커널 6.14 보다 오래된 호스트만**. 6.14 부터는 PID 이름공간마다 따로라 호스트 값은 그대로 |

2026-12-08 GCP Ubuntu 24.04 · 커널 7.0(x86_64, direct)과 GCP C4A(Neoverse V2) Ubuntu 24.04 · 커널 7.0(ARM64, direct)에서,
컨테이너를 켜기 전과 부팅을 마친 뒤의 `sysctl -a`(kernel·vm) 차이가 `kernel.kptr_restrict` 하나였습니다. 이미 켜 둔 컨테이너는
`iris-box build` 와 `up` 으로 이미지를 다시 만들어야 적용됩니다. 이미 바뀐 호스트 값은 재부팅해야 돌아옵니다.

아래는 **rc.4 까지**의 이미지입니다.

**직접 확인** (2026-12-07, Ubuntu 26.04 · 커널 7.0). 안드로이드 컨테이너는 특권 컨테이너라서, 안드로이드의 init 이
부팅하면서 쓰는 커널 설정이 **호스트 전체에** 적용됩니다. 재부팅 직후와 컨테이너를 한 번 켠 뒤의 `sysctl -a` 를 비교한 결과입니다.

| 설정 | 전 | 후 | 뜻 |
|---|---|---|---|
| `kernel.modprobe` | `/sbin/modprobe` | (빈 값) | 커널 모듈 자동 적재가 꺼짐. 아직 올라오지 않은 모듈이 필요한 일은 재부팅 전까지 실패 |
| `kernel.perf_event_paranoid` | `4` | `-1` | 일반 사용자의 `perf` 제한이 풀림 |
| `kernel.unprivileged_bpf_disabled` | `2` | `0` | 일반 사용자의 BPF 사용 제한이 풀림 |
| `kernel.panic_on_oops` | `0` | `1` | 커널 oops 가 나면 호스트가 멈춤(패닉) |
| `kernel.sysrq` | `176` | `0` | SysRq 키 꺼짐 |
| `kernel.kptr_restrict` | `1` | `2` | 커널 주소 숨김이 더 엄격해짐 |
| `vm.overcommit_memory` | `0` | `1` | 메모리 초과 할당을 항상 허용 |
| `vm.mmap_min_addr` | `65536` | `32768` | |
| `vm.watermark_boost_factor`, `vm.watermark_scale_factor` | `15000`, `10` | `0`, `14` | |
| `kernel.hung_task_timeout_secs` 등 | `120` | `720` | |
| `fs.binfmt_misc` | — | ARM 실행 파일 4종 등록 | 호스트에서 ARM 실행 파일을 실행하면 컨테이너 안의 번역기 경로로 넘겨짐 (x86_64 에서만) |

컨테이너를 꺼도 되돌아가지 않고, 호스트를 재부팅하면 원래대로 돌아옵니다. 다음 판에서도 컨테이너는 특권 컨테이너이므로
**다른 일을 하는 서버에 같이 두면 안 됩니다.**

실제로 겪은 문제(rc.4 까지): 포트를 열지 않은 안드로이드 컨테이너를 먼저 한 번 켠 뒤에 `iris-box up` 을 하자
`Unable to enable DNAT rule … Extension DNAT revision 0 not supported, missing kernel module?` 로 실패했습니다.
Docker 가 포트 연결에 쓰는 `xt_nat` 모듈이 아직 올라오지 않았는데 자동 적재가 꺼져 있었기 때문입니다.
`sudo modprobe xt_nat` 뒤에 `docker compose up -d --force-recreate` 로 해결했습니다. 재부팅 뒤 처음 켜는 것이 `iris-box up` 이면
(Docker 가 포트 규칙을 먼저 만들므로) 생기지 않습니다. `iris-box doctor` 가 이 상태를 주의로 알려 줍니다.

## 보안상 권장

- 다른 서비스와 섞지 말고 전용 서버나 VM 에서 돌립니다 (특권 컨테이너 + 오래된 안드로이드 + 위의 호스트 커널 설정 변경).
  다음 판의 막기는 안드로이드 init 의 사고(커널 멈추기, 설정 바꾸기)를 막는 것이고, 컨테이너 안의 root 를 가두지는 못합니다.
- 포트는 기본값(`127.0.0.1`)을 유지하고, 봇이 다른 서버에 있으면 Iris-EX 의 TLS 와 지문 고정을 씁니다.
- adb 포트는 열지 않습니다. 화면 보기(`iris-box screen`) 동안만 adbd 를 켜고 호스트에는 `127.0.0.1` 로만 넘기며, 이 설치의 키로만 붙습니다. direct 에서는 그동안 같은 Docker 네트워크의 컨테이너도 컨테이너 주소로 닿지만 키 없이는 `unauthorized` 입니다 ([SECURITY.md](SECURITY.md#adb)).
