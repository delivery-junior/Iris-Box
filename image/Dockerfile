# iris-box 이미지: redroid(안드로이드 컨테이너) + Iris-EX + 부팅 시 자동 실행.
# RUN 이 없어서 QEMU 없이 buildx 로 amd64/arm64 를 함께 만들 수 있습니다.
#
# 카카오톡 APK 는 들어 있지 않습니다 (재배포 불가). `iris-box install-kakao` 로 직접 넣습니다.
ARG REDROID_IMAGE=redroid/redroid:14.0.0-latest
FROM ${REDROID_IMAGE}

COPY --chmod=0644 Iris-EX.apk   /system/etc/iris-ex/Iris.apk
COPY --chmod=0755 run-iris.sh   /system/etc/iris-ex/run-iris.sh
COPY --chmod=0755 firstboot.sh  /system/etc/iris-ex/firstboot.sh
COPY --chmod=0644 iris-ex.rc    /system/etc/init/iris-ex.rc
COPY --chmod=0644 NOTICE        /system/etc/iris-ex/NOTICE
