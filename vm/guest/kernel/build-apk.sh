#!/bin/sh
# 게스트 커널 패키지(linux-irisbox)를 만든다. alpine 컨테이너 안에서 실행된다 (vm/guest/build.sh 가 부른다).
#   /k = vm/guest/kernel (읽기 전용), /out = 출력 폴더
#
# 1. kernel.env 의 aports 커밋에서 main/linux-lts 폴더(APKBUILD·패치·설정)를 git 으로 받는다 (커밋 해시가 내용을 고정한다)
# 2. 원래 source= (커널 소스 묶음·패치)를 받아 APKBUILD 의 sha512sums 로 확인한다
# 3. irisbox.<구조>.config = lts.<구조>.config + irisbox.config 를 만들어 sha512sums 에 더하고,
#    APKBUILD 가 열어 둔 FLAVOR=irisbox 로 그 설정 하나만 빌드한다 (패키지 이름 linux-irisbox, /boot/vmlinuz-irisbox)
# 4. 빌드된 .config 에 꼭 있어야 하는 값(dma-buf heap, binder)이 그대로 켜졌는지 확인한다
# 출력: linux-irisbox-<판>.apk, config-irisbox-<구조> (빌드에 쓴 최종 .config), kernel.release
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
cd "$D"
abuild -F fetch verify

cfg="$FLAVOR.$CARCH.config"
cat "lts.$CARCH.config" /k/irisbox.config > "$cfg"
sum=$(sha512sum "$cfg")
# sha512sums="…" 의 닫는 따옴표 줄 앞에 새 설정의 해시를 넣는다
awk -v line="$sum" '
  /^sha512sums="/ { inside = 1 }
  inside && $0 == "\"" { print line; inside = 0 }
  { print }
' APKBUILD > APKBUILD.new
mv APKBUILD.new APKBUILD
grep -qF "$sum" APKBUILD

# 빌드에 필요한 패키지 (abuild 의 -r 대신 직접 — 컨테이너의 root 로 돈다)
# shellcheck disable=SC2046
apk add --no-cache -q $(sh -c '. ./APKBUILD >/dev/null 2>&1; echo "$makedepends"')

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
for opt in DMABUF_HEAPS DMABUF_HEAPS_SYSTEM DMA_SHARED_BUFFER ANDROID_BINDER_IPC ANDROID_BINDERFS; do
  grep -qx "CONFIG_$opt=y" "$conf" || { echo "빌드된 설정에 CONFIG_$opt=y 가 없습니다" >&2; exit 1; }
done

apk_file=$(find "$W/packages" -name "linux-$FLAVOR-$LINUX_VERSION.apk")
[ -n "$apk_file" ] || { echo "linux-$FLAVOR-$LINUX_VERSION.apk 를 찾지 못했습니다" >&2; exit 1; }
cp "$apk_file" /out/
cp "$conf" "/out/config-$FLAVOR-$CARCH"
make -s -C "src/build-$FLAVOR.$CARCH" kernelrelease > /out/kernel.release
ls -l /out
cat /out/kernel.release
