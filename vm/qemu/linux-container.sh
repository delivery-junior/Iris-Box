#!/bin/sh
# Linux 묶음은 오래된 glibc 에서도 돌게 Ubuntu 22.04 컨테이너 안에서 만든다 (glibc 2.35 이상에서 실행).
#   docker run --rm -v "$PWD:/src:ro" -v "$OUT:/out" ubuntu:22.04@sha256:… sh /src/vm/qemu/linux-container.sh
# /out 에 묶음·.sha256·-bom.txt 와, 함께 넣은 라이브러리의 Ubuntu 소스 묶음(third-party-sources-linux-<arch>.tar)을 둔다.
set -eu
export DEBIAN_FRONTEND=noninteractive
# 소스 묶음(apt-get source)을 받으려고 deb-src 를 켠다
sed -i 's/^# deb-src /deb-src /' /etc/apt/sources.list
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  build-essential ninja-build python3 python3-venv pkg-config libglib2.0-dev libslirp-dev libfdt-dev \
  patchelf curl ca-certificates xz-utils dpkg-dev >/dev/null
WORK=${WORK:-/tmp/qemu-work} /src/vm/qemu/build.sh /out
/src/vm/qemu/third-party-sources.sh /out
