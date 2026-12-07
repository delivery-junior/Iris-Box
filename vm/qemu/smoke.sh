#!/usr/bin/env bash
# 만든 QEMU 묶음을 사용자의 컴퓨터처럼 새 폴더에 풀어 확인한다 (.github/workflows/qemu.yml).
#
#   vm/qemu/smoke.sh <묶음.tar.gz> <게스트 폴더> <가속…>
#
# 1. 판, `-accel help`, qemu-img 가 묶음 안의 라이브러리만으로 실행되는지
# 2. macOS: qemu-system 에 하이퍼바이저 권한(com.apple.security.hypervisor)이 든 서명이 있는지
# 3. 게스트(vm/guest/build.sh 로 만든 것)를 vm 드라이버와 같은 장치 구성으로 커널 직접 부팅해 OpenRC 가 서비스를
#    올리기 시작하는지. 가속은 주어진 순서대로 해 보고 처음 된 것을 적는다 (CI 러너는 HVF·KVM·WHPX 가 없을 수 있다).
# 결과 한 줄을 $GITHUB_STEP_SUMMARY 에 더한다 (있으면).
set -euo pipefail

BUNDLE=${1:?묶음.tar.gz}
GUEST=${2:?게스트 폴더}
shift 2
ACCELS=("$@")
[ "${#ACCELS[@]}" -gt 0 ] || ACCELS=(tcg)
BOOT_TIMEOUT=${BOOT_TIMEOUT:-300}

win() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }
summary() { echo "$1"; [ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "$1" >> "$GITHUB_STEP_SUMMARY" || true; }

DEST=$(mktemp -d)
python3 -I -c 'import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter="data")' "$BUNDLE" "$DEST"
NAME=$(basename "$BUNDLE" .tar.gz)
ROOT="$DEST/$NAME"
case "$NAME" in
  *-x64) TARGET=x86_64 MACHINE=q35 CONSOLE=ttyS0 ;;
  *-arm64) TARGET=aarch64 MACHINE=virt,gic-version=max CONSOLE=ttyAMA0 ;;
esac
EXE=
case "$NAME" in *-win32-*) EXE=.exe ;; esac
QEMU="$ROOT/bin/qemu-system-$TARGET$EXE"
IMG="$ROOT/bin/qemu-img$EXE"

"$QEMU" --version
"$IMG" --version
ACCEL_HELP=$("$QEMU" -accel help | tr -d '\r')
echo "$ACCEL_HELP"
case "$NAME" in
  *-darwin-*) echo "$ACCEL_HELP" | grep -qx hvf ;;
  *-win32-*) echo "$ACCEL_HELP" | grep -qx whpx ;;
  *-linux-*) echo "$ACCEL_HELP" | grep -qx kvm ;;
esac
if [ "$(uname -s)" = Darwin ]; then
  codesign -d --entitlements - --xml "$QEMU" 2>&1 | tee "$DEST/entitlements.txt"
  grep -q com.apple.security.hypervisor "$DEST/entitlements.txt"
  codesign --verify --strict --verbose=2 "$QEMU"
  # 묶음 밖(Homebrew)의 라이브러리를 부르지 않는가
  if otool -L "$QEMU" "$IMG" "$ROOT"/lib/*.dylib | grep -E '^\s+/(opt/homebrew|usr/local)/'; then
    echo "묶음 밖의 라이브러리를 부릅니다" >&2
    exit 1
  fi
fi
if [ "$(uname -s)" = Linux ]; then
  if ldd "$QEMU" | grep -v "$ROOT" | grep -Ev 'linux-vdso|ld-linux|lib(c|m|pthread|dl|rt|resolv|gcc_s|util)\.so'; then
    echo "묶음 밖의 라이브러리를 부릅니다" >&2
    exit 1
  fi
fi

# 사용자의 디스크처럼 rootfs 위에 덧씌움 파일을 만든다 (qemu-img 확인 겸)
"$IMG" create -q -f qcow2 -F qcow2 -b "$(win "$GUEST/rootfs.qcow2")" "$(win "$DEST/os.qcow2")"

for accel in "${ACCELS[@]}"; do
  case "$accel" in
    whpx) cpu=Westmere ;;
    tcg) cpu=max ;;
    *) cpu=host ;;
  esac
  log="$DEST/console-$accel.log"
  : > "$log"
  "$QEMU" -name iris-box-smoke -machine "$MACHINE" -accel "$accel" -cpu "$cpu" -smp 2 -m 1G \
    -nodefaults -no-user-config -display none \
    -kernel "$(win "$GUEST/vmlinuz")" -initrd "$(win "$GUEST/initramfs")" \
    -append "root=LABEL=irisbox-root rootfstype=ext4 modules=ext4 console=$CONSOLE psi=1" \
    -drive "file=$(win "$DEST/os.qcow2"),if=none,id=os,format=qcow2" -device virtio-blk-pci,drive=os,serial=irisbox-os \
    -netdev user,id=net0,hostfwd=tcp:127.0.0.1:47699-:3000 -device virtio-net-pci,netdev=net0 -device virtio-rng-pci \
    -serial "file:$(win "$log")" > "$DEST/qemu-$accel.out" 2>&1 &
  pid=$!
  booted=
  for _ in $(seq 1 "$BOOT_TIMEOUT"); do
    if grep -aq 'is starting up Linux' "$log" && [ "$(grep -ac 'ok \]' "$log")" -ge 3 ]; then booted=1; break; fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 1
  done
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  if [ -n "$booted" ]; then
    summary "- $NAME: \`-accel $accel\` 로 게스트 부팅 확인 ($(grep -a -m1 'is starting up Linux' "$log" | tr -d '\r' | sed 's/^ *//'))"
    exit 0
  fi
  echo "── -accel $accel 실패: QEMU 출력"
  cat "$DEST/qemu-$accel.out" || true
  echo "── 콘솔 끝부분"
  tail -n 20 "$log" || true
done
summary "- $NAME: 게스트 부팅 실패 (${ACCELS[*]})"
exit 1
