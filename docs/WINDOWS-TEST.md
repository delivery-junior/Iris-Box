# Windows 에서 vm 드라이버 확인하기 (초안)

> **미검증 초안입니다.** Windows 에서는 vm 드라이버를 아무도 실행해 보지 않았습니다 ([VERIFICATION.md](VERIFICATION.md)).
> 아래 명령은 QEMU·Windows 문서를 읽고 쓴 것이고, 메인테이너가 처음 돌려 보면서 고칠 예정입니다.
> 막힌 곳의 출력이 곧 결과입니다 — 그대로 보내 주세요. 순서와 보낼 것은 [MACOS-TEST.md](MACOS-TEST.md) 와 같습니다.

- 대상: Windows 10/11 **x64**. ARM64 Windows 는 vm 드라이버가 아직 받지 않습니다(`doctor` 가 [불가]).
- 모든 파일은 `%USERPROFILE%\iris-box-test` 아래에만 둡니다. 명령은 PowerShell 기준입니다.
- 관리자 권한은 **Windows 하이퍼바이저 플랫폼 기능을 켤 때 한 번만** 필요합니다 (피할 방법이 없음). 나머지는 일반 사용자로.
- 열리는 포트는 `127.0.0.1` 의 Iris-EX 포트와, 아래 "제어 채널" 두 개(`127.0.0.1:47610`, `47611`)입니다. adb 는 열지 않습니다.

## 0. 준비

```powershell
New-Item -ItemType Directory -Force "$HOME\iris-box-test" | Out-Null; Set-Location "$HOME\iris-box-test"

# 가상화가 켜져 있는지 (펌웨어의 VT-x/AMD-V). "HyperVRequirementVirtualizationFirmwareEnabled : True" 또는 Hyper-V 가 이미 켜져 있어야 합니다
Get-ComputerInfo -Property "HyperV*"
Get-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform | Select-Object State

# (관리자 PowerShell 에서 한 번만) Windows 하이퍼바이저 플랫폼 켜기 → 다시 시작
#   Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform

winget install --id SoftwareFreedomConservancy.QEMU -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Git.Git -e
# 새 PowerShell 창을 연 뒤
& "C:\Program Files\qemu\qemu-system-x86_64.exe" --version
& "C:\Program Files\qemu\qemu-system-x86_64.exe" -accel help    # 목록에 whpx 가 있어야 합니다
node --version

git clone https://github.com/delivery-junior/Iris-Box.git
$env:IRIS_BOX_HOME = "$HOME\iris-box-test\home"
function iris-box { node "$HOME\iris-box-test\Iris-Box\bin\iris-box.mjs" @args }
```

## 1. 게스트 이미지 (x86_64)

Linux 에서 `ARCH=x86_64 vm/guest/build.sh <폴더>` 로 만든 것을 복사합니다 (Windows 에는 OpenSSH 클라이언트가 들어 있습니다):

```powershell
New-Item -ItemType Directory -Force "$HOME\iris-box-test\guest" | Out-Null
scp "<linux-host>:<폴더>/vmlinuz" "<linux-host>:<폴더>/initramfs" "<linux-host>:<폴더>/rootfs.qcow2" "<linux-host>:<폴더>/SHA256SUMS" "$HOME\iris-box-test\guest\"
Get-FileHash "$HOME\iris-box-test\guest\*" -Algorithm SHA256    # SHA256SUMS 와 비교
```

## 2. QEMU 만으로 게스트가 켜지는지 (WHPX)

```powershell
Set-Location "$HOME\iris-box-test\guest"
& "C:\Program Files\qemu\qemu-system-x86_64.exe" -machine q35 -accel whpx -cpu Westmere -smp 2 -m 1G `
  -nodefaults -display none -serial mon:stdio -snapshot `
  -kernel vmlinuz -initrd initramfs `
  -append "root=LABEL=irisbox-root rootfstype=ext4 modules=ext4 console=ttyS0 psi=1" `
  -drive file=rootfs.qcow2,if=none,id=os,format=qcow2 -device virtio-blk-pci,drive=os,serial=irisbox-os
```

기대하는 것과 끄는 방법(`Ctrl-a` 뒤 `x`)은 macOS 와 같습니다. WHPX 오류가 나면 `-accel whpx,kernel-irqchip=off` 로 한 번 더
해 보고 두 결과를 모두 보내 주세요 (QEMU 판에 따라 필요하다고 알려진 설정 — 확인하지 않음).

## 3. CLI 로 확인 항목 1~5

Windows 에서는 Node 가 유닉스 소켓에 붙지 못해, VM 을 다루는 채널(QMP·게스트 에이전트)을 **인증 없는 `127.0.0.1` TCP 포트**로 엽니다.
같은 컴퓨터의 다른 프로그램·사용자가 VM 에 명령을 보낼 수 있다는 뜻입니다. 혼자 쓰는 컴퓨터에서 시험할 때만 아래처럼 허용하세요.

```powershell
iris-box init --driver vm
Add-Content "$env:IRIS_BOX_HOME\.env" "IRIS_BOX_VM_GUEST=$HOME\iris-box-test\guest"
Add-Content "$env:IRIS_BOX_HOME\.env" "IRIS_BOX_VM_TCP_CONTROL=1"
iris-box doctor; "doctor 종료 코드 $LASTEXITCODE"

Measure-Command { iris-box up | Out-Host }
1..300 | ForEach-Object { $s = (iris-box status)[1]; "$(Get-Date -Format T)  $s"; if ($s -match '실행 중|오류') { break }; Start-Sleep 5 }
iris-box status

'getprop ro.product.model; getprop ro.product.brand; getprop ro.build.characteristics; wm size; wm density' | iris-box shell
'getprop init.svc.iris-firstboot; getprop init.svc.iris-ex' | iris-box shell
curl.exe -s -m 3 -o NUL -w "healthz %{http_code}`n" http://127.0.0.1:3000/healthz
Get-NetTCPConnection -State Listen | Where-Object { (Get-Process -Id $_.OwningProcess).Name -like 'qemu*' } | Select-Object LocalAddress, LocalPort

'echo mark-$(date +%s) > /data/local/tmp/marker; cat /data/local/tmp/marker' | iris-box shell
Measure-Command { iris-box down | Out-Host }
iris-box up
'cat /data/local/tmp/marker' | iris-box shell
iris-box down
```

보낼 것·보내지 말 것은 [MACOS-TEST.md 의 4단계](MACOS-TEST.md#4-보내-줄-것)와 같습니다 (`.env`, 토큰, `payload.tar` 는 보내지 않음).

## 4. 치우기

```powershell
iris-box down
Get-Process qemu* -ErrorAction SilentlyContinue    # 아무것도 없어야 합니다
Set-Location $HOME; Remove-Item -Recurse -Force "$HOME\iris-box-test"
# 이 확인 때문에 설치했다면: winget uninstall SoftwareFreedomConservancy.QEMU (Node, Git 도 같은 방법)
# 하이퍼바이저 플랫폼을 다시 끄려면 (관리자): Disable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform
```
