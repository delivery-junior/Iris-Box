#!/usr/bin/env bash
# Iris-Box vm 드라이버가 내려받는 QEMU 묶음을 만든다. 사용자가 QEMU 를 직접 설치하지 않게 하려는 것이다.
#
#   vm/qemu/build.sh <출력 폴더>
#
# 이 컴퓨터의 운영체제·CPU 구조용 묶음 하나를 만든다 (교차 빌드는 하지 않는다):
#   Linux x86_64·aarch64 → qemu-system-x86_64 / qemu-system-aarch64 (KVM), macOS arm64·x86_64 (HVF),
#   Windows x64 (MSYS2 UCRT64 셸 안에서, WHPX).
# 출력: <출력 폴더>/qemu-<판>-irisbox.<개정>-<os>-<arch>.tar.gz 와 그 .sha256, 같은 이름의 -bom.txt(함께 넣은 라이브러리 목록).
#
# 묶음에는 qemu-system-<구조> 와 qemu-img, 그 둘이 쓰는 공유 라이브러리, 게스트를 켜는 데 필요한 펌웨어만 넣는다.
# 화면(SDL·GTK·cocoa)·문서·다른 구조의 에뮬레이터는 넣지 않는다. 소스는 공식 릴리스 묶음(qemu.env 의 SHA-256 으로 확인)을
# 고치지 않고 쓴다 — 이 저장소에는 QEMU 패치가 없다.
#
# 필요한 것 (CI 는 .github/workflows/qemu.yml 이 설치한다):
#   Linux:   ubuntu 22.04 의 build-essential ninja-build python3-venv pkg-config libglib2.0-dev libslirp-dev libfdt-dev patchelf
#   macOS:   Xcode 명령행 도구, Homebrew 의 glib libslirp dtc ninja pkgconf
#   Windows: MSYS2 UCRT64 의 toolchain glib2 libslirp dtc ninja python pkgconf
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=qemu.env
. "$HERE/qemu.env"
OUT_ARG=${1:?출력 폴더를 주세요: vm/qemu/build.sh <출력 폴더>}
mkdir -p "$OUT_ARG"
OUT=$(cd "$OUT_ARG" && pwd)
WORK=${WORK:-$(mktemp -d)}
mkdir -p "$WORK"
JOBS=${JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)}

case "$(uname -s)" in
  Linux) OS=linux ;;
  Darwin) OS=darwin ;;
  MINGW64* | MSYS* | UCRT64* | MINGW*) OS=win32 ;;
  *) echo "지원하지 않는 운영체제: $(uname -s)" >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) ARCH=x64 TARGET=x86_64 ;;
  arm64 | aarch64) ARCH=arm64 TARGET=aarch64 ;;
  *) echo "지원하지 않는 CPU 구조: $(uname -m)" >&2; exit 1 ;;
esac
if [ "$OS" = win32 ] && [ "$ARCH" != x64 ]; then
  echo "Windows 는 x64 만 만듭니다" >&2
  exit 1
fi

NAME="qemu-$QEMU_VERSION-irisbox.$IRISBOX_REVISION-$OS-$ARCH"
EXE=
[ "$OS" = win32 ] && EXE=.exe

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

# ── 소스 ─────────────────────────────────────────────────────────────────────
TARBALL="$WORK/qemu-$QEMU_VERSION.tar.xz"
if [ ! -f "$TARBALL" ]; then
  curl -fsSL --retry 3 -o "$TARBALL.part" "$QEMU_URL"
  mv "$TARBALL.part" "$TARBALL"
fi
GOT=$(sha256 "$TARBALL")
if [ "$GOT" != "$QEMU_SHA256" ]; then
  echo "QEMU 소스의 SHA-256 이 다릅니다: $GOT (기대: $QEMU_SHA256)" >&2
  exit 1
fi
rm -rf "$WORK/src" "$WORK/build" "$WORK/destdir" "$WORK/pkg" "$WORK/py"
mkdir -p "$WORK/src"
# roms/(펌웨어 소스 — 미리 빌드한 pc-bios/ 를 쓴다)와 tests/lcitool/libvirt-ci 는 빌드에 쓰지 않는다. 그 안의 심볼릭 링크를
# MSYS2 의 tar 가 만들지 못해 Windows 에서 실패하므로 풀지 않는다. 배포하는 소스 묶음은 이 파일 그대로다.
tar -xJf "$TARBALL" -C "$WORK/src" --exclude="qemu-$QEMU_VERSION/roms" --exclude="qemu-$QEMU_VERSION/tests/lcitool/libvirt-ci"
SRC="$WORK/src/qemu-$QEMU_VERSION"

# ── 설정과 빌드 ───────────────────────────────────────────────────────────────
# --without-default-features: 선택 기능을 모두 끄고 아래에서 필요한 것만 켠다.
#   tools: qemu-img · slirp: 사용자 모드 네트워크(-netdev user, 포트 전달) · fdt: aarch64 virt 머신의 장치 트리
# --disable-download: 빠진 의존성을 인터넷(git)에서 받아 오지 않는다. 쓰는 것은 모두 위 패키지 관리자에서 온다.
PREFIX=/opt/iris-box-qemu
CONFIGURE=(
  --prefix="$PREFIX"
  --target-list="$TARGET-softmmu"
  --without-default-features
  --disable-download
  --disable-docs
  --disable-werror
  --enable-tools
  --enable-slirp
)
[ "$TARGET" = aarch64 ] && CONFIGURE+=(--enable-fdt=system)
case "$OS" in
  linux) CONFIGURE+=(--enable-kvm) ;;
  darwin)
    # libfdt 는 pkg-config 없이 찾으므로(meson 의 find_library) Homebrew 폴더를 알려 준다
    BREW=$(brew --prefix)
    CONFIGURE+=(--enable-hvf --extra-cflags="-I$BREW/include" --extra-ldflags="-L$BREW/lib")
    ;;
  win32) CONFIGURE+=(--enable-whpx) ;;
esac

# configure 가 만드는 파이썬 venv 는 내려받기를 끄면(--disable-download) setuptools·wheel 이 이미 있어야 한다.
# 시스템 파이썬을 건드리지 않게 따로 venv 를 만들고 해시를 고정해 넣는다.
python3 -m venv "$WORK/py"
PY="$WORK/py/bin/python3"
[ -x "$PY" ] || PY="$WORK/py/Scripts/python.exe"
"$PY" -m pip install --quiet --disable-pip-version-check --only-binary=:all: --require-hashes -r "$HERE/requirements-build.txt"
CONFIGURE+=(--python="$PY")

mkdir -p "$WORK/build"
(cd "$WORK/build" && "$SRC/configure" "${CONFIGURE[@]}")
make -C "$WORK/build" -j"$JOBS"
make -C "$WORK/build" install DESTDIR="$WORK/destdir"

# ── 묶음에 넣을 것만 고르기 ───────────────────────────────────────────────────
# 설치 위치는 운영체제마다 조금 다르게 풀린다 (MSYS2 는 /opt 를 C:/msys64/opt 로 바꾼다). 파일 이름으로 찾는다.
# 묶음 모양: bin/ (실행 파일, Windows 는 DLL 도), lib/ (Linux·macOS 의 공유 라이브러리), 펌웨어 폴더.
# QEMU 는 relocatable 빌드(기본값)라 실행 파일 폴더에서 설치 때와 같은 상대 경로로 펌웨어를 찾는다 — 묶음을 어디에 풀어도 된다.
# 그 상대 경로는 운영체제마다 다르다: Linux·macOS 는 ../share/qemu, Windows 는 실행 파일 옆 share (QEMU 의 Windows 설치 모양).
# 그래서 펌웨어 폴더는 설치 결과의 상대 경로를 그대로 따른다 (Windows 묶음은 bin/share/).
BIN_IN=$(dirname "$(find "$WORK/destdir" -name "qemu-img$EXE" -type f | head -n1)")
DATA_IN=$(dirname "$(find "$WORK/destdir" -name efi-virtio.rom -type f | head -n1)")
DATA_REL=$(python3 -I -c 'import os, sys; print(os.path.relpath(sys.argv[2], sys.argv[1]).replace(os.sep, "/"))' "$BIN_IN" "$DATA_IN")
PKG_BIN="$WORK/pkg/$NAME/bin"
# 경로 이어 붙이기는 bash 로만 한다 (MSYS2 의 파이썬은 경로를 Windows 모양으로 바꿀 수 있다)
case "$DATA_REL" in
  .) PKG_DATA="$PKG_BIN" ;;
  ../*) PKG_DATA="$WORK/pkg/$NAME/${DATA_REL#../}" ;;
  *) PKG_DATA="$PKG_BIN/$DATA_REL" ;;
esac
case "/${PKG_DATA#"$WORK/pkg/$NAME/"}/" in */../* | */./*) echo "펌웨어 폴더가 묶음 밖을 가리킨다: $DATA_REL" >&2; exit 1 ;; esac
echo "펌웨어 폴더: bin/$DATA_REL"
mkdir -p "$PKG_BIN" "$PKG_DATA" "$WORK/pkg/$NAME/lib"
cp "$BIN_IN/qemu-system-$TARGET$EXE" "$BIN_IN/qemu-img$EXE" "$PKG_BIN/"

# 게스트를 커널 직접 부팅(-kernel)으로 켤 때 읽는 펌웨어. x86_64 q35: SeaBIOS + 커널 부팅용 옵션 ROM.
# 두 구조 모두 virtio-net-pci 가 efi-virtio.rom 을 읽는다. 펌웨어의 소스는 QEMU 소스 묶음의 roms/ 에 들어 있다.
FIRMWARE=(efi-virtio.rom)
[ "$TARGET" = x86_64 ] && FIRMWARE+=(bios-256k.bin linuxboot_dma.bin kvmvapic.bin)
for f in "${FIRMWARE[@]}"; do cp "$DATA_IN/$f" "$PKG_DATA/"; done

# ── 공유 라이브러리를 함께 넣고, 묶음 안에서 찾게 하기 ────────────────────────
BOM="$OUT/$NAME-bom.txt"
{
  echo "# $NAME — 함께 넣은 라이브러리 (파일 · 패키지 · 판). 소스는 같은 릴리스의 third-party-sources 에 있다."
  echo "# QEMU $QEMU_VERSION 소스: $QEMU_URL (sha256 $QEMU_SHA256)"
} > "$BOM"

case "$OS" in
  linux)
    # 모든 Linux 에 있는 glibc·libgcc 는 넣지 않는다 (glibc 2.35 이상 — Ubuntu 22.04 에서 빌드).
    skip='^(linux-vdso|linux-gate|ld-linux|libc\.so|libm\.so|libpthread\.so|libdl\.so|librt\.so|libresolv\.so|libgcc_s\.so|libutil\.so)'
    queue=("$PKG_BIN/qemu-system-$TARGET" "$PKG_BIN/qemu-img")
    while [ "${#queue[@]}" -gt 0 ]; do
      file=${queue[0]}
      queue=("${queue[@]:1}")
      while read -r soname path; do
        [ -n "$path" ] || continue
        if echo "$soname" | grep -Eq "$skip"; then continue; fi
        [ -f "$WORK/pkg/$NAME/lib/$soname" ] && continue
        # 심볼릭 링크를 따라가 진짜 파일을 soname 이름으로 복사한다 (묶음에는 링크를 넣지 않는다)
        cp -L "$path" "$WORK/pkg/$NAME/lib/$soname"
        chmod 644 "$WORK/pkg/$NAME/lib/$soname"
        pkg=$(dpkg -S "$(readlink -f "$path")" 2>/dev/null | head -n1 | cut -d: -f1 || true)
        [ -n "$pkg" ] || pkg=$(dpkg -S "$path" 2>/dev/null | head -n1 | cut -d: -f1 || true)
        ver=$(dpkg-query -W -f='${Version}' "$pkg" 2>/dev/null || echo '?')
        src=$(dpkg-query -W -f='${source:Package}=${source:Version}' "$pkg" 2>/dev/null || echo '?')
        printf '%s\t%s\t%s\tsource=%s\n' "$soname" "$pkg" "$ver" "$src" >> "$BOM"
        queue+=("$WORK/pkg/$NAME/lib/$soname")
      done < <(ldd "$file" | awk '/=>/ { print $1, $3 }')
    done
    # DT_RPATH(--force-rpath)는 그 파일이 부르는 라이브러리의 라이브러리까지 같은 폴더에서 찾게 한다
    for f in "$PKG_BIN"/*; do patchelf --force-rpath --set-rpath '$ORIGIN/../lib' "$f"; done
    for f in "$WORK/pkg/$NAME/lib"/*; do patchelf --force-rpath --set-rpath '$ORIGIN' "$f"; done
    ;;
  darwin)
    # /usr/lib·/System 밖(Homebrew)의 dylib 을 lib/ 로 복사하고 경로를 @executable_path·@loader_path 로 바꾼다.
    # install_name_tool 이 서명을 깨므로 모두 다시 임시 서명(ad-hoc)한다. 하드닝 런타임은 켜지 않는다 —
    # 켜면 라이브러리 검증 때문에 임시 서명한 dylib 을 읽지 못한다.
    deps() { otool -L "$1" | tail -n +2 | awk '{ print $1 }' | grep -Ev '^(/usr/lib/|/System/|@)' || true; }
    queue=("$PKG_BIN/qemu-system-$TARGET" "$PKG_BIN/qemu-img")
    while [ "${#queue[@]}" -gt 0 ]; do
      file=${queue[0]}
      queue=("${queue[@]:1}")
      case "$file" in "$PKG_BIN"/*) ref='@executable_path/../lib' ;; *) ref='@loader_path' ;; esac
      for dep in $(deps "$file"); do
        base=$(basename "$dep")
        if [ ! -f "$WORK/pkg/$NAME/lib/$base" ]; then
          real=$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$dep")
          cp "$real" "$WORK/pkg/$NAME/lib/$base"
          chmod 644 "$WORK/pkg/$NAME/lib/$base"
          install_name_tool -id "@rpath/$base" "$WORK/pkg/$NAME/lib/$base"
          formula=$(echo "$real" | sed -n 's#.*/Cellar/\([^/]*\)/\([^/]*\)/.*#\1\t\2#p')
          printf '%s\t%s\n' "$base" "${formula:-?}" >> "$BOM"
          queue+=("$WORK/pkg/$NAME/lib/$base")
        fi
        install_name_tool -change "$dep" "$ref/$base" "$file"
      done
    done
    for f in "$WORK/pkg/$NAME/lib"/*; do codesign --force --sign - "$f"; done
    codesign --force --sign - "$PKG_BIN/qemu-img"
    codesign --force --sign - --entitlements "$HERE/hvf.entitlements" "$PKG_BIN/qemu-system-$TARGET"
    codesign -d --entitlements - --xml "$PKG_BIN/qemu-system-$TARGET" | grep -q com.apple.security.hypervisor
    ;;
  win32)
    # Windows 는 실행 파일과 같은 폴더의 DLL 을 먼저 찾는다. UCRT64 의 DLL 을 bin/ 에 함께 넣는다.
    rmdir "$WORK/pkg/$NAME/lib"
    queue=("$PKG_BIN/qemu-system-$TARGET.exe" "$PKG_BIN/qemu-img.exe")
    while [ "${#queue[@]}" -gt 0 ]; do
      file=${queue[0]}
      queue=("${queue[@]:1}")
      while read -r dll path; do
        [ -f "$PKG_BIN/$dll" ] && continue
        cp "$path" "$PKG_BIN/$dll"
        owner=$(pacman -Qoq "$path" 2>/dev/null || echo '?')
        ver=$(pacman -Q "$owner" 2>/dev/null | cut -d' ' -f2 || echo '?')
        printf '%s\t%s\t%s\n' "$dll" "$owner" "$ver" >> "$BOM"
        queue+=("$PKG_BIN/$dll")
      done < <(ldd "$file" | awk '/=> \/ucrt64\// { print $1, $3 }')
    done
    ;;
esac
[ -d "$WORK/pkg/$NAME/lib" ] && [ -z "$(ls -A "$WORK/pkg/$NAME/lib")" ] && rmdir "$WORK/pkg/$NAME/lib"

# ── 고지문 ────────────────────────────────────────────────────────────────────
cp "$SRC/COPYING" "$WORK/pkg/$NAME/COPYING"
cp "$SRC/COPYING.LIB" "$WORK/pkg/$NAME/COPYING.LIB"
cp "$SRC/LICENSE" "$WORK/pkg/$NAME/LICENSE"
cp "$BOM" "$WORK/pkg/$NAME/THIRD-PARTY.txt"
sed -e "s/@QEMU_VERSION@/$QEMU_VERSION/g" -e "s/@NAME@/$NAME/g" -e "s#@QEMU_URL@#$QEMU_URL#g" \
  -e "s/@QEMU_SHA256@/$QEMU_SHA256/g" "$HERE/NOTICE.in" > "$WORK/pkg/$NAME/NOTICE"

python3 -I "$HERE/pack.py" "$WORK/pkg/$NAME" "$OUT/$NAME.tar.gz"
(cd "$OUT" && echo "$(sha256 "$NAME.tar.gz")  $NAME.tar.gz" > "$NAME.tar.gz.sha256" && cat "$NAME.tar.gz.sha256")
ls -l "$OUT/$NAME.tar.gz"
