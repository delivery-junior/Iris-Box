// 점검·상태가 데스크톱 백엔드의 이벤트 루프를 막지 않고(ProcessHost 로 띄워 기다림), 겹친 점검을 한 번으로 줄이고,
// 상태 묻기만으로 설정·토큰을 만들지 않는지.
import assert from 'node:assert/strict';
import { it } from 'vitest';
import type {
  ChildExit,
  ChildHandle,
  ChildSpec,
  DriverProbe,
  ProcessHost,
  RuntimeDriver,
} from '../../src/index.ts';
import {
  createDriverSelector,
  createDirectRuntime,
  createRuntimeDrivers,
  createVmRuntime,
  PROBE_CACHE_MS,
} from '../../src/driver/index.ts';
import { syncCapture } from '../../src/host/capture.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { bad, fakeSys, ok, vmSys, writeConfig } from './helpers.ts';

/** probe 를 부른 횟수를 세고, release 할 때까지 끝나지 않는 가짜 드라이버 */
function slowDriver(id: 'direct' | 'vm', usable: boolean) {
  let release: () => void = () => {};
  let gate = Promise.resolve();
  const driver = {
    id,
    probes: 0,
    hold() {
      gate = new Promise<void>((resolve) => (release = resolve));
    },
    release: () => release(),
    async probe(): Promise<DriverProbe> {
      driver.probes++;
      await gate;
      return {
        driver: id,
        usable,
        checks: usable
          ? [{ level: 'ok', title: 'x', detail: '' }]
          : [{ level: 'fail', title: 'x', detail: '' }],
      };
    },
  };
  return driver;
}

it('selector: 두 드라이버를 함께 점검하고, 겹친 호출은 같은 점검을 기다리며, 결과를 잠깐 다시 쓴다', async () => {
  const direct = slowDriver('direct', false);
  const vm = slowDriver('vm', true);
  let clock = 1_000;
  const selector = createDriverSelector(
    {
      direct: direct as unknown as RuntimeDriver,
      vm: vm as unknown as RuntimeDriver,
    },
    { now: () => clock }
  );
  direct.hold();
  vm.hold();
  const first = selector.select();
  const second = selector.select('direct');
  // 두 드라이버의 점검이 함께 시작됐다 (direct 가 끝나기 전에 vm 도 불렸다)
  await Promise.resolve();
  assert.equal(direct.probes, 1);
  assert.equal(vm.probes, 1);
  direct.release();
  vm.release();
  assert.equal((await first).driver, vm);
  assert.equal((await second).driver, null);
  assert.equal(direct.probes, 1, '겹친 호출은 한 번만 점검한다');

  // cacheMs 안에서는 다시 점검하지 않는다. 돌려준 배열을 고쳐도 기억한 결과는 그대로
  clock += PROBE_CACHE_MS - 1;
  const again = await selector.select();
  again.probes.pop();
  assert.equal((await selector.select('vm')).probes.length, 2);
  assert.equal(direct.probes, 1);
  // 지나면 다시 점검한다
  clock += 1;
  await selector.select();
  assert.equal(direct.probes, 2);
});

it('selector: 점검이 실패하면 기억하지 않고 다음 호출이 다시 점검한다. cacheMs 0 이면 겹친 호출만 묶는다', async () => {
  let fail = true;
  const broken = {
    id: 'direct',
    async probe(): Promise<DriverProbe> {
      if (fail) throw new Error('boom');
      return { driver: 'direct', usable: true, checks: [] };
    },
  } as unknown as RuntimeDriver;
  const vm = slowDriver('vm', false);
  const selector = createDriverSelector({ direct: broken, vm: vm as never });
  await assert.rejects(selector.select(), /boom/);
  fail = false;
  assert.equal((await selector.select()).driver, broken);

  const fresh = createDriverSelector(
    { direct: broken, vm: vm as never },
    { cacheMs: 0 }
  );
  const before = vm.probes;
  await fresh.select();
  await fresh.select();
  assert.equal(vm.probes, before + 2);
});

it('selector.forget: 기억한 점검을 버린다. 버리기 전에 시작한 점검의 결과는 기억하지 않고, 그 뒤의 점검을 지우지도 않는다', async () => {
  const direct = slowDriver('direct', false);
  // 점검마다 따로 끝낼 수 있는 vm
  const gates: (() => void)[] = [];
  let held = false;
  const vm = {
    id: 'vm',
    probes: 0,
    async probe(): Promise<DriverProbe> {
      vm.probes++;
      if (held) await new Promise<void>((resolve) => gates.push(resolve));
      return { driver: 'vm', usable: true, checks: [] };
    },
  };
  const selector = createDriverSelector({
    direct: direct as unknown as RuntimeDriver,
    vm: vm as unknown as RuntimeDriver,
  });
  await selector.select();
  assert.equal(vm.probes, 1);
  selector.forget();
  await selector.select();
  assert.equal(vm.probes, 2, '버린 뒤에는 새로 점검한다');

  // 점검 도중에 버리면: 다음 호출은 새 점검을 시작하고, 옛 점검이 끝나도 새 점검을 지우거나 덮지 않는다
  held = true;
  selector.forget();
  const old = selector.select();
  await Promise.resolve();
  assert.equal(vm.probes, 3);
  selector.forget();
  const fresh = selector.select();
  const joined = selector.select();
  await Promise.resolve();
  assert.equal(vm.probes, 4, '버린 뒤의 호출은 새 점검 하나를 함께 기다린다');
  gates[0]!();
  await old;
  const overlapping = selector.select();
  await Promise.resolve();
  assert.equal(
    vm.probes,
    4,
    '옛 점검이 끝나도 진행 중인 새 점검을 지우지 않는다'
  );
  gates[1]!();
  await Promise.all([fresh, joined, overlapping]);
  await selector.select();
  assert.equal(vm.probes, 4, '새 점검의 결과는 기억한다');
});

/** 명령마다 정해진 답을 내는 가짜 ProcessHost (점검 명령이 sys.capture 가 아니라 여기로 오는지 본다) */
function answeringProcesses(
  answer: (spec: ChildSpec) => { lines?: string[]; code: number | null }
) {
  const spawned: ChildSpec[] = [];
  const processes: ProcessHost = {
    spawn(spec) {
      spawned.push(spec);
      const { lines = [], code } = answer(spec);
      let listener: (s: 'stdout' | 'stderr', l: string) => void = () => {};
      const exit: ChildExit = { code, signal: null };
      const handle: ChildHandle = {
        pid: 1,
        onLine: (next) => void (listener = next),
        onMessage: () => {},
        send: () => {},
        exited: Promise.resolve().then(() => {
          for (const line of lines) listener('stdout', line);
          return exit;
        }),
        stop: async () => exit,
      };
      return handle;
    },
  };
  return { processes, spawned };
}

it('createRuntimeDrivers({ processes }): 점검의 짧은 명령(docker, qemu --version, sysctl)도 ProcessHost 로 — sys.capture(spawnSync)를 부르지 않는다', async () => {
  const sys = vmSys({ platform: 'darwin', arch: 'arm64' });
  const { processes, spawned } = answeringProcesses((spec) => {
    if (spec.cmd === 'docker') return { code: null };
    if (spec.cmd === 'sysctl') return { lines: ['1'], code: 0 };
    if (spec.args[0] === '--version')
      return { lines: ['QEMU emulator version 10.1.0'], code: 0 };
    return { code: 1 };
  });
  const { selector } = createRuntimeDrivers(sys, sys.home, { processes });
  const { driver, probes } = await selector.select();
  assert.equal(driver?.id, 'vm');
  assert.equal(probes[0]!.usable, false);
  assert.match(probes[0]!.checks.map((c) => c.detail).join('\n'), /Docker/);
  assert.deepEqual(
    sys.calls.filter((c) => c.kind === 'capture'),
    [],
    'spawnSync 로 기다린 명령이 없다'
  );
  assert.ok(spawned.some((s) => s.cmd === 'sysctl'));
  assert.ok(spawned.some((s) => s.cmd === 'docker' && s.args[0] === 'info'));
});

it('direct.status: 꺼져 있으면 토큰을 읽지 않고(설정도 만들지 않고), 켜져 있으면 세 가지를 함께 묻고 토큰으로 Iris-EX 에 묻는다', async () => {
  let tokenReads = 0;
  const token = async () => {
    tokenReads++;
    return 'tok';
  };
  const off = fakeSys({
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
  });
  const stopped = await createDirectRuntime(off, off.home, { token }).status();
  assert.equal(stopped.phase, 'stopped');
  assert.equal(tokenReads, 0);
  assert.equal(existsSync(join(off.home, '.env')), false);

  const on = fakeSys({
    capture: (_c, args) => {
      if (args[0] === 'inspect') return ok('true');
      const script = args.at(-1) ?? '';
      if (script.startsWith('getprop')) return ok('1');
      if (script.startsWith('dumpsys')) return ok('    versionName=26.1.0');
      if (script.startsWith('ls')) return ok('1');
      return null;
    },
    fetch: () => {
      throw new Error('offline');
    },
  });
  writeConfig(on);
  const running = await createDirectRuntime(on, on.home, {
    token,
    capture: syncCapture(on),
  }).status();
  assert.deepEqual(running, {
    driver: 'direct',
    phase: 'ready',
    android: { booted: true },
    kakaoTalk: { installed: true, version: '26.1.0', loggedIn: true },
    irisEx: { reachable: false },
  });
  assert.equal(tokenReads, 1);
  // 실패한 명령은 빈 답으로 (로그인 안 됨, 설치 안 됨)
  const quiet = fakeSys({
    capture: (_c, args) =>
      args[0] === 'inspect' ? ok('true') : bad('exec failed'),
    fetch: () => {
      throw new Error('offline');
    },
  });
  writeConfig(quiet);
  assert.deepEqual(
    (await createDirectRuntime(quiet, quiet.home).status()).kakaoTalk,
    { installed: false, loggedIn: false }
  );
});

it('vm.status: 꺼져 있으면 토큰을 읽지 않는다', async () => {
  const sys = vmSys();
  const status = await createVmRuntime(sys, sys.home, {
    token: async () => {
      throw new Error('토큰을 읽으면 안 됩니다');
    },
  }).status();
  assert.equal(status.phase, 'stopped');
});
