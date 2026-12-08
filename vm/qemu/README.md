# vm/qemu — 앱이 내려받는 QEMU 만들기

vm 드라이버(Windows·macOS·binder 없는 Linux)는 QEMU 가 있어야 한다. **사용자는 QEMU 를 직접 설치하지 않는다**(소유자 결정):
Homebrew·설치 프로그램·PATH 를 손으로 다루게 하면 처음 쓰는 사람이 틀리기 쉽기 때문이다. 그래서 이 저장소의 CI 가
운영체제·CPU 구조마다 QEMU 묶음을 만들어 이 저장소의 GitHub 릴리스에 올리고, 앱(`@iris-box/core` 의 vm 드라이버)이 처음 켤 때
고정한 SHA-256 으로 확인하며 받는다 ([`packages/core/src/artifacts/vm.ts`](../../packages/core/src/artifacts/vm.ts)).

| 파일                                                                   | 하는 일                                                                                                                                |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| [`qemu.env`](qemu.env)                                                 | QEMU 판·공식 소스 묶음의 주소와 SHA-256(고정할 때 손으로 `gpg --verify` 함 — CI 는 이 해시로만 확인), 우리 개정 번호, 게스트 이미지 판 |
| [`build.sh`](build.sh)                                                 | 이 컴퓨터용 묶음 하나: 공식 소스(해시 확인) → 최소 구성으로 빌드 → 라이브러리 함께 넣기 → (macOS) 임시 서명 → `pack.py`                |
| [`linux-container.sh`](linux-container.sh)                             | Linux 는 Ubuntu 22.04 컨테이너 안에서 `build.sh` (glibc 2.35 이상에서 돌게) + 라이브러리 소스                                          |
| [`third-party-sources.sh`](third-party-sources.sh)                     | 함께 넣은 라이브러리의 소스를 그 패키지 관리자(apt·Homebrew·MSYS2)에서 받아 tar 하나로                                                 |
| [`smoke.sh`](smoke.sh)                                                 | 묶음을 새 폴더에 풀어: 판, `-accel help`, 묶음 밖 라이브러리를 부르지 않는지, (macOS) 하이퍼바이저 권한, 게스트 부팅                   |
| [`guest-pack.sh`](guest-pack.sh)                                       | `vm/guest/build.sh` 의 출력을 앱이 받는 게스트 이미지 묶음으로                                                                         |
| [`pack.py`](pack.py)                                                   | 재현 가능한 tar.gz (이름순, 주인 0, 시각 고정, 링크 없음 — 앱의 압축 풀기가 받는 모양)                                                 |
| [`hvf.entitlements`](hvf.entitlements)                                 | macOS 의 `com.apple.security.hypervisor` 권한                                                                                          |
| [`../../.github/workflows/qemu.yml`](../../.github/workflows/qemu.yml) | 위를 세 운영체제에서 돌리는 CI. 태그 `qemu-v<판>-irisbox.<개정>` 이면 초안 릴리스까지                                                  |

## 묶음의 모양

`qemu-<판>-irisbox.<개정>-<linux|darwin|win32>-<x64|arm64>.tar.gz`, 맨 위 폴더 이름도 같다.

```
bin/qemu-system-<x86_64|aarch64>   bin/qemu-img      (Windows 는 .exe 와 DLL 도 bin/ 에)
lib/*.so.* 또는 lib/*.dylib         함께 넣은 라이브러리 (glib, libslirp, libfdt, pcre, zlib …)
share/qemu/                        게스트를 커널 직접 부팅으로 켤 때 읽는 펌웨어만 (efi-virtio.rom, x86_64 는 SeaBIOS 등). Windows 묶음은 bin/share/ — QEMU 가 Windows 에서 찾는 자리
COPYING  COPYING.LIB  LICENSE  NOTICE  THIRD-PARTY.txt
```

- 빌드 구성: `--without-default-features` 뒤에 `tools`(qemu-img) · `slirp`(사용자 모드 네트워크) · 가속(KVM / HVF / WHPX)만 켠다.
  화면(SDL·GTK·cocoa)·문서·다른 구조의 에뮬레이터는 없다. QEMU 소스는 고치지 않는다(패치 없음).
- Linux: 라이브러리를 `lib/` 에 두고 `DT_RPATH=$ORIGIN/../lib` 로 찾게 한다. glibc 는 넣지 않는다 → glibc 2.35 이상(Ubuntu 22.04+, Debian 12+).
  그보다 오래된 배포판은 이 묶음을 쓸 수 없다 — 앱은 그때 배포판의 QEMU(8.2 이상)를 쓴다.
- macOS: Homebrew 의 dylib 을 `lib/` 로 복사해 `@executable_path/../lib` 로 고치고, 모든 파일을 **임시 서명(ad-hoc, `codesign -s -`)** 한다.
  `qemu-system-*` 에는 `com.apple.security.hypervisor` 권한을 넣는다 — 이 권한이 없으면 `-accel hvf` 가 실패한다. 정식 서명·공증은 하지 않는다
  (소유자 결정: 서명 없이 먼저 낸다). 하드닝 런타임은 켜지 않는다(켜면 임시 서명한 dylib 을 읽지 못한다).
  최소 macOS 판은 빌드한 러너의 판을 따른다(Homebrew 병의 최소 판) — **미확인: 실제 값을 릴리스 노트에 적을 것.**
  앱은 받은 뒤 `codesign -d --entitlements` 로 권한을 다시 확인하고, 없으면 그 자리에서 임시 서명으로 넣는다.
- Windows: MSYS2 UCRT64 로 빌드하고 DLL 을 `bin/` 에 함께 둔다. 설치 프로그램을 쓰지 않으므로 관리자 권한이 필요 없다.
  "Windows 하이퍼바이저 플랫폼" 기능은 QEMU 와 별개로 처음 한 번 켜야 한다(앱이 UAC 창으로 대신 켤 수 있다 — `driver/vm/accel.ts`).

### 다른 방법을 쓰지 않은 이유

- **Windows 공식 링크의 설치 프로그램**(qemu.weilnetz.de, NSIS): QEMU 프로젝트가 아니라 제3자가 만드는 빌드다. NSIS 묶음은 7-Zip 으로
  설치 없이 풀 수는 있지만, 남이 만든 바이너리를 우리가 다시 배포하면 그 빌드의 소스·빌드 방법까지 우리가 책임져야 하고, 판을 고정해
  다시 받을 수 있다는 보장도 없다. 우리 CI 에서 공식 소스로 빌드하면 세 운영체제가 같은 방법·같은 판이 된다.
- **macOS**: QEMU 공식 바이너리가 없다. Homebrew 를 쓰게 하면 사용자가 설치해야 한다(원칙에 어긋남).
- **Linux 배포판 패키지**: 판이 배포판마다 다르다(실제로 돌려 본 것은 8.2). 판을 고정하려고 우리 묶음을 먼저 쓰고, 묶음이 없는 판에서만
  배포판 QEMU 를 쓴다.

## GPL 소스 제공

QEMU 는 GPL-2.0 이다(일부 LGPL·BSD 등). 우리가 바이너리를 배포하므로 **같은 릴리스에** 아래를 함께 올린다
(GPL-2.0 3조: 같은 곳에서 소스를 받을 수 있게 하면 소스를 함께 배포한 것으로 본다).

| 릴리스 파일                                                            | 내용                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `qemu-<판>-source.tar.xz` (+ `.sig`)                                   | 빌드에 쓴 **바로 그** 공식 소스 묶음. `qemu.env` 의 SHA-256 과 같다. 펌웨어(`share/qemu/`, Windows 는 `bin/share/`)의 소스도 이 안의 `roms/` 에 있다                                                                                                                   |
| `iris-box-qemu-build-scripts.tar.gz`                                   | 이 폴더, `vm/guest/`, 워크플로 — 빌드를 다시 하는 데 필요한 스크립트 전부                                                                                                                                                                                              |
| `third-party-sources-<os>-<arch>.tar`                                  | 함께 넣은 라이브러리(glib 은 LGPL-2.1+)의 그 판 소스와 목록(`-bom.txt`)                                                                                                                                                                                                |
| `iris-box-guest-<판>-sources.tar`                                      | 게스트 이미지에 든 Alpine 패키지(busybox 등)와 커널(linux-irisbox)의 소스: 패키지를 빌드한 aports 커밋의 APKBUILD·패치와 `source=` 파일. 커널은 더한 설정 조각·빌드 스크립트·최종 `.config` 도(`main/linux-irisbox-<판>/iris-box/`). 목록은 안의 `guest-srclist-*.txt` |
| 묶음 안의 `COPYING` `COPYING.LIB` `LICENSE` `NOTICE` `THIRD-PARTY.txt` | 라이선스 전문, 출처, 함께 넣은 것의 목록                                                                                                                                                                                                                               |

앱의 "받을 것" 화면과 라이선스 표시는 목록의 `license`·`sourceUrl`(이 릴리스 주소)·`notice` 를 그대로 보여 준다.

## 새 판을 내는 순서 (소유자)

1. `qemu.env` 의 판·주소·SHA-256 을 바꾼다. SHA-256 은 받은 묶음을 `gpg --verify` (QEMU 릴리스 키
   `CEACC9E15534EBABB82D3FA03353C9CEF108B584`) 한 뒤 계산한다. 같은 판을 다시 내면 `IRISBOX_REVISION` 만 올린다.
   게스트 이미지만 바꿀 때도 같은 릴리스에 올라가므로 `GUEST_VERSION` 과 함께 `IRISBOX_REVISION` 을 올린다.
   `packages/core/src/artifacts/vm.ts` 는 이 PR 에서 바꾸지 않는다 — 앱의 목록은 **공개된** 릴리스만 가리키고, 5번까지는
   지금 공개된 판을 그대로 받는다. 테스트는 `qemu.env` 의 개정·게스트 판이 목록보다 많아야 하나 앞서 있는 것까지 허용한다.
   (QEMU 판 자체를 올릴 때는 `QEMU_VERSION` 이 달라 이 허용에 들지 않는다 — 그때는 목록을 "미정"으로 두는 옛 방법을 쓴다.)
2. PR 의 `QEMU` 워크플로가 다섯 묶음을 만들고 게스트를 부팅해 본다. 작업 요약에 어느 가속으로 부팅했는지 남는다.
3. 병합 뒤 `qemu-v<판>-irisbox.<개정>` 태그를 main 에 민다 → **초안** 릴리스(묶음, 소스, `SHA256SUMS`, 출처 증명).
4. 초안을 확인하고 공개한다.
5. 공개한 릴리스의 `SHA256SUMS` 값과 파일 크기(QEMU 다섯 묶음, 게스트 두 묶음)를 `artifacts/vm.ts` 의 `sha256`·`bytes` 자리에,
   판(`QEMU_REVISION`·`GUEST_VERSION`)을 `qemu.env` 와 같게 넣는 PR 을 낸다. 그 PR 이 병합되어야 앱이 새 판을 받는다.
   지금 값은 `qemu-v11.1.4-irisbox.1` 의 것이다.

확인 방법: `sha256sum -c SHA256SUMS`, `gh attestation verify <파일> -R delivery-junior/Iris-Box`.

## 게스트 이미지

`guest` 작업이 `vm/guest/build.sh` 로 x86_64·aarch64 이미지를 만들고 `guest-pack.sh` 로 묶어, QEMU 부팅 확인에 쓴다.
태그에서는 **QEMU 와 같은 릴리스**에 `iris-box-guest-<판>-<구조>.tar.gz` 로 올린다(소유자 결정, 2026-12-07).

### 커널 (linux-irisbox)

게스트 커널은 Alpine 의 `linux-lts` 바이너리가 아니라, 같은 APKBUILD·소스·패치로 설정만 바꿔 직접 빌드한다([`vm/guest/kernel/`](../guest/kernel)).
바꾸는 것은 둘이다: 쓰지 않는 하드웨어 드라이버를 끄고(`trim.config`), dma-buf heap 을 더한다(`irisbox.config`).
Alpine `linux-lts` 설정에는 `CONFIG_DMABUF_HEAPS` 가 없어 게스트에 `/dev/dma_heap/system` 이 생기지 않는다. redroid 는 이것(또는
`/dev/ion`)이 있을 때만 Codec2 를 켜는데(`/vendor/bin/redroid.c2.sh` → `debug.stagefright.ccodec=4`), 64비트 전용 ARM64 이미지에는
32비트 OMX 인코더도 없어서 영상 인코더가 하나도 없게 되고 화면 보기(scrcpy)가 바로 끝난다(Apple Silicon).

- [`kernel.env`](../guest/kernel/kernel.env): 바탕 aports 커밋(3.23-stable 의 `main/linux-lts: upgrade to 6.18.67`), 그 APKBUILD 의 판, 그 커밋 시각.
- [`trim.config`](../guest/kernel/trim.config): 끄는 설정 — 게스트가 쓰지 않는 하드웨어 드라이버 묶음의 메뉴 스위치(소리·영상·GPU, 실제 네트워크 카드·무선·블루투스,
  SCSI·SATA HBA·NVMe·RAID, USB·Thunderbolt, 센서·hwmon·staging, 노트북 제조사 장치, Hyper-V·Xen·VMware 게스트 드라이버, 게스트 안의 KVM,
  쓰지 않는 파일시스템, aarch64 의 SoC 보드 지원). 게스트는 QEMU(q35·virt)에서 virtio 장치와 직렬 콘솔만 받는다. 커널 기능(이름공간·cgroup·bpf·
  binder·netfilter·브리지·veth·tun·overlayfs·fuse·ext4 등)과 `net/`·`crypto/` 는 건드리지 않는다. 항목마다 왜 끄는지 주석이 있다.
- [`irisbox.config`](../guest/kernel/irisbox.config): 더하는 설정 — `CONFIG_DMABUF_HEAPS=y`, `CONFIG_DMABUF_HEAPS_SYSTEM=y`, `CONFIG_FUSE_FS=y`(linux-lts 는 모듈.
  안드로이드 vold 가 외부 저장소 `/storage/emulated` 를 `/dev/fuse` 로 붙이는데, 게스트가 모듈을 올리지 않아 장치가 없었다). binder·binderfs 는 linux-lts 그대로.
- [`build-apk.sh`](../guest/kernel/build-apk.sh): 게스트와 같은 alpine 컨테이너에서 그 커밋의 `main/linux-lts` 를 git 으로 받아 원래 `source=` 를
  sha512sums 로 확인한다. `lts.<구조>.config` 를 그 소스로 `olddefconfig` 해 펼친 뒤 `trim.config`·`irisbox.config` 를 붙여 `irisbox.<구조>.config` 를 만들고
  (Alpine 설정은 savedefconfig 라 select 로만 켜진 INET·UNIX 등이 줄에 없다 — 펼치지 않고 끄면 함께 꺼진다), APKBUILD 가 열어 둔 `FLAVOR=irisbox` 로 빌드한다
  (패키지 `linux-irisbox`, `/boot/vmlinuz-irisbox`, 커널 판 `6.18.67-0-irisbox`). 빌드 전과 빌드된 `.config` 에서 확인한다: `MUST_Y`(dma-buf heap·binder) 는 `=y`,
  `MUST_YM`(게스트 2 에서 안드로이드를 켠 채 올라와 있던 모듈과 podman·안드로이드가 쓰는 기능) 은 `=y`/`=m`, `trim.config` 에서 끈 것은 꺼져 있어야 한다.
  시각(`SOURCE_DATE_EPOCH` = aports 커밋 시각)·사용자·호스트 이름을 고정한다. 모듈 서명 키는 빌드마다 새로 만들어지므로(Alpine 과 같음) 바이트 단위로
  같은 결과가 나오지는 않는다. 빌드 도구(gcc 등)는 빌드할 때의 Alpine 3.23 저장소 판이다.
- `vm/guest/build.sh` 가 먼저 이것을 돌려 `KERNEL_DIR` 에 패키지를 두고(재료의 해시가 같으면 다시 빌드하지 않음), `provision.sh` 가 그 파일 하나만
  서명 확인 없이(`--allow-untrusted`) 넣는다 — 빌드에서 만든 일회용 키로 서명돼 있다. CI 는 PR·main 에서 `KERNEL_DIR` 을 캐시하고, 태그(릴리스)에서는 새로 빌드한다.
- 커널 빌드 시간: `trim.config` 전(linux-lts 전체, 모듈 x86_64 3595·aarch64 3393개)에는 GitHub 4코어 러너에서 x86_64 약 3시간 20분, aarch64 약 1시간 50분
  (8코어 x86_64 시험 서버 1시간 23분)이었다. 뒤(모듈 1189·1054개)에는 8코어 x86_64 시험 서버 24분, 4코어 aarch64 시험 서버 24분.

커널·busybox 등이 GPL 이라 그 판의 소스를 같은 릴리스에 둔다(`guest-sources` 작업):

1. `provision.sh` 가 루트 파일시스템의 apk 설치 기록(`lib/apk/db/installed`)을 남긴다(묶음에는 넣지 않음).
2. `guest-srclist.py` 가 그 기록에서 파일이 있는 패키지마다 origin(APKBUILD 이름)·판·빌드한 aports 커밋을 뽑는다.
   파일이 없는 메타 패키지(alpine-base, linux-firmware-none 등)는 배포하는 바이너리가 없어 뺀다.
3. `guest-sources.sh` 가 게스트를 만든 것과 같은 alpine 컨테이너에서 (origin, 판)마다 그 커밋의 aports 폴더를 git 으로 받고(GitHub 미러 — gitlab.alpinelinux.org 는 자동 요청을 HTTP 418 로 막는다. 커밋 해시가 내용을 고정한다)(APKBUILD 판이
   설치된 판과 같은지 확인), 구조(x86_64·aarch64)마다 `abuild fetch verify` 로 `source=` 파일을 받아 sha512sums 로 확인한다
   (Alpine distfiles 미러를 먼저). 폴더는 `<repo>/<origin>-<판>/` 이다.
   커널 `linux-irisbox` 줄은 같은 커밋의 `main/linux-lts` 폴더(커널 소스 묶음·Alpine 패치 포함)를 받고, 그 안 `iris-box/` 에
   `vm/guest/kernel/` 의 파일, 그것으로 만든 `irisbox.<구조>.config`, 빌드된 최종 `.config`(`config-irisbox-<구조>`)를 더한다.
4. 두 구조의 목록을 합쳐 `iris-box-guest-<판>-sources.tar` 하나로 묶는다.

앱의 게스트 이미지 항목(`artifacts/vm.ts`)은 QEMU 와 같은 릴리스의 주소·SHA-256 을 쓴다 (게스트용 릴리스를 따로 두지 않는다).
