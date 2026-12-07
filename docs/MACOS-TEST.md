# macOS 에서 vm 드라이버 확인하기

> **미검증 절차입니다.** 2026-12-07 기준으로 vm 드라이버는 Linux x86_64 + KVM 에서만 돌려 봤고
> ([VERIFICATION.md](VERIFICATION.md#linux-x86_64--vm-2026-12-07)), 이 문서의 명령은 **macOS 에서 아무도 실행해 보지 않았습니다.**
> QEMU 문서와 Linux 에서의 결과를 바탕으로 쓴 것이라 중간에 막힐 수 있습니다. 막힌 곳의 출력이 곧 결과입니다 — 그대로 보내 주세요.

Apple Silicon(M1~)과 Intel Mac 의 차이는 **게스트 이미지의 구조와 QEMU 실행 파일 이름**뿐입니다. 아래에서 두 갈래로 나눠 적었습니다.

- **QEMU 는 설치하지 않습니다.** `iris-box up` 이 처음 켤 때 Iris-Box 릴리스의 QEMU 를 받아(고정한 SHA-256 확인) `~/iris-box-test/home/artifacts/qemu`
  에 둡니다 — 이 절차가 확인하려는 것이 바로 그 자동 설치입니다. 이미 Homebrew 로 QEMU 를 깔아 두었어도 지울 필요는 없지만, Iris-Box 는
  받을 수 있는 판이 있으면 그것을 씁니다.
- 관리자 권한(`sudo`)은 쓰지 않습니다. Node 22.18 이상과 git 이 필요합니다 (<https://nodejs.org> 설치 파일, 또는 Homebrew 가 있으면 `brew install node git`).
- 모든 파일은 `~/iris-box-test` 아래에만 둡니다. 설정 폴더도 `IRIS_BOX_HOME` 으로 그 안을 가리키게 해서 `~/.iris-box` 를 건드리지 않습니다.
- 열리는 포트는 `127.0.0.1:3000`(Iris-EX) 하나뿐입니다. adb 는 열지 않습니다.
- 카카오톡 계정이 필요한 항목(6~8)은 이 절차에 넣지 않았습니다.

## 0. 준비

```sh
mkdir -p ~/iris-box-test && cd ~/iris-box-test

# 하드웨어 가속(Hypervisor.framework)을 쓸 수 있는지. 1 이어야 합니다.
sysctl kern.hv_support
# 가상 머신 안의 macOS 인지 (1 이면 가상 머신 안 — Iris-Box 는 이때 "중첩 가상화"를 안내합니다). 값이 없다는 오류도 그대로 보내 주세요
sysctl kern.hv_vmm_present
uname -m          # arm64 = Apple Silicon, x86_64 = Intel
sw_vers

node --version                  # 22.18 이상
which codesign                  # /usr/bin/codesign — macOS 기본 도구 (Iris-Box 가 받은 QEMU 의 권한을 확인할 때 씁니다)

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

## 2. QEMU 를 Iris-Box 가 받는지

```sh
cd ~/iris-box-test
iris-box init --driver vm
echo "IRIS_BOX_VM_GUEST=$HOME/iris-box-test/guest" >> "$IRIS_BOX_HOME/.env"

# [1] 판정 — QEMU 줄이 "처음 켤 때 Iris-Box 가 받습니다: QEMU 11.1.4-irisbox.1 (… MB, GPL-2.0-only, 소스: …)" 이어야 합니다
iris-box doctor; echo "doctor 종료 코드 $?"
# 가상화 가속만 따로 — Apple Silicon 이면 "[확인] … Apple Silicon 은 따로 설치하거나 켤 것이 없습니다" (종료 코드 0).
# 쓸 수 없으면 까닭(오래된 Intel Mac · 가상 머신 안)이 나와야 합니다. 켤 것이 없으므로 `iris-box accel enable` 은 쓰지 않습니다
iris-box accel; echo "accel 종료 코드 $?"
```

QEMU 줄이 **"이 판의 Iris-Box 에는 macOS 용 QEMU 내려받기가 아직 들어 있지 않습니다"** 이면 QEMU 릴리스를 아직 공개하지 않은 판입니다
([vm/qemu/README.md 의 "새 판을 내는 순서"](../vm/qemu/README.md)). 그때는 자동 설치 대신 CI 가 만든 같은 묶음으로 나머지를 확인할 수 있습니다
— GitHub 의 [QEMU 워크플로](https://github.com/delivery-junior/Iris-Box/actions/workflows/qemu.yml) 최근 성공한 실행에서 `qemu-darwin-arm64`
(Intel 은 `qemu-darwin-x64`) 를 받아:

```sh
mkdir -p ~/iris-box-test/qemu && cd ~/iris-box-test/qemu
unzip ~/Downloads/qemu-darwin-arm64.zip && tar -xzf qemu-*-darwin-*.tar.gz
# 브라우저로 받은 파일에는 격리 표시가 붙어 임시 서명한 QEMU 가 막힙니다. 앱이 직접 받을 때는 붙지 않습니다
xattr -dr com.apple.quarantine ~/iris-box-test/qemu
echo "IRIS_BOX_VM_QEMU_DIR=$(ls -d ~/iris-box-test/qemu/qemu-*-darwin-*/)" >> "$IRIS_BOX_HOME/.env"
cd ~/iris-box-test
```

## 3. CLI 로 확인 항목 1~5

항목의 뜻은 [VERIFICATION.md 의 확인 항목](VERIFICATION.md#확인-항목)에 있습니다.

```sh
cd ~/iris-box-test
# Iris-EX APK 는 VM 을 켤 때 고정한 판(0.1.0)을 받아 SHA-256 으로 확인합니다. 직접 받은 파일을 쓰려면: iris-box build ~/Downloads/Iris-EX.apk
# [2] 켜기 — 처음에는 QEMU 를 받고("QEMU … 을(를) 받는 중", 10% 마다 한 줄), VM 안에서 안드로이드 이미지(약 1 GB)를 받습니다
time iris-box up

# 받은 QEMU: 하이퍼바이저 권한(com.apple.security.hypervisor)이 서명에 들어 있는지, 격리 표시가 없는지 (둘 다 출력 그대로 보내 주세요)
# 앱의 설정 → 실행 방식 → 가상화 가속 칸과 `iris-box accel` 은 받아 둔 QEMU 에 이 권한이 없으면 "켤 때 자동으로 다시 서명합니다"를 덧붙입니다
Q=$(ls "$IRIS_BOX_HOME"/artifacts/qemu/*/bin/qemu-system-* 2>/dev/null || ls ~/iris-box-test/qemu/qemu-*/bin/qemu-system-*)
codesign -d --entitlements - --xml "$Q"; echo; codesign --verify --verbose=2 "$Q"
xattr -l "$Q"
"$Q" --version | head -1; "$Q" -accel help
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

1. 0단계의 `sysctl kern.hv_support`, `uname -m`, `sw_vers`, Node 버전, `git log --oneline -1`
2. 2단계의 `doctor` 출력 (CI 묶음을 썼다면 그렇다고)
3. 3단계 명령의 출력 전체 — 특히 `time iris-box up`(QEMU 받는 줄 포함), `codesign`·`xattr` 출력, 상태가 바뀐 시각들, `[3]`·`[4]`·`[5]` 의 출력, `lsof` 줄, `ps` 값
4. 막혔다면 `~/iris-box-test/home/vm/qemu.log` 와 `~/iris-box-test/home/vm/console.log`, 그리고 아래 "막혔을 때" 의 콘솔 출력

**보내지 말 것**: `~/iris-box-test/home/.env` 와 `iris-box token` 출력(접속 토큰), `~/iris-box-test/home/vm/payload.tar`(토큰이 들어 있음).

## 5. 치우기

```sh
iris-box down                      # 켜져 있으면
pgrep -fl 'qemu-system.*iris-box'  # 아무것도 없어야 합니다
rm -rf ~/iris-box-test             # Iris-Box 가 받은 QEMU(home/artifacts)도 여기서 함께 지워집니다
unalias iris-box; unset IRIS_BOX_HOME ARCH QEMU Q
```

`~/iris-box-test` 밖에 남는 것은 이 확인을 위해 설치한 Node·git 뿐입니다.

## 막혔을 때: QEMU 만으로 게스트가 켜지는지 (HVF)

`iris-box up` 이 "QEMU 가 바로 끝났습니다" 나 시간 초과로 멈추면, 받은 QEMU 로 게스트 커널만 부팅해 봅니다. `-snapshot` 이라 이미지 파일은 바뀌지 않습니다.

Apple Silicon:

```sh
cd ~/iris-box-test/guest
"$Q" -machine virt,gic-version=max -accel hvf -cpu host -smp 2 -m 1G \
  -nodefaults -display none -serial mon:stdio -snapshot \
  -kernel vmlinuz -initrd initramfs \
  -append "root=LABEL=irisbox-root rootfstype=ext4 modules=ext4 console=ttyAMA0 psi=1" \
  -drive file=rootfs.qcow2,if=none,id=os,format=qcow2 -device virtio-blk-pci,drive=os,serial=irisbox-os
```

Intel: 위에서 `-machine q35`, `console=ttyS0` 로 바꿉니다.

기대하는 것: 몇 초 안에 `OpenRC … is starting up Linux 6.18.…-lts (aarch64 또는 x86_64)` 와 `[ ok ]` 줄들.
데이터 디스크를 붙이지 않았으므로 `Mounting Iris-Box data disk … data disk (serial=irisbox-data) not found` 실패는 정상입니다.
로그인 화면은 없습니다(일부러 막아 둠). **끄기: `Ctrl-a` 를 누른 뒤 `x`.** `hvf` 오류가 나면 `-accel hvf` 를 `-accel tcg -cpu max` 로
바꿔 한 번 더 해 보고(매우 느림) 두 결과를 모두 보내 주세요.

## 알려진 위험과 막힐 만한 곳

- **받은 QEMU 의 서명**: 임시 서명(ad-hoc)이라 "확인되지 않은 개발자" 류의 경고가 뜰 수 있습니다. 앱이 직접 받은 파일에는 격리 표시가 붙지 않아 경고 없이 돌 것으로 보지만 **실기에서 확인하지 않았습니다** — `xattr -l` 출력이 필요한 이유입니다.
- **최소 macOS 판**: CI 가 빌드한 러너(macOS 15)의 Homebrew 라이브러리를 함께 넣어서, 그보다 오래된 macOS 에서는 돌지 않을 수 있습니다(미확인). `sw_vers` 를 꼭 보내 주세요.
- **Apple Silicon 의 `gic-version=max`**: KVM 에서 쓰는 값을 그대로 썼습니다. HVF 에서 GIC 관련 오류가 나면 그 메시지가 필요합니다.
- **Intel Mac**: 카카오톡(ARM 전용)은 x86_64 게스트 안에서 번역기를 거쳐 실행됩니다 (Linux x86_64 와 같음).
- **메모리**: 기본 3 GB 를 VM 에 줍니다. 줄이려면 `.env` 에 `IRIS_BOX_VM_MEMORY=2G`(시험해 본 적 없는 값).
- **잠자기**: Mac 이 잠들었다 깨면 게스트 시계가 뒤처질 수 있습니다. 게스트의 chrony 가 1초 넘게 차이 나면 한 번에 맞추게 해 두었지만 Mac 에서는 확인하지 않았습니다. 확인해 보려면 깨어난 뒤 `date -u +%s` 와 `echo 'date -u +%s' | iris-box shell` 을 비교해 주세요.
