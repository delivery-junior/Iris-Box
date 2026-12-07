#!/usr/bin/env bash
# QEMU 묶음에 함께 넣은 라이브러리(-bom.txt)의 소스를 그 패키지 관리자에서 받아 tar 하나로 묶는다.
# glib(LGPL-2.1+) 처럼 소스 제공 의무가 있는 것이 섞여 있어서, 라이선스를 가리지 않고 모두 받는다.
#
#   vm/qemu/third-party-sources.sh <출력 폴더>      (build.sh 를 돌린 같은 컴퓨터에서)
#
# Linux: apt-get source (deb-src 가 켜져 있어야 한다) · macOS: brew fetch --build-from-source ·
# Windows(MSYS2): repo.msys2.org/mingw/sources 의 그 판 소스 묶음.
set -euo pipefail
OUT=$(cd "${1:?출력 폴더}" && pwd)
BOM=$(ls "$OUT"/qemu-*-bom.txt | head -n1)
NAME=$(basename "$BOM" -bom.txt)
PLATFORM_ARCH=${NAME#qemu-*-irisbox.*-}
DIR=$(mktemp -d)/third-party-sources-$PLATFORM_ARCH
mkdir -p "$DIR"
cp "$BOM" "$DIR/"

case "$(uname -s)" in
  Linux)
    # 4번째 칸: source=<소스 패키지>=<판>
    for src in $(grep -v '^#' "$BOM" | awk -F'\t' '{ sub(/^source=/, "", $4); print $4 }' | sort -u); do
      (cd "$DIR" && apt-get source --download-only "$src")
    done
    ;;
  Darwin)
    for formula in $(grep -v '^#' "$BOM" | awk -F'\t' '{ print $2 }' | sort -u); do
      brew fetch --build-from-source --force "$formula" >/dev/null
      cp "$(brew --cache --build-from-source "$formula")" "$DIR/"
    done
    ;;
  MINGW* | MSYS* | UCRT64*)
    for pkg in $(grep -v '^#' "$BOM" | awk -F'\t' '{ print $2 }' | sort -u); do
      ver=$(pacman -Q "$pkg" | cut -d' ' -f2)
      # 나눠 만든 패키지(gcc-libs 등)는 만든 꾸러미(%BASE%) 이름으로 소스가 올라 있다
      base=$(sed -n '/^%BASE%$/{n;p;}' "/var/lib/pacman/local/$pkg-$ver/desc")
      ok=
      for ext in zst gz; do
        if curl -fsSL --retry 3 -o "$DIR/$base-$ver.src.tar.$ext" "https://repo.msys2.org/mingw/sources/$base-$ver.src.tar.$ext"; then ok=1; break; fi
      done
      [ -n "$ok" ] || { echo "소스를 찾지 못했습니다: $pkg $ver ($base)" >&2; exit 1; }
    done
    ;;
  *)
    echo "지원하지 않는 운영체제: $(uname -s)" >&2
    exit 1
    ;;
esac
# 목록의 라이브러리마다 소스 파일이 하나 이상 있어야 한다 (목록만 든 묶음을 내지 않게)
if [ "$(find "$DIR" -type f ! -name '*-bom.txt' | wc -l)" -eq 0 ]; then
  echo "받은 소스가 없습니다" >&2
  exit 1
fi
ls -l "$DIR"
tar -cf "$OUT/third-party-sources-$PLATFORM_ARCH.tar" -C "$(dirname "$DIR")" "$(basename "$DIR")"
