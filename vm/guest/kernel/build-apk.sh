#!/bin/sh
# 게스트 커널 패키지(linux-irisbox)를 만든다. alpine 컨테이너 안에서 실행된다 (vm/guest/build.sh 가 부른다).
#   /k = vm/guest/kernel (읽기 전용), /out = 출력 폴더
#
# 1. kernel.env 의 aports 커밋에서 main/linux-lts 폴더(APKBUILD·패치·설정)를 git 으로 받는다 (커밋 해시가 내용을 고정한다)
# 2. 원래 source= (커널 소스 묶음·패치)를 받아 APKBUILD 의 sha512sums 로 확인한다
# 3. irisbox.<구조>.config 를 만든다: lts.<구조>.config 를 그 커널 소스로 olddefconfig 해 펼친 것 + trim.config(끄는 것)
#    + irisbox.config(더하는 것). 먼저 펼치는 까닭: Alpine 설정은 savedefconfig(기본값과 다른 줄만)라 다른 기능이 select 해서
#    켜져 있던 것(INET·UNIX·NETDEVICES 등)이 줄에 없다. 펼치지 않고 끄면 그 select 가 사라지면서 함께 꺼진다.
#    같은 소스로 한 번 더 olddefconfig 해 최종 설정을 미리 확인하고(아래 4), 빌드는 APKBUILD 가 열어 둔 FLAVOR=irisbox 로
#    그 설정 하나만 한다 (패키지 이름 linux-irisbox, /boot/vmlinuz-irisbox)
# 4. 설정 확인 (빌드 전에 한 번, 빌드된 .config 로 한 번): MUST_Y 는 =y, MUST_YM 은 =y 또는 =m,
#    trim.config 에서 끈 것은 꺼져 있어야 한다 (다른 기능이 select 해 다시 켜지면 멈춘다 — 조각이 실제와 어긋나지 않게)
# 출력: linux-irisbox-<판>.apk, config-irisbox-<구조> (빌드에 쓴 최종 .config), irisbox.<구조>.config (빌드의 입력 설정), kernel.release
set -eu
# shellcheck source=kernel.env
. /k/kernel.env
: "${ALPINE_BRANCH:?}" "${ALPINE_MIRROR:?}"
APORTS_GIT=${APORTS_GIT:-https://github.com/alpinelinux/aports.git}
export DISTFILES_MIRROR="https://distfiles.alpinelinux.org/distfiles/$ALPINE_BRANCH"

printf '%s\n' "$ALPINE_MIRROR/$ALPINE_BRANCH/main" "$ALPINE_MIRROR/$ALPINE_BRANCH/community" > /etc/apk/repositories
apk add --no-cache -q abuild build-base git tar

W=$(mktemp -d)
git init -q "$W/aports"
git -C "$W/aports" remote add origin "$APORTS_GIT"
git -C "$W/aports" fetch -q --depth 1 --filter=blob:none origin "$APORTS_COMMIT"
mkdir -p "$W/tree"
git -C "$W/aports" archive "$APORTS_COMMIT" main/linux-lts | tar -x -C "$W/tree"
D="$W/tree/main/linux-lts"
have=$(cd "$D" && sh -c '. ./APKBUILD >/dev/null 2>&1; echo "$pkgver-r$pkgrel"')
[ "$have" = "$LINUX_VERSION" ] || { echo "APKBUILD 판 $have != kernel.env 의 $LINUX_VERSION" >&2; exit 1; }

CARCH=$(apk --print-arch)
case "$CARCH" in
  x86_64) KARCH=x86_64 ;;
  aarch64) KARCH=arm64 ;;
  *) echo "지원하지 않는 구조: $CARCH" >&2; exit 1 ;;
esac
cd "$D"
abuild -F fetch verify

# 빌드에 필요한 패키지 (abuild 의 -r 대신 직접 — 컨테이너의 root 로 돈다)
# shellcheck disable=SC2046
apk add --no-cache -q $(sh -c '. ./APKBUILD >/dev/null 2>&1; echo "$makedepends"')

# 꼭 켜져 있어야 하는 것. MUST_Y 는 커널 안(=y)에 있어야 한다 — 안드로이드 컨테이너 안에서는 모듈을 올릴 수 없고,
# 장치 파일(/dev/dma_heap·/dev/fuse 등)은 podman 이 컨테이너를 만들 때의 것만 넘어가므로 모듈을 올리는 순서에 기대지 않는다.
MUST_Y="DMABUF_HEAPS DMABUF_HEAPS_SYSTEM DMA_SHARED_BUFFER ANDROID_BINDER_IPC ANDROID_BINDERFS FUSE_FS FUSE_PASSTHROUGH"
# =y 또는 =m. 게스트 2(linux-lts 그대로)에서 안드로이드를 켜 둔 채 올라와 있던 모듈(x86_64·aarch64 의 lsmod)과,
# provision.sh·android-up·podman 이 쓰는 기능. 앞의 것은 그 모듈이 속한 설정 이름이다.
MUST_YM="VIRTIO_PCI VIRTIO_MMIO VIRTIO_BLK VIRTIO_NET VIRTIO_CONSOLE HW_RANDOM_VIRTIO FW_CFG_SYSFS
  VSOCKETS VIRTIO_VSOCKETS VSOCKETS_LOOPBACK
  EXT4_FS OVERLAY_FS BLK_DEV_LOOP CONFIGFS_FS BINFMT_MISC SQUASHFS EROFS_FS TMPFS
  UNIX INET IPV6 PACKET TUN VETH BRIDGE NETFILTER_NETLINK NETFILTER_NETLINK_LOG NETFILTER_NETLINK_QUEUE
  NF_TABLES IP_NF_IPTABLES IP6_NF_IPTABLES NETFILTER_XT_MATCH_BPF NETFILTER_XT_MATCH_OWNER
  NET_KEY XFRM_USER XFRM_INTERFACE INET_DIAG INET_TCP_DIAG INET_UDP_DIAG NET_SCH_INGRESS
  NAMESPACES USER_NS PID_NS NET_NS CGROUPS MEMCG CGROUP_BPF BPF_SYSCALL SECCOMP SECCOMP_FILTER PSI MEMFD_CREATE"
check_config() {
  bad=0
  for opt in $MUST_Y; do
    grep -qx "CONFIG_$opt=y" "$1" || { echo "$1: CONFIG_$opt=y 가 아닙니다" >&2; bad=1; }
  done
  for opt in $MUST_YM; do
    grep -Eqx "CONFIG_$opt=(y|m)" "$1" || { echo "$1: CONFIG_$opt 가 꺼져 있습니다" >&2; bad=1; }
  done
  for opt in $(sed -n 's/^# CONFIG_\([A-Za-z0-9_]*\) is not set$/\1/p' /k/trim.config); do
    if grep -Eqx "CONFIG_$opt=(y|m)" "$1"; then echo "$1: trim.config 에서 끈 CONFIG_$opt 가 켜져 있습니다 (다른 기능이 select)" >&2; bad=1; fi
  done
  return "$bad"
}

# 3. 설정 만들기: 원래 소스(패치 적용)를 한 번 풀어 펼치고, 확인한 뒤 지운다 (빌드는 abuild 가 다시 푼다)
abuild -F unpack prepare
set -- src/linux-*/
if [ "$#" != 1 ] || [ ! -f "$1/Makefile" ]; then echo "커널 소스 폴더를 하나로 찾지 못했습니다: $*" >&2; exit 1; fi
ksrc=$1
cfg="$FLAVOR.$CARCH.config"
mkdir -p "$W/expand" "$W/check"
cp "lts.$CARCH.config" "$W/expand/.config"
make -s -C "$ksrc" O="$W/expand" ARCH="$KARCH" olddefconfig
cat "$W/expand/.config" /k/trim.config /k/irisbox.config > "$cfg"
cp "$cfg" "$W/check/.config"
# 뒤 줄이 앞 줄을 덮는다는 경고(override: reassigning)는 trim.config·irisbox.config 줄 수만큼 나오는 정상 동작이라 감춘다
make -s -C "$ksrc" O="$W/check" ARCH="$KARCH" olddefconfig 2> "$W/check.log" || { cat "$W/check.log" >&2; exit 1; }
grep -v 'warning: override: reassigning to symbol' "$W/check.log" >&2 || true
check_config "$W/check/.config"
echo "모듈(=m): linux-lts $(grep -c '=m$' "$W/expand/.config") → irisbox $(grep -c '=m$' "$W/check/.config")"
rm -rf src

sum=$(sha512sum "$cfg")
# sha512sums="…" 의 닫는 따옴표 줄 앞에 새 설정의 해시를 넣는다
awk -v line="$sum" '
  /^sha512sums="/ { inside = 1 }
  inside && $0 == "\"" { print line; inside = 0 }
  { print }
' APKBUILD > APKBUILD.new
mv APKBUILD.new APKBUILD
grep -qF "$sum" APKBUILD

# 패키지 서명 키: 이 빌드에서만 쓰고 버린다 (게스트는 이 파일 하나만 --allow-untrusted 로 설치한다).
# 공개 키는 이 컨테이너의 /etc/apk/keys 에도 넣는다 — abuild 가 마지막에 만드는 저장소 색인이 서명을 확인한다
# (abuild-keygen -i 는 doas 를 불러 컨테이너에서는 쓸 수 없다)
abuild-keygen -a -n
cp "$HOME"/.abuild/*.rsa.pub /etc/apk/keys/
# 시각·사용자·호스트 이름을 고정한다 (커널 판 문자열과 패키지에 남는 값). 커밋 = 바탕 aports 커밋
export FLAVOR SOURCE_DATE_EPOCH ABUILD_LAST_COMMIT="$APORTS_COMMIT" KBUILD_BUILD_USER=iris-box KBUILD_BUILD_HOST=iris-box
# -K: 빌드 폴더(src/)를 지우지 않는다 — 아래에서 최종 .config 를 읽는다
abuild -F -d -K -P "$W/packages"

conf="src/build-$FLAVOR.$CARCH/.config"
check_config "$conf"

apk_file=$(find "$W/packages" -name "linux-$FLAVOR-$LINUX_VERSION.apk")
[ -n "$apk_file" ] || { echo "linux-$FLAVOR-$LINUX_VERSION.apk 를 찾지 못했습니다" >&2; exit 1; }
cp "$apk_file" /out/
cp "$conf" "/out/config-$FLAVOR-$CARCH"
cp "$cfg" "/out/$cfg"
make -s -C "src/build-$FLAVOR.$CARCH" kernelrelease > /out/kernel.release
ls -l /out
cat /out/kernel.release
