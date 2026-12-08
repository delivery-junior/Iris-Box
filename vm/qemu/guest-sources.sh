#!/bin/sh
# 게스트 이미지에 든 Alpine 패키지의 소스를 그 판 그대로 모은다 (GPL 소스 제공). alpine 컨테이너 안에서 실행한다.
#
#   vm/qemu/guest-sources.sh <출력 폴더> <guest-srclist-*.txt>...
#
# 목록(guest-srclist.py 의 출력)의 각 줄 = 패키지를 만든 aports 의 APKBUILD(origin)·판·aports 커밋.
# 각 origin 마다
#   1. 그 커밋의 aports 폴더(APKBUILD 와 패치)를 git 으로 받고 (기본: GitHub 미러), APKBUILD 의 판이 목록과 같은지 확인한다
#   2. abuild 로 APKBUILD 의 source= 를 받는다 (Alpine 의 distfiles 미러를 먼저, 없으면 원래 주소) — sha512sums 로 확인한다
# 게스트 커널(linux-irisbox)은 Alpine 패키지가 아니라 vm/guest/kernel/ 이 linux-lts 의 APKBUILD 로 빌드한 것이다.
# 그 줄은 linux-lts 폴더(같은 aports 커밋)를 받고, 거기에 더한 것(KERNEL_DIR = vm/guest/kernel 의 설정 조각·빌드 스크립트)과
# 빌드의 입력 설정·최종 설정(목록 옆의 kernel-input-config-<구조>·kernel-config-<구조>, 있으면)을 iris-box/ 에 함께 둔다.
# 출력: iris-box-guest-<판>-sources.tar (압축하지 않음 — 안의 소스 묶음이 이미 압축돼 있다)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=qemu.env
. "$HERE/qemu.env"
OUT=$(mkdir -p "${1:?출력 폴더}" && cd "$1" && pwd)
shift
[ "$#" -gt 0 ] || { echo "목록 파일이 없습니다" >&2; exit 1; }
: "${ALPINE_BRANCH:?ALPINE_BRANCH (예: v3.23)}"
# aports 의 GitHub 미러 (gitlab.alpinelinux.org 는 자동 요청을 막는다 — HTTP 418). 커밋 해시로 받으므로 내용은 같다
APORTS_GIT=${APORTS_GIT:-https://github.com/alpinelinux/aports.git}
export DISTFILES_MIRROR="https://distfiles.alpinelinux.org/distfiles/$ALPINE_BRANCH"

apk add --no-cache -q abuild curl tar git

NAME="iris-box-guest-$GUEST_VERSION-sources"
DEST="$OUT/$NAME"
TMP=$(mktemp -d)
mkdir -p "$DEST"
git init -q "$TMP/aports"
git -C "$TMP/aports" remote add origin "$APORTS_GIT"
cp "$@" "$DEST/"
# 한 줄 = origin 판 커밋 구조. 구조는 목록 파일 이름(guest-srclist-<구조>.txt)에서 온다.
# 같은 origin 이라도 구조마다 판·커밋이 다를 수 있어 폴더를 <repo>/<origin>-<판> 으로 나누고,
# APKBUILD 의 source= 가 구조마다 다를 수 있어 구조마다 따로 받는다(CHOST 로 abuild 의 CARCH 를 정한다).
for list in "$@"; do
  arch=$(basename "$list" .txt)
  arch=${arch#guest-srclist-}
  case "$arch" in x86_64 | aarch64) ;; *) echo "목록 파일 이름에서 구조를 알 수 없음: $list" >&2; exit 1 ;; esac
  while read -r origin version commit _pkgs; do echo "$origin $version $commit $arch"; done < "$list"
done | sort -u > "$TMP/want"
echo "소스를 모을 (origin, 판, 구조): $(wc -l < "$TMP/want")"

while read -r origin version commit arch; do
  target=
  for repo in main community; do
    if [ -d "$DEST/$repo/$origin-$version" ]; then target="$DEST/$repo/$origin-$version"; break; fi
  done
  if [ -z "$target" ]; then
    # aports 의 그 커밋을 git 으로 받는다 (커밋 해시가 내용을 고정한다). 필요한 폴더의 파일만 받는다(blob:none)
    git -C "$TMP/aports" cat-file -e "$commit^{commit}" 2>/dev/null ||
      git -C "$TMP/aports" fetch -q --depth 1 --filter=blob:none origin "$commit"
    got=
    # 우리가 빌드한 커널은 linux-lts 의 APKBUILD 를 FLAVOR 로 빌드한 것이다
    from=$origin
    case "$origin" in linux-irisbox) from=linux-lts ;; esac
    for repo in main community; do
      if git -C "$TMP/aports" cat-file -e "$commit:$repo/$from/APKBUILD" 2>/dev/null; then got="$repo"; break; fi
    done
    [ -n "$got" ] || { echo "aports 에서 찾지 못함: $from ($commit)" >&2; exit 1; }
    rm -rf "$TMP/a"
    mkdir -p "$TMP/a"
    git -C "$TMP/aports" archive "$commit" "$got/$from" | tar -x -C "$TMP/a"
    dir="$TMP/a/$got/$from/APKBUILD"
    target="$DEST/$got/$origin-$version"
    mkdir -p "$target"
    cp -a "$(dirname "$dir")"/. "$target/"
    echo "$commit" > "$target/.aports-commit"
  fi
  # 같은 판인데 커밋이 다르면 같은 폴더에 섞이지 않게 멈춘다
  [ "$(cat "$target/.aports-commit")" = "$commit" ] || { echo "$origin $version: aports 커밋이 구조마다 다름" >&2; exit 1; }
  # APKBUILD 의 판이 설치된 판과 같아야 한다 (같은 커밋이면 같다 — 다르면 멈춘다)
  have=$(cd "$target" && sh -c '. ./APKBUILD >/dev/null 2>&1; echo "$pkgver-r$pkgrel"')
  [ "$have" = "$version" ] || { echo "$origin: APKBUILD 판 $have != 설치된 판 $version" >&2; exit 1; }
  echo "${target#"$DEST"/} ($commit, $arch)"
  (cd "$target" && CHOST="$arch-alpine-linux-musl" SRCDEST="$target" abuild -F fetch verify)
  if [ "$origin" = linux-irisbox ]; then
    : "${KERNEL_DIR:?linux-irisbox 의 소스에는 KERNEL_DIR(vm/guest/kernel)이 필요합니다}"
    mkdir -p "$target/iris-box"
    cp "$KERNEL_DIR"/* "$target/iris-box/"
    # build-apk.sh 가 만든 입력 설정(펼친 lts.<구조>.config + trim.config + irisbox.config)과 빌드된 최종 설정
    for list in "$@"; do
      input="$(dirname "$list")/kernel-input-config-$arch"
      built="$(dirname "$list")/kernel-config-$arch"
      if [ -f "$input" ]; then cp "$input" "$target/iris-box/irisbox.$arch.config"; fi
      if [ -f "$built" ]; then cp "$built" "$target/iris-box/config-irisbox-$arch"; fi
    done
  fi
done < "$TMP/want"

{
  echo "$NAME — 게스트 이미지(iris-box-guest-$GUEST_VERSION-*)에 든 Alpine Linux $ALPINE_BRANCH 패키지의 소스."
  echo
  echo "<repo>/<origin>-<판>/ 폴더마다: 그 패키지를 빌드한 aports 커밋(.aports-commit)의 APKBUILD·패치"
  echo "(alpine/aports — GitHub 미러 github.com/alpinelinux/aports 에서 커밋 해시로 받음)와, 두 구조(x86_64·aarch64) 각각의 APKBUILD source= 파일(sha512sums 로 확인)."
  echo "어느 패키지가 어느 origin 에서 왔는지는 guest-srclist-<구조>.txt."
  echo "파일이 없는 메타 패키지(alpine-base, linux-firmware-none 등)는 배포하는 바이너리가 없어 뺐다."
  echo "커널 linux-irisbox 는 main/linux-irisbox-<판>/ 이다: Alpine linux-lts 의 APKBUILD·패치·커널 소스 그대로에,"
  echo "lts.<구조>.config 를 펼친 뒤 iris-box/ 의 설정 조각(trim.config — 끄는 드라이버, irisbox.config — 더하는 것)을 붙인"
  echo "irisbox.<구조>.config 로 FLAVOR=irisbox 빌드한 것 (iris-box/build-apk.sh, iris-box/kernel.env)."
  echo "빌드된 최종 설정은 iris-box/config-irisbox-<구조>."
  echo "Iris-Box 가 얹은 파일(vm/guest/rootfs/)과 빌드 스크립트는 iris-box-qemu-build-scripts.tar.gz 에 있다."
} > "$DEST/README.txt"

(cd "$OUT" && tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -cf "$NAME.tar" "$NAME")
rm -rf "$DEST" "$TMP"
ls -l "$OUT/$NAME.tar"
