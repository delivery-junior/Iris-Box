# iris-box 이미지: redroid(안드로이드 컨테이너) + Iris-EX + 부팅 시 자동 실행.
# RUN 이 없어서 QEMU 없이 buildx 로 amd64/arm64 를 함께 만들 수 있습니다.
#
# 카카오톡 APK 는 들어 있지 않습니다 (재배포 불가). `iris-box install-kakao` 로 직접 넣습니다.
# 태그가 아니라 digest 로 고정합니다 (amd64·arm64 를 함께 담은 목록의 digest, 2024-05-27 빌드).
# 2026-12-07 Ubuntu 26.04 · 커널 7.0 · x86_64 에서 부팅을 확인한 이미지입니다 (docs/VERIFICATION.md).
ARG REDROID_IMAGE=redroid/redroid:14.0.0-latest@sha256:a3e654caad74faed03cd5ead057a989e06f507778cda678e5d3b9772e0092f1c
FROM ${REDROID_IMAGE}

COPY --chmod=0644 Iris-EX.apk   /system/etc/iris-ex/Iris.apk
COPY --chmod=0755 run-iris.sh   /system/etc/iris-ex/run-iris.sh
COPY --chmod=0755 firstboot.sh  /system/etc/iris-ex/firstboot.sh
COPY --chmod=0644 iris-ex.rc    /system/etc/init/iris-ex.rc
COPY --chmod=0644 NOTICE        /system/etc/iris-ex/NOTICE
