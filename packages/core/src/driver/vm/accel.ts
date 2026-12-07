// Windows 하이퍼바이저 플랫폼(WHPX): 켜져 있는지 묻기와, 꺼져 있으면 켜기.
//
// 이 기능은 Windows 의 선택 기능이라 처음 한 번은 관리자 권한으로 켜고 컴퓨터를 다시 시작해야 한다 — 피할 방법이 없다.
// 앱은 이것을 사용자가 손으로 하게 두지 않고, 사용자가 동의하면 UAC 창(관리자 권한 묻기)을 띄워 대신 켠다.
//
// 묻기는 관리자 권한 없이 한다 (CIM 의 Win32_OptionalFeature · Win32_ComputerSystem · Win32_Processor 는 일반 사용자도 읽는다).
// **미검증**: 2026-12-07 기준으로 Windows 에서 이 두 명령을 아무도 실행해 보지 않았다 (docs/WINDOWS-TEST.md).
import type { HostSystem } from '../../api/system.ts';
import type { AsyncCapture } from '../../host/capture.ts';
import { fail } from '../config.ts';

const POWERSHELL = 'powershell.exe';
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-Command'];

/** 세 값을 공백으로 이어 한 줄로: 기능 상태(1=켜짐) · 하이퍼바이저가 돌고 있는가 · 펌웨어 가상화 */
export const WHPX_PROBE_SCRIPT =
  '$f = Get-CimInstance -ClassName Win32_OptionalFeature -Filter "Name=\'HypervisorPlatform\'"; ' +
  '$c = Get-CimInstance -ClassName Win32_ComputerSystem; ' +
  '$p = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1; ' +
  '"$($f.InstallState) $($c.HypervisorPresent) $($p.VirtualizationFirmwareEnabled)"';

/** 관리자 PowerShell 에서 실행할 명령 (안내문에도 그대로 보여 준다) */
export const WHPX_ENABLE_COMMAND =
  'Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart';

/**
 * UAC 창을 띄워 관리자 PowerShell 로 위 명령을 실행하고, 그 종료 코드로 끝낸다.
 * 바깥·안쪽 모두 오류를 멈춤으로 바꿔(ErrorActionPreference=Stop) 실패·UAC 거절이 0 이 아닌 종료 코드가 되게 한다.
 */
export const WHPX_ENABLE_SCRIPT =
  "$ErrorActionPreference = 'Stop'; try { " +
  "$p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-Command','" +
  `$ErrorActionPreference = ''Stop''; ${WHPX_ENABLE_COMMAND} | Out-Null'; exit $p.ExitCode } catch { exit 1 }`;

export type WhpxState = 'ready' | 'off' | 'reboot' | 'firmware' | 'unknown';

export const WHPX_TEXT: Readonly<Record<Exclude<WhpxState, 'ready'>, string>> =
  {
    off: `"Windows 하이퍼바이저 플랫폼" 기능이 꺼져 있습니다. 처음 한 번만 켜면 됩니다 — Iris-Box 가 관리자 권한(UAC 창)을 물어 대신 켤 수 있고, 켠 뒤에는 컴퓨터를 다시 시작해야 합니다. 직접 켜려면 관리자 PowerShell 에서: ${WHPX_ENABLE_COMMAND}`,
    reboot:
      '"Windows 하이퍼바이저 플랫폼" 기능은 켜져 있지만 아직 동작하지 않습니다. 컴퓨터를 다시 시작하세요.',
    firmware:
      '이 PC 의 펌웨어(BIOS/UEFI)에서 가상화(Intel VT-x 또는 AMD-V, "SVM")가 꺼져 있습니다. 컴퓨터를 켤 때 BIOS 설정에 들어가 켜야 합니다 (제조사마다 메뉴 이름이 다릅니다).',
    unknown:
      '"Windows 하이퍼바이저 플랫폼" 기능이 켜져 있는지 확인하지 못했습니다. 켜기 시도에서 막히면 이 기능부터 확인하세요.',
  };

/** WHPX_PROBE_SCRIPT 의 출력을 읽는다. 하이퍼바이저가 돌고 있으면 펌웨어 값은 보지 않는다 (Hyper-V 가 숨긴다) */
export function parseWhpxProbe(out: string): WhpxState {
  const [state, hypervisor, firmware] = out.trim().split(/\s+/);
  if (!state || !hypervisor) return 'unknown';
  if (state !== '1') return 'off';
  if (hypervisor === 'True') return 'ready';
  return firmware === 'False' ? 'firmware' : 'reboot';
}

/**
 * PowerShell 을 띄우고 CIM 을 세 번 묻는다 — 실행기·느린 PC 에서는 몇 초가 걸린다. 그래서 데스크톱 백엔드는
 * 이벤트 루프를 막지 않고 시간 제한이 있는 capture 를 넘긴다 (시간이 지나면 unknown — 막지 않고 주의만).
 */
export async function probeWhpx(capture: AsyncCapture): Promise<WhpxState> {
  const r = await capture(POWERSHELL, [...PS_ARGS, WHPX_PROBE_SCRIPT]);
  return r.ok ? parseWhpxProbe(r.out) : 'unknown';
}

/**
 * UAC 창을 띄워 Windows 하이퍼바이저 플랫폼을 켠다. 사용자가 먼저 동의한 뒤에만 부른다(화면·CLI 가 묻는다).
 * 성공해도 다시 시작해야 쓸 수 있다. 실패(거절·오류)는 IrisBoxError('host').
 */
export function enableWhpx(sys: Pick<HostSystem, 'platform' | 'capture'>): {
  rebootRequired: true;
} {
  if (sys.platform !== 'win32')
    fail('Windows 하이퍼바이저 플랫폼은 Windows 에서만 켭니다.', 'input');
  const r = sys.capture(POWERSHELL, [...PS_ARGS, WHPX_ENABLE_SCRIPT]);
  if (!r.ok)
    fail(
      `Windows 하이퍼바이저 플랫폼을 켜지 못했습니다. UAC 창에서 "예"를 눌러야 합니다. 직접 켜려면 관리자 PowerShell 에서: ${WHPX_ENABLE_COMMAND} (${(r.err || r.out).trim()})`,
      'host'
    );
  return { rebootRequired: true };
}
