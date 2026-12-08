#!/usr/bin/env bash
# vm/guest/build.sh 의 출력 폴더를 앱이 받는 묶음 하나로 만든다.
#   vm/qemu/guest-pack.sh <build.sh 출력 폴더> <x86_64|aarch64> <출력 폴더>
# 출력: iris-box-guest-<판>-<구조>.tar.gz (+ .sha256). 안에 vmlinuz, initramfs, rootfs.qcow2, manifest.txt, SHA256SUMS, NOTICE.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=qemu.env
. "$HERE/qemu.env"
SRC=$(cd "${1:?build.sh 출력 폴더}" && pwd)
ARCH=${2:?x86_64 또는 aarch64}
mkdir -p "${3:?출력 폴더}"
OUT=$(cd "$3" && pwd)
NAME="iris-box-guest-$GUEST_VERSION-$ARCH"
STAGE=$(mktemp -d)/$NAME
mkdir -p "$STAGE"
for f in vmlinuz initramfs rootfs.qcow2 manifest.txt SHA256SUMS; do cp "$SRC/$f" "$STAGE/"; done
# initramfs 는 mkinitfs 가 0600 으로 만든다. 앱이 읽을 수 있으면 되므로 묶음에서는 0644 로 둔다
chmod 644 "$STAGE"/*
BRANCH=$(sed -n 's/^alpine-release-\([0-9]*\.[0-9]*\)\..*/\1/p' "$STAGE/manifest.txt")
cat > "$STAGE/NOTICE" <<NOTICE
$NAME — Iris-Box vm driver guest image (https://github.com/delivery-junior/Iris-Box, vm/guest/)

Built by vm/guest/build.sh from Alpine Linux $BRANCH packages (signed by Alpine, verified by apk).
The kernel (linux-irisbox) is built by vm/guest/kernel/ from the Alpine linux-lts APKBUILD, sources and patches,
with two config fragments added: vm/guest/kernel/trim.config (hardware drivers QEMU never offers, turned off)
and vm/guest/kernel/irisbox.config (dma-buf heaps, FUSE built in).
The package list with exact versions is in manifest.txt. Main licences: Linux kernel GPL-2.0-only,
busybox GPL-2.0-only, e2fsprogs GPL-2.0, podman Apache-2.0, qemu-guest-agent GPL-2.0.
Sources of these exact versions (the aports APKBUILD and patches at the commit each package was built from,
and every source= file; for the kernel also the config fragment, build script and final .config)
are published next to this file in the same GitHub release:
iris-box-guest-$GUEST_VERSION-sources.tar. Upstream: https://gitlab.alpinelinux.org/alpine/aports

Iris-Box files added on top (vm/guest/rootfs/) are MIT. 딜리버리 막내 · Iris-Box is not affiliated with Alpine Linux.
NOTICE
python3 -I "$HERE/pack.py" "$STAGE" "$OUT/$NAME.tar.gz"
if command -v sha256sum >/dev/null 2>&1; then SUM=sha256sum; else SUM="shasum -a 256"; fi
(cd "$OUT" && $SUM "$NAME.tar.gz" > "$NAME.tar.gz.sha256" && cat "$NAME.tar.gz.sha256")
