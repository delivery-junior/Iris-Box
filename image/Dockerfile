# iris-box 이미지: redroid(안드로이드 컨테이너) + Iris-EX + 부팅 시 자동 실행.
# RUN 이 없어서 QEMU 없이 buildx 로 만들 수 있습니다. 다만 ARM64 는 바탕 이미지가 다릅니다 (아래 REDROID_IMAGE_ARM64).
#
# 카카오톡 APK 는 들어 있지 않습니다 (재배포 불가). `iris-box install-kakao` 로 직접 넣습니다.
# 태그가 아니라 digest 로 고정합니다 (amd64·arm64 를 함께 담은 목록의 digest, 2024-05-27 빌드).
# 2026-12-07 Ubuntu 26.04 · 커널 7.0 · x86_64 에서 부팅을 확인한 이미지입니다 (docs/VERIFICATION.md).
ARG REDROID_IMAGE=redroid/redroid:14.0.0-latest@sha256:a3e654caad74faed03cd5ead057a989e06f507778cda678e5d3b9772e0092f1c
# ARM64 에서는 위 값 대신 이 64비트 전용 이미지를 씁니다 (iris-box 가 --build-arg REDROID_IMAGE=… 로 넘김, 같은 날 빌드).
# 위 이미지에는 32비트 ARM 프로그램이 들어 있어, Apple Silicon 처럼 32비트를 실행하지 못하는 CPU 에서는 안드로이드가 부팅 초반에
# 재부팅합니다 (packages/core/src/driver/redroid.ts). 직접 만들 때: docker build --build-arg REDROID_IMAGE=<아래 값> image
ARG REDROID_IMAGE_ARM64=redroid/redroid:14.0.0_64only-latest@sha256:0a611199ba2e0b5d60af39b3327a517f6407231f4352114ed3bd3cbfe2be69aa
FROM ${REDROID_IMAGE}

COPY --chmod=0644 Iris-EX.apk   /system/etc/iris-ex/Iris.apk
COPY --chmod=0755 run-iris.sh   /system/etc/iris-ex/run-iris.sh
COPY --chmod=0755 firstboot.sh  /system/etc/iris-ex/firstboot.sh
# iris-ex.rc 는 init 이 맨 먼저 읽는 파일이다(아래 ENTRYPOINT). /system/etc/init 에 두면 두 번 읽히므로 따로 둔다.
COPY --chmod=0644 iris-ex.rc    /system/etc/iris-ex/iris-ex.rc
COPY --chmod=0644 NOTICE        /system/etc/iris-ex/NOTICE

# 바탕 이미지의 ENTRYPOINT(/init qemu=1 androidboot.hardware=redroid)에 init 이 맨 먼저 읽을 rc 를 더한다.
# 그 rc 가 안드로이드보다 먼저 /proc/sysrq-trigger 와 커널 설정을 막는다 (iris-ex.rc, docs/DESIGN.md 의 "특권 컨테이너에서 막는 것").
# 기기 속성 등 컨테이너 명령(compose.yaml 의 command, vm 의 android-up)은 이 뒤에 붙는다.
ENTRYPOINT ["/init", "qemu=1", "androidboot.hardware=redroid", "androidboot.init_rc=/system/etc/iris-ex/iris-ex.rc"]
