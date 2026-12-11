# 설계

> **시제품 단계.** 이 문서는 계획과 조사 결과입니다. direct 드라이버는 Linux x86_64 한 곳에서 실제로 돌려 봤고
> ([VERIFICATION.md](VERIFICATION.md)), 그 결과를 [맨 아래 표](#아직-확인하지-못한-것)에 반영했습니다. 그 밖에 "확인했다"고
> 적은 것은 문서·소스·이미지 내용을 읽어 확인했다는 뜻이고, 출처를 함께 적었습니다.

2026-12-07 조사 결과를 바탕으로 한 v0 설계에, 같은 날 정한 방향 전환(실행 방식을 드라이버 두 개로 나눔)을 반영했습니다.

## 목표와 범위

- **명령 하나**로 "카카오톡 봇이 메시지를 받는 상태"까지 간다. **Windows, macOS, Linux** 에서 같은 명령으로.
- **가능한 한 가볍게.** 필요한 것만 띄우고, Android SDK 같은 무거운 개발 도구를 요구하지 않는다.
- 안드로이드 인스턴스는 **실제 태블릿처럼** 보인다 (upstream Iris 의 `iris_control` 처럼 SM-T970 · Samsung, 아래 4).
- 화면을 보고 조작하는 일(로그인)은 **scrcpy** 로 한다.
- AI 도구가 상태를 볼 수 있게 **MCP 서버**(`iris-box mcp`)를 제공한다. 기본은 읽기 전용.
- 데몬(Iris-EX)과 봇(node-iris)은 각자의 저장소에 있고, 여기는 **묶는 일**만 한다.

## 방향 전환: 실행 방식을 드라이버로 나눈다

처음 설계는 "binder 가 있는 Linux 호스트의 Docker 에서 redroid 를 직접 실행"하는 한 가지 방식이었다.
redroid 는 가상 머신이 아니라 호스트 커널을 그대로 쓰는 컨테이너라서 가볍지만, 그만큼 호스트 커널에 binder 가 있어야 한다.
그런데 기본 WSL2 커널, Docker Desktop 의 VM, macOS 에는 binder 가 없다 (근거: [HOSTS.md](HOSTS.md)).
이 방식만으로는 Windows·macOS 사용자가 커널을 직접 빌드하거나 VM 을 따로 꾸며야 해서 "명령 하나"가 되지 않는다.

그래서 **같은 안드로이드 컨테이너를 어디서 돌리느냐**만 다른 두 가지 드라이버를 둔다.

| 드라이버 | 언제 | 하는 일 | 상태 |
|---|---|---|---|
| `direct` | 호스트가 Linux 이고 커널에 binder 가 있을 때 | 안드로이드 컨테이너를 호스트의 Docker 로 직접 실행 | CLI 시제품 있음 ([`packages/core/src/driver/direct.ts`](../packages/core/src/driver/direct.ts)). Linux x86_64 에서 카카오톡 없이 확인 ([VERIFICATION.md](VERIFICATION.md)) |
| `vm` | 그 밖의 모든 경우 (Windows, macOS, binder 없는 Linux) | CLI 가 binder 를 넣은 작은 Linux VM 을 QEMU 로 띄우고(가속: Linux KVM, Windows WHPX, macOS HVF) 그 안에서 같은 컨테이너를 실행 | 시제품 있음 ([`packages/core/src/driver/vm/`](../packages/core/src/driver/vm), 게스트 이미지 [`vm/guest/`](../vm/guest)). Linux x86_64 + KVM 에서 확인 ([VERIFICATION.md](VERIFICATION.md)), macOS·Windows 미검증 |

`iris-box doctor` 는 두 드라이버를 모두 점검하고 권장을 한 줄로 알려 준다 (binder 가 있으면 direct, 아니면 vm, 둘 다 안 되면 종료 코드 1).
아직 자동으로 고르지는 않는다 — vm 은 `iris-box init --driver vm`, `--driver vm`, `IRIS_BOX_DRIVER=vm` 으로 직접 골라야 켜진다.

시제품에서 정한 것 (시제품 단계의 결정이라 바뀔 수 있다):

- **게스트**: Alpine 3.23 + 커널 `linux-irisbox` + podman/crun. 약 89 MB(x86_64). 커널은 배포판의 `linux-lts`(binder·binderfs 가 켜져 있음.
  `linux-virt` 에는 없음)를 같은 APKBUILD 로, dma-buf heap(`/dev/dma_heap/system`) 설정을 더해 직접 빌드한다 — 게스트 2부터,
  redroid 의 화면 인코더(Codec2)에 필요하다. 다음 게스트부터는 QEMU 가 주지 않는 하드웨어의 드라이버를 끄고(`trim.config`, 빌드 약 1/3)
  FUSE 를 커널에 넣는다(안드로이드 외부 저장소) ([`vm/qemu/README.md`](../vm/qemu/README.md#커널-linux-irisbox)).
  커널을 직접 부팅(`-kernel`)해서 부트로더·UEFI 가 필요 없고, 로그인 경로(SSH·getty)는 없으며 조작은 QEMU 게스트 에이전트로만 한다.
- **QEMU**: **사용자가 설치하지 않는다** (소유자 결정 — Homebrew·설치 프로그램·PATH 를 손으로 다루게 하면 처음 쓰는 사람이 틀린다).
  이 저장소의 CI 가 공식 소스로 운영체제·구조마다 빌드해([`vm/qemu/`](../vm/qemu/README.md)) 이 저장소의 릴리스에 GPL 소스와 함께 올리고,
  앱·CLI 의 vm 드라이버가 처음 켤 때 앱에 든 주소·SHA-256 으로 받아 `~/.iris-box/artifacts/qemu` 에 둔다. macOS 묶음은 하이퍼바이저 권한을
  넣어 임시 서명한 것이고, 받은 뒤에도 권한을 확인한다. Linux 도 판을 고정하려고 이것을 먼저 쓰고, 이 판의 앱에 받을 것이 없을 때만 이미
  설치된 QEMU(8.2 이상)를 쓴다. Windows 의 "Windows 하이퍼바이저 플랫폼" 기능은 QEMU 와 별개로 처음 한 번 켜야 하며(관리자 권한 + 다시 시작,
  피할 수 없음), 앱이 사용자의 동의를 받아 UAC 창으로 대신 켠다. 지금 목록은 공개된 릴리스 `qemu-v11.1.4-irisbox.3` 의 SHA-256·크기를
  쓰고, 게스트 이미지도 같은 릴리스에서 받는다.
- **넘기는 파일**: 설정·토큰·`image/`·Iris-EX APK 를 tar 하나로 묶어 읽기 전용 디스크로 붙인다. 안드로이드 이미지는 게스트가 받고, Iris-EX 를 얹은 이미지는 VM 안에서만 만든다.
- **데이터와 포트**: `~/.iris-box/vm/data.qcow2` 하나에 안드로이드 `/data` 와 받은 이미지가 들어간다. 호스트로 늘 넘기는 포트는 `127.0.0.1` 의 Iris-EX 포트 하나.
  adb 는 화면을 보는 동안만 adbd 를 켜고 QMP 로 `127.0.0.1` 포트 전달(`hostfwd_add`)을 더했다가 뺀다 (아래 2).
  `backup` 은 VM 을 게스트 안에서 정상 종료한 뒤 `qemu-img convert` 로 디스크를 복사해 메타데이터(CPU 구조, 안드로이드 바탕 이미지, 기기 속성,
  SHA-256)와 함께 tar 하나로 묶고, `restore` 는 메타데이터가 지금 환경과 다르면 거절한다
  ([`backup.ts`](../packages/core/src/driver/vm/backup.ts)). 되돌릴 디스크가 다른 파일(backing file·data-file)을 가리키면 쓰지 않는다.
  Windows 는 제어 채널을 인증 없는 TCP 로 열어야 해서 사용자가 직접 허용해야 한다 — 앱은 "제어 채널" 칸의 체크 하나
  (`runtime.setControlChannel`), CLI 는 `iris-box init --tcp-control`. 둘 다 설정 파일의 `IRIS_BOX_VM_TCP_CONTROL=1` 로 남는다 ([SECURITY.md](SECURITY.md)).

### vm 드라이버에서 정하지 못한 것

아래는 시제품 뒤에도 열려 있는 질문이다 (게스트 구성·데이터 위치는 위에서 정했다).

- **게스트 커널·배포판**: binder(binderfs)를 켠 가장 작은 구성이 무엇인지. 기존 배포판의 커널 패키지를 쓸지 직접 빌드할지.
  커널은 GPL 이라 바이너리를 배포하면 소스 제공 의무가 따른다.
- **게스트 이미지를 어떻게 나눠 주나** (소유자 결정, 2026-12-07): QEMU 와 **같은 릴리스**에 게스트 이미지와 그 Alpine 패키지 소스
  (`iris-box-guest-<판>-sources.tar`)를 함께 올린다(`.github/workflows/qemu.yml`). 첫 릴리스 `qemu-v11.1.4-irisbox.1` 을 공개해 목록에 해시를 넣었고,
  vm 드라이버는 이것을 처음 켤 때 스스로 받는다. 직접 만든 게스트(`vm/guest/build.sh`)는 `IRIS_BOX_VM_GUEST` 로 지정할 수 있다.
- **가속이 없을 때**: WHPX·HVF·KVM 을 쓸 수 없는 컴퓨터(가상화가 꺼진 PC, 중첩 가상화가 없는 클라우드)에서는
  사실상 쓸 수 없을 만큼 느릴 것으로 예상한다. 그때 무엇을 안내할지.
- **CPU 구조**: 카카오톡 APK 에는 ARM 용 네이티브 라이브러리만 있다. x86_64 호스트에서는 x86_64 게스트 + redroid 의
  번역기(`libndk_translation`)를 거치게 되고, Apple Silicon 에서는 arm64 게스트를 그대로 쓴다. 번역기를 거친 구성의 안정성은 미확인.
- **데이터와 포트**: 위 "시제품에서 정한 것" 에서 정했다 (2026-12-07 Linux + KVM 에서 백업·복원과 화면 보기 adb 를 확인 — [VERIFICATION.md](VERIFICATION.md#새-cli-로-처음-돌려-본-명령-2026-12-07-core-남은-것)).
  백업 암호화는 아직 없다.
- **가벼움의 기준**: 내려받는 크기, 디스크, 메모리의 목표치. 아직 숫자를 정하지 않았다.

### 검토했지만 1순위에서 뺀 것: 공식 Android Emulator

Android Studio 에 들어 있는 공식 에뮬레이터는 세 운영체제에서 모두 돌지만, 조사 결론은 다음과 같았다.

- 시스템 이미지를 고치지 않고는 기기 모델(`ro.product.model`)을 바꿀 수 없다 — 태블릿으로 보이게 하려는 목표와 맞지 않는다.
- 에뮬레이터와 시스템 이미지의 재배포에 라이선스 제약이 있어, "명령 하나로 받아서 실행"하는 도구에 넣기 어렵다.

이 두 가지는 조사 단계의 결론이고 1차 출처 링크를 아직 이 문서에 옮기지 못했다. 다시 검토하게 되면 출처부터 확인한다.

## 결정

아래 1~5 는 direct 드라이버 시제품에 반영된 결정이고, vm 드라이버에서도 VM 안에서 같은 컨테이너를 쓰므로 그대로 적용한다.

### 1. Iris-EX 는 안드로이드 init 서비스로 띄운다

`docker exec … app_process` 로 직접 띄우는 방식은 쓰지 않는다. Android 13+ 는 `BOOTCLASSPATH` 를 부팅 중에
만들어 init 에 넣는데, `docker exec` 로 만든 프로세스는 init 의 자식이 아니라 이 환경을 물려받지 못한다
(redroid 14 이미지의 `init.environ.rc` 에 `BOOTCLASSPATH` 가 비어 있음을 확인. 실제로 띄워 보니 `docker exec` 의
환경에는 `PATH`·`HOME`·`HOSTNAME` 뿐이었고, `ANDROID_ROOT` 도 없어 `sqlite3` 같은 도구도 ICU 초기화에서 죽었다).

대신 `iris-ex.rc` 에 서비스를 정의한다. AOSP init 은 `/{system,vendor,…}/etc/init/` 의 rc 를
모두 읽고([init README](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md)),
redroid 는 SELinux 를 무력화해 두어서
([패치](https://github.com/remote-android/redroid-patches/blob/master/android-14.0.0_r2/external/selinux/0001-ignore-selinux.patch))
`seclabel` 없이 셸 스크립트 서비스를 띄울 수 있다 — redroid 자신의 `vncserver.rc` 가 같은 형태다.
얻는 것: 올바른 환경, 죽으면 자동 재시작, `setprop ctl.restart iris-ex` 로 제어.
이 파일은 `/system/etc/iris-ex/iris-ex.rc` 에 두고 init 이 **맨 먼저** 읽게 한다 — 아래 8.

### 2. 조작은 `docker exec` 로 한다

이미지에 `USER` 선언이 없어 `docker exec <컨테이너> sh` 가 root 셸이고 `pm`·`am`·`getprop`·`logcat` 이 있다.
카카오톡 설치는 APK 를 표준 입력으로 흘려 넣는다(`pm install-create -r` → `install-write -S <크기>` → `install-commit`, APK 하나도 같은 세션으로).
파일을 마운트하거나 복사하지 않는다. 묶음 파일(APKM·XAPK·APKS·zip)은 호스트의 임시 폴더에 풀어 이 기기에 맞는 분할만 고르고, 설치하기 전에
AndroidManifest.xml 로 패키지(`com.kakao.talk`)와 버전을 확인한다. 낮은 버전·서명이 다른 파일은 사용자가 확인한 뒤에만
Iris-EX 를 멈추고(`setprop ctl.stop iris-ex`) `pm uninstall` 후 다시 설치한다 — 컨테이너는 다시 시작하지 않는다 (`packages/core/src/driver/kakao`).

adb(5555)는 안드로이드의 root 셸로 가는 길이다(redroid 는 `ro.debuggable=1` 이라 `adb root` 가 된다). 그래서 **기본으로 꺼 두고,
화면을 보는 동안만, `127.0.0.1` 에만, 이 설치의 키로만** 연다(`RuntimeDriver.openAdb`). 왜 이렇게 정했는지와 무엇을 막는지는
[SECURITY.md](SECURITY.md#adb) 에 있다.

- **adbd 는 화면 보기 동안만 켠다**: 이미지의 [`iris-ex.rc`](../image/iris-ex.rc) 가 `iris.adb.session` 이 `0` 이면 adbd 가 켜지자마자 끈다
  (부팅 때 `sys.usb.config=adb` 가 켜도). `openAdb` 가 lease 의 표시(`s` + 무작위 12자)로 바꾸고 `ctl.start adbd`, lease 를 닫으면 `0` 으로 돌리고 `ctl.stop adbd`.
  `service.adb.listen_addrs=tcp:127.0.0.1:5555` 로 주소를 좁히는 방법은 쓰지 않았다 — redroid 14 에서 adbd 가 떴지만 아무 데서도 듣지 않았다(2026-12-07).
- **인증**: redroid 기본은 `ro.adb.secure=0`(인증 없음)이다. 부팅 인자로 `ro.adb.secure=1` 을 준다(direct 는 `compose.yaml`, vm 은 게스트의
  `android-up`). 키는 설치마다 하나(`~/.iris-box/adb/adbkey`, 600, RSA 2048 — [`adb-key.ts`](../packages/core/src/driver/adb-key.ts)),
  `openAdb` 때마다 `/data/misc/adb/adb_keys` 를 그 공개 키 한 줄로 덮어쓴다. 화면 보기는 그 키를 scrcpy 의 adb 에 `ADB_VENDOR_KEYS` 로 넘긴다.
- direct: 켜진 컨테이너에는 포트를 더할 수 없고, 늘 내보내 두면 화면을 보지 않을 때도 열려 있게 된다. 그래서 포트를 내보내지 않고,
  화면을 여는 프로세스가 `127.0.0.1` 의 빈 포트에 작은 중계를 열어 컨테이너 주소의 5555 로 잇는다
  ([`loopback.ts`](../packages/core/src/driver/loopback.ts)). 화면을 닫거나 그 프로세스가 끝나면 함께 닫힌다.
- vm: QMP 로 `hostfwd_add net0 tcp:127.0.0.1:<빈 포트>-:5555` 를 더하고 닫을 때 `hostfwd_remove` 한다. 게스트의 컨테이너는
  `--network host` 라 게스트의 5555 가 곧 adbd 다. VM 을 끄면 전달도 사라진다. adbd 켜기·끄기는 게스트 에이전트로 한다.
- 화면 보기(scrcpy)는 이 화면만 쓰는 adb 서버를 `127.0.0.1` 의 빈 포트에 띄우고(`ANDROID_ADB_SERVER_PORT`), 끝나면
  `adb disconnect` → `adb kill-server` 뒤 위의 포트를 닫고 adbd 를 끈다 — 끝난 뒤에는 adb 가 아무 포트도 듣지 않는다.
- adbd 는 하나라 화면 보기도 한 번에 하나다. `openAdb` 는 `iris.adb.session` 에 lease 마다 다른 표시를 적고, 닫을 때 그 표시가 그대로일 때만 끈다 —
  먼저 연 화면을 닫아도 나중 화면은 그대로지만, 나중 화면을 닫으면 먼저 연 화면도 끊긴다(vm 은 새 화면이 열 때 남은 포트 전달을 빼므로 바로 끊긴다).

### 3. 베이스는 redroid 14

- upstream Iris 의 `install_redroid` 와 실계정 검증 사례가 있는 선행 프로젝트가 쓰는 버전.
- 최신 카카오톡(26.10)의 일부 변형이 Android 12L(API 32) 이상을 요구하므로 11·12 는 피한다.
- 11~16 태그 모두 amd64+arm64 멀티아치. 다만 14 이미지는 2024-05 빌드 이후 갱신이 없다.
- 태그가 아니라 digest 로 고정한다 ([`image/Dockerfile`](../image/Dockerfile) — 2026-12-07 에 부팅을 확인한
  `sha256:a3e654ca…0092f1c`, amd64·arm64 를 함께 담은 목록의 digest).
- **ARM64 는 64비트 전용 이미지**(`14.0.0_64only-latest`, `sha256:0a611199…2be69aa`, 같은 날 빌드)를 쓴다 (`REDROID_IMAGE_ARM64`).
  기본 이미지의 arm64 판에는 32비트 ARM 프로그램이 들어 있는데, Apple Silicon 처럼 32비트(AArch32)를 실행하지 못하는 CPU 에서는
  부팅 초반(early-init)의 `boringssl_self_test32` 가 실행되지 못해 init 이 재부팅한다 — binderfs 를 준비하는 `on init` 에 닿기 전이라
  서비스들이 `/dev/binder` 를 열지 못해 끝나고 컨테이너는 129 로 끝난다. 두 드라이버 모두 CPU 구조를 보고 `--build-arg REDROID_IMAGE=…` 로 넘긴다
  ([`redroid.ts`](../packages/core/src/driver/redroid.ts), 기록: [VERIFICATION.md](VERIFICATION.md#apple-silicon-mac--안드로이드가-부팅을-마치지-못함-2026-12-07-rc3)).

### 4. 기기 속성: 실제 태블릿처럼, upstream 관행까지만

`ro.product.model=SM-T970`, `ro.product.brand=Samsung`, `ro.build.characteristics=tablet`, 1200×1920 240dpi
([`compose.yaml`](../compose.yaml)). 모델과 브랜드는 upstream Iris 의 `iris_control`(`install_redroid`)이 쓰는 값과 같고,
`ro.build.characteristics=tablet` 과 화면 크기는 여기서 더한 것이다. 실행 인자로 준 값이 `getprop`·`wm size`·`wm density`
에 그대로 반영되는 것은 확인했다. 다만 `ro.product.manufacturer`(`redroid`), `ro.product.device`(`redroid_x86_64`),
`ro.product.system.model`(`redroid14_x86_64`) 은 그대로다 — upstream 관행도 모델과 브랜드만 바꾼다.
태블릿으로 보여 보조 기기 로그인 선택지가 나오게 하려는 것이고, 그 이상의 위장은 넣지 않는다.
redroid 는 속성을 컨테이너 실행 인자로 받으므로 시스템 이미지를 고칠 필요가 없다 — 공식 에뮬레이터 대신 redroid 를
유지하는 이유 중 하나다.

### 5. 데이터는 named volume 하나, 백업은 통째로

`/data` 를 호스트 폴더에 bind mount 하지 않는다 (macOS/Windows 에서 uid·권한이 보존되지 않고, 호스트 경로가
준비되기 전에 컨테이너가 떠서 "빈 폰"이 되는 사례가 있음 —
[redroid-doc#899](https://github.com/remote-android/redroid-doc/issues/899)).
카카오톡의 DB 키는 `/data/misc/keystore/persistent.sqlite` 에 소프트웨어 keymaster blob 으로 있고 앱 데이터와
함께 있어야 하므로, 백업은 컨테이너를 끈 뒤 볼륨 전체를 tar 로 묶는다. 부분 백업은 지원하지 않는다.

- 끌 때는 안드로이드에게 먼저 정상 종료(`setprop sys.powerctl shutdown`)를 요청한다. 안드로이드 init 은 컨테이너 안에서
  `CAP_SYS_BOOT` 가 있으면(특권 컨테이너) SIGTERM 처리기를 달지 않으므로
  ([init.cpp](https://android.googlesource.com/platform/system/core/+/refs/heads/android14-release/init/init.cpp) 의
  `IsRebootCapable()` · `HandleSigtermSignal`) docker 의 종료 신호로는 정상 종료하지 않고, `stop_signal` 을 바꿔도 소용없다.
  그래서 `down`·`restart`·`backup` 은 `docker exec -d … 'sleep 2; setprop sys.powerctl shutdown'` 으로 요청을 걸어 두고
  `docker compose stop -t 30` 으로 꺼질 때까지 기다린다. 요청을 2초 늦추는 것은 `docker stop` 이 먼저 시작돼야
  재시작 정책(`compose.yaml` 의 `restart`)이 꺼진 컨테이너를 다시 켜지 않기 때문이다. 30초 안에 꺼지지 않으면 docker 가 강제로 끝낸다.
  `stop_grace_period` 는 바꾸지 않았다 — 요청 없이 끄는 경로(실패 시 대체 경로, `restore`)까지 30초씩 기다리게 되기 때문이다.
  2026-12-07 Linux x86_64 에서 확인: init 이 서비스에 SIGTERM → 남은 것에 SIGKILL → `sync` → "Reboot ending" 순서로 내리고
  (로그는 logd 가 먼저 꺼지므로 logcat 이 아니라 호스트의 `dmesg` 에 남는다), 컨테이너는 종료 코드 130 으로 끝난다
  (PID 이름공간 안의 `reboot(POWER_OFF)` 는 init 을 SIGINT 로 끝낸다. 137 이면 강제 종료). `down` 은 약 2.7초.
  `docker stop` 없이 요청만 넣으면 실제로 다시 켜지고, 요청을 늦추지 않아도 그 호스트에서는 5번 모두 다시 켜지지 않았다
  (docker 의 SIGTERM 이 요청 뒤 약 0.15초에 도착) — 2초는 느린 호스트를 위한 여유다. `svc power shutdown` 은 30초 안에
  끝나지 않아 쓰지 않는다 ([VERIFICATION.md](VERIFICATION.md#linux-x86_64--direct-2026-12-07)).
- `backup` 은 끈 뒤에도 컨테이너가 켜져 있으면 묶지 않고 멈춘다 (켜진 안드로이드의 `/data` 를 묶으면 깨진 백업이 된다).
- 백업 파일은 평범한 tar 이고 맨 앞 항목이 메타데이터(`iris-box-backup.json`)다 — vm 드라이버와 같은 세 가지(안드로이드 이미지의 CPU 구조,
  바탕 이미지 = `image/Dockerfile` 의 고정 값, 기기 속성)와 그 뒤 내용 전체의 SHA-256 ([`direct-backup.ts`](../packages/core/src/driver/direct-backup.ts)).
  CLI 가 메타데이터를 먼저 쓴 파일(600, 실행한 사용자의 것)에 도우미 컨테이너의 tar 가 볼륨 내용을 덧붙이고, 끝나면 SHA-256 을 메타데이터 안의
  자리에 써 넣는다(크기가 같아 tar 머리는 그대로). `restore` 는 **지우기 전에** SHA-256 과 세 가지를 확인하고, 다르거나 깨졌으면 아무것도 바꾸지 않는다.
  메타데이터가 없는 옛 형식의 백업은 환경을 확인할 것이 없어 경고만 하고 되돌린다 — 단 Node 가 tar 머리를 끝까지 따라가 모든 항목의 내용과
  끝 표시(0 블록)가 파일 안에 있을 때만. tar 가 아니거나 비었거나 잘린 파일은 백업으로 보지 않는다(예전에는 데이터를 먼저 지운 뒤 tar 가 실패하거나
  아무것도 풀지 않았다. busybox 의 `tar -t` 는 머리 경계에서 잘린 파일을 성공으로 끝내 도우미로는 거를 수 없다).
  지우기 전에 컨테이너가 꺼졌는지(`compose stop` 성공 · 실행 중 아님)도 확인한다. 백업 파일은 실제 경로(심볼릭 링크를 따라간 것)를 도우미에 넘긴다.
- `restore` 는 볼륨을 `docker compose create` 로 먼저 만든다. `docker run -v` 가 볼륨을 만들면 Compose 의 라벨
  (`com.docker.compose.project` 등)이 없어서 그 뒤로 켤 때마다 "volume … already exists but was not created by Docker Compose"
  경고가 난다 (Compose 는 이미 있는 볼륨의 프로젝트 라벨을 확인한다 — [`external`](https://docs.docker.com/reference/compose-file/volumes/#external)
  을 쓰지 않은 볼륨은 Compose 가 만들고 관리한다). 이미 라벨 없이 만들어진 볼륨은 라벨을 나중에 붙일 수 없으므로 경고가 남는다.
  없애려면 `iris-box backup` → `docker compose -p iris-box down` → `docker volume rm iris-box_android-data` → `iris-box restore --yes`.
  `backup` 은 볼륨이 없으면(빈 볼륨을 새로 만들지 않도록) 멈춘다.
- 백업·복원에 쓰는 도우미 컨테이너는 `busybox` 를 digest 로 고정한다 ([`packages/core/src/driver/direct.ts`](../packages/core/src/driver/direct.ts) 의 `HELPER_IMAGE` 한 곳).
  Dependabot 은 코드 안의 문자열을 따라가지 못하므로 손으로 올린다. 여러 CPU 구조를 담은 목록의 digest 를 쓰고,
  docker 없이도 다음처럼 확인할 수 있다 (`1.38.0` 을 원하는 태그로):

  ```bash
  TOKEN=$(curl -s "https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/busybox:pull" | jq -r .token)
  curl -sI -H "Authorization: Bearer $TOKEN" \
    -H "Accept: application/vnd.oci.image.index.v1+json" -H "Accept: application/vnd.docker.distribution.manifest.list.v2+json" \
    https://registry-1.docker.io/v2/library/busybox/manifests/1.38.0 | grep -i docker-content-digest
  ```

  올린 뒤에는 `backup` → `restore --yes` 를 실제로 한 번 돌려 본다 (`tar --numeric-owner`, `find -delete` 를 씀).
  (`busybox:stable` 은 2023년의 1.36.1 이라 쓰지 않았다.)

### 6. 화면은 scrcpy 로

로그인은 사람이 화면을 보고 해야 한다. 처음에는 Iris-EX 대시보드에 `screencap` 기반 화면 탭을 넣으려 했지만,
[scrcpy](https://github.com/Genymobile/scrcpy) 를 쓰기로 방향을 바꿨다. 이미 널리 쓰이고, 세 운영체제에서 돌며,
화면·입력·클립보드를 모두 다룬다.

검토하며 확인한 사실과 남은 문제:

- redroid 내장 VNC 는 소프트웨어 렌더링에서 동작하지 않는다
  ([메인테이너](https://github.com/remote-android/redroid-doc/issues/534)).
- ws-scrcpy 는 adb 와 별도 서버가 필요하고 자체 인증이 없다.
- scrcpy 는 adb 연결이 필요하다. adb 는 `127.0.0.1` 에만, 화면을 보는 동안만 연다 (위 2 — 2026-12-07 두 드라이버에서 확인).
- 화면 인코더는 `/dev/dma_heap/system` 이 없으면 동작하지 않을 수 있다. redroid 는 이것(또는 `/dev/ion`)이 있을 때만 Codec2 를 켠다.
  x86_64 이미지는 없어도 32비트 OMX 인코더로 되지만, 64비트 전용 ARM64 이미지는 영상 인코더가 하나도 없게 된다.
  direct 는 호스트 커널에 따른다(`doctor` 가 주의로 알림). vm 은 게스트 2부터 게스트 커널에 들어 있다.
- scrcpy 는 앱이 고정한 판(v5.0.1, SHA-256 확인)을 받아 쓰고, 받아 둔 것이 없으면 PATH 의 scrcpy 를 찾는다. CLI 는 PATH 의 scrcpy 만 쓴다.
- 명령줄에서는 `iris-box screen` 이 연다(PATH 의 scrcpy — 없으면 설치 방법을 안내). 화면 보기([`viewer.ts`](../packages/core/src/screen/viewer.ts))에
  드라이버의 `openAdb` 와 실제 자식 프로세스(`createProcessHost`)를 넘기고, 창을 닫거나 Ctrl+C 를 누르면 scrcpy → adb 서버 → adb 순으로 닫고 끝난다.

### 7. MCP 서버

`iris-box mcp` 는 [Model Context Protocol](https://modelcontextprotocol.io) 서버로, AI 도구가 이 환경을 다룰 수 있게 한다.

- **기본은 읽기 전용**: 상태(부팅, 카카오톡 설치·로그인, Iris-EX 버전), 로그, 점검 결과.
- **메시지 전송은 명시적 허용 목록(allow-list)에 있는 대상에만.** 목록이 비어 있으면 전송 도구 자체를 노출하지 않는다.
- 컨테이너·VM 을 지우거나 백업을 되돌리는 것처럼 되돌릴 수 없는 일은 MCP 로 노출하지 않는다.
- 접속 토큰은 도구 결과에 넣지 않고, 대화 내용은 신뢰할 수 없는 데이터로 정해진 필드에만 담는다.

stdio 전송으로 구현했다 (SDK 없이 직접, 2026-07-28 과 예전 `initialize` 방식을 함께 받음). 도구 목록, 안전 모델,
SDK 를 쓰지 않은 이유, 확인한 것과 못 한 것은 [MCP.md](MCP.md) 에 있다. Streamable HTTP 는 아직 없다.

### 8. 특권 컨테이너에서 막는 것

안드로이드 컨테이너는 `--privileged` 로 뜬다. redroid 가 컨테이너 안에서 binderfs·cgroup·debugfs 를 붙이고 `/dev` 를 새로 만들기 때문에
특권을 뺄 수 없다. 특권 컨테이너에서는 docker·podman 이 평소 가려 두는 `/proc/sysrq-trigger`, `/proc/sys` 가 그대로 열려 있고,
안드로이드 init 은 그 둘을 실제로 쓴다. direct 에서는 호스트 커널, vm 에서는 게스트 커널이다.

- **커널을 멈추기**: init 은 재부팅이 늦어지면(재부팅 감시 시간 초과) `/proc/sysrq-trigger` 에 `l`·`w`·`c` 를 쓴다. `c` 는 커널을 패닉시킨다.
  같은 파일에 끄기가 늦으면 `s`·`u`(모든 파일시스템을 읽기 전용으로), 마운트 해제가 실패하면 `i`(init 을 뺀 **모든 프로세스** 종료)도 쓴다
  ([reboot.cpp](https://android.googlesource.com/platform/system/core/+/refs/heads/android14-release/init/reboot.cpp)). 특권 컨테이너에서는 모두 호스트 전체에 걸린다.
  ARM64 서버(direct)에서 기본 이미지가 부팅 초반 자체 시험으로 재부팅하다 이 줄까지 가서 **호스트가 다시 부팅**했다([VERIFICATION.md](VERIFICATION.md#apple-silicon-mac--안드로이드가-부팅을-마치지-못함-2026-12-07-rc3)).
- **호스트 설정 바꾸기**: init.rc 와 bpfloader 가 `kernel.modprobe`(비움), `kernel.panic_on_oops=1`, `kernel.perf_event_paranoid`,
  `kernel.unprivileged_bpf_disabled=0`, `vm.overcommit_memory=1` 등을 쓴다([HOSTS.md](HOSTS.md#안드로이드가-호스트에-남기는-것)).

**런타임 옵션으로는 막을 수 없다.** init 은 첫 단계에서 `/proc` 에 procfs 를 새로 붙인다(컨테이너 안의 mountinfo 에 `/proc` 가 두 번,
두 번째가 `hidepid=invisible`). 그래서 podman 의 `--security-opt mask=/proc/sysrq-trigger` 처럼 런타임이 가린 것은 init 에게 보이지 않는다.
docker 는 `/proc` 아래에 bind 하는 것 자체를 거절한다(`-v /dev/null:/proc/sysrq-trigger` → 오류). `kernel.sysrq=0` 은 키보드만 막고
`/proc/sysrq-trigger` 쓰기는 막지 않는다. `reboot` 시스템 호출은 문제가 아니다 — PID 이름공간 안의 `reboot` 는 그 이름공간의 init 만 끝낸다(컨테이너 종료 코드 129·130).

**그래서 안드로이드 init 이 맨 먼저 읽는 rc 에서 막는다.** 이미지의 `ENTRYPOINT` 에 `androidboot.init_rc=/system/etc/iris-ex/iris-ex.rc` 를 더하면
init 은 기본 rc 대신 그 파일을 읽는다([`init.cpp` 의 `LoadBootScripts`](https://android.googlesource.com/platform/system/core/+/refs/heads/android14-release/init/init.cpp)).
[`iris-ex.rc`](../image/iris-ex.rc) 는 원래 읽던 것(`/system/etc/init/hw/init.rc`, `/{system,system_ext,vendor,odm,product}/etc/init`)을 같은 순서로 `import` 하고,
같은 단계의 동작은 읽은 순서대로 돌므로 이 파일의 동작이 init.rc 보다 먼저 돈다.

| 단계 | 하는 일 | 왜 이 단계인가 |
|---|---|---|
| `early-init` | `/proc/sysrq-trigger` 위에 빈 파일을 읽기 전용으로 덮음 | 쓰기가 `Read-only file system` 으로 실패 → init 은 `reboot` 로 넘어가 컨테이너만 끝남 |
| `early-init` | `/proc/sys/kernel` 을 읽기 전용으로 다시 붙임 | init.rc 의 첫 줄(`kernel.sysrq`, `kernel.modprobe`)보다 먼저 |
| `early-init` | `kernel.unprivileged_bpf_disabled` 자리에만 쓰기 가능한 빈 파일 | bpfloader 는 여기에 쓰지 못하면 `reboot_on_failure` 로 안드로이드를 재부팅한다. 쓰기는 성공하고 호스트 값은 그대로 |
| `early-init` (32비트 이미지만) | 위보다 먼저 `kernel.pid_max=65535` | 32비트 프로세스의 PID 는 16비트여야 한다. redroid 의 rc 는 이것을 나중에 써서 막힌다. 커널 6.14 부터 `pid_max` 는 PID 이름공간마다 따로라 호스트 값은 그대로(커널 7.0 에서 확인). 그 전 커널에서는 예전처럼 호스트 값이 65535 가 된다(redroid 가 원래 하던 일과 같음) |
| `init` | `/proc/sys/vm` 을 읽기 전용으로 | `early-init` 에 하면 그 직후 init 의 `vm.mmap_rnd_bits` 쓰기가 실패해 init 이 스스로 멈춘다(실제로 확인) |
| `init` | 세 경로가 모두 쓰기 불가인지 확인하고, 하나라도 쓸 수 있으면 그 자리에서 멈춤(안드로이드가 더 부팅하지 않음) | 막기가 실패한 채 부팅하지 않게. 재부팅으로 끝내지 않는 것은 그 경로가 막지 못한 sysrq 를 쓰기 때문. `early-init` 에서는 런타임(apex)이 아직 없어 셸을 실행하지 못한다(실제로 127). 막는 줄을 일부러 뺀 이미지로 멈추는 것을 확인 |
| 종료 시작 | `iris-shutdown-guard`(`shutdown critical` 서비스): 20초 뒤에도 끝나지 않았으면 `vdc` 를 5초마다 끝냄 | 아래 |

**sysrq 를 막으면 생기는 일과 종료 감시.** 부팅 초반(binder 를 붙이기 전)에 재부팅하면 init 의 종료 절차가 `vdc volume abort_fuse` 에서 멈춘다 —
`vdc` 가 끝내 뜨지 않는 servicemanager 를 기다리기 때문이다. 예전에는 5분 뒤 감시 스레드의 `c` 가 커널째 끝냈지만, 막은 뒤에는 쓰기가 실패하고
감시 스레드는 다시 기다리기만 해서 **컨테이너가 끝나지 않은 채** 남았다(ARM64 에서 확인). 그래서 init 이 종료를 시작할 때 스스로 띄우는 `shutdown critical`
서비스를 하나 두어, 20초 뒤에도 남아 있으면 `vdc` 를 끝낸다. 그러면 init 이 vold 를 내리고 `sync` 뒤 `reboot` 를 불러 컨테이너가 129 로 끝난다(한 번에 약 26초).
정상 종료(`iris-box down`·`restart`)는 3초 안쪽에 끝나므로 이 서비스가 아무것도 하기 전에 컨테이너가 끝난다.

- 그대로 남는 것: init 이 rc 를 읽기도 전에 쓰는 `kernel.kptr_restrict`(1→2, 더 엄격해지는 쪽, 실패하면 init 이 멈춤)과
  `vm.mmap_rnd_bits`(최대로 올림). x86_64 이미지가 ARM 번역기를 등록하는 `binfmt_misc`(호스트 전체) — 이것을 막으면 ARM 실행 파일을 직접
  실행하는 것이 깨질 수 있어 이번에는 두었다. `/sys` 와 `/dev` 는 그대로다(redroid 가 `/sys/power/state` 는 스스로 가린다).
  컨테이너 안의 root 가 이 마운트를 직접 풀 수는 있다 — 이것은 안드로이드 init 의 **사고**를 막는 것이지, 특권 컨테이너를 보안 경계로 만드는 것이 아니다.
- 바뀌는 것은 이미지(`image/`)뿐이라 direct 와 vm 모두 다음 `build`·`up` 에서 이미지를 다시 만들 때 적용된다. vm 의 게스트 이미지는 그대로다
  (게스트의 android-up 은 호스트가 넘긴 `Dockerfile`·`iris-ex.rc` 로 이미지를 만든다).
- **direct 의 재시작 정책은 `on-failure:3`** 이다(전에는 `unless-stopped`). 부팅이 계속 실패하는 이미지가 끝없이 다시 뜨지 않게, 실패로 끝나면 세 번까지만 다시 켠다.
  횟수는 `iris-box up`·`restart` 가 컨테이너를 시작할 때마다 0 으로 돌아간다. Docker 데몬이 다시 뜰 때(호스트 재부팅 포함) 켜져 있던 컨테이너는 그대로 다시 켜진다(데몬 재시작으로 확인).
  vm 의 android-up 은 안드로이드가 끝나면 계속 다시 띄운다(게스트 이미지 안이라 이번에 바꾸지 않음). 이제 VM 이 통째로 다시 부팅하지 않고 컨테이너만
  다시 뜨며, 앱은 부팅 실패(`restarting`)를 보면 기다리기를 멈춘다(rc.4). 횟수 제한은 다음에 게스트 이미지를 새로 낼 때 넣을 일이다.

### 이미지를 배포하지 않는 이유

파생 이미지에는 redroid 가 넣은 ARM 번역기(`libndk_translation`)가 들어 있는데, 그 바이너리의 재배포 조건을
1차 출처에서 확인하지 못했다. 확인될 때까지는 Dockerfile 만 배포하고 각자 컴퓨터에서 빌드한다(`iris-box build`).
`RUN` 이 없는 Dockerfile 이라 빌드는 약 2초에 끝난다(측정). vm 드라이버가 VM 이미지를 내려받게 되면 같은 문제를 다시 따져야 한다.

## 부팅 흐름 (direct 드라이버 시제품)

1. `iris-box up` → `doctor` 통과 확인 → `docker compose up -d` → 토큰을 `/data/iris-ex/env` 에 기록
   (켠 직후에는 안드로이드가 셸을 실행하지 못하므로 될 때까지 다시 시도한다).
2. 안드로이드 부팅 → `sys.boot_completed=1` → `iris-firstboot`(한 번만: 화면 꺼짐 방지, 로케일·시간대)
   → `iris-ex` 시작.
3. `run-iris.sh` 는 카카오톡 DB 폴더가 생길 때까지 기다렸다가(= 설치 + 로그인 후) Iris-EX 를 실행한다.
   폴더는 있는데 DB 파일이 아직 없으면 Iris-EX 는 이유를 로그에 남기고 끝나고, init 이 다시 띄운다.
   **로그는 두 곳에 남는다.**
   - Iris-EX 0.2.0 부터는 데몬이 스스로 작업 폴더에 로그를 남긴다(`/data/iris-ex/work/logs/iris.log`, run-iris.sh 의 `IRIS_WORK_DIR` 아래).
     1 MiB(`IRIS_EX_LOG_MAX_BYTES`)를 넘으면 `iris.log.1` … `iris.log.3`(`IRIS_EX_LOG_FILES`, 1~20)으로 밀어내고 가장 오래된 것을 버리므로,
     오래 켜 두어도 새 줄이 계속 쌓이고 디스크는 기본 4 MiB(최대 21 MiB)를 넘지 않는다. 줄마다 시각·수준·요청 ID 가 붙는다.
   - run-iris.sh 는 데몬의 표준 출력을 `/data/iris-ex/iris.log` 에 받는다. 데몬이 로그 파일을 열기 전의 오류(클래스를 못 찾음 등)는 여기에만 있다.
     데몬은 한 번 실행에 표준 출력으로 8 MiB(`IRIS_EX_STDOUT_MAX_BYTES`)까지만 넘기고 그 뒤로는 안내 한 줄만 남긴다
     (글자 수로 세므로 한글이 많으면 바이트로는 최대 3배쯤 된다).
     run-iris.sh 는 시작할 때마다 크기를 보고 5 MB 를 넘으면 `iris.log.1` 로 넘긴다(한 세대만, 실행 중에는 돌리지 않음).
     그래서 이 파일과 `.1` 을 합쳐 대개 27 MB, 줄이 모두 한글인 최악에도 60 MB 안쪽이다. Iris-Box 는 상한을 풀지(`0`) 않는다: 같은 줄이 이미 회전하는 로그에 있으므로
     상한을 풀면 같은 내용을 두 번 쓰게 되고, 데몬이 연 채 쓰는 파일을 실행 중에 돌리려면 출력을 대신 받아 쓰는 프로세스를 하나 더 둬야 한다.
     0.2.0 보다 오래된 Iris-EX 에는 상한이 없어서 이 파일이 다음 (재)시작까지 계속 커진다(예전과 같음).
   - 두 곳 모두 비밀 값(referer)을 가리고 메시지 본문을 뺀 줄이다(`/data/iris-ex/env` 에 `IRIS_EX_LOG_BODIES=on` 이면 본문도).

   `iris-box logs` 와 앱의 로그 화면(백엔드가 `RuntimeDriver.logs` 를 부름)은 두 드라이버 모두 같은 코드(`driver/logs.ts`)로 작업 폴더의 로그를 읽는다.
   처음 보여 주는 200줄은 회전한 파일(`iris.log.20` … `.1`)까지 거슬러 모은다(파일마다 `tail` 로 끝만 읽음).
   작업 폴더의 로그가 없거나 표준 출력 파일보다 5초 넘게 오래됐으면(0.2.0 보다 오래된 Iris-EX, `IRIS_EX_LOG=off`, 로그 파일을 열기 전에 끝남)
   표준 출력 파일을 읽는다. 정상일 때 Iris-EX 는 한 줄을 로그 파일에 쓴 바로 뒤 표준 출력에 넘기므로 두 파일의 시각은 1초 넘게 벌어지지 않는다.
   init 이 죽은 데몬을 다시 띄울 때마다 표준 출력에만 오류가 쌓이므로, 로그 파일을 열기 전에 끝나는 오류는 몇 초 안에 보인다.
   `-f` 는 1초마다 새로 생긴 줄만 물어본다(계속 떠 있는 `tail -f` 를 안드로이드에 남기지 않는다). 파일마다 inode 와 읽은 줄 수를 기억해서,
   이름이 바뀌었으면(회전) 앞 파일이 `iris.log.1` 로 밀려났는지 inode 로 확인해 거기 남은 줄을 먼저 보여 주고 새 파일을 처음부터,
   잘렸으면 처음부터 읽는다. 줄을 센 뒤 읽는 사이에 회전하면(읽은 뒤 inode 가 달라짐) 세 번까지 다시 센다.
   1초 사이에 두 번 넘게 돌면 그 사이 줄은 건너뛴다. 흘려 읽는 도중에 다른 파일로 넘어가면 그 파일은 마지막 200줄부터 보여 준다(회전한 파일은 거슬러 읽지 않음).
   이 읽기는 모두 컴퓨터 쪽(CLI·앱)에서 하므로 이미지를 다시 만들지 않아도 된다.
4. 사용자가 `install-kakao` 로 설치하고 화면에서 로그인한다.
5. Iris-EX 가 뜨면 `iris-box status` 에 버전과 감지 방식이 나온다.

## CLI 구조

| 파일 | 하는 일 |
|---|---|
| [`bin/iris-box.mjs`](../bin/iris-box.mjs) | 진입점. TypeScript 원본(`packages/cli/src/bin.ts`)을 빌드 없이 불러온다 (Node 22.18+). TypeScript 를 못 읽는 Node 면 빌드한 것을, 그것도 없으면 안내 한 줄 |
| [`packages/cli/src/main.ts`](../packages/cli/src/main.ts) | 명령줄 해석(`--driver`, `--yes`)과 명령 고르기. 종료 코드를 돌려준다 |
| [`packages/cli/src/commands.ts`](../packages/cli/src/commands.ts) · [`vm-commands.ts`](../packages/cli/src/vm-commands.ts) | 명령마다 드라이버를 부르고 끝난 뒤의 안내를 적는다 (direct · vm) |
| [`packages/cli/src/mcp.ts`](../packages/cli/src/mcp.ts) | `iris-box mcp` 인자·접속 정보. 서버는 [`packages/core/src/mcp`](../packages/core/src/mcp) ([MCP.md](MCP.md#코드-구조)) |
| [`packages/core/src/driver/`](../packages/core/src/driver) | direct · vm 드라이버(설정 단위 함수)와 `RuntimeDriver` 로 감싼 것(데스크톱용), 드라이버 고르기 |
| [`packages/core/src/host/`](../packages/core/src/host) | 실제 자식 프로세스·네트워크·표준 출력(`createSystem` — `sys` 의 실제 구현), 호스트 점검(`probeHost`·`evaluateHost`), `.env` 읽기·쓰기, 로그 가림 |

상태를 바꾸는 명령(`build` · `up` · `down` · `restart` · `iris-restart` · `install-kakao` · `backup` · `restore`)과 데스크톱의 같은 동작(`RuntimeDriver` 의
`prepare` · `up` · `down` · `installApk` · `backup` · `restore`)은 설정 폴더의 `driver.lock` 하나로 **한 번에 하나만** 돈다
([`lock.ts`](../packages/core/src/driver/lock.ts)). 다른 작업이 하고 있으면 기다리지 않고 무엇을 하는지 알려 주며 거절한다.
잠금에는 pid 를 적고, 그 프로세스가 없으면(강제 종료·전원 끊김) 남은 잠금으로 보고 치운다. pid 가 다른 프로세스에 다시 쓰인 드문 경우에는
안내에 적힌 파일을 지우면 된다. 잠금은 임시 파일에 다 쓴 뒤 하드 링크로 내놓아 반쯤 쓴 잠금이 보이지 않고, 남은 잠금 치우기는
`driver.lock.reclaim` 안에서 "본 그 내용일 때만" 지워 둘이 동시에 치우다 새 잠금을 지우는 일이 없다. 남는 틈: 치우던 프로세스가
그 몇 밀리초 사이에 죽고, 그 순간 두 프로세스가 함께 그 reclaim 을 치우는 경우.

명령 로직은 바깥을 주입받은 `sys`([`HostSystem`](../packages/core/src/api/system.ts))로만 건드린다.
테스트는 `sys` 를 가짜([`@iris-box/testkit`](../packages/testkit/src/system))로 바꿔 실행하므로 실제 docker 를 부르지 않고, 아무것도 내려받지 않고, 진짜 홈 폴더를 건드리지 않는다.
그래서 **테스트가 통과한다는 것은 "명령이 의도한 docker 인자를 만든다"까지만 보장**하고, 그 인자로 안드로이드가
실제로 뜨는지는 보장하지 않는다.

## 아직 확인하지 못한 것

2026-12-07 에 direct 드라이버를 Linux x86_64 한 곳(Ubuntu 26.04 · 커널 7.0 · redroid 14)에서 돌려 봤다.
기록은 [VERIFICATION.md](VERIFICATION.md) 에 있다. 카카오톡 계정이 있어야 하는 것은 그대로 남아 있다.

direct 드라이버·이미지:

| # | 가정 | 상태 | 결과 |
|---|---|---|---|
| 1 | 우리 rc 서비스가 redroid 에서 뜬다 | **확인** | `iris-ex.rc` 를 init 이 읽고(지금은 `androidboot.init_rc` 로 맨 먼저 — 위 8), 부팅 뒤 `init.svc.iris-firstboot=stopped`, `init.svc.iris-ex=running`. 첫 부팅 설정(화면 꺼짐 방지, `ko-KR`, `Asia/Seoul`)이 적용되고 다음 부팅에는 다시 실행되지 않음. 죽이면 다시 뜸 |
| 2 | `docker exec -i … pm install -S <크기>` 로 스트리밍 설치가 된다 | **확인** (APK 하나) | F-Droid 클라이언트 12.8 MB 를 약 1초에 설치. 세션 방식 명령도 APK 하나로는 성공. 여러 파일로 된 분할 APK 는 **미확인** |
| 3 | 볼륨 tar 를 새 컨테이너에 풀면 로그인·키스토어가 유지된다 | **일부** | 컨테이너와 볼륨을 지우고 복원해도 설치한 앱, 앱 데이터, `android_id`, 키스토어 DB 파일이 그대로. 카카오톡 로그인과 그 키가 실제로 쓰이는지는 **미확인** |
| 4 | Iris-EX 의 inotify·TLS 가 redroid 에서 동작한다 | **확인** (가짜 데이터) | [Iris-EX 의 기기 검증](https://github.com/delivery-junior/Iris-EX/blob/main/docs/VERIFICATION.md). 실시간 감지에서 문제 하나를 찾아 Iris-EX 쪽에서 고침 |
| 5 | x86_64(번역기)에서 카카오톡이 안정적으로 돈다 | **미확인** | 번역기가 있고 arm64 전용 APK(VLC)가 설치·실행되는 것까지만 확인. 카카오톡은 시험하지 못함 |
| 6 | 실행 인자로 준 속성(SM-T970, Samsung, tablet)이 반영되고 "서브로 사용하기"가 나온다 | **일부** | 속성과 화면 크기는 반영됨. 로그인 화면은 **미확인** |

방향 전환으로 새로 생긴 가정:

| # | 가정 | 확인 방법 | 틀리면 |
|---|---|---|---|
| 7 | binder 를 켠 작은 Linux VM 이 QEMU + WHPX(Windows) / HVF(macOS) / KVM(Linux)에서 쓸 만한 속도로 뜬다 | 세 운영체제에서 부팅 시간·메모리 측정 | 운영체제별 다른 VM 도구(WSL2 커스텀 커널, Lima 등)를 드라이버로 추가 |
| 8 | 그 VM 안에서 redroid 14 가 부팅된다 (binderfs, memfd, 4KB 페이지) | VM 안에서 direct 드라이버 실행 | 게스트 커널 설정 조정 |
| 9 | scrcpy 가 소프트웨어 렌더링 redroid 의 화면을 보여 주고 입력을 넣을 수 있다 | `127.0.0.1` 로 adb 연결 후 scrcpy 실행 | Iris-EX 대시보드의 `screencap` 화면 탭으로 되돌아감 |
| 10 | VM 을 거쳐도 Iris-EX 포트와 scrcpy 연결을 호스트의 `127.0.0.1` 로 넘길 수 있다 | 포트 전달 설정 후 `status`·scrcpy | 드라이버별 연결 방법을 따로 둠 |
| 11 | 공식 Android Emulator 는 모델 변경·재배포 제약 때문에 쓸 수 없다 | 1차 출처(라이선스 문서, 에뮬레이터 문서) 재확인 | 세 번째 드라이버 후보로 다시 검토 |

7·8·10 은 Linux x86_64 + KVM 에서 vm 드라이버로 확인 항목 1~5 를 통과해 그 환경에서는 맞았다(Iris-EX 포트와 화면 보기 adb 를 `127.0.0.1` 로 넘김 포함).
9 는 두 드라이버에서 scrcpy 를 화면 없이(offscreen) 띄워 연결·해상도까지만 봤다. Windows(WHPX)·macOS(HVF)는 미검증이다 ([VERIFICATION.md](VERIFICATION.md)).

순서는 [ROADMAP.md](ROADMAP.md) 에 있다.

## 선행 사례

| 프로젝트 | 하는 일 | 우리와 다른 점 |
|---|---|---|
| [dolidolih/Iris](https://github.com/dolidolih/Iris) `iris_control install_redroid` | Ubuntu 에 Docker·binder 설정 후 redroid 14 실행 | Iris 설치·자동 시작 없음, adb 5555 를 모든 인터페이스에 엶 |
| [rokrokss/kakaotalk-bridge](https://github.com/rokrokss/kakaotalk-bridge) | 가장 가까움. compose 7개 서비스, Lima 자동 구성, 웹 화면(스크린샷+조작), 백업 | 목적이 메시지 수집(MCP). Iris 를 고쳐 `/reply`·대시보드 없음, adb 사이드카에 의존 |
