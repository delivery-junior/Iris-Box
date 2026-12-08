#!/bin/sh
# Iris-Box vm 드라이버의 게스트(작은 Linux VM) 이미지를 만든다.
#
#   vm/guest/build.sh [출력 폴더]          # 기본 출력: vm/guest/dist
#
# 필요한 것: docker (alpine 컨테이너 안에서 apk 로 루트 파일시스템을 만든다), qemu-img. Linux 에서 확인했다.
# 다른 구조용으로 만들려면 ARCH=aarch64 처럼 주고, docker 가 그 구조의 컨테이너를 돌릴 수 있어야 한다(binfmt).
# 만들어지는 것: vmlinuz, initramfs (QEMU 의 -kernel/-initrd 로 직접 부팅), rootfs.qcow2 (OS 디스크),
#               manifest.txt (패키지 목록 — GPL 소스 제공 안내에 쓴다), SHA256SUMS.
# 커널은 Alpine linux-lts 에서 쓰지 않는 하드웨어 드라이버를 끄고 dma-buf heap 을 더해 직접 빌드한다 (vm/guest/kernel/).
# 만든 커널 패키지는 KERNEL_DIR(기본: 출력 폴더/kernel)에 두고, 재료(kernel/ 의 파일)가 같으면 다시 빌드하지 않는다.
# 안드로이드(redroid) 이미지는 들어가지 않는다. 게스트가 처음 켜질 때 Docker Hub 에서 받는다.
set -eu

ALPINE_BRANCH=${ALPINE_BRANCH:-v3.23}
ALPINE_MIRROR=${ALPINE_MIRROR:-https://dl-cdn.alpinelinux.org/alpine}
ARCH=${ARCH:-$(uname -m)}                 # x86_64 | aarch64 (macOS 는 arm64 라고 답한다)
ROOTFS_SIZE=${ROOTFS_SIZE:-640M}
# 빌드에 쓰는 alpine 컨테이너. 태그가 아니라 digest 로 고정한다 (amd64·arm64 를 함께 담은 목록의 digest, alpine:3.23).
# 이 컨테이너는 apk 를 돌리는 도구일 뿐이고, 게스트에 들어가는 패키지는 ALPINE_BRANCH 저장소에서 받는다 (서명은 apk 가 검사).
BUILDER_IMAGE=${BUILDER_IMAGE:-alpine@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2}
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mkdir -p "${1:-$HERE/dist}" && cd "${1:-$HERE/dist}" && pwd)
KERNEL_DIR=$(mkdir -p "${KERNEL_DIR:-$OUT/kernel}" && cd "${KERNEL_DIR:-$OUT/kernel}" && pwd)

case "$ARCH" in
  x86_64 | amd64) PLATFORM=linux/amd64 ;;
  aarch64 | arm64) PLATFORM=linux/arm64 ;;
  *) echo "지원하지 않는 구조: $ARCH" >&2; exit 1 ;;
esac

if command -v sha256sum >/dev/null 2>&1; then SHA256=sha256sum; else SHA256="shasum -a 256"; fi

# 커널: 재료의 해시가 KERNEL_DIR/inputs.sha256 과 같으면 있는 것을 쓴다 (CI 는 이 폴더를 캐시한다)
inputs=$(cd "$HERE/kernel" && cat kernel.env trim.config irisbox.config build-apk.sh | $SHA256 | cut -d' ' -f1)
inputs="$inputs $BUILDER_IMAGE $ALPINE_BRANCH $PLATFORM"
if [ "$(cat "$KERNEL_DIR/inputs.sha256" 2>/dev/null)" != "$inputs" ] || ! ls "$KERNEL_DIR"/linux-*.apk >/dev/null 2>&1; then
  rm -rf "${KERNEL_DIR:?}"/*
  docker run --rm --platform "$PLATFORM" \
    -e ALPINE_BRANCH="$ALPINE_BRANCH" -e ALPINE_MIRROR="$ALPINE_MIRROR" \
    -v "$HERE/kernel:/k:ro" -v "$KERNEL_DIR:/out" \
    "$BUILDER_IMAGE" sh -c 'sh /k/build-apk.sh && chown -R '"$(id -u):$(id -g)"' /out'
  echo "$inputs" > "$KERNEL_DIR/inputs.sha256"
fi

docker run --rm --platform "$PLATFORM" \
  -e ALPINE_BRANCH="$ALPINE_BRANCH" -e ALPINE_MIRROR="$ALPINE_MIRROR" -e ROOTFS_SIZE="$ROOTFS_SIZE" \
  -e OWNER="$(id -u):$(id -g)" \
  -v "$HERE/rootfs:/overlay:ro" -v "$HERE/provision.sh:/provision.sh:ro" -v "$KERNEL_DIR:/kernel:ro" -v "$OUT:/out" \
  "$BUILDER_IMAGE" /bin/sh /provision.sh

qemu-img convert -f raw -O qcow2 -c "$OUT/rootfs.img" "$OUT/rootfs.qcow2"
rm -f "$OUT/rootfs.img"
(cd "$OUT" && $SHA256 vmlinuz initramfs rootfs.qcow2 > SHA256SUMS && ls -l && cat SHA256SUMS)
