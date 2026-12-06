# 설계

2026-12-07 조사 결과를 바탕으로 한 v0 설계입니다. 근거의 출처는 각 항목에 적었습니다.

## 목표와 범위

- Docker 만 있는 Linux 에서 명령 몇 줄로 "카카오톡 봇이 메시지를 받는 상태"까지 간다.
- 사용자가 `adb`, `scrcpy`, Android SDK 를 설치하지 않는다.
- 데몬(Iris-EX)과 봇(node-iris)은 각자의 저장소에 있고, 여기는 **묶는 일**만 한다.

## 결정

### 1. Iris-EX 는 안드로이드 init 서비스로 띄운다

`docker exec … app_process` 로 직접 띄우는 방식은 쓰지 않는다. Android 13+ 는 `BOOTCLASSPATH` 를 부팅 중에
만들어 init 에 넣는데, `docker exec` 로 만든 프로세스는 init 의 자식이 아니라 이 환경을 물려받지 못한다
(redroid 14 이미지의 `init.environ.rc` 에 `BOOTCLASSPATH` 가 비어 있음을 확인).

대신 `/system/etc/init/iris-ex.rc` 에 서비스를 정의한다. AOSP init 은 `/{system,vendor,…}/etc/init/` 의 rc 를
모두 읽고([init README](https://android.googlesource.com/platform/system/core/+/refs/heads/main/init/README.md)),
redroid 는 SELinux 를 무력화해 두어서
([패치](https://github.com/remote-android/redroid-patches/blob/master/android-14.0.0_r2/external/selinux/0001-ignore-selinux.patch))
`seclabel` 없이 셸 스크립트 서비스를 띄울 수 있다 — redroid 자신의 `vncserver.rc` 가 같은 형태다.
얻는 것: 올바른 환경, 죽으면 자동 재시작, `setprop ctl.restart iris-ex` 로 제어.

### 2. 조작은 `docker exec` 로, adb 포트는 열지 않는다

이미지에 `USER` 선언이 없어 `docker exec <컨테이너> sh` 가 root 셸이고 `pm`·`am`·`getprop`·`logcat` 이 있다.
카카오톡 설치는 APK 를 표준 입력으로 흘려 넣는다(`pm install -S <크기>`, 분할 APK 는
`install-create`/`install-write`/`install-commit`). 파일을 마운트하거나 복사하지 않는다.

### 3. 베이스는 redroid 14

- upstream Iris 의 `install_redroid` 와 실계정 검증 사례가 있는 선행 프로젝트가 쓰는 버전.
- 최신 카카오톡(26.10)의 일부 변형이 Android 12L(API 32) 이상을 요구하므로 11·12 는 피한다.
- 11~16 태그 모두 amd64+arm64 멀티아치. 다만 14 이미지는 2024-05 빌드 이후 갱신이 없다.
- 릴리스할 때는 태그가 아니라 digest 로 고정한다 (아직 고정하지 않음 — 처음 띄워 본 뒤에 고정).

### 4. 기기 속성은 upstream 관행까지만

`ro.product.model=SM-T970`, `ro.product.brand=Samsung`, `ro.build.characteristics=tablet`, 1200×1920 240dpi.
태블릿으로 보여 보조 기기 로그인 선택지가 나오게 하려는 것이고, 그 이상의 위장은 넣지 않는다.

### 5. 데이터는 named volume 하나, 백업은 통째로

`/data` 를 호스트 폴더에 bind mount 하지 않는다 (macOS/Windows 에서 uid·권한이 보존되지 않고, 호스트 경로가
준비되기 전에 컨테이너가 떠서 "빈 폰"이 되는 사례가 있음 —
[redroid-doc#899](https://github.com/remote-android/redroid-doc/issues/899)).
카카오톡의 DB 키는 `/data/misc/keystore/persistent.sqlite` 에 소프트웨어 keymaster blob 으로 있고 앱 데이터와
함께 있어야 하므로, 백업은 컨테이너를 끈 뒤 볼륨 전체를 tar 로 묶는다. 부분 백업은 지원하지 않는다.

### 6. 로그인 화면은 Iris-EX 대시보드에 넣는다 (예정)

- redroid 내장 VNC 는 소프트웨어 렌더링에서 동작하지 않는다
  ([메인테이너](https://github.com/remote-android/redroid-doc/issues/534)).
- ws-scrcpy 는 adb 와 별도 서버가 필요하고 자체 인증이 없다.
- 가장 가벼운 길: root 인 Iris-EX 가 `screencap` 으로 화면을 주기적으로 내보내고 `input tap/swipe/text` 를
  받는다. 추가 컨테이너·adb·코덱이 필요 없고 기존 토큰 인증을 그대로 쓴다. 한 번의 로그인에는 초당 1장이면
  충분하다. → Iris-EX 쪽 작업 (그쪽 ROADMAP 에 추가).
- 그 전까지는 `iris-box shell` 과 수동 `screencap` 뿐이라, 사실상 로그인 단계가 아직 비어 있다.

### 이미지를 배포하지 않는 이유

파생 이미지에는 redroid 가 넣은 ARM 번역기(`libndk_translation`)가 들어 있는데, 그 바이너리의 재배포 조건을
1차 출처에서 확인하지 못했다. 확인될 때까지는 Dockerfile 만 배포하고 각자 컴퓨터에서 빌드한다(`iris-box build`).
`RUN` 이 없는 Dockerfile 이라 빌드는 몇 초면 끝난다.

## 부팅 흐름

1. `iris-box up` → `doctor` 통과 확인 → `docker compose up -d` → 토큰을 `/data/iris-ex/env` 에 기록.
2. 안드로이드 부팅 → `sys.boot_completed=1` → `iris-firstboot`(한 번만: 화면 꺼짐 방지, 로케일·시간대)
   → `iris-ex` 시작.
3. `run-iris.sh` 는 카카오톡 DB 폴더가 생길 때까지 기다렸다가(= 설치 + 로그인 후) Iris-EX 를 실행한다.
4. 사용자가 `install-kakao` 로 설치하고 화면에서 로그인한다.
5. Iris-EX 가 뜨면 `iris-box status` 에 버전과 감지 방식이 나온다.

## 아직 확인하지 못한 것

이 컴퓨터에서 Docker 를 쓸 수 없어 아무것도 띄워 보지 못했다. 구현을 더 쌓기 전에 아래를 먼저 확인한다.

| # | 가정 | 확인 방법 | 틀리면 |
|---|---|---|---|
| 1 | 우리 rc 서비스가 redroid 에서 뜬다 | `up` 후 `getprop init.svc.iris-ex` | rc 위치를 `/vendor/etc/init/` 로, 또는 `class`·트리거 조정 |
| 2 | `docker exec -i … pm install -S <크기>` 로 스트리밍 설치가 된다 | 아무 APK 로 시험 | `docker cp` 후 `pm install <경로>` 로 변경 |
| 3 | 볼륨 tar 를 새 컨테이너에 풀면 로그인·키스토어가 유지된다 | 로그인 → backup → 볼륨 삭제 → restore | "같은 컨테이너에서만 복원"으로 범위를 줄임 |
| 4 | Iris-EX 의 inotify·TLS 가 redroid 에서 동작한다 | Iris-EX ROADMAP 의 검증 표 | Iris-EX 쪽 수정 |
| 5 | x86_64(번역기)에서 카카오톡이 안정적으로 돈다 | 실계정 시험 | ARM64 만 지원으로 명시 |
| 6 | SM-T970 속성으로 "서브로 사용하기"가 나온다 | 로그인 화면 확인 | 문서에 조건 명시, 속성 조정은 신중히 |

## 다음에 할 일

1. 위 1~3 실기 확인 (Docker 권한이 있는 Linux 에서).
2. Iris-EX 대시보드에 화면 탭.
3. `doctor` 가 Linux 에서 binder 모듈을 올리는 것까지 안내 → 동의하면 실행.
4. 봇 컨테이너를 같은 compose 에 붙이는 `iris-box bot --attach`.
5. 백업 암호화, 백업 메타데이터(이미지 digest·속성·아키텍처)와 복원 시 불일치 검사.
6. macOS 용 Lima 설정 자동 생성.
7. npm 배포 (`npx iris-box …`).

## 선행 사례

| 프로젝트 | 하는 일 | 우리와 다른 점 |
|---|---|---|
| [dolidolih/Iris](https://github.com/dolidolih/Iris) `iris_control install_redroid` | Ubuntu 에 Docker·binder 설정 후 redroid 14 실행 | Iris 설치·자동 시작 없음, adb 5555 를 모든 인터페이스에 엶 |
| [rokrokss/kakaotalk-bridge](https://github.com/rokrokss/kakaotalk-bridge) | 가장 가까움. compose 7개 서비스, Lima 자동 구성, 웹 화면(스크린샷+조작), 백업 | 목적이 메시지 수집(MCP). Iris 를 고쳐 `/reply`·대시보드 없음, adb 사이드카에 의존 |
