import { it } from 'vitest';
// 가상화 가속(accel.ts): 운영체제마다 "쓸 수 있는지, 없으면 왜, 무엇을 하면 되는지"와 Windows 에서 켜기.
// 진짜 PowerShell·sysctl 은 부르지 않는다 — 명령의 출력을 흉내 내어 판정만 본다 (실제 PC 에서의 확인은 docs/*-TEST.md).
import assert from 'node:assert/strict';
import type { CaptureResult, HostSystem } from '../../src/index.ts';
import {
  ACCEL_TEXT,
  KVM_GROUP_MANUAL,
  UAC_DECLINED,
  WHPX_ENABLE_COMMAND,
  WHPX_ENABLE_SCRIPT,
  WHPX_MANUAL,
  WHPX_PROBE_SCRIPT,
  accelDetail,
  createAcceleratorControl,
  createRuntimeDrivers,
  createVmDriver,
  enableWhpx,
  parseWhpxProbe,
  probeAccelerator,
  probeWhpx,
  HOSTS,
  ELEVATE_TIMEOUT_MS,
} from '../../src/driver/index.ts';
import type { AsyncCapture } from '../../src/host/capture.ts';
import { syncCapture } from '../../src/host/capture.ts';
import { bad, isCli, ok, vmSys, writeConfig } from './helpers.ts';

/** 명령 → 답 (없는 명령은 실패) */
const answers =
  (
    table: Record<string, CaptureResult | (() => CaptureResult)>
  ): AsyncCapture =>
  async (cmd, args) => {
    const key = cmd === 'sysctl' ? `sysctl ${args.at(-1)}` : cmd;
    const answer = table[key];
    if (!answer) return bad(`${key} 없음`);
    return typeof answer === 'function' ? answer() : answer;
  };

function fsOf({
  exists = [] as string[],
  denied = false,
  cpuinfo = undefined as string | undefined,
} = {}): HostSystem['fs'] {
  return {
    existsSync: (p: string) => exists.includes(p),
    readFileSync: (p: string) => {
      if (p === '/proc/cpuinfo' && cpuinfo !== undefined) return cpuinfo;
      throw new Error('ENOENT');
    },
    accessSync: () => {
      if (denied) throw new Error('EACCES');
    },
  } as unknown as HostSystem['fs'];
}

const probe = (
  platform: NodeJS.Platform,
  capture: AsyncCapture,
  {
    arch = 'x64',
    fs = fsOf(),
    config = {},
  }: {
    arch?: string;
    fs?: HostSystem['fs'];
    config?: Record<string, string>;
  } = {}
) =>
  probeAccelerator(HOSTS[platform], config, {
    sys: { platform, arch, fs },
    capture,
  });

const win = (out: string | null) =>
  probe('win32', answers(out === null ? {} : { 'powershell.exe': ok(out) }));

it('WHPX: 확인 출력 읽기 — 기능 상태 · 하이퍼바이저 · 펌웨어 가상화 · 모델', () => {
  const state = (out: string) => parseWhpxProbe(out).state;
  assert.equal(state('1 True False\r\n'), 'ready');
  assert.equal(state('2 True True'), 'off');
  assert.equal(state('3 False True'), 'off');
  assert.equal(state('1 False True'), 'reboot');
  assert.equal(state('1 False'), 'reboot');
  // 하이퍼바이저가 없고 펌웨어 가상화가 꺼져 있으면, 기능이 꺼져 있어도 BIOS 부터
  assert.equal(state('1 False False'), 'firmware');
  assert.equal(state('2 False False Dell Inc. XPS'), 'firmware');
  // 가상 머신 안(모델 이름)이면 펌웨어가 아니라 중첩 가상화
  assert.equal(state('2 False False Virtual Machine'), 'nested');
  assert.equal(state('1 False False VMware7,1'), 'nested');
  assert.equal(state('none True True'), 'missing');
  assert.equal(state('1'), 'unknown');
  assert.equal(state(''), 'unknown');
  assert.deepEqual(parseWhpxProbe('1 True False Virtual Machine'), {
    state: 'ready',
    vm: true,
  });
  assert.equal(parseWhpxProbe('1 True False').vm, false);
  assert.match(WHPX_PROBE_SCRIPT, /Win32_OptionalFeature.*HypervisorPlatform/);
  // 기능 자체가 없으면 none 을 낸다 (빈 값이면 다음 값들이 한 칸씩 밀린다)
  assert.match(WHPX_PROBE_SCRIPT, /else \{ 'none' \}/);
  assert.match(WHPX_PROBE_SCRIPT, /\$\(\$c\.Model\)"$/);
});

it('WHPX: 묻지 못하면 unknown', async () => {
  const sys = vmSys({ capture: () => bad('powershell 없음') });
  assert.deepEqual(await probeWhpx(syncCapture(sys)), {
    state: 'unknown',
    vm: false,
  });
});

it('Windows: 꺼져 있으면 앱이 켤 수 있고, 손으로 할 PowerShell 명령을 함께 준다', async () => {
  const off = await win('2 True True');
  assert.deepEqual(off, {
    accelerator: 'whpx',
    label: 'Windows 하이퍼바이저 플랫폼(WHPX)',
    available: false,
    reason: 'off',
    detail: ACCEL_TEXT.whpx.off,
    canEnable: true,
    slow: false,
    manual: WHPX_MANUAL,
  });
  assert.equal(WHPX_MANUAL.command, WHPX_ENABLE_COMMAND);
  assert.equal(WHPX_MANUAL.shell, 'powershell-admin');
  assert.match(
    accelDetail(off),
    /UAC.*다시 시작.*직접 켜려면 관리자 PowerShell 에서: Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All -NoRestart$/
  );

  const ready = await win('1 True False');
  assert.equal(ready.available, true);
  assert.equal(ready.reason, 'ready');
  assert.equal(ready.detail, 'Windows 하이퍼바이저 플랫폼(WHPX)');
  assert.equal(ready.canEnable, false);
  assert.equal(ready.manual, undefined);
  assert.equal(accelDetail(ready), ready.detail);
  assert.match(
    (await win('1 True False Virtual Machine')).detail,
    /가상 머신 안입니다/
  );

  const reboot = await win('1 False True');
  assert.equal(reboot.reason, 'reboot');
  assert.equal(reboot.canEnable, false);
  assert.match(reboot.detail, /다시 시작하세요/);

  assert.equal((await win('1 False False')).reason, 'firmware');
  assert.match((await win('1 False False')).detail, /BIOS/);
  const nested = await win('2 False False Virtual Machine');
  assert.equal(nested.reason, 'nested');
  assert.match(nested.detail, /중첩 가상화/);
  assert.equal(nested.canEnable, false);
  const missing = await win('none True True');
  assert.equal(missing.reason, 'missing');
  assert.match(missing.detail, /1803/);

  // 확인하지 못해도 켜기는 해 볼 수 있다
  const unknown = await win(null);
  assert.equal(unknown.reason, 'unknown');
  assert.equal(unknown.available, false);
  assert.equal(unknown.canEnable, true);
  assert.deepEqual(unknown.manual, WHPX_MANUAL);
});

it('macOS: kern.hv_support 가 1 이면 HVF, 아니면 가상 머신 안인지 · 지원하지 않는 Mac 인지', async () => {
  const mac = (table: Record<string, CaptureResult>, arch = 'arm64') =>
    probe('darwin', answers(table), { arch });

  const silicon = await mac({ 'sysctl kern.hv_support': ok('1\n') });
  assert.equal(silicon.accelerator, 'hvf');
  assert.equal(silicon.available, true);
  assert.match(
    silicon.detail,
    /^Hypervisor\.framework\(HVF\) — Apple Silicon 은 따로/
  );
  const intel = await mac({ 'sysctl kern.hv_support': ok('1') }, 'x64');
  assert.equal(intel.detail, 'Hypervisor.framework(HVF)');

  const old = await mac(
    {
      'sysctl kern.hv_support': ok('0'),
      'sysctl kern.hv_vmm_present': ok('0'),
    },
    'x64'
  );
  assert.equal(old.reason, 'unsupported');
  assert.equal(old.available, false);
  assert.equal(old.canEnable, false);
  assert.match(old.detail, /Intel Mac/);
  // hv_vmm_present 를 읽지 못해도(오래된 macOS) 지원하지 않는 Mac 으로
  assert.equal(
    (await mac({ 'sysctl kern.hv_support': ok('0') }, 'x64')).reason,
    'unsupported'
  );

  const vm = await mac({
    'sysctl kern.hv_support': ok('0'),
    'sysctl kern.hv_vmm_present': ok('1'),
  });
  assert.equal(vm.reason, 'nested');
  assert.match(vm.detail, /가상 머신 안/);

  const unknown = await mac({});
  assert.equal(unknown.reason, 'unknown');
  assert.equal(unknown.canEnable, false);
});

it('Linux: /dev/kvm 이 있고 쓸 수 있으면 KVM. 없으면 가상 머신 안인지 보고, 권한이 없으면 kvm 그룹 명령', async () => {
  const linux = (fs: HostSystem['fs']) => probe('linux', answers({}), { fs });
  const ready = await linux(fsOf({ exists: ['/dev/kvm'] }));
  assert.equal(ready.accelerator, 'kvm');
  assert.equal(ready.detail, 'KVM');
  assert.equal(ready.available, true);

  const missing = await linux(fsOf({ cpuinfo: 'flags\t: fpu vme sse4_2\n' }));
  assert.equal(missing.reason, 'missing');
  assert.match(missing.detail, /BIOS/);
  // /proc/cpuinfo 를 읽지 못해도 missing
  assert.equal((await linux(fsOf())).reason, 'missing');

  const nested = await linux(
    fsOf({
      cpuinfo: 'processor\t: 0\nflags\t\t: fpu sse4_2 hypervisor lahf_lm\n',
    })
  );
  assert.equal(nested.reason, 'nested');
  assert.match(nested.detail, /가상 머신 안/);

  const denied = await linux(fsOf({ exists: ['/dev/kvm'], denied: true }));
  assert.equal(denied.reason, 'denied');
  assert.deepEqual(denied.manual, KVM_GROUP_MANUAL);
  assert.match(
    accelDetail(denied),
    /권한이 없습니다.* 명령: sudo usermod -aG kvm \$USER$/
  );
});

it('설정이 다른 방식을 고르면 묻지 않고 override — tcg 는 느림으로 표시', async () => {
  let asked = 0;
  const capture: AsyncCapture = async () => {
    asked += 1;
    return ok('1 True False');
  };
  const tcg = await probe('win32', capture, {
    config: { IRIS_BOX_VM_ACCEL: 'tcg' },
  });
  assert.equal(asked, 0);
  assert.deepEqual(tcg, {
    accelerator: 'tcg',
    label: 'Windows 하이퍼바이저 플랫폼(WHPX)',
    available: true,
    reason: 'override',
    detail:
      '설정(IRIS_BOX_VM_ACCEL)에 따라 Windows 하이퍼바이저 플랫폼(WHPX) 대신 tcg 을(를) 씁니다. tcg 는 가속이 없어 매우 느립니다.',
    canEnable: false,
    slow: true,
  });
  const odd = await probe('linux', capture, {
    config: { IRIS_BOX_VM_ACCEL: 'kvm,thread=multi' },
  });
  assert.equal(odd.accelerator, null);
  assert.equal(odd.slow, false);
  // 기본값과 같은 값이면 override 가 아니다
  const same = await probe('linux', capture, {
    fs: fsOf({ exists: ['/dev/kvm'] }),
    config: { IRIS_BOX_VM_ACCEL: 'kvm' },
  });
  assert.equal(same.reason, 'ready');
});

it('vm 드라이버가 지원하지 않는 환경이면 unsupported (가속 없음)', async () => {
  const none = await probeAccelerator(
    undefined,
    {},
    {
      sys: { platform: 'freebsd', arch: 'x64', fs: fsOf() },
      capture: answers({}),
    }
  );
  assert.deepEqual(none, {
    accelerator: null,
    label: 'vm',
    slow: false,
    available: false,
    reason: 'unsupported',
    detail: 'vm 드라이버는 이 환경(freebsd x64)을 아직 지원하지 않습니다.',
    canEnable: false,
  });
  // 운영체제는 되지만 CPU 구조가 안 되는 경우(ARM64 Windows)도 드라이버가 같은 답을 준다
  const sys = vmSys({ platform: 'win32', arch: 'arm64' });
  const status = await createVmDriver(sys, sys.home).acceleratorStatus({});
  assert.equal(status.reason, 'unsupported');
  assert.match(status.detail, /win32 arm64/);
});

it('WHPX 켜기 스크립트: UAC 창으로 관리자 PowerShell 을 띄우고 그 종료 코드로 끝낸다. 거절은 표시를 낸다', () => {
  assert.match(
    WHPX_ENABLE_SCRIPT,
    /Start-Process -FilePath powershell\.exe -Verb RunAs -Wait -PassThru/
  );
  assert.ok(WHPX_ENABLE_SCRIPT.includes(WHPX_ENABLE_COMMAND));
  assert.ok(
    WHPX_ENABLE_SCRIPT.startsWith("$ErrorActionPreference = 'Stop'; try {")
  );
  assert.ok(WHPX_ENABLE_SCRIPT.includes("''Stop''"));
  assert.ok(WHPX_ENABLE_SCRIPT.includes('exit $p.ExitCode } catch {'));
  assert.ok(
    WHPX_ENABLE_SCRIPT.endsWith(
      `NativeErrorCode -eq 1223) { '${UAC_DECLINED}' }; exit 1 }`
    )
  );
});

it('enableWhpx: 성공하면 다시 시작 필요, 거절·실패는 host 오류에 손으로 할 명령을 함께', async () => {
  const calls: (readonly string[])[] = [];
  const done = await enableWhpx('win32', async (cmd, args) => {
    calls.push([cmd, ...args]);
    return ok('');
  });
  assert.deepEqual(done, { rebootRequired: true });
  assert.deepEqual(calls[0]!.slice(0, 4), [
    'powershell.exe',
    '-NoProfile',
    '-NonInteractive',
    '-Command',
  ]);
  assert.equal(calls[0]!.at(-1), WHPX_ENABLE_SCRIPT);

  await assert.rejects(
    enableWhpx('win32', async () => bad('', UAC_DECLINED)),
    (e: unknown) =>
      isCli(
        /^관리자 권한 창\(UAC\)에서 "예"를 누르지 않아 켜지 않았습니다\. .*: Enable-WindowsOptionalFeature/
      )(e) && (e as { code: string }).code === 'host'
  );
  await assert.rejects(
    enableWhpx('win32', async () => bad('작업 실패')),
    isCli(/^Windows 하이퍼바이저 플랫폼을 켜지 못했습니다 \(작업 실패\)\. /)
  );
  await assert.rejects(
    enableWhpx('win32', async () => bad('', 'code 1')),
    isCli(/켜지 못했습니다 \(code 1\)/)
  );
  await assert.rejects(
    enableWhpx('win32', async () => bad('')),
    isCli(/켜지 못했습니다 \(까닭을 알 수 없음\)/)
  );
  await assert.rejects(
    enableWhpx('linux', async () => ok('')),
    isCli(/Windows 에서만/)
  );
});

/** Windows vm 드라이버: 묻기(probe)와 켜기(enable)에 답을 따로 준다 */
function winDriver(probeOut: string | null, env: Record<string, string> = {}) {
  const sys = vmSys({
    platform: 'win32',
    capture: (cmd, args) =>
      cmd === 'powershell.exe' && args.at(-1) === WHPX_PROBE_SCRIPT
        ? probeOut === null
          ? bad('blocked')
          : ok(probeOut)
        : null,
  });
  Object.assign(sys.env as Record<string, string>, env);
  const elevated: (readonly string[])[] = [];
  const driver = createVmDriver(sys, sys.home, {
    elevatedCapture: async (cmd, args) => {
      elevated.push([cmd, ...args]);
      return ok('');
    },
  });
  return { sys, driver, elevated };
}

it('드라이버의 켜기: 꺼져 있을 때만 UAC 창을 띄우고, 이미 켰거나 켤 수 없으면 띄우지 않는다', async () => {
  const off = winDriver('2 True True');
  assert.deepEqual(await off.driver.enableAccelerator({}), {
    rebootRequired: true,
  });
  assert.equal(off.elevated.length, 1);
  assert.equal(off.elevated[0]!.at(-1), WHPX_ENABLE_SCRIPT);
  // 확인하지 못했을 때도 켜 본다
  const unknown = winDriver(null);
  await unknown.driver.enableAccelerator({});
  assert.equal(unknown.elevated.length, 1);

  const ready = winDriver('1 True False');
  assert.deepEqual(await ready.driver.enableAccelerator({}), {
    rebootRequired: false,
  });
  const reboot = winDriver('1 False True');
  assert.deepEqual(await reboot.driver.enableAccelerator({}), {
    rebootRequired: true,
  });
  const firmware = winDriver('1 False False');
  await assert.rejects(
    firmware.driver.enableAccelerator({}),
    (e: unknown) => isCli(/BIOS/)(e) && (e as { code: string }).code === 'input'
  );
  for (const d of [ready, reboot, firmware]) assert.equal(d.elevated.length, 0);

  // 시험(e2e)에서는 묻지도 않고 거절한다
  const e2e = winDriver('2 True True', { IRIS_BOX_NO_ELEVATE: '1' });
  await assert.rejects(
    e2e.driver.enableAccelerator({}),
    isCli(/IRIS_BOX_NO_ELEVATE=1/)
  );
  assert.equal(e2e.elevated.length, 0);
  assert.equal(
    e2e.sys.calls.filter((c) => c.cmd === 'powershell.exe').length,
    0
  );

  // Linux 에서 쓸 수 없으면 그 안내로 input 오류 (켤 것이 없다)
  const linux = vmSys({ kvm: 'none' });
  await assert.rejects(
    createVmDriver(linux, linux.home).enableAccelerator({}),
    isCli(/\/dev\/kvm 이 없습니다/)
  );
});

it('createAcceleratorControl: 부를 때마다 설정을 새로 읽고 새로 묻는다 (다시 시작한 뒤 다시 묻기만 하면 된다)', async () => {
  let state = '2 True True';
  const sys = vmSys({
    platform: 'win32',
    capture: (cmd) => (cmd === 'powershell.exe' ? ok(state) : null),
  });
  const control = createAcceleratorControl(sys, sys.home);
  assert.equal((await control.status()).reason, 'off');
  assert.deepEqual(await control.enable(), { rebootRequired: true });
  state = '1 False True';
  assert.equal((await control.status()).reason, 'reboot');
  state = '1 True False';
  assert.equal((await control.status()).available, true);
  writeConfig(sys, 'IRIS_BOX_VM_ACCEL=tcg\n');
  assert.equal((await control.status()).slow, true);
});

it('createRuntimeDrivers: 데스크톱은 UAC 를 기다리는 동안 막지 않는 capture 를 긴 시간 제한으로 쓴다', async () => {
  const spawned: string[][] = [];
  const sys = vmSys({ platform: 'win32' });
  const processes = {
    spawn: ({ cmd, args }: { cmd: string; args: readonly string[] }) => {
      spawned.push([cmd, ...args]);
      const out = args.at(-1) === WHPX_PROBE_SCRIPT ? '2 True True' : '';
      return {
        onLine: (fn: (stream: 'stdout', line: string) => void) =>
          out && queueMicrotask(() => fn('stdout', out)),
        exited: new Promise((resolve) =>
          setTimeout(() => resolve({ code: 0, signal: null }), 1)
        ),
        stop: async () => {},
      };
    },
  };
  const { accelerator } = createRuntimeDrivers(sys, sys.home, {
    processes: processes as never,
  });
  assert.deepEqual(await accelerator.enable(), { rebootRequired: true });
  assert.equal(spawned.at(-1)!.at(-1), WHPX_ENABLE_SCRIPT);
  // 동기 capture(spawnSync)는 쓰지 않았다
  assert.equal(sys.calls.filter((c) => c.cmd === 'powershell.exe').length, 0);
  assert.equal(ELEVATE_TIMEOUT_MS, 600_000);

  const cli = createRuntimeDrivers(sys, sys.home);
  assert.equal((await cli.accelerator.status()).reason, 'unknown');
});
