#!/bin/sh
# alpine 컨테이너 안에서 실행된다 (build.sh 가 부른다). /overlay = vm/guest/rootfs, /out = 출력 폴더.
set -eu
R=/rootfs
REPOS="-X $ALPINE_MIRROR/$ALPINE_BRANCH/main -X $ALPINE_MIRROR/$ALPINE_BRANCH/community"

mkdir -p "$R/etc/apk" "$R/etc/mkinitfs"
cp -a /etc/apk/keys "$R/etc/apk/"
printf '%s\n' "$ALPINE_MIRROR/$ALPINE_BRANCH/main" "$ALPINE_MIRROR/$ALPINE_BRANCH/community" > "$R/etc/apk/repositories"
# initramfs 에는 루트 디스크를 찾는 데 필요한 것만 넣는다.
echo 'features="base ext4 virtio"' > "$R/etc/mkinitfs/mkinitfs.conf"

# shellcheck disable=SC2086
apk add --root "$R" --initdb --no-cache $REPOS \
  alpine-base mkinitfs linux-firmware-none e2fsprogs e2fsprogs-extra \
  podman \
  qemu-guest-agent chrony
# 커널: Alpine linux-lts(binder·binderfs 가 켜진 것 — linux-virt 에는 없다)에 dma-buf heap 을 더해 직접 빌드한 것
# (vm/guest/kernel/, build.sh 가 /kernel 로 넘긴다). 이 빌드에서 만든 키로 서명돼 있어 이 파일 하나만 서명 확인 없이 넣는다.
# 의존성(initramfs-generator=mkinitfs, linux-firmware-any=linux-firmware-none)은 위에서 이미 들어갔다.
KAPK=$(ls /kernel/linux-*.apk)
case "$KAPK" in '' | *[[:space:]]*) echo "커널 패키지를 하나로 정하지 못했습니다: '$KAPK'" >&2; exit 1 ;; esac
apk add --root "$R" --no-cache --no-network --allow-untrusted "$KAPK"
FLAVOR=$(ls "$R/usr/share/kernel")

cp -a /overlay/. "$R/"
chmod 755 "$R"/etc/init.d/iris-box* "$R"/usr/local/lib/iris-box/mount-data "$R"/usr/local/lib/iris-box/android-up \
  "$R"/usr/local/bin/iris-android

# Alpine 은 kernel.unprivileged_bpf_disabled=1 (부팅 뒤 되돌릴 수 없음)로 둔다. 안드로이드 14 의 bpfloader 는
# 이 값을 0 으로 쓰지 못하면 실패하고, 그러면 안드로이드 init 이 재부팅을 반복한다(컨테이너 종료 코드 129).
# Ubuntu 기본값과 같은 2(root 가 나중에 바꿀 수 있음)로 바꾼다.
sed -i 's/^kernel\.unprivileged_bpf_disabled.*/kernel.unprivileged_bpf_disabled = 2/' "$R/usr/lib/sysctl.d/00-alpine.conf"
grep -q '^kernel.unprivileged_bpf_disabled = 2$' "$R/usr/lib/sysctl.d/00-alpine.conf"

# 쓰지 않는 커널 모듈을 지운다 (실기기용 드라이버). 가상 머신에서 쓰는 것은 virtio·네트워크 필터·파일시스템뿐이다.
KVER=$(ls "$R/lib/modules")
# 커널이 정확히 하나여야 한다. 비어 있거나 둘 이상이면 아래 경로가 엉뚱한 곳을 가리키므로 멈춘다.
case "$KVER" in '' | *[[:space:]]*) echo "커널 버전을 하나로 정하지 못했습니다: '$KVER'" >&2; exit 1 ;; esac
M="${R:?}/lib/modules/${KVER:?}/kernel"
rm -rf "$M/sound" "$M/drivers/gpu" "$M/drivers/media" "$M/drivers/net/wireless" "$M/drivers/net/ethernet" \
  "$M/drivers/infiniband" "$M/drivers/iio" "$M/drivers/staging" "$M/drivers/usb" "$M/drivers/scsi" \
  "$M/drivers/bluetooth" "$M/net/bluetooth" "$M/net/wireless" "$M/net/mac80211" "$M/drivers/hwmon" \
  "$M/drivers/isdn" "$M/drivers/video" "$M/drivers/input" "$M/drivers/hid" "$M/drivers/mtd" \
  "$M/drivers/target" "$M/drivers/nfc" "$M/net/nfc" "$M/drivers/md" "$M/drivers/ata" "$M/drivers/mmc" \
  "$M/drivers/thunderbolt" "$M/drivers/platform" "$M/drivers/net/can" "$M/drivers/net/wwan" "$M/drivers/net/usb" \
  "$M/fs/btrfs" "$M/fs/xfs" "$M/fs/ocfs2" "$M/fs/gfs2" "$M/fs/ceph" "$M/fs/smb" "$M/fs/nfs" "$M/fs/nfsd" \
  "$M/fs/f2fs" "$M/fs/bcachefs" "$M/fs/jfs" "$M/fs/ntfs3" "$M/fs/ubifs" "$M/fs/afs" "$M/fs/orangefs"
chroot "$R" depmod "$KVER"
# FUSE 는 커널 안에 있어야 한다 (안드로이드 외부 저장소의 /dev/fuse — vm/guest/kernel/irisbox.config)
grep -qx 'kernel/fs/fuse/fuse.ko' "$R/lib/modules/$KVER/modules.builtin" || { echo "커널에 FUSE 가 들어 있지 않습니다 (CONFIG_FUSE_FS=y)" >&2; exit 1; }
chroot "$R" mkinitfs "$KVER"

for s in devfs dmesg mdev hwdrivers; do chroot "$R" rc-update -q add $s sysinit; done
for s in modules sysctl hostname bootmisc networking seedrng; do chroot "$R" rc-update -q add $s boot; done
for s in cgroups qemu-guest-agent chronyd iris-box-data iris-box; do chroot "$R" rc-update -q add $s default; done
for s in mount-ro killprocs savecache; do chroot "$R" rc-update -q add $s shutdown; done

echo iris-box > "$R/etc/hostname"
# QEMU 의 사용자 모드 네트워크(slirp)는 주소가 정해져 있다: 게스트 10.0.2.15, 게이트웨이 10.0.2.2, DNS 10.0.2.3.
# DHCP 를 기다리지 않도록 고정 주소로 둔다 (부팅이 4초쯤 줄어든다).
printf 'auto lo\niface lo inet loopback\n\nauto eth0\niface eth0 inet static\n\taddress 10.0.2.15/24\n\tgateway 10.0.2.2\n' > "$R/etc/network/interfaces"
echo 'nameserver 10.0.2.3' > "$R/etc/resolv.conf"
# chronyd 가 첫 동기화를 기다리느라 부팅을 막지 않게 한다 (기본값은 6초쯤 기다린다).
sed -i 's/^FAST_STARTUP=.*/FAST_STARTUP=yes/' "$R/etc/conf.d/chronyd"
grep -q '^FAST_STARTUP=yes$' "$R/etc/conf.d/chronyd"
# 호스트가 잠들었다 깨어나면 게스트 시계가 크게 뒤처진다. 차이가 1초를 넘으면 언제든 한 번에 맞춘다.
printf 'pool pool.ntp.org iburst\ndriftfile /var/lib/chrony/chrony.drift\nmakestep 1 -1\nrtcsync\n' > "$R/etc/chrony/chrony.conf"
printf 'LABEL=irisbox-root\t/\text4\tnoatime\t0 1\n' > "$R/etc/fstab"
# 화면·직렬 로그인은 두지 않는다 (root 비밀번호 없음·잠김). 조작은 QEMU 게스트 에이전트로만 한다.
sed -i -e 's/^tty[0-9]/#&/' -e 's/^ttyS0/#&/' "$R/etc/inittab"

apk info --root "$R" -v 2>/dev/null | sort > /out/manifest.txt
# 패키지마다 origin·aports 커밋·파일이 든 설치 기록 — GPL 소스 모으기(vm/qemu/guest-srclist.py)에 쓴다. 묶음에는 넣지 않는다
cp "$R/lib/apk/db/installed" /out/apk-installed
echo "kernel $KVER" >> /out/manifest.txt
cp "$R/boot/vmlinuz-$FLAVOR" /out/vmlinuz
cp "$R/boot/initramfs-$FLAVOR" /out/initramfs
rm -rf "${R:?}/boot"/* "${R:?}/var/cache/apk"/*
du -sh "$R" "$R/lib/modules" "$R/usr/bin" 2>/dev/null || true

apk add --no-cache -q e2fsprogs
rm -f /out/rootfs.img
mkfs.ext4 -q -L irisbox-root -m 0 -d "$R" /out/rootfs.img "$ROOTFS_SIZE"
chown "$OWNER" /out/*
