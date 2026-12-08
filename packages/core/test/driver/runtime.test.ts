// direct · vm 드라이버를 RuntimeDriver(데스크톱이 쓰는 모양)로 감싼 것. 가짜 System 으로 무엇을 부르고 무엇을 돌려주는지 본다.
import { fakeApk, fakePorts } from '@iris-box/testkit';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import {
  IrisBoxError,
  type ArtifactSpec,
  type Progress,
  type RuntimeDriver,
} from '../../src/index.ts';
import {
  bindWarning,
  createDirectRuntime,
  createRuntimeDrivers,
  createVmRuntime,
  irisInfo,
  irisLogTail,
  toProbe,
  tarEntry,
  acquireDriverLock,
  vmBootProgress,
  vmPhase,
} from '../../src/driver/index.ts';
import {
  bad,
  dockerArgs,
  execAgent,
  fakeSys,
  isCli,
  ok,
  ourQmp,
  vmSys,
  writeConfig,
  systemQemuOnly,
} from './helpers.ts';

const SPEC: ArtifactSpec = {
  id: 'iris-ex-apk',
  version: 'v0.36',
  platform: 'any',
  arch: 'any',
  url: 'https://example.invalid/Iris-EX.apk',
  sha256: createHash('sha256').update('APK').digest('hex'),
  bytes: 3,
  license: 'MIT',
  sourceUrl: 'https://example.invalid/src',
  notice: '시험용 고지',
};

async function collect(
  driver: RuntimeDriver,
  source: 'iris-ex' | 'android' | 'vm',
  signal = new AbortController().signal
): Promise<string[]> {
  const lines: string[] = [];
  for await (const line of driver.logs(source, signal)) lines.push(line);
  return lines;
}

/** 컨테이너가 켜져 있고 안드로이드가 답하는 docker */
const androidUp =
  (answers: Record<string, string>) =>
  (_cmd: string, args: readonly string[]) => {
    if (args[0] === 'inspect') return ok('true');
    if (args[0] !== 'exec') return null;
    const sh = args.at(-1) as string;
    for (const [prefix, out] of Object.entries(answers))
      if (sh.startsWith(prefix)) return ok(out);
    return ok('');
  };

it('bindWarning: 이 컴퓨터 밖에서 닿는 주소일 때만 경고', () => {
  for (const bind of [undefined, '127.0.0.1', 'localhost', '::1', '[::1]'])
    assert.equal(bindWarning(bind ? { IRIS_BOX_BIND: bind } : {}), null);
  assert.match(
    bindWarning({ IRIS_BOX_BIND: '0.0.0.0' }) as string,
    /^IRIS_BOX_BIND=0\.0\.0\.0 설정 때문에 Iris-EX 포트가 이 컴퓨터 밖/
  );
  assert.match(
    bindWarning({ IRIS_BOX_BIND: '192.0.2.7' }) as string,
    /192\.0\.2\.7/
  );
});

it('irisInfo: 판 번호·감지 방식이 문자열일 때만 구조로 옮긴다', async () => {
  const sys = fakeSys({
    fetch: async () => ({
      ok: true,
      json: async () => ({
        name: 'Iris-EX',
        version: 3,
        realtime: { mode: 7 },
      }),
    }),
  });
  assert.deepEqual(await irisInfo(sys, { IRIS_TOKEN: 't' }), {
    reachable: true,
    text: 'Iris-EX 3 · 감지 방식 7',
    version: undefined,
    realtimeMode: undefined,
  });
});

it('toProbe · vmPhase', () => {
  assert.deepEqual(toProbe('direct', []), {
    driver: 'direct',
    usable: true,
    checks: [],
  });
  const fail = [{ level: 'fail' as const, title: 'x', detail: 'y' }];
  assert.deepEqual(toProbe('vm', fail, 'kvm'), {
    driver: 'vm',
    usable: false,
    checks: fail,
    accelerator: 'kvm',
  });
  assert.equal(vmPhase('error: no space'), 'error');
  assert.equal(vmPhase('starting'), 'booting');
  assert.equal(vmPhase('stopping'), 'stopping');
  for (const state of [
    'booting',
    'preparing',
    'building',
    'pulling x',
    'restarting',
    'new',
  ])
    assert.equal(vmPhase(state), 'starting');
});

it('direct: probe는 doctor와 같은 점검 + 열린 주소 경고, endpoints는 늘 127.0.0.1로 안내', async () => {
  const sys = fakeSys();
  const d = createDirectRuntime(sys, sys.home, { ports: fakePorts() });
  assert.equal(d.id, 'direct');
  const probe = await d.probe();
  assert.equal(probe.usable, true);
  assert.deepEqual(
    probe.checks.map((c) => c.title),
    ['Docker', 'binder', '메모리 페이지', '포트 (Iris-EX)']
  );
  assert.deepEqual(await d.endpoints(), { irisUrl: 'http://127.0.0.1:3000' });
  writeConfig(sys, 'IRIS_BOX_BIND=0.0.0.0\nIRIS_BOX_PORT=3100\nIRIS_TOKEN=t\n');
  assert.equal((await d.probe()).checks.at(-2)!.title, '열린 주소');
  assert.deepEqual(await d.endpoints(), { irisUrl: 'http://127.0.0.1:3100' });
});

it('direct: prepare는 이미지를 만든다 (고정 해시로 받은 APK), 실패하면 한 줄 오류', async () => {
  const sys = fakeSys({
    fetch: async () => new Response('APK', { status: 200 }),
  });
  writeConfig(sys);
  const steps: Progress[] = [];
  await createDirectRuntime(sys, sys.home, { irisApk: SPEC }).prepare((p) =>
    steps.push(p)
  );
  assert.deepEqual(
    steps.map((p) => p.step),
    ['build-image']
  );
  assert.deepEqual(dockerArgs(sys), [
    ['build', '-t', 'iris-box:local', join(sys.root, 'image')],
  ]);
  await createDirectRuntime(sys, sys.home, { irisApk: SPEC }).prepare();

  // ARM64 호스트(가짜 System 의 기본)는 64비트 전용 바탕 이미지로 만든다. x86_64 는 Dockerfile 의 기본값 그대로
  const DOCKERFILE =
    'ARG REDROID_IMAGE=redroid/redroid:14.0.0-latest@sha256:aaa\nARG REDROID_IMAGE_ARM64=redroid/redroid:14.0.0_64only-latest@sha256:bbb\n';
  for (const [arch, extra] of [
    [
      'arm64',
      [
        '--build-arg',
        'REDROID_IMAGE=redroid/redroid:14.0.0_64only-latest@sha256:bbb',
      ],
    ],
    ['x64', []],
  ] as const) {
    const host = fakeSys({
      arch,
      fetch: async () => new Response('APK', { status: 200 }),
    });
    writeConfig(host);
    writeFileSync(join(host.root, 'image', 'Dockerfile'), DOCKERFILE);
    await createDirectRuntime(host, host.home, { irisApk: SPEC }).prepare();
    assert.deepEqual(dockerArgs(host), [
      ['build', ...extra, '-t', 'iris-box:local', join(host.root, 'image')],
    ]);
  }

  const failing = fakeSys({
    fetch: async () => new Response('APK', { status: 200 }),
    run: () => 2,
  });
  writeConfig(failing);
  await assert.rejects(
    createDirectRuntime(failing, failing.home, { irisApk: SPEC }).prepare(),
    isCli(/이미지를 만들지 못했습니다 \(docker build 종료 코드 2\)/)
  );
});

it('direct: up은 켜져 있으면 아무것도 안 하고, 꺼져 있으면 켜고 토큰을 넣는다. 0.0.0.0이면 경고', async () => {
  const on = fakeSys();
  writeConfig(on);
  await createDirectRuntime(on, on.home).up();
  assert.deepEqual(dockerArgs(on, 'run'), []);

  const off = fakeSys({
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
  });
  writeConfig(off, 'IRIS_BOX_BIND=0.0.0.0\nIRIS_TOKEN=t\n');
  const steps: string[] = [];
  const ports = fakePorts();
  await createDirectRuntime(off, off.home, { ports }).up((p) =>
    steps.push(p.step)
  );
  assert.deepEqual(steps, ['start-container']);
  assert.ok(dockerArgs(off, 'run').some((a) => a!.includes('up')));
  assert.match(off.lines.err[0]!, /^주의: IRIS_BOX_BIND=0\.0\.0\.0/);
  await createDirectRuntime(off, off.home, { ports }).up();

  const broken = fakeSys({
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
    run: () => 1,
  });
  writeConfig(broken);
  await assert.rejects(
    createDirectRuntime(broken, broken.home, { ports }).up(),
    isCli(/컨테이너를 시작하지 못했습니다/)
  );
});

it('direct: down은 정상 종료를 요청하고, docker가 실패하면 한 줄 오류', async () => {
  const sys = fakeSys();
  writeConfig(sys);
  await createDirectRuntime(sys, sys.home).down();
  assert.ok(dockerArgs(sys, 'run').some((a) => a!.includes('stop')));
  const failing = fakeSys({ run: () => 3 });
  writeConfig(failing);
  await assert.rejects(
    createDirectRuntime(failing, failing.home).down(),
    isCli(/중지하지 못했습니다 \(docker compose stop 종료 코드 3\)/)
  );
});

it('direct: status — 꺼짐, 부팅 중, 준비됨(카카오톡·Iris-EX)', async () => {
  const off = fakeSys({
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
  });
  writeConfig(off);
  assert.deepEqual(await createDirectRuntime(off, off.home).status(), {
    driver: 'direct',
    phase: 'stopped',
    android: { booted: false },
    kakaoTalk: { installed: false, loggedIn: 'unknown' },
    irisEx: { reachable: false },
  });

  const booting = fakeSys({
    capture: androidUp({}),
    fetch: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  writeConfig(booting);
  assert.deepEqual(await createDirectRuntime(booting, booting.home).status(), {
    driver: 'direct',
    phase: 'booting',
    android: { booted: false },
    kakaoTalk: { installed: false, loggedIn: false },
    irisEx: { reachable: false },
  });

  const ready = fakeSys({
    capture: androidUp({
      getprop: '1',
      dumpsys: 'versionName=26.10.0',
      'ls ': '1',
    }),
    fetch: async () => ({
      ok: true,
      json: async () => ({
        name: 'Iris-EX',
        version: '0.36',
        realtime: { mode: 'inotify' },
      }),
    }),
  });
  writeConfig(ready);
  assert.deepEqual(await createDirectRuntime(ready, ready.home).status(), {
    driver: 'direct',
    phase: 'ready',
    android: { booted: true },
    kakaoTalk: { installed: true, version: '26.10.0', loggedIn: true },
    irisEx: { reachable: true, version: '0.36', realtimeMode: 'inotify' },
  });
});

it('direct: android · installApk · logs · backup · restore', async () => {
  const sys = fakeSys({
    capture: androidUp({ getprop: 'SM-T970', 'W=': 'a\nb\nc', logcat: 'L1' }),
  });
  writeConfig(sys);
  const d = createDirectRuntime(sys, sys.home);
  assert.deepEqual(await d.android('getprop ro.product.model'), ok('SM-T970'));

  // 카카오톡이 아닌 APK 는 보기(inspect)·설치 모두 설치하기 전에 거절한다. 진행은 runtime 의 진행 알림으로
  const apk = join(sys.base, 'k.apk');
  writeFileSync(apk, fakeApk({ package: 'org.example' }));
  const notKakao = isCli(/카카오톡\(com\.kakao\.talk\) 설치 파일이 아닙니다/);
  await assert.rejects(d.inspectApk([apk]), notKakao);
  await assert.rejects(d.installApk([apk]), notKakao);
  const progress: unknown[] = [];
  await assert.rejects(
    d.installApk([apk], (p) => progress.push(p), { reinstall: true }),
    notKakao
  );
  assert.deepEqual(progress, [
    { step: 'install-kakao', message: '설치 파일을 확인하는 중' },
  ]);

  assert.deepEqual(await collect(d, 'iris-ex'), ['a', 'b', 'c']);
  assert.deepEqual(await collect(d, 'android'), ['L1']);
  const stop = new AbortController();
  stop.abort();
  assert.deepEqual(await collect(d, 'iris-ex', stop.signal), []);
  await assert.rejects(
    collect(d, 'vm'),
    (e) => e instanceof IrisBoxError && e.code === 'input'
  );

  // backup: 켜진 컨테이너가 끝내 꺼지지 않으면 묶지 않는다
  await assert.rejects(
    d.backup(join(sys.base, 'b.tar')),
    isCli(/중지하지 못해 백업하지 않았습니다/)
  );

  const box = fakeSys({
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
  });
  writeConfig(box);
  const r = createDirectRuntime(box, box.home);
  await r.backup(join(box.base, 'b.tar'));
  assert.ok(
    dockerArgs(box, 'run').some((a) =>
      a!.includes('tar -cpf - --numeric-owner -C /data . >> "/backup/$1"')
    )
  );
  // 방금 만든 백업(메타데이터 + 빈 내용)은 같은 환경이라 되돌린다
  await r.restore(join(box.base, 'b.tar'));
  const file = join(box.base, 'old.tar');
  writeFileSync(
    file,
    Buffer.concat([...tarEntry('./', 0), Buffer.alloc(1024)])
  );
  await r.restore(file);
  assert.deepEqual(dockerArgs(box, 'run').at(-1), [
    'compose',
    '-f',
    join(box.root, 'compose.yaml'),
    '--env-file',
    join(box.home, '.env'),
    'up',
    '-d',
  ]);
  await assert.rejects(
    r.restore(join(box.base, 'none.tar')),
    isCli(/복원할 백업 파일을 지정하세요/)
  );
});

/** 우리 VM 이 켜져 있고 게스트가 run(path, args) 로 답한다 */
function runningVm(run: Parameters<typeof execAgent>[0], opts = {}) {
  const sys = vmSys({ agent: execAgent(run), ...opts });
  writeConfig(sys, 'IRIS_TOKEN=t\nIRIS_BOX_PORT=3100\n');
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(join(sys.vmDir, 'qemu.pid'), '4242\n');
  return {
    sys,
    v: createVmRuntime(sys, sys.home, {
      pingTimeoutMs: 5,
      artifacts: systemQemuOnly(sys),
    }),
  };
}

it('vm: probe는 고른 가속 방식을 알려 준다 (알 수 없는 값·지원하지 않는 환경은 없음)', async () => {
  const sys = vmSys();
  const v = createVmRuntime(sys, sys.home, {
    pingTimeoutMs: 5,
    artifacts: systemQemuOnly(sys),
  });
  assert.equal(v.id, 'vm');
  const probe = await v.probe();
  assert.equal(probe.usable, true);
  assert.equal(probe.accelerator, 'kvm');
  writeConfig(sys, 'IRIS_BOX_VM_ACCEL=tcg\n');
  assert.equal((await v.probe()).accelerator, 'tcg');
  writeConfig(sys, 'IRIS_BOX_VM_ACCEL=kvm,thread=multi\n');
  assert.equal((await v.probe()).accelerator, undefined);
  const bsd = vmSys({ platform: 'freebsd' });
  const p = await createVmRuntime(bsd, bsd.home).probe();
  assert.equal(p.usable, false);
  assert.equal(p.accelerator, undefined);
  assert.equal('accelerator' in p, false);
});

it('vm: prepare · up · down은 드라이버의 같은 흐름을 쓴다', async () => {
  // QEMU 는 끝나지 않는 것처럼 보이고(가짜), QMP 의 quit 에 답한 뒤 강제로 끝낸다
  // 게스트가 적는 진행 상태: 이미지 받기(두 번 읽음) → 이미지 만들기 → 안드로이드 켜기 → 켜짐
  const states = [
    'pulling docker.io/redroid/redroid:14',
    'pulling docker.io/redroid/redroid:14',
    'building',
    'starting',
  ];
  // 안드로이드를 기다리는 동안에는 작업 잠금을 풀어 둔다 (그사이 다른 작업 — 예: 끄기 — 이 잠금을 잡을 수 있다)
  const lockFree: boolean[] = [];
  const sys = vmSys({
    agent: execAgent((path) => {
      // 켤 때 시계를 맞추는 명령(date)은 상태 읽기가 아니다
      if (path !== '/bin/cat') return { out: '' };
      if (states.length > 0) {
        try {
          acquireDriverLock(sys.home, 'down').release();
          lockFree.push(true);
        } catch {
          lockFree.push(false);
        }
      }
      return { out: states.shift() ?? 'running' };
    }),
    qmp: ourQmp({ quit: () => ({}) }),
  });
  writeConfig(sys, 'IRIS_TOKEN=t\nIRIS_BOX_BIND=0.0.0.0\n');
  const v = createVmRuntime(sys, sys.home, {
    pingTimeoutMs: 5,
    artifacts: systemQemuOnly(sys),
    ports: fakePorts(),
  });
  const steps: string[] = [];
  await v.prepare((p) => steps.push(p.step));
  await v.prepare();
  await v.up((p) => steps.push(p.step));
  // 이미 켜져 있고 안드로이드도 떠 있으면 바로 끝난다
  await v.up();
  // 같은 글은 다시 알리지 않는다 (받는 중을 두 번 읽어도 한 번)
  assert.deepEqual(lockFree, [true, true, true, true]);
  assert.deepEqual(steps, [
    'prepare-vm',
    'boot-guest',
    'pull-android',
    'build-android',
    'boot-android',
  ]);
  assert.equal(sys.calls.filter((c) => c.kind === 'spawn').length, 1);
  assert.match(sys.lines.err.join('\n'), /주의: IRIS_BOX_BIND=0\.0\.0\.0/);
  const spawn = sys.calls.find((c) => c.kind === 'spawn')!;
  assert.ok(
    spawn.args!.some((a) => a.includes('hostfwd=tcp:0.0.0.0:41000-:3000'))
  );
  await v.down();
  assert.deepEqual(sys.vm.killed, [4242]);
  // 고른 포트는 설정에 남아 접속 주소가 따라간다
  assert.deepEqual(await v.endpoints(), { irisUrl: 'http://127.0.0.1:41000' });
});

it('vmBootProgress: 게스트 상태마다 단계와 쉬운 글, 1분이 넘으면 몇 분째인지. 남은 양은 알 수 없어 fraction이 없다', () => {
  assert.deepEqual(vmBootProgress('booting', 0), {
    step: 'boot-guest',
    message: '게스트 부팅 중',
  });
  assert.deepEqual(vmBootProgress('preparing', 59_999).step, 'boot-guest');
  const pulling = vmBootProgress('pulling docker.io/redroid/redroid:14', 0);
  assert.equal(pulling.step, 'pull-android');
  assert.match(
    pulling.message,
    /^안드로이드 이미지를 다운로드하는 중 \(처음 한 번, 약 0\.87GB/
  );
  assert.equal('fraction' in pulling, false);
  assert.match(
    vmBootProgress('pulling x', 3 * 60_000 + 1).message,
    / · 3분째\)$/
  );
  assert.deepEqual(vmBootProgress('building', 60_000), {
    step: 'build-android',
    message: '안드로이드 이미지에 Iris-EX를 추가하는 중 · 1분째',
  });
  assert.equal(vmBootProgress('starting', 0).message, '안드로이드 시작 중');
  assert.equal(vmBootProgress('restarting', 0).step, 'boot-android');
});

it('vm: up은 게스트가 오류를 적거나, VM이 꺼지거나, 너무 오래 걸리면 쉬운 글로 실패한다', async () => {
  const make = (
    state: () => string,
    alive?: (pid: number, n: number) => boolean
  ) => {
    const sys = vmSys({
      agent: execAgent(() => ({ out: state() })),
      qmp: ourQmp(),
      ...(alive ? { alive } : {}),
    });
    writeConfig(sys);
    return {
      sys,
      v: createVmRuntime(sys, sys.home, {
        pingTimeoutMs: 5,
        artifacts: systemQemuOnly(sys),
        androidWait: { tries: 3, intervalMs: 30_000 },
        ports: fakePorts(),
      }),
    };
  };
  await assert.rejects(
    make(() => 'error: could not pull docker.io/redroid/redroid:14').v.up(),
    isCli(/^안드로이드를 시작하지 못했습니다: could not pull docker\.io/)
  );
  const slow = make(() => 'pulling x');
  const seen: string[] = [];
  await assert.rejects(
    slow.v.up((p) => seen.push(p.message)),
    isCli(
      /^2분 동안 기다렸지만 안드로이드가 시작되지 않았습니다\. 로그 보기에서/
    )
  );
  // 몇 분째인지가 바뀌면 다시 알린다 (0초 · 30초 · 1분)
  assert.equal(seen.filter((m) => m.startsWith('안드로이드 이미지')).length, 2);
  assert.deepEqual(slow.sys.vm.sleeps.slice(-3), [30_000, 30_000, 30_000]);
  // 켠 뒤 VM 이 꺼짐 (QEMU 가 끝남): 켜기 동안은 살아 있다가 상태를 물을 때 죽은 것으로
  let gone = false;
  const died = make(
    () => {
      gone = true;
      return 'pulling x';
    },
    () => !gone
  );
  await assert.rejects(
    died.v.up(),
    isCli(/^안드로이드를 시작하는 중에 VM이 종료되었습니다/)
  );
});

it('vm: 게스트가 부팅을 마치지 못하고 다시 시작하면(restarting) 40분을 기다리지 않고 실패를 알리고, 상태도 오류로 남긴다', async () => {
  const BOOT_FAILED =
    /^안드로이드가 부팅을 완료하지 못하고 다시 시작되었습니다\. 로그 보기에서 VM 로그의 마지막 부분을 확인하세요\.$/;
  /** 게스트 상태를 차례로 돌려준다 (마지막 것은 계속) */
  const make = (states: string[]) => {
    const sys = vmSys({
      agent: execAgent(() => ({
        out: states.length > 1 ? states.shift()! : states[0]!,
      })),
      qmp: ourQmp({ quit: () => ({}) }),
    });
    writeConfig(sys);
    return {
      sys,
      states,
      v: createVmRuntime(sys, sys.home, {
        pingTimeoutMs: 5,
        artifacts: systemQemuOnly(sys),
        androidWait: { tries: 10, intervalMs: 2000 },
        ports: fakePorts(),
      }),
    };
  };
  // 게스트(android-up): starting → (5분 뒤 error 를 같은 초에 덮어씀) restarting
  const failed = make(['starting', 'starting', 'restarting']);
  await assert.rejects(failed.v.up(), isCli(BOOT_FAILED));
  // 기다리기를 다 쓰지 않고 restarting 을 본 즉시 끝난다
  assert.ok(failed.sys.vm.sleeps.filter((ms) => ms === 2000).length < 3);
  // 그 뒤 게스트가 계속 다시 띄우는 동안(restarting) 상태 묻기는 "시작 중"이 아니라 오류
  const after = await failed.v.status();
  assert.equal(after.phase, 'error');
  assert.match(after.message!, BOOT_FAILED);
  // VM 이 다시 부팅하는 동안(게스트 에이전트 응답 없음 → booting, 그 뒤 preparing)에도 오류로 남는다
  failed.states.splice(0, failed.states.length, 'booting');
  assert.equal((await failed.v.status()).phase, 'error');
  // 안드로이드가 끝내 뜨면 그대로 보이고, 그 뒤의 정상적인 재부팅은 다시 "시작 중"
  failed.states.splice(0, failed.states.length, 'running');
  assert.notEqual((await failed.v.status()).phase, 'error');
  failed.states.splice(0, failed.states.length, 'restarting');
  assert.equal((await failed.v.status()).phase, 'starting');
  // 끄면 잊는다
  await failed.v.down();
  assert.deepEqual(failed.sys.vm.killed, [4242]);

  // 이미 restarting 인 채로 기다리기를 시작했으면(지난 켜기에서 안드로이드가 스스로 재부팅) 실패로 보지 않는다
  // 안드로이드 init 이 sysrq 로 게스트 커널을 멈춰 VM 이 통째로 다시 부팅함: starting → booting → preparing (restarting 없음)
  const panicked = make(['starting', 'starting', 'booting', 'preparing']);
  await assert.rejects(panicked.v.up(), isCli(BOOT_FAILED));
  // starting 을 보기 전의 preparing 은 처음 켜는 흐름 그대로
  const fresh = make([
    'preparing',
    'pulling x',
    'building',
    'starting',
    'running',
  ]);
  await fresh.v.up();

  const states = ['restarting', 'restarting', 'running'];
  const rebooting = make(states);
  await rebooting.v.up();
  // 부팅을 마치지 못했다고 판단한 적이 없으면 restarting 은 그대로 "시작 중"
  states.splice(0, states.length, 'restarting');
  assert.equal((await rebooting.v.status()).phase, 'starting');
});

it('vm: status — 꺼짐, 게스트 진행 상태, 오류, 안드로이드 준비됨', async () => {
  const off = vmSys();
  writeConfig(off);
  assert.equal(
    (await createVmRuntime(off, off.home).status()).phase,
    'stopped'
  );

  const pulling = runningVm(() => ({
    out: 'pulling redroid/redroid:14.0.0-latest',
  }));
  assert.deepEqual(await pulling.v.status(), {
    driver: 'vm',
    phase: 'starting',
    android: { booted: false },
    kakaoTalk: { installed: false, loggedIn: 'unknown' },
    irisEx: { reachable: false },
  });
  const broken = runningVm(() => ({ out: 'error: could not pull' }));
  const s = await broken.v.status();
  assert.equal(s.phase, 'error');
  assert.equal(s.message, 'could not pull');

  const answers: Record<string, string> = {
    'getprop sys.boot_completed': '1',
    'dumpsys package com.kakao.talk | grep -m1 versionName':
      'versionName=26.10.0',
    'ls /data/data/com.kakao.talk/databases 2>/dev/null | grep -c KakaoTalk.db':
      '0',
  };
  const ready = runningVm((path, args) =>
    path === '/bin/cat' ? { out: 'running' } : { out: answers[args[2]!] ?? '' }
  );
  assert.deepEqual(await ready.v.status(), {
    driver: 'vm',
    phase: 'ready',
    android: { booted: true },
    kakaoTalk: { installed: true, version: '26.10.0', loggedIn: false },
    irisEx: { reachable: false },
  });
  const booting = runningVm((path) =>
    path === '/bin/cat' ? { out: 'running' } : { out: '' }
  );
  assert.equal((await booting.v.status()).phase, 'booting');
});

it('vm: android · installApk · logs · backup · restore', async () => {
  const seen: string[][] = [];
  const { sys, v } = runningVm((path, args) => {
    seen.push([path, ...args]);
    if (args.at(-1) === irisLogTail()) return { out: 'i1\ni2' };
    if (args.at(-1) === 'logcat -d -t 300') return { out: 'L' };
    // vm 로그 뒤에 붙는 게스트 안의 기록 (android-up 진행 기록 + 커널 메시지)
    if (path === '/bin/sh' && /dmesg/.test(args.at(-1)!))
      return { out: guestLog };
    return { out: 'SM-T970', code: 0 };
  });
  let guestLog = '';
  assert.deepEqual(await v.android('getprop ro.product.model'), ok('SM-T970'));
  assert.deepEqual(seen[0], [
    '/usr/local/bin/iris-android',
    '/system/bin/sh',
    '-c',
    'getprop ro.product.model',
  ]);
  await assert.rejects(v.installApk([]), isCli(/설치 파일을 지정하세요/));
  await assert.rejects(v.inspectApk([]), isCli(/설치 파일을 지정하세요/));
  assert.deepEqual(await collect(v, 'iris-ex'), ['i1', 'i2']);
  assert.deepEqual(await collect(v, 'android'), ['L']);

  // vm: 호스트의 게스트 콘솔 로그 (없으면 빈 줄 하나, 길면 마지막 200줄). 게스트가 아무것도 돌려주지 않으면 콘솔만
  assert.deepEqual(await collect(v, 'vm'), ['']);
  writeFileSync(
    join(sys.vmDir, 'console.log'),
    `${Array.from({ length: 250 }, (_, i) => `c${i}`).join('\n')}\n`
  );
  const lines = await collect(v, 'vm');
  assert.equal(lines.length, 200);
  assert.equal(lines[0], 'c50');
  assert.equal(lines.at(-1), 'c249');
  // VM 이 켜져 있으면 그 뒤에 게스트 안의 기록 — 부팅에 실패한 까닭(binder 를 열지 못함 등)은 여기에 남는다
  guestLog =
    "=== 게스트: 커널 메시지 (dmesg) ===\n[ 75.2] ProcessState: Binder driver '/dev/binder' could not be opened.";
  const withGuest = await collect(v, 'vm');
  assert.equal(withGuest.length, 202);
  assert.equal(withGuest[199], 'c249');
  assert.match(withGuest.at(-1)!, /could not be opened/);
  const guestCall = seen.find((c) => c[0] === '/bin/sh')!;
  assert.match(guestCall.at(-1)!, /tail -n 20 \/var\/log\/iris-box\.log/);
  // VM 이 꺼져 있으면(게스트 에이전트에 붙지 못함) 콘솔만
  const off = vmSys();
  writeConfig(off);
  assert.deepEqual(
    await collect(
      createVmRuntime(off, off.home, {
        pingTimeoutMs: 5,
        artifacts: systemQemuOnly(off),
      }),
      'vm'
    ),
    ['']
  );

  // backup · restore 는 드라이버의 것을 부른다 (자세한 경우는 vm-backup.test.ts)
  await assert.rejects(v.backup('/x.tar'), isCli(/data\.qcow2/));
  await assert.rejects(v.restore('/x.tar'), isCli(/복원할 백업 파일/));
});

it('logs follow: direct·vm 모두 새 줄을 이어서 (멈추면 끝), vm은 게스트 콘솔도', async () => {
  // direct: 두 번째 물음에서 멈춘다
  const stop = new AbortController();
  let polls = 0;
  const sys = fakeSys({
    capture: (_c, args) => {
      if (args[0] === 'inspect') return ok('true');
      if (args[0] !== 'exec') return null;
      if (++polls === 3) stop.abort();
      return ok(
        String(args.at(-1)).startsWith('logcat')
          ? '2026-12-07 10:00:00.001 1 1 I t: x'
          : `w 9 ${polls}\nline${polls}`
      );
    },
  });
  writeConfig(sys);
  const d = createDirectRuntime(sys, sys.home);
  const lines: string[] = [];
  for await (const line of d.logs('iris-ex', stop.signal, { follow: true }))
    lines.push(line);
  assert.deepEqual(lines, ['line1', 'line2']);
  const stopAndroid = new AbortController();
  for await (const line of d.logs('android', stopAndroid.signal, {
    follow: true,
  })) {
    lines.push(line);
    stopAndroid.abort();
  }
  assert.equal(lines.at(-1), '2026-12-07 10:00:00.001 1 1 I t: x');
  const off = fakeSys({
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
  });
  writeConfig(off);
  await assert.rejects(
    createDirectRuntime(off, off.home)
      .logs('iris-ex', new AbortController().signal, { follow: true })
      [Symbol.asyncIterator]()
      .next(),
    isCli(/컨테이너가 중지되어 있습니다/)
  );

  // vm: 안드로이드 쪽은 게스트 에이전트로 같은 스크립트를, 콘솔은 호스트 파일을
  const { sys: vsys, v } = runningVm((_path, args) => ({
    out: String(args.at(-1)).startsWith('logcat')
      ? '2026-12-07 10:00:00.002 1 1 I t: y'
      : 'w 9 1\nv1',
  }));
  const vlines: string[] = [];
  for (const source of ['iris-ex', 'android'] as const) {
    const stopVm = new AbortController();
    for await (const line of v.logs(source, stopVm.signal, { follow: true })) {
      vlines.push(line);
      stopVm.abort();
    }
  }
  writeFileSync(join(vsys.vmDir, 'console.log'), 'boot\n');
  const stopConsole = new AbortController();
  for await (const line of v.logs('vm', stopConsole.signal, {
    follow: true,
  })) {
    vlines.push(line);
    // 첫 줄 뒤에 한 줄을 더 쓰고, 그 줄이 나오면 멈춘다 (사이에 한 번 쉰다)
    if (line === 'boot')
      appendFileSync(join(vsys.vmDir, 'console.log'), 'more\n');
    else stopConsole.abort();
  }
  assert.deepEqual(vlines, [
    'v1',
    '2026-12-07 10:00:00.002 1 1 I t: y',
    'boot',
    'more',
  ]);
});

it('createRuntimeDrivers: direct가 되면 direct, 아니면 vm, 둘 다 안 되면 없음 — 점검 결과는 늘 둘 다', async () => {
  const both = vmSys();
  const a = createRuntimeDrivers(both, both.home);
  const pickA = await a.selector.select();
  assert.equal(pickA.driver, a.direct);
  assert.deepEqual(
    pickA.probes.map((p) => p.driver),
    ['direct', 'vm']
  );

  const noBinder = vmSys({
    capture: (cmd) => (cmd === 'docker' ? bad('no docker') : null),
  });
  const b = createRuntimeDrivers(noBinder, noBinder.home, {
    direct: {},
    vm: { pingTimeoutMs: 5 },
  });
  assert.equal((await b.selector.select()).driver, b.vm);

  const none = vmSys({
    platform: 'freebsd',
    capture: (cmd) => (cmd === 'docker' ? bad('no docker') : null),
  });
  const c = createRuntimeDrivers(none, none.home);
  const pickC = await c.selector.select();
  assert.equal(pickC.driver, null);
  assert.deepEqual(
    pickC.probes.map((p) => p.usable),
    [false, false]
  );
});

it('createRuntimeDrivers: 제어 채널 허용을 다루고, 안내 글은 앱의 화면을 가리킨다 (surface: app)', async () => {
  const sys = vmSys({
    platform: 'win32',
    capture: (cmd) => (cmd === 'powershell.exe' ? ok('1 True False') : null),
  });
  const drivers = createRuntimeDrivers(sys, sys.home, {
    vm: { pingTimeoutMs: 5, artifacts: systemQemuOnly(sys) },
  });
  assert.deepEqual(await drivers.controlChannel.status(), {
    required: true,
    allowed: false,
  });
  const probe = (await drivers.selector.select('vm')).probes.find(
    (p) => p.driver === 'vm'
  )!;
  const line = probe.checks.find((c) => c.title === '제어 채널')!;
  assert.equal(line.level, 'fail');
  assert.match(line.detail!, /앱의 "제어 채널" 항목/);
  assert.equal(probe.usable, false);

  assert.deepEqual(await drivers.controlChannel.set(true), {
    required: true,
    allowed: true,
  });
  // 설정은 부를 때마다 새로 읽는다 — 다시 점검하면 허용으로 바뀌어 있다
  assert.deepEqual(await drivers.controlChannel.status(), {
    required: true,
    allowed: true,
  });
  const again = (await drivers.selector.select('vm')).probes.find(
    (p) => p.driver === 'vm'
  )!;
  assert.match(
    again.checks.find((c) => c.title === '제어 채널')!.detail!,
    /앱의 설정에서 허용함/
  );
});

it('createRuntimeDrivers: 고른 방식(prefer)이 있으면 그것만 — 쓸 수 없으면 다른 것으로 바꾸지 않고 없음', async () => {
  const both = vmSys();
  const a = createRuntimeDrivers(both, both.home);
  assert.equal((await a.selector.select('vm')).driver, a.vm);
  assert.equal((await a.selector.select('direct')).driver, a.direct);

  const noBinder = vmSys({
    capture: (cmd) => (cmd === 'docker' ? bad('no docker') : null),
  });
  const b = createRuntimeDrivers(noBinder, noBinder.home, {
    direct: {},
    vm: { pingTimeoutMs: 5 },
  });
  const pick = await b.selector.select('direct');
  assert.equal(pick.driver, null);
  assert.deepEqual(
    pick.probes.map((p) => p.driver),
    ['direct', 'vm']
  );
});
