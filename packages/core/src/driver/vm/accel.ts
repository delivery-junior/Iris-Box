// 가상화 가속(KVM · WHPX · HVF): 지금 쓸 수 있는지, 없으면 왜이고 무엇을 하면 되는지. 그리고 Windows 에서 켜기.
//
// Windows 하이퍼바이저 플랫폼(WHPX)은 Windows 의 선택 기능이라 처음 한 번은 관리자 권한으로 켜고 컴퓨터를 다시 시작해야 한다 —
// 피할 방법이 없다. 앱은 이것을 사용자가 손으로 하게 두지 않고, 사용자가 단추를 누르면 UAC 창(관리자 권한 묻기)을 띄워 대신 켠다.
// macOS 의 Hypervisor.framework(HVF)와 Linux 의 KVM 은 켤 것이 없다 — 쓸 수 없으면 까닭만 알려 준다.
//
// 묻기는 관리자 권한 없이 한다 (CIM 의 Win32_OptionalFeature · Win32_ComputerSystem · Win32_Processor 는 일반 사용자도 읽는다).
// **미검증**: 2026-12-07 기준으로 실제 Windows·macOS PC 에서 이 명령들을 아무도 실행해 보지 않았다 (docs/WINDOWS-TEST.md,
// docs/MACOS-TEST.md). 단위 시험은 명령의 출력을 흉내 내어 판정만 확인한다.
import type {
  AccelReason,
  AcceleratorManual,
  AcceleratorStatus,
  EnableAcceleratorResult,
} from '../../api/driver.ts';
import { ACCELERATORS, type Accelerator } from '../../api/driver.ts';
import type { HostSystem } from '../../api/system.ts';
import type { AsyncCapture } from '../../host/capture.ts';
import { fail, type EnvValues } from '../config.ts';
import type { HostSpec } from './platform.ts';

const POWERSHELL = 'powershell.exe';
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-Command'];
const R_OK_W_OK = 6;

/**
 * 한 줄로: 기능 상태(1=켜짐, 기능 자체가 없으면 none) · 하이퍼바이저가 돌고 있는가 · 펌웨어 가상화 · 컴퓨터 모델(공백이 있을 수 있어 맨 뒤).
 * 모델은 가상 머신 안인지 알아보는 데만 쓴다 ("Virtual Machine", "VMware…", "VirtualBox" …).
 */
export const WHPX_PROBE_SCRIPT =
  '$f = Get-CimInstance -ClassName Win32_OptionalFeature -Filter "Name=\'HypervisorPlatform\'"; ' +
  '$c = Get-CimInstance -ClassName Win32_ComputerSystem; ' +
  '$p = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1; ' +
  "$s = if ($f) { $f.InstallState } else { 'none' }; " +
  '"$s $($c.HypervisorPresent) $($p.VirtualizationFirmwareEnabled) $($c.Model)"';

/** 관리자 PowerShell 에서 실행할 명령 (화면·CLI 의 "직접 하려면" 안내에 그대로 보여 준다) */
export const WHPX_ENABLE_COMMAND =
  'Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart';

/** UAC 창에서 "아니요"를 눌렀을 때 바깥 PowerShell 이 내는 표시 (Win32 오류 1223 = ERROR_CANCELLED) */
export const UAC_DECLINED = 'iris-box:uac-declined';

/**
 * UAC 창을 띄워 관리자 PowerShell 로 위 명령을 실행하고, 그 종료 코드로 끝낸다.
 * 바깥·안쪽 모두 오류를 멈춤으로 바꿔(ErrorActionPreference=Stop) 실패·UAC 거절이 0 이 아닌 종료 코드가 되게 한다.
 * 거절이면 UAC_DECLINED 를 한 줄 내고 끝낸다 (그 밖의 실패와 안내를 나누려는 것 — 미검증).
 */
export const WHPX_ENABLE_SCRIPT =
  "$ErrorActionPreference = 'Stop'; try { " +
  "$p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-Command','" +
  `$ErrorActionPreference = ''Stop''; ${WHPX_ENABLE_COMMAND} | Out-Null'; exit $p.ExitCode } catch { ` +
  `if ($_.Exception.InnerException.NativeErrorCode -eq 1223) { '${UAC_DECLINED}' }; exit 1 }`;

/** 사용자가 직접 켤 때 (화면의 "직접 하려면", CLI 의 accel) */
export const WHPX_MANUAL: AcceleratorManual = {
  command: WHPX_ENABLE_COMMAND,
  shell: 'powershell-admin',
};

/** Linux 에서 /dev/kvm 권한이 없을 때 */
export const KVM_GROUP_MANUAL: AcceleratorManual = {
  command: 'sudo usermod -aG kvm $USER',
  shell: 'terminal',
};

const NESTED_HINT =
  '가상 머신 프로그램(Hyper-V · VMware · VirtualBox · Parallels 등)의 설정에서 "중첩 가상화"를 켜거나, 가상 머신이 아닌 컴퓨터에서 실행하세요.';

export const ACCEL_TEXT = {
  whpx: {
    off: '"Windows 하이퍼바이저 플랫폼" 기능이 꺼져 있습니다. 처음 한 번만 켜면 됩니다. Iris-Box가 관리자 권한(UAC 창)을 요청해 대신 켤 수 있으며(앱의 "가속 켜기" 버튼, 명령줄은 iris-box accel enable), 켠 뒤에는 컴퓨터를 다시 시작해야 합니다.',
    reboot:
      '"Windows 하이퍼바이저 플랫폼" 기능은 켜져 있지만 아직 동작하지 않습니다. 컴퓨터를 다시 시작하세요.',
    firmware:
      '이 PC의 펌웨어(BIOS/UEFI)에서 가상화(Intel VT-x 또는 AMD-V, "SVM")가 꺼져 있습니다. 컴퓨터를 시작할 때 BIOS 설정에 들어가 켜야 합니다 (제조사마다 메뉴 이름이 다릅니다).',
    nested: `이 Windows는 가상 머신 안에서 실행되고 있고, 호스트 컴퓨터가 CPU 가상화를 전달하지 않습니다. ${NESTED_HINT}`,
    missing:
      '이 Windows에는 "Windows 하이퍼바이저 플랫폼" 기능이 없습니다. Windows 10 1803(2018년 4월 업데이트)보다 오래된 버전이면 Windows 업데이트를 먼저 하세요.',
    unknown:
      '"Windows 하이퍼바이저 플랫폼" 기능이 켜져 있는지 확인하지 못했습니다. 켜는 데 실패하면 이 기능부터 확인하세요.',
    inVm: '가상 머신 안입니다. 호스트 컴퓨터에서 중첩 가상화가 켜져 있어야 실제로 동작합니다.',
  },
  hvf: {
    arm64: 'Apple Silicon에서는 따로 설치하거나 켤 것이 없습니다.',
    unsupported:
      '이 Mac의 CPU는 Hypervisor.framework(하드웨어 가상화)를 사용할 수 없습니다 (`sysctl kern.hv_support`가 1이 아님). 아주 오래된 Intel Mac이 여기에 해당하며, 이 Mac에서는 vm 방식을 사용할 수 없습니다.',
    nested: `이 macOS는 가상 머신 안에서 실행되고 있어 Hypervisor.framework를 사용할 수 없습니다. ${NESTED_HINT}`,
    unknown:
      'Hypervisor.framework를 사용할 수 있는지 확인하지 못했습니다 (`sysctl kern.hv_support`를 읽지 못함).',
    resign:
      '다운로드한 QEMU에 하이퍼바이저 권한 서명이 없어, 시작할 때 Iris-Box가 자동으로 다시 서명합니다 (따로 할 일 없음).',
  },
  kvm: {
    nested: `이 Linux는 가상 머신 안에서 실행되고 있고 /dev/kvm이 없습니다. 클라우드 서버라면 중첩 가상화를 지원하는 종류여야 합니다. ${NESTED_HINT}`,
  },
  override: (label: string, value: string) =>
    `설정(IRIS_BOX_VM_ACCEL)에 따라 ${label} 대신 ${value}을(를) 사용합니다. tcg는 가속이 없어 매우 느립니다.`,
  unsupportedHost: (platform: string, arch: string) =>
    `vm 방식은 이 환경(${platform} ${arch})을 아직 지원하지 않습니다.`,
} as const;

export type WhpxState =
  'ready' | 'off' | 'reboot' | 'firmware' | 'nested' | 'missing' | 'unknown';

const VM_MODEL =
  /virtual|vmware|virtualbox|kvm|qemu|xen|parallels|bochs|bhyve|hvm domu/i;

/**
 * WHPX_PROBE_SCRIPT 의 출력을 읽는다. 하이퍼바이저가 돌고 있으면 펌웨어 값은 보지 않는다 (Hyper-V 가 숨긴다).
 * 하이퍼바이저가 없고 펌웨어 가상화가 꺼져 있으면, 기능이 꺼져 있어도 그것부터 고쳐야 한다 (켜도 동작하지 않는다).
 */
export function parseWhpxProbe(out: string): { state: WhpxState; vm: boolean } {
  const [state, hypervisor, firmware, ...model] = out.trim().split(/\s+/);
  const vm = VM_MODEL.test(model.join(' '));
  if (!state || !hypervisor) return { state: 'unknown', vm };
  if (state === 'none') return { state: 'missing', vm };
  if (hypervisor !== 'True' && firmware === 'False')
    return { state: vm ? 'nested' : 'firmware', vm };
  if (state !== '1') return { state: 'off', vm };
  return { state: hypervisor === 'True' ? 'ready' : 'reboot', vm };
}

/**
 * PowerShell 을 띄우고 CIM 을 세 번 묻는다 — 실행기·느린 PC 에서는 몇 초가 걸린다. 그래서 데스크톱 백엔드는
 * 이벤트 루프를 막지 않고 시간 제한이 있는 capture 를 넘긴다 (시간이 지나면 unknown — 막지 않고 주의만).
 */
export async function probeWhpx(
  capture: AsyncCapture
): Promise<{ state: WhpxState; vm: boolean }> {
  const r = await capture(POWERSHELL, [...PS_ARGS, WHPX_PROBE_SCRIPT]);
  return r.ok ? parseWhpxProbe(r.out) : { state: 'unknown', vm: false };
}

/** sysctl 값 하나 (읽지 못하면 null) */
async function sysctl(
  capture: AsyncCapture,
  name: string
): Promise<string | null> {
  const r = await capture('sysctl', ['-n', name]);
  return r.ok ? r.out.trim() : null;
}

export interface AccelProbeDeps {
  sys: Pick<HostSystem, 'platform' | 'arch' | 'fs'>;
  capture: AsyncCapture;
}

type Verdict = Pick<
  AcceleratorStatus,
  'available' | 'reason' | 'detail' | 'canEnable'
> & { manual?: AcceleratorManual };

const ready = (detail: string): Verdict => ({
  available: true,
  reason: 'ready',
  detail,
  canEnable: false,
});
const blocked = (
  reason: AccelReason,
  detail: string,
  manual?: AcceleratorManual
): Verdict => ({
  available: false,
  reason,
  detail,
  canEnable: false,
  ...(manual ? { manual } : {}),
});

async function whpxVerdict(
  label: string,
  capture: AsyncCapture
): Promise<Verdict> {
  const { state, vm } = await probeWhpx(capture);
  const t = ACCEL_TEXT.whpx;
  switch (state) {
    case 'ready':
      return ready(vm ? `${label} — ${t.inVm}` : label);
    case 'off':
      return {
        ...blocked('off', t.off, WHPX_MANUAL),
        canEnable: true,
      };
    // 확인하지 못했을 때도 켜기는 해 볼 수 있다 (이미 켜져 있으면 아무 일도 일어나지 않는다)
    case 'unknown':
      return {
        ...blocked('unknown', t.unknown, WHPX_MANUAL),
        canEnable: true,
      };
    default:
      return blocked(state, t[state]);
  }
}

async function hvfVerdict(
  label: string,
  arch: string,
  capture: AsyncCapture
): Promise<Verdict> {
  const t = ACCEL_TEXT.hvf;
  const support = await sysctl(capture, 'kern.hv_support');
  if (support === '1')
    return ready(arch === 'arm64' ? `${label} — ${t.arm64}` : label);
  if (support === null) return blocked('unknown', t.unknown);
  // 가상 머신 안의 macOS 는 kern.hv_vmm_present 가 1 이다 (GitHub 의 macOS 실행기도 그렇다)
  if ((await sysctl(capture, 'kern.hv_vmm_present')) === '1')
    return blocked('nested', t.nested);
  return blocked('unsupported', t.unsupported);
}

/** /proc/cpuinfo 의 flags 에 hypervisor 가 있으면 가상 머신 안이다 */
function linuxInVm(fs: HostSystem['fs']): boolean {
  try {
    return /^flags\s*:.*\bhypervisor\b/m.test(
      fs.readFileSync('/proc/cpuinfo', 'utf8')
    );
  } catch {
    return false;
  }
}

function kvmVerdict(
  label: string,
  probe: Extract<HostSpec['probe'], { kind: 'device' }>,
  fs: HostSystem['fs']
): Verdict {
  if (!fs.existsSync(probe.path))
    return linuxInVm(fs)
      ? blocked('nested', ACCEL_TEXT.kvm.nested)
      : blocked('missing', probe.missing);
  try {
    fs.accessSync(probe.path, R_OK_W_OK);
  } catch {
    return blocked('denied', probe.denied, KVM_GROUP_MANUAL);
  }
  return ready(label);
}

const asAccelerator = (value: string): Accelerator | null =>
  (ACCELERATORS as readonly string[]).includes(value)
    ? (value as Accelerator)
    : null;

/**
 * 이 컴퓨터에서 vm 드라이버의 가속을 쓸 수 있는지. 아무것도 바꾸지 않는다.
 * host 가 없으면(이 운영체제·CPU 구조를 vm 드라이버가 지원하지 않음) unsupported.
 * 설정 IRIS_BOX_VM_ACCEL 이 다른 값을 고르면 묻지 않고 override (tcg 면 slow).
 */
export async function probeAccelerator(
  host: HostSpec | undefined,
  config: Readonly<EnvValues>,
  { sys, capture }: AccelProbeDeps
): Promise<AcceleratorStatus> {
  if (!host)
    return {
      accelerator: null,
      label: 'vm',
      slow: false,
      ...blocked(
        'unsupported',
        ACCEL_TEXT.unsupportedHost(sys.platform, sys.arch)
      ),
    };
  const label = host.accelLabel;
  const chosen = config.IRIS_BOX_VM_ACCEL;
  if (chosen && chosen !== host.accel)
    return {
      accelerator: asAccelerator(chosen),
      label,
      available: true,
      reason: 'override',
      detail: ACCEL_TEXT.override(label, chosen),
      canEnable: false,
      slow: /^tcg\b/.test(chosen),
    };
  const probe = host.probe;
  const verdict =
    probe.kind === 'whpx'
      ? await whpxVerdict(label, capture)
      : probe.kind === 'hvf'
        ? await hvfVerdict(label, sys.arch, capture)
        : kvmVerdict(label, probe, sys.fs);
  return {
    accelerator: asAccelerator(host.accel),
    label,
    slow: false,
    ...verdict,
  };
}

/** doctor 의 한 줄: 안내 + (손으로 할 명령이 있으면) 그 명령 */
export function accelDetail(status: AcceleratorStatus): string {
  const manual = status.manual;
  if (!manual) return status.detail;
  return manual.shell === 'powershell-admin'
    ? `${status.detail} 직접 켜려면 관리자 PowerShell에서: ${manual.command}`
    : `${status.detail} 명령: ${manual.command}`;
}

/**
 * UAC 창을 띄워 Windows 하이퍼바이저 플랫폼을 켠다. 사용자가 먼저 동의한 뒤에만 부른다(화면의 단추, CLI 의 accel enable).
 * 성공해도 다시 시작해야 쓸 수 있다. 거절·실패는 IrisBoxError('host').
 * capture 는 사용자가 UAC 창에 답할 때까지 기다린다 — 데스크톱은 이벤트 루프를 막지 않는 것을 넘긴다.
 */
export async function enableWhpx(
  platform: NodeJS.Platform,
  capture: AsyncCapture
): Promise<EnableAcceleratorResult> {
  if (platform !== 'win32')
    fail(
      'Windows 하이퍼바이저 플랫폼은 Windows에서만 켤 수 있습니다.',
      'input'
    );
  const r = await capture(POWERSHELL, [...PS_ARGS, WHPX_ENABLE_SCRIPT]);
  if (!r.ok) {
    const why = r.out.includes(UAC_DECLINED)
      ? '관리자 권한 창(UAC)에서 "예"를 누르지 않아 켜지 않았습니다.'
      : `Windows 하이퍼바이저 플랫폼을 켜지 못했습니다 (${(r.err || r.out).trim() || '원인을 알 수 없음'}).`;
    fail(
      `${why} 다시 시도해 "예"를 선택하거나, 관리자 PowerShell에서 직접 실행하세요: ${WHPX_ENABLE_COMMAND}`,
      'host'
    );
  }
  return { rebootRequired: true };
}
