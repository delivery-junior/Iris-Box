# macOS 에서 vm 드라이버 확인하기

> **미검증 절차입니다.** 2026-12-07 기준으로 vm 드라이버는 Linux x86_64 + KVM 에서만 돌려 봤고
> ([VERIFICATION.md](VERIFICATION.md#linux-x86_64--vm-2026-12-07)), 이 문서의 명령은 **macOS 에서 아무도 실행해 보지 않았습니다.**
> QEMU 문서와 Linux 에서의 결과를 바탕으로 쓴 것이라 중간에 막힐 수 있습니다. 막힌 곳의 출력이 곧 결과입니다 — 그대로 보내 주세요.

Apple Silicon(M1~)과 Intel Mac 의 차이는 **게스트 이미지의 구조와 QEMU 실행 파일 이름**뿐입니다. 아래에서 두 갈래로 나눠 적었습니다.

- 관리자 권한(`sudo`)은 쓰지 않습니다. Homebrew 가 이미 있다고 가정합니다 (없으면 <https://brew.sh>).
- 모든 파일은 `~/iris-box-test` 아래에만 둡니다. 설정 폴더도 `IRIS_BOX_HOME` 으로 그 안을 가리키게 해서 `~/.iris-box` 를 건드리지 않습니다.
- 열리는 포트는 `127.0.0.1:3000`(Iris-EX) 하나뿐입니다. adb 는 열지 않습니다.
- 카카오톡 계정이 필요한 항목(6~8)은 이 절차에 넣지 않았습니다.

## 0. 준비

```sh
mkdir -p ~/iris-box-test && cd ~/iris-box-test

# 하드웨어 가속(Hypervisor.framework)을 쓸 수 있는지. 1 이어야 합니다.
sysctl kern.hv_support
uname -m          # arm64 = Apple Silicon, x86_64 = Intel
sw_vers

brew install qemu node git
qemu-system-aarch64 --version   # Apple Silicon
qemu-system-x86_64 --version    # Intel
qemu-img --version
node --version                  # 22.12 이상

git clone https://github.com/delivery-junior/Iris-Box.git
cd Iris-Box && git log --oneline -1 && cd ..
```

**Apple Silicon** 이면 이후 `ARCH=aarch64`, **Intel** 이면 `ARCH=x86_64` 입니다. 셸에 한 번 정해 둡니다:

```sh
case "$(uname -m)" in arm64) export ARCH=aarch64 QEMU=qemu-system-aarch64 ;; *) export ARCH=x86_64 QEMU=qemu-system-x86_64 ;; esac
export IRIS_BOX_HOME=~/iris-box-test/home
alias iris-box="node ~/iris-box-test/Iris-Box/bin/iris-box.mjs"
```

## 1. 게스트 이미지 가져오기

아직 배포하는 게스트 이미지가 없습니다 (GPL 소스 제공 방식을 정한 뒤에 배포 여부를 정합니다). 둘 중 하나로 준비합니다.

**가. Linux 에서 만든 것을 복사** (권장 — Linux 에서 만들어 본 방법입니다). 그 Linux 컴퓨터에서
`ARCH=aarch64 vm/guest/build.sh <폴더>` (Intel Mac 용은 `ARCH=x86_64`) 로 만든 폴더를 가져옵니다:

```sh
mkdir -p ~/iris-box-test/guest
scp '<linux-host>:<폴더>/{vmlinuz,initramfs,rootfs.qcow2,manifest.txt,SHA256SUMS}' ~/iris-box-test/guest/
cd ~/iris-box-test/guest && shasum -a 256 -c SHA256SUMS && cd ~/iris-box-test
```

**나. 이 Mac 에서 만들기** — Docker Desktop 이나 OrbStack 이 있을 때만. **Mac 에서는 만들어 본 적이 없습니다.**

```sh
cd ~/iris-box-test/Iris-Box && vm/guest/build.sh ~/iris-box-test/guest && cd ~/iris-box-test
```

어느 쪽이든 `~/iris-box-test/guest` 에 `vmlinuz`, `initramfs`, `rootfs.qcow2` 가 있어야 합니다. 셋을 합쳐 약 80~90 MB 입니다.

## 2. QEMU 만으로 게스트가 켜지는지 (HVF)

CLI 를 거치기 전에, QEMU 가 HVF 로 게스트 커널을 부팅하는지만 봅니다. `-snapshot` 이라 이미지 파일은 바뀌지 않습니다.

Apple Silicon:

```sh
cd ~/iris-box-test/guest
qemu-system-aarch64 -machine virt,gic-version=max -accel hvf -cpu host -smp 2 -m 1G \
  -nodefaults -display none -serial mon:stdio -snapshot \
  -kernel vmlinuz -initrd initramfs \
  -append "root=LABEL=irisbox-root rootfstype=ext4 modules=ext4 console=ttyAMA0 psi=1" \
  -drive file=rootfs.qcow2,if=none,id=os,format=qcow2 -device virtio-blk-pci,drive=os,serial=irisbox-os
```

Intel:

```sh
cd ~/iris-box-test/guest
qemu-system-x86_64 -machine q35 -accel hvf -cpu host -smp 2 -m 1G \
  -nodefaults -display none -serial mon:stdio -snapshot \
  -kernel vmlinuz -initrd initramfs \
  -append "root=LABEL=irisbox-root rootfstype=ext4 modules=ext4 console=ttyS0 psi=1" \
  -drive file=rootfs.qcow2,if=none,id=os,format=qcow2 -device virtio-blk-pci,drive=os,serial=irisbox-os
```

기대하는 것: 몇 초 안에 `OpenRC … is starting up Linux 6.18.…-lts (aarch64 또는 x86_64)` 와 `[ ok ]` 줄들.
데이터 디스크를 붙이지 않았으므로 `Mounting Iris-Box data disk … data disk (serial=irisbox-data) not found` 실패는 정상입니다.
로그인 화면은 없습니다(일부러 막아 둠). **끄기: `Ctrl-a` 를 누른 뒤 `x`.**

여기서 멈추면(아무것도 안 나옴, `hvf` 오류, GIC 오류 등) 나온 내용 전체를 보내 주시면 됩니다. 아래 단계는 하지 않아도 됩니다.

## 3. CLI 로 확인 항목 1~5

항목의 뜻은 [VERIFICATION.md 의 확인 항목](VERIFICATION.md#확인-항목)에 있습니다.

```sh
cd ~/iris-box-test
iris-box init --driver vm
echo "IRIS_BOX_VM_GUEST=$HOME/iris-box-test/guest" >> "$IRIS_BOX_HOME/.env"

# [1] 판정 — direct 는 [불가](binder 없음), vm 은 QEMU·가상화 가속(HVF)·게스트 이미지가 [확인], "권장: vm" 이어야 합니다
iris-box doctor; echo "doctor 종료 코드 $?"

# Iris-EX APK 는 VM 을 켤 때 고정한 판(0.1.0)을 받아 SHA-256 으로 확인합니다. 직접 받은 파일을 쓰려면: iris-box build ~/Downloads/Iris-EX.apk
# [2] 켜기 — 처음에는 VM 안에서 안드로이드 이미지(약 1 GB)를 받습니다
time iris-box up
for i in $(seq 1 300); do printf '%s  ' "$(date +%T)"; iris-box status | sed -n 2p; iris-box status | grep -q '실행 중\|오류' && break; sleep 5; done
iris-box status

# [3] 태블릿 속성 — SM-T970 / Samsung / tablet / 1200x1920 / 240
echo 'getprop ro.product.model; getprop ro.product.brand; getprop ro.build.characteristics; getprop ro.product.cpu.abi; wm size; wm density' | iris-box shell

# [4] Iris-EX 서비스 — 첫 부팅 설정은 stopped(한 번 실행), iris-ex 는 running
echo 'getprop init.svc.iris-firstboot; getprop init.svc.iris-ex; tail -n 5 /data/iris-ex/iris.log' | iris-box shell
curl -s -m 3 -o /dev/null -w 'healthz %{http_code}\n' http://127.0.0.1:3000/healthz
#   카카오톡 로그인 전에는 Iris-EX 가 카카오톡 DB 를 기다리므로 000 이 정상입니다 (200 이 나오면 그것도 알려 주세요)
iris-box iris-restart

# 열린 포트 — qemu 는 127.0.0.1:3000 하나만 있어야 합니다
lsof -nP -iTCP -sTCP:LISTEN | grep -i qemu

# 자원
ps -o rss=,%cpu= -p "$(cat "$IRIS_BOX_HOME/vm/qemu.pid")"
du -h "$IRIS_BOX_HOME/vm/"*.qcow2

# [5] 껐다 켜도 남는가
echo 'echo mark-$(date +%s) > /data/local/tmp/marker; cat /data/local/tmp/marker; settings get secure android_id' | iris-box shell
time iris-box down
time iris-box up
for i in $(seq 1 120); do iris-box status | grep -q '실행 중\|오류' && break; sleep 2; done
echo 'cat /data/local/tmp/marker; settings get secure android_id' | iris-box shell    # 위와 같아야 합니다
iris-box down
```

## 4. 보내 줄 것

[실기 확인 결과 이슈](https://github.com/delivery-junior/Iris-Box/issues/new?template=field-report.yml) 나 메시지로:

1. 0단계의 `sysctl kern.hv_support`, `uname -m`, `sw_vers`, QEMU·Node 버전, `git log --oneline -1`
2. 2단계에서 나온 콘솔 출력 (처음 40줄 정도, 실패했다면 전체)
3. 3단계 명령의 출력 전체 — 특히 `doctor`, `time iris-box up`, 상태가 바뀐 시각들, `[3]`·`[4]`·`[5]` 의 출력, `lsof` 줄, `ps` 값
4. 막혔다면 `~/iris-box-test/home/vm/qemu.log` 와 `~/iris-box-test/home/vm/console.log`

**보내지 말 것**: `~/iris-box-test/home/.env` 와 `iris-box token` 출력(접속 토큰), `~/iris-box-test/home/vm/payload.tar`(토큰이 들어 있음).

## 5. 치우기

```sh
iris-box down                      # 켜져 있으면
pgrep -fl 'qemu-system.*iris-box'  # 아무것도 없어야 합니다
rm -rf ~/iris-box-test
unalias iris-box; unset IRIS_BOX_HOME ARCH QEMU
# 이 확인 때문에 설치했다면: brew uninstall qemu node git
```

`~/iris-box-test` 밖에 남는 것은 Homebrew 패키지뿐입니다.

## 알려진 위험과 막힐 만한 곳

- **Apple Silicon 의 `gic-version=max`**: KVM 에서 쓰는 값을 그대로 썼습니다. HVF 에서 GIC 관련 오류가 나면 그 메시지가 필요합니다.
- **Intel Mac**: 카카오톡(ARM 전용)은 x86_64 게스트 안에서 번역기를 거쳐 실행됩니다 (Linux x86_64 와 같음).
- **메모리**: 기본 3 GB 를 VM 에 줍니다. 줄이려면 `.env` 에 `IRIS_BOX_VM_MEMORY=2G`(시험해 본 적 없는 값).
- **잠자기**: Mac 이 잠들었다 깨면 게스트 시계가 뒤처질 수 있습니다. 게스트의 chrony 가 1초 넘게 차이 나면 한 번에 맞추게 해 두었지만 Mac 에서는 확인하지 않았습니다. 확인해 보려면 깨어난 뒤 `date -u +%s` 와 `echo 'date -u +%s' | iris-box shell` 을 비교해 주세요.
