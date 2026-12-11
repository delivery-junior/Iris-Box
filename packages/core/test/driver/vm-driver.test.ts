import { it } from 'vitest';
// test/vm-driver.test.mjs 를 옮겼다 (단언 그대로). APK 내려받기만 고정 SHA-256 으로 바뀌었다.
// lib/vm/driver.mjs: 가짜 sys 로 "어떤 QEMU 인자를 만들고 게스트 에이전트에 무엇을 보내는가"까지만 확인한다.
// 실제 QEMU 는 띄우지 않는다. 실제 환경에서 확인한 내용은 docs/VERIFICATION.md 에 있다.
import assert from 'node:assert/strict';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { type IrisBoxError, type ArtifactSpec } from '../../src/index.ts';
import type { Check } from '../../src/host/index.ts';
import {
  createVmDriver,
  withDriverLock,
  type EnvValues,
} from '../../src/driver/index.ts';
import { fakePorts, type VmSysOptions } from '@iris-box/testkit';
import type { CaptureResult } from '../../src/index.ts';
import {
  agentUp,
  bad,
  execAgent,
  isCli,
  missing,
  ok,
  ourQmp,
  vmSys,
  systemQemuOnly,
} from './helpers.ts';

const RELEASE = 'https://example.invalid/Iris-EX.apk';
const DOWNLOADED = 'DOWNLOADED';
/** 고정 값이 정해진 Iris-EX APK 항목 (테스트용) */
const SPEC: ArtifactSpec = {
  id: 'iris-ex-apk',
  version: 'v0.36',
  platform: 'any',
  arch: 'any',
  url: RELEASE,
  sha256: createHash('sha256').update(DOWNLOADED).digest('hex'),
  bytes: DOWNLOADED.length,
  license: 'MIT',
  sourceUrl: 'https://example.invalid/src',
  notice: '시험용 고지',
};
const make = (
  opts?: VmSysOptions,
  irisApk: ArtifactSpec = SPEC,
  ports = fakePorts()
) => {
  const sys = vmSys(opts);
  return {
    sys,
    driver: createVmDriver(sys, sys.home, {
      irisApk,
      pingTimeoutMs: 5,
      artifacts: systemQemuOnly(sys),
      ports,
    }),
  };
};
const CONFIG: EnvValues = { IRIS_TOKEN: 'secret-token' };
const levels = (checks: Check[]) =>
  Object.fromEntries(checks.map((c) => [c.title, c.level]));
const after = (args: readonly string[], flag: string) =>
  args[args.indexOf(flag) + 1];
/** 켜져 있는 게스트: 동기화·ping 에 답하고, 시계 맞추기(guest-exec date)는 성공한다 */
const pingOnly = execAgent(() => ({}));

it('detect: Linux x86_64 + KVM + QEMU + 게스트 이미지가 있으면 통과 (번역기 주의만)', async () => {
  const { sys, driver } = make();
  const checks = await driver.detect({});
  assert.deepEqual(levels(checks), {
    QEMU: 'ok',
    '가상화 가속': 'ok',
    '게스트 이미지': 'ok',
    '포트 (Iris-EX)': 'ok',
    CPU: 'warn',
  });
  assert.equal(
    checks[3]!.detail,
    '처음 시작할 때 127.0.0.1의 빈 포트를 선택해 설정에 저장합니다.'
  );
  assert.match(checks[0]!.detail, /qemu-system-x86_64 version 8\.2\.2$/);
  assert.equal(checks[1]!.detail, 'KVM');
  assert.equal(checks[2]!.detail, sys.guestDir);
  assert.equal(driver.name, 'vm');
});

it('detect: 지원하지 않는 운영체제·CPU 구조', async () => {
  for (const opts of <VmSysOptions[]>[
    { platform: 'freebsd' },
    { arch: 'riscv64' },
    { platform: 'win32', arch: 'arm64' },
  ]) {
    const checks = await make(opts).driver.detect({});
    assert.equal(checks.length, 1);
    assert.equal(checks[0]!.level, 'fail');
    assert.match(checks[0]!.detail, /아직 지원하지 않습니다/);
  }
});

it('detect: QEMU 또는 qemu-img가 없으면 설치 방법을 알려 준다', async () => {
  const noQemu = await make({
    capture: (cmd) => (cmd.startsWith('qemu-system') ? missing() : null),
  }).driver.detect({});
  assert.equal(levels(noQemu).QEMU, 'fail');
  assert.match(
    noQemu[0]!.detail,
    /qemu-system-x86_64 명령이 없습니다.*apt install/
  );
  const noImg = await make({
    capture: (cmd) => (cmd === 'qemu-img' ? missing() : null),
  }).driver.detect({});
  assert.match(noImg[0]!.detail, /qemu-img 명령이 없습니다/);
});

it('detect: /dev/kvm이 없거나 권한이 없으면 불가', async () => {
  const none = await make({ kvm: 'none' }).driver.detect({});
  assert.equal(levels(none)['가상화 가속'], 'fail');
  assert.match(none[1]!.detail, /\/dev\/kvm이 없습니다/);
  const denied = await make({ kvm: 'denied' }).driver.detect({});
  assert.match(denied[1]!.detail, /권한이 없습니다.*usermod -aG kvm/);
});

it('detect: 게스트 이미지가 없으면 빠진 파일과 만드는 방법을 알려 준다. 위치는 설정 > 환경변수 > 기본', async () => {
  const { sys, driver } = make({ guest: false });
  const checks = await driver.detect({});
  assert.equal(levels(checks)['게스트 이미지'], 'fail');
  assert.match(
    checks[2]!.detail,
    /vmlinuz, initramfs, rootfs\.qcow2이\(가\) 없습니다.*build\.sh/
  );

  const other = join(sys.base, 'other-guest');
  mkdirSync(other);
  for (const f of ['vmlinuz', 'initramfs']) writeFileSync(join(other, f), '');
  assert.ok(
    (await driver.detect({ IRIS_BOX_VM_GUEST: other }))[2]!.detail.startsWith(
      `${other}에 rootfs.qcow2이`
    )
  );
  (sys.env as Record<string, string>).IRIS_BOX_VM_GUEST = other;
  writeFileSync(join(other, 'rootfs.qcow2'), '');
  assert.equal((await driver.detect({}))[2]!.detail, other);
});

it('detect: macOS는 sysctl로 HVF를 확인하고, PATH에 없으면 Homebrew 폴더에서 찾는다. 미검증 표시', async () => {
  const brew = (cmd: string, args: readonly string[]) => {
    if (cmd === 'sysctl') return ok('1');
    if (args[0] === '--version')
      return cmd.startsWith('/opt/homebrew/bin/')
        ? ok(`QEMU emulator version 10.1.0`)
        : missing();
    return null;
  };
  const { sys, driver } = make({
    platform: 'darwin',
    arch: 'arm64',
    capture: brew,
  });
  const checks = await driver.detect({});
  assert.deepEqual(levels(checks), {
    QEMU: 'ok',
    '가상화 가속': 'ok',
    '게스트 이미지': 'ok',
    '포트 (Iris-EX)': 'ok',
    '검증 상태': 'warn',
  });
  assert.match(checks[1]!.detail, /HVF/);
  assert.match(checks[4]!.detail, /darwin arm64는 미검증/);
  assert.deepEqual(sys.calls.filter((c) => c.cmd === 'sysctl')[0]!.args, [
    '-n',
    'kern.hv_support',
  ]);

  const off = await make({
    platform: 'darwin',
    arch: 'x64',
    capture: (cmd) => (cmd === 'sysctl' ? ok('0') : null),
  }).driver.detect({});
  assert.equal(levels(off)['가상화 가속'], 'fail');
  assert.equal(levels(off)['검증 상태'], 'warn');
  const failed = await make({
    platform: 'darwin',
    arch: 'arm64',
    capture: (cmd) => (cmd === 'sysctl' ? bad('boom') : null),
  }).driver.detect({});
  // 확인하지 못하면 막지 않고 주의만 (켜 보면 QEMU 가 알려 준다)
  assert.equal(levels(failed)['가상화 가속'], 'warn');
});

const WIN = { IRIS_BOX_VM_TCP_CONTROL: '1' };

it('detect: Windows는 관리자 권한 없이 하이퍼바이저 플랫폼 상태를 묻고, 꺼져 있으면 켜는 방법을 알려 준다', async () => {
  const whpx = (out: string | null) => (cmd: string) =>
    cmd === 'powershell.exe' ? (out === null ? bad('blocked') : ok(out)) : null;
  const accel = async (out: string | null) =>
    (
      await make({ platform: 'win32', capture: whpx(out) }).driver.detect(WIN)
    ).find((c) => c.title === '가상화 가속')!;

  const { sys, driver } = make({
    platform: 'win32',
    capture: whpx('1 True False'),
  });
  assert.equal(levels(await driver.detect(WIN))['가상화 가속'], 'ok');
  const call = sys.calls.find((c) => c.cmd === 'powershell.exe')!;
  assert.deepEqual(call.args!.slice(0, 3), [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
  ]);
  assert.match(call.args![3]!, /Win32_OptionalFeature.*HypervisorPlatform/);

  assert.equal((await accel('2 False True')).level, 'fail');
  assert.match(
    (await accel('2 False True')).detail,
    /꺼져 있습니다.*UAC.*다시 시작.*Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform/
  );
  assert.match(
    (await accel('1 False True')).detail,
    /아직 동작하지 않습니다\. 컴퓨터를 다시 시작하세요/
  );
  assert.match((await accel('1 False False')).detail, /BIOS/);
  assert.equal((await accel(null)).level, 'warn');
  assert.match((await accel(null)).detail, /확인하지 못했습니다/);
});

it('인증 없는 TCP 제어 채널(Windows)은 설정으로 직접 허용해야만 쓴다', async () => {
  const { sys, driver } = make({
    platform: 'win32',
    capture: (cmd) => (cmd === 'powershell.exe' ? ok('1 True False') : null),
    agent: pingOnly,
  });
  const refused = (await driver.detect({})).find(
    (c) => c.title === '제어 채널'
  );
  assert.equal(refused!.level, 'fail');
  // CLI: 할 일(iris-box init --tcp-control)과 이 설정 폴더의 진짜 설정 파일을 가리킨다 (~/.iris-box 로 못 박지 않는다)
  assert.match(
    refused!.detail,
    /127\.0\.0\.1 TCP.*인증이 없으므로.*`iris-box init --tcp-control`/
  );
  assert.ok(
    refused!.detail.includes(
      `설정 파일 ${join(sys.home, '.env')}에 IRIS_BOX_VM_TCP_CONTROL=1`
    )
  );
  await assert.rejects(
    driver.start(CONFIG),
    isCli(/iris-box init --tcp-control/)
  );
  assert.equal(
    sys.calls.some((c) => c.kind === 'spawn'),
    false
  );

  const allowed = (await driver.detect(WIN)).find(
    (c) => c.title === '제어 채널'
  );
  assert.equal(allowed!.level, 'warn');
  assert.match(allowed!.detail, /허용함/);
  assert.equal(
    levels(await make().driver.detect({}))['제어 채널'],
    undefined,
    '유닉스 소켓을 쓰는 곳에는 이 항목이 없다'
  );
});

it('제어 채널 안내: 데스크톱 앱(surface: app)은 설정 파일 대신 앱의 "제어 채널" 칸을 가리킨다', async () => {
  const sys = vmSys({
    platform: 'win32',
    capture: (cmd) => (cmd === 'powershell.exe' ? ok('1 True False') : null),
  });
  const driver = createVmDriver(sys, sys.home, {
    ports: fakePorts(),
    pingTimeoutMs: 5,
    artifacts: systemQemuOnly(sys),
    surface: 'app',
  });
  const refused = (await driver.detect({})).find(
    (c) => c.title === '제어 채널'
  )!;
  assert.equal(refused.level, 'fail');
  assert.match(refused.detail, /앱의 "제어 채널" 항목.*제어 채널을 켜세요/);
  assert.doesNotMatch(refused.detail, /\.env|IRIS_BOX_VM_TCP_CONTROL|iris-box/);
  await assert.rejects(
    driver.start(CONFIG),
    isCli(/설정 → 실행 방식의 "제어 채널" 항목/)
  );
  const allowed = (await driver.detect(WIN)).find(
    (c) => c.title === '제어 채널'
  )!;
  assert.equal(allowed.level, 'warn');
  assert.match(allowed.detail, /앱의 설정에서 허용함/);
});

it('controlChannel · setControlChannel: Windows에서만 필요하고, 설정 파일의 한 줄만 바꾼다', async () => {
  const linux = make();
  assert.deepEqual(linux.driver.controlChannel({}), {
    required: false,
    allowed: false,
  });
  await assert.rejects(
    linux.driver.setControlChannel(true),
    (e: IrisBoxError) => e.code === 'input' && /유닉스 소켓/.test(e.message)
  );
  assert.equal(existsSync(join(linux.sys.home, '.env')), false);

  const { sys, driver } = make({
    platform: 'win32',
    capture: (cmd) => (cmd === 'powershell.exe' ? ok('1 True False') : null),
  });
  const env = join(sys.home, '.env');
  assert.deepEqual(driver.controlChannel({}), {
    required: true,
    allowed: false,
  });
  // 설정 파일이 없으면 init 의 기본값으로 만들되 토큰은 넣지 않는다
  assert.deepEqual(await driver.setControlChannel(true), {
    required: true,
    allowed: true,
  });
  const created = readFileSync(env, 'utf8');
  assert.match(created, /^IRIS_BOX_VM_TCP_CONTROL=1$/m);
  // Iris-EX 포트는 적지 않는다 — 처음 켤 때 빈 포트를 고른다
  assert.doesNotMatch(created, /IRIS_BOX_PORT/);
  assert.doesNotMatch(created, /IRIS_TOKEN/);
  assert.equal(statSync(env).mode & 0o777, 0o600);

  // 이미 그 값이면 파일을 건드리지 않는다
  writeFileSync(env, 'IRIS_TOKEN=keep\nIRIS_BOX_VM_TCP_CONTROL=1\n');
  assert.deepEqual(await driver.setControlChannel(true), {
    required: true,
    allowed: true,
  });
  assert.equal(
    readFileSync(env, 'utf8'),
    'IRIS_TOKEN=keep\nIRIS_BOX_VM_TCP_CONTROL=1\n'
  );
  // 끄면 그 줄만 지운다 (다른 값·토큰은 그대로)
  assert.deepEqual(await driver.setControlChannel(false), {
    required: true,
    allowed: false,
  });
  assert.equal(readFileSync(env, 'utf8'), 'IRIS_TOKEN=keep\n');
});

it('setControlChannel: 우리 VM이 켜져 있으면 끄기를 거절한다 (끈 채널로는 그 VM을 다루지 못한다). 켜기는 된다', async () => {
  const { sys, driver } = make({
    platform: 'win32',
    capture: (cmd) => (cmd === 'powershell.exe' ? ok('1 True False') : null),
  });
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(driver.paths.pid, '777\n');
  const env = join(sys.home, '.env');
  writeFileSync(env, 'IRIS_BOX_VM_TCP_CONTROL=1\n');
  assert.equal(await driver.isRunning(WIN), true);
  await assert.rejects(
    driver.setControlChannel(false),
    (e: IrisBoxError) =>
      e.code === 'runtime' && /안드로이드를 중지한 뒤/.test(e.message)
  );
  assert.equal(readFileSync(env, 'utf8'), 'IRIS_BOX_VM_TCP_CONTROL=1\n');
});

it('setControlChannel: 다른 작업(켜기 등)이 작업 잠금을 쥐고 있으면 기다리지 않고 거절하고 설정을 건드리지 않는다', async () => {
  const { sys, driver } = make({
    platform: 'win32',
    capture: (cmd) => (cmd === 'powershell.exe' ? ok('1 True False') : null),
  });
  const env = join(sys.home, '.env');
  mkdirSync(sys.home, { recursive: true });
  writeFileSync(env, 'IRIS_BOX_VM_TCP_CONTROL=1\n');
  let release!: () => void;
  const starting = withDriverLock(
    sys.home,
    'up',
    () => new Promise<void>((resolve) => (release = resolve))
  );
  await assert.rejects(driver.setControlChannel(false), (e: IrisBoxError) =>
    /작업|잠금|up/.test(e.message)
  );
  assert.equal(readFileSync(env, 'utf8'), 'IRIS_BOX_VM_TCP_CONTROL=1\n');
  release();
  await starting;
  // 잠금이 풀리면 된다
  assert.equal((await driver.setControlChannel(false)).allowed, false);
});

it('detect·start: IRIS_BOX_VM_ACCEL·IRIS_BOX_VM_CPU로 가속과 CPU 모델을 바꿀 수 있다 (시험용)', async () => {
  const { sys, driver } = make({ kvm: 'none', agent: pingOnly });
  const config = {
    ...CONFIG,
    IRIS_BOX_VM_ACCEL: 'tcg',
    IRIS_BOX_VM_CPU: 'max',
  };
  const checks = await driver.detect(config);
  assert.equal(levels(checks)['가상화 가속'], 'warn');
  assert.match(checks[1]!.detail, /KVM 대신 tcg/);
  assert.equal(
    levels(await driver.detect({ IRIS_BOX_VM_ACCEL: 'kvm' }))['가상화 가속'],
    'fail',
    '기본값과 같으면 평소처럼 확인한다'
  );
  await driver.start(config);
  const args = sys.calls.find((c) => c.kind === 'spawn')!.args;
  assert.equal(after(args!, '-accel'), 'tcg');
  assert.equal(after(args!, '-cpu'), 'max');
});

it('prepare: 덧씌움 OS 디스크와 데이터 디스크를 만들고, 넘길 파일을 0600 tar로 묶는다', async () => {
  const { sys, driver } = make();
  await driver.prepare(CONFIG);
  const img = sys.calls
    .filter((c) => c.cmd === 'qemu-img' && c.args![0] === 'create')
    .map((c) => c.args);
  assert.deepEqual(img, [
    [
      'create',
      '-q',
      '-f',
      'qcow2',
      '-F',
      'qcow2',
      '-b',
      join(sys.guestDir, 'rootfs.qcow2'),
      driver.paths.os,
    ],
    ['create', '-q', '-f', 'qcow2', driver.paths.data, '32G'],
  ]);
  const payload = readFileSync(driver.paths.payload);
  assert.equal(payload.length % 512, 0);
  const text = payload.toString('latin1');
  for (const name of [
    'config',
    'env',
    'Dockerfile',
    'NOTICE',
    'Iris-EX.apk',
    'run-iris.sh',
    'firstboot.sh',
    'iris-ex.rc',
  ])
    assert.ok(text.includes(`${name}\0`), name);
  assert.ok(
    !text.includes('IMAGE='),
    '바탕 이미지를 정하지 않으면 게스트가 Dockerfile의 값을 쓴다'
  );
  assert.ok(text.includes('IRIS_TOKEN=secret-token\n'));
  assert.ok(text.includes('APK-BYTES'));
  assert.equal(statSync(driver.paths.payload).mode & 0o777, 0o600);
});

it('prepare: 디스크는 있으면 다시 만들지 않고, 게스트 이미지가 바뀌면 OS 디스크만 다시 만든다', async () => {
  const { sys, driver } = make();
  const creates = () =>
    sys.calls
      .filter((c) => c.cmd === 'qemu-img' && c.args![0] === 'create')
      .map((c) => (c.args!.at(-1) === '32G' ? 'data' : 'os'));
  await driver.prepare(CONFIG);
  // 가짜 qemu-img 는 파일을 만들지 않으므로 만들어진 것처럼 둔다.
  writeFileSync(driver.paths.os, 'os');
  writeFileSync(driver.paths.data, 'data');
  await driver.prepare(CONFIG);
  assert.deepEqual(creates(), ['os', 'data']);

  // 이미지 교체(업그레이드): 데이터 디스크는 그대로 두고 OS 디스크만 새로.
  utimesSync(
    join(sys.guestDir, 'rootfs.qcow2'),
    new Date(1e12),
    new Date(1e12)
  );
  await driver.prepare(CONFIG);
  assert.deepEqual(creates(), ['os', 'data', 'os']);
  assert.equal(existsSync(driver.paths.os), false);
  assert.equal(readFileSync(driver.paths.data, 'utf8'), 'data');

  // 표시 파일이 없으면(이전에 중간에 끊긴 경우) 다시 만든다.
  writeFileSync(driver.paths.os, 'os');
  rmSync(driver.paths.osBase);
  await driver.prepare(CONFIG);
  assert.deepEqual(creates(), ['os', 'data', 'os', 'os']);
});

it('prepare: 데이터 디스크 크기와 안드로이드 이미지를 설정으로 바꿀 수 있다', async () => {
  const { sys, driver } = make();
  await driver.prepare({
    ...CONFIG,
    IRIS_BOX_VM_DATA_SIZE: '64G',
    IRIS_BOX_VM_ANDROID_IMAGE: 'redroid/redroid:14.0.0_64only-latest',
  });
  assert.equal(
    sys.calls
      .filter((c) => c.cmd === 'qemu-img')
      .at(-1)!
      .args!.at(-1),
    '64G'
  );
  assert.ok(
    readFileSync(driver.paths.payload, 'latin1').includes(
      'IMAGE=redroid/redroid:14.0.0_64only-latest\n'
    )
  );
});

it('prepare: 바탕 이미지를 게스트 CPU 구조에 맞춰 config(IMAGE=)로 넘긴다. ARM64는 64비트 전용 이미지', async () => {
  const DOCKERFILE = [
    'ARG REDROID_IMAGE=redroid/redroid:14.0.0-latest@sha256:aaa',
    'ARG REDROID_IMAGE_ARM64=redroid/redroid:14.0.0_64only-latest@sha256:bbb',
    'FROM ${REDROID_IMAGE}',
    '',
  ].join('\n');
  for (const [arch, image] of [
    ['x64', 'redroid/redroid:14.0.0-latest@sha256:aaa'],
    // Apple Silicon 은 32비트 ARM 을 실행하지 못한다 (redroid.ts)
    ['arm64', 'redroid/redroid:14.0.0_64only-latest@sha256:bbb'],
  ] as const) {
    const { sys, driver } = make({ arch });
    writeFileSync(join(sys.root, 'image', 'Dockerfile'), DOCKERFILE);
    await driver.prepare(CONFIG);
    assert.ok(
      readFileSync(driver.paths.payload, 'latin1').includes(`IMAGE=${image}\n`),
      arch
    );
    // 백업에 적는 "이 데이터를 쓰는 이미지"도 같은 값
    assert.equal(readFileSync(driver.paths.image, 'utf8'), image);
  }
});

it('prepare: 실패하는 경우들', async () => {
  await assert.rejects(
    make({ platform: 'freebsd' }).driver.prepare(CONFIG),
    isCli(/freebsd x64.*지원하지 않습니다/)
  );
  await assert.rejects(
    make({
      capture: (cmd) => (cmd === 'qemu-img' ? missing() : null),
    }).driver.prepare(CONFIG),
    isCli(/qemu-img 명령이 없습니다.*apt install/)
  );
  await assert.rejects(
    make({
      capture: (cmd) => (cmd.startsWith('qemu-system') ? missing() : null),
    }).driver.prepare(CONFIG),
    isCli(/qemu-system-x86_64 명령이 없습니다/)
  );
  await assert.rejects(make().driver.prepare({}), isCli(/IRIS_TOKEN/));
  for (const image of [
    'redroid/redroid:14\nIMAGE=evil',
    'a b',
    "x'y",
    'Redroid/X',
  ]) {
    await assert.rejects(
      make().driver.prepare({ ...CONFIG, IRIS_BOX_VM_ANDROID_IMAGE: image }),
      isCli(/IRIS_BOX_VM_ANDROID_IMAGE가 이미지 이름이 아닙니다/)
    );
  }
  await assert.rejects(
    make({ guest: false }).driver.prepare(CONFIG),
    isCli(/guest에 vmlinuz, initramfs, rootfs\.qcow2이\(가\) 없습니다/)
  );
  const imgFails =
    (text: CaptureResult) => (cmd: string, args: readonly string[]) =>
      cmd === 'qemu-img' && args[0] === 'create' ? text : null;
  await assert.rejects(
    make({ capture: imgFails(bad('no space left')) }).driver.prepare(CONFIG),
    isCli(/디스크 이미지를 만들지 못했습니다: no space left/)
  );
  await assert.rejects(
    make({ capture: imgFails(bad('', 'stdout says')) }).driver.prepare(CONFIG),
    isCli(/stdout says/)
  );
});

it('prepare: Iris-EX APK — 지정한 파일, 없으면 고정 SHA-256으로 확인하며 받아서 보관, 받지 못하면 오류', async () => {
  const { sys, driver } = make({
    apk: false,
    fetch: async () =>
      new Response(DOWNLOADED, {
        status: 200,
        headers: { 'content-length': String(DOWNLOADED.length) },
      }),
  });
  await driver.prepare(CONFIG);
  const fetched = sys.calls.find((c) => c.kind === 'fetch')!;
  assert.equal(fetched.url, RELEASE);
  assert.equal(fetched.init!.redirect, 'manual');
  assert.equal(readFileSync(driver.paths.apk, 'utf8'), 'DOWNLOADED');
  assert.ok(
    readFileSync(driver.paths.payload, 'latin1').includes('DOWNLOADED')
  );
  assert.match(
    sys.lines.out.join('\n'),
    /Iris-EX v0\.36을 다운로드합니다: https:\/\/example\.invalid\/Iris-EX\.apk/
  );

  const own = join(sys.base, 'mine.apk');
  writeFileSync(own, 'MY-OWN-APK');
  await driver.prepare({ ...CONFIG, IRIS_BOX_IRIS_APK: own });
  assert.ok(
    readFileSync(driver.paths.payload, 'latin1').includes('MY-OWN-APK')
  );
  await assert.rejects(
    driver.prepare({
      ...CONFIG,
      IRIS_BOX_IRIS_APK: join(sys.base, 'nope.apk'),
    }),
    isCli(/Iris-EX APK 파일이 없습니다: .*nope\.apk/)
  );

  const offline = make({
    apk: false,
    fetch: async () => new Response(null, { status: 404 }),
  });
  await assert.rejects(offline.driver.prepare(CONFIG), isCli(/HTTP 404/));
  assert.equal(existsSync(offline.driver.paths.apk), false);
});

it('prepare: 받은 APK의 SHA-256이 고정 값과 다르면 두지 않고, 기본 목록의 고정 주소에서 받으며, 고정 값이 "미정"이면 받지도 않는다', async () => {
  const tampered = make({
    apk: false,
    fetch: async () => new Response('TAMPERED!!', { status: 200 }),
  });
  await assert.rejects(
    tampered.driver.prepare(CONFIG),
    isCli(/SHA-256이 목록과 다릅니다.*APK 파일을 직접 지정하세요/)
  );
  assert.equal(existsSync(tampered.driver.paths.apk), false);
  assert.equal(existsSync(`${tampered.driver.paths.apk}.part`), false);

  // 기본 목록(artifacts/manifest.ts)의 Iris-EX APK 는 고정한 0.3.1 릴리스 주소에서 받는다 (가짜 fetch 라 404)
  const urls: string[] = [];
  const pinned = vmSys({
    apk: false,
    fetch: async (url) => {
      urls.push(String(url));
      return new Response('', { status: 404 });
    },
  });
  const pinnedDriver = createVmDriver(pinned, pinned.home, {
    ports: fakePorts(),
    pingTimeoutMs: 5,
    artifacts: systemQemuOnly(pinned),
  });
  await assert.rejects(
    pinnedDriver.prepare(CONFIG),
    isCli(/HTTP 404.*APK 파일을 직접 지정하세요/)
  );
  assert.deepEqual(urls, [
    'https://github.com/delivery-junior/Iris-EX/releases/download/ex-v0.3.1/Iris-EX.apk',
  ]);
  assert.equal(existsSync(pinnedDriver.paths.apk), false);

  // 고정 값이 "미정"인 목록이면 내려받기를 시도하지 않는다
  const pending = vmSys({
    apk: false,
    fetch: async () => assert.fail('받으면 안 됨'),
  });
  const driver = createVmDriver(pending, pending.home, {
    ports: fakePorts(),
    pingTimeoutMs: 5,
    artifacts: systemQemuOnly(pending),
    irisApk: { ...SPEC, version: '미정', url: '미정', sha256: '미정' },
  });
  await assert.rejects(
    driver.prepare(CONFIG),
    (e) =>
      isCli(/고정 버전과 SHA-256이 아직 정해지지 않아/)(e) &&
      (e as IrisBoxError).code === 'download'
  );
  assert.equal(pending.calls.filter((c) => c.kind === 'fetch').length, 0);
});

it('prepare: 받아 둔 APK가 고정 판과 다르면(앞 버전이 받은 옛 Iris-EX) 다시 받아 바꾸고, 같으면 받지 않는다', async () => {
  const ok200 = async () =>
    new Response(DOWNLOADED, {
      status: 200,
      headers: { 'content-length': String(DOWNLOADED.length) },
    });
  const { sys, driver } = make({ apk: false, fetch: ok200 });
  mkdirSync(sys.home, { recursive: true });
  writeFileSync(driver.paths.apk, 'OLD-IRIS-EX-0.1.0');
  await driver.prepare(CONFIG);
  assert.equal(sys.calls.filter((c) => c.kind === 'fetch').length, 1);
  assert.equal(readFileSync(driver.paths.apk, 'utf8'), DOWNLOADED);
  const payload = readFileSync(driver.paths.payload, 'latin1');
  assert.ok(payload.includes(DOWNLOADED));
  assert.ok(!payload.includes('OLD-IRIS-EX'));
  assert.ok(
    sys.lines.out.includes('Iris-EX를 v0.36 버전으로 업데이트했습니다.')
  );
  assert.equal(existsSync(`${driver.paths.apk}.part`), false);

  // 이제 같으므로 다시 켤 때는 받지 않는다
  await driver.prepare(CONFIG);
  assert.equal(sys.calls.filter((c) => c.kind === 'fetch').length, 1);

  // 크기가 같아도 내용(SHA-256)이 다르면 바꾼다
  writeFileSync(driver.paths.apk, 'X'.repeat(DOWNLOADED.length));
  await driver.prepare(CONFIG);
  assert.equal(sys.calls.filter((c) => c.kind === 'fetch').length, 2);
  assert.equal(readFileSync(driver.paths.apk, 'utf8'), DOWNLOADED);
});

it('prepare: 옛 APK를 바꾸려다 받지 못하면 옛 파일은 그대로 두고 오류', async () => {
  const { sys, driver } = make({
    apk: false,
    fetch: async () => new Response(null, { status: 404 }),
  });
  mkdirSync(sys.home, { recursive: true });
  writeFileSync(driver.paths.apk, 'OLD-IRIS-EX-0.1.0');
  await assert.rejects(driver.prepare(CONFIG), isCli(/HTTP 404/));
  assert.equal(readFileSync(driver.paths.apk, 'utf8'), 'OLD-IRIS-EX-0.1.0');
  assert.ok(!sys.lines.out.some((l) => l.includes('업데이트했습니다')));
});

it('prepare: 사용자가 고른 APK(`iris-box build <파일>` 표시)와 고정 값이 "미정"일 때 둔 APK는 맞춰 보지 않고 그대로 쓴다', async () => {
  const noFetch = { fetch: async () => assert.fail('받으면 안 됨') };
  // vmSys 의 기본: 사용자가 고른 APK(APK-BYTES)와 표시 파일
  const mine = make(noFetch);
  await mine.driver.prepare(CONFIG);
  assert.ok(
    readFileSync(mine.driver.paths.payload, 'latin1').includes('APK-BYTES')
  );

  // 표시 파일만 있고 APK 가 없으면 고정 판을 받는다
  const gone = make({
    fetch: async () =>
      new Response(DOWNLOADED, {
        status: 200,
        headers: { 'content-length': String(DOWNLOADED.length) },
      }),
  });
  rmSync(gone.driver.paths.apk);
  await gone.driver.prepare(CONFIG);
  assert.equal(readFileSync(gone.driver.paths.apk, 'utf8'), DOWNLOADED);
  // 남은 표시는 지운다 — 받은 고정 판은 다음 업데이트 때 다시 맞춰 본다
  assert.equal(existsSync(gone.driver.paths.apkMine), false);

  const pending = make(
    { apk: false, ...noFetch },
    {
      ...SPEC,
      version: '미정',
      url: '미정',
      sha256: '미정',
    }
  );
  mkdirSync(pending.sys.home, { recursive: true });
  writeFileSync(pending.driver.paths.apk, 'KEPT');
  await pending.driver.prepare(CONFIG);
  assert.ok(
    readFileSync(pending.driver.paths.payload, 'latin1').includes('KEPT')
  );
});

it('start: QEMU를 떼어 띄우고, 게스트 에이전트가 답할 때까지 기다린 뒤 시계를 맞춘다', async () => {
  let tries = 0;
  const { sys, driver } = make({ agent: () => (++tries < 3 ? {} : pingOnly) });
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(driver.paths.qmp, 'stale');
  assert.equal(
    await driver.start({
      ...CONFIG,
      IRIS_BOX_PORT: '3100',
      IRIS_BOX_VM_MEMORY: '2G',
      IRIS_BOX_VM_CPUS: '2',
    }),
    true
  );
  const spawn = sys.calls.find((c) => c.kind === 'spawn');
  assert.equal(spawn!.cmd, 'qemu-system-x86_64');
  assert.equal(spawn!.logFile, driver.paths.log);
  // qemu.log 는 이어 붙이므로 실행마다 시각을 적은 구분 줄을 먼저 쓴다
  assert.match(
    readFileSync(driver.paths.log, 'utf8'),
    /^=== \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z QEMU 시작: qemu-system-x86_64\n$/
  );
  assert.equal(after(spawn!.args!, '-accel'), 'kvm');
  assert.equal(after(spawn!.args!, '-m'), '2G');
  assert.equal(after(spawn!.args!, '-smp'), '2');
  assert.equal(after(spawn!.args!, '-kernel'), join(sys.guestDir, 'vmlinuz'));
  assert.equal(
    after(spawn!.args!, '-netdev'),
    'user,id=net0,hostfwd=tcp:127.0.0.1:3100-:3000'
  );
  assert.equal(
    existsSync(driver.paths.qmp),
    false,
    '이전 실행이 남긴 소켓 파일을 지운다'
  );
  assert.deepEqual(
    sys.calls.filter((c) => c.kind === 'connect').map((c) => c.target),
    Array(3).fill(driver.paths.agent)
  );
  assert.deepEqual(sys.vm.sleeps, [500, 500]);
  const last = sys.vm.sockets.at(-1)!.socket;
  // 채널을 열 때 에이전트의 파서를 0xFF 로 되돌리고 동기화한다
  assert.deepEqual(last.bytes, [[0xff]]);
  assert.deepEqual(
    last.sent.map((m) => m.execute),
    ['guest-sync-delimited', 'guest-exec', 'guest-exec-status']
  );
  // 시계는 guest-set-time(qemu-ga 가 hwclock 을 기다린다)이 아니라 guest-exec 의 date 로 맞춘다
  const exec = last.sent[1]!.arguments as { path: string; arg: string[] };
  assert.equal(exec.path, '/bin/date');
  assert.deepEqual(exec.arg.slice(0, 2), ['-u', '-s']);
  assert.ok(
    Math.abs(Number(exec.arg[2]!.slice(1)) * 1000 - Date.now()) < 60_000
  );
  assert.match(exec.arg[2]!, /^@\d+$/);
  assert.equal(last.destroyed, true);
});

it('start: 시계 맞추기가 실패해도 게스트가 답했으면 켜진 것이다 (aarch64 게스트는 RTC가 없어 guest-set-time이 늘 실패했다)', async () => {
  // guest-set-time 이 실패할 때 그 오류를 삼키고 다시 묻느라 3분을 기다리다 끝나던 것 (rc.2, Apple Silicon Mac)
  const refused = make({
    agent: execAgent(() => ({}), {
      'guest-set-time': () => {
        // 소유자의 Mac 과 같은 게스트(iris-box-guest-1 aarch64)에서 실제로 받은 오류 그대로
        throw new Error(
          "child process has failed to set hardware clock to system time: hwclock: can't open '/dev/misc/rtc': No such file or directory\n"
        );
      },
      'guest-exec': () => {
        throw new Error('guest-exec is disabled');
      },
    }),
  });
  assert.equal(await refused.driver.start(CONFIG), true);
  assert.equal(
    refused.sys.calls.filter((c) => c.kind === 'connect').length,
    1,
    '다시 묻지 않는다'
  );
  assert.deepEqual(refused.sys.vm.sleeps, []);
  assert.equal(
    refused.sys.vm.sockets.some((s) =>
      s.socket.sent.some((m) => m.execute === 'guest-set-time')
    ),
    false
  );
  // date 가 0 이 아닌 코드로 끝나도 마찬가지
  const failed = make({ agent: execAgent(() => ({ code: 1, err: 'no' })) });
  assert.equal(await failed.driver.start(CONFIG), true);
});

it('start: 기본값은 3G·4코어, Iris-EX 포트는 처음 시작할 때 고른 빈 포트, 주소는 IRIS_BOX_BIND를 따른다', async () => {
  const { sys, driver } = make({ agent: pingOnly });
  await driver.start(CONFIG);
  const args = sys.calls.find((c) => c.kind === 'spawn')!.args;
  assert.equal(after(args!, '-m'), '3G');
  assert.equal(after(args!, '-smp'), '4');
  assert.equal(
    after(args!, '-netdev'),
    'user,id=net0,hostfwd=tcp:127.0.0.1:41000-:3000'
  );
  assert.match(
    readFileSync(join(sys.home, '.env'), 'utf8'),
    /\nIRIS_BOX_PORT=41000\nIRIS_BOX_AUTO_PORTS=IRIS_BOX_PORT\n$/
  );
  assert.deepEqual(sys.lines.out, [
    'Iris-EX 포트로 127.0.0.1:41000를 선택했습니다.',
  ]);

  const other = make({ agent: pingOnly });
  await other.driver.start({
    ...CONFIG,
    IRIS_BOX_BIND: '0.0.0.0',
    IRIS_BOX_PORT: '3100',
  });
  assert.match(
    after(other.sys.calls.find((c) => c.kind === 'spawn')!.args!, '-netdev')!,
    /hostfwd=tcp:0\.0\.0\.0:3100-/
  );
});

it('start: 이미 켜져 있으면 아무것도 하지 않는다', async () => {
  const { sys, driver } = make();
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(driver.paths.pid, '777\n');
  assert.equal(await driver.isRunning(CONFIG), true);
  assert.equal(await driver.start(CONFIG), false);
  assert.equal(
    sys.calls.some((c) => c.kind === 'spawn'),
    false
  );
});

it('isRunning: pid 파일만 믿지 않는다 — 살아 있는 pid 여도 우리 QMP에서 iris-box라고 답해야 켜진 것', async () => {
  const cases: VmSysOptions[] = [
    { qmp: null }, // QMP 소켓에 붙지 못함 (지난 실행의 pid 파일 + 그 번호를 쓰는 다른 프로세스)
    { qmp: {} }, // 붙었지만 답이 없음
    {
      qmp: {
        qmp_capabilities: () => ({}),
        'query-name': () => ({ name: 'someone-else' }),
      },
    },
    { qmp: { qmp_capabilities: () => ({}), 'query-name': () => null } },
    { alive: () => false },
  ];
  for (const opts of cases) {
    const { sys, driver } = make({ agent: pingOnly, ...opts });
    mkdirSync(sys.vmDir, { recursive: true });
    writeFileSync(driver.paths.pid, '777\n');
    assert.equal(await driver.isRunning(CONFIG), false);
    assert.equal(await driver.stop(CONFIG), false);
    assert.deepEqual(
      sys.vm.killed,
      [],
      '확인하지 못한 pid에는 신호를 보내지 않는다'
    );
    assert.equal(
      existsSync(driver.paths.pid),
      false,
      '지난 실행의 pid 파일은 치운다'
    );
  }
  assert.equal(
    await make({ platform: 'freebsd' }).driver.isRunning(CONFIG),
    false
  );
  assert.deepEqual(await make({ arch: 'riscv64' }).driver.status(CONFIG), {
    running: false,
  });
});

it('start: QEMU가 바로 죽으면 로그 위치를, 게스트가 끝내 답하지 않으면 콘솔 로그 위치를 알려 준다', async () => {
  const died = make({ alive: () => false });
  await assert.rejects(
    died.driver.start(CONFIG),
    isCli(/QEMU가 시작 직후 종료되었습니다.*qemu\.log/)
  );
  // 끝내 답이 없으면 마지막으로 본 오류를 함께 알려 준다: 소켓에 못 붙음 / 붙었지만 에이전트가 답하지 않음
  const silent = make({ agent: null });
  await assert.rejects(
    silent.driver.start(CONFIG),
    isCli(
      /게스트가 응답하지 않았습니다 \(마지막 오류: ECONNREFUSED\).*console\.log/
    )
  );
  assert.equal(silent.sys.vm.sleeps.length, 120);
  await assert.rejects(
    make({ agent: {} }).driver.start(CONFIG),
    isCli(/\(마지막 오류: VM이 응답하지 않습니다 \(guest-sync-delimited\)\)/)
  );
  await assert.rejects(
    make({ platform: 'freebsd' }).driver.start(CONFIG),
    isCli(/지원하지 않습니다/)
  );
});

it('start: Windows는 127.0.0.1 TCP 포트로 붙는다 (기본값과 설정값)', async () => {
  // 값이 없으면 Iris-EX·QMP·게스트 에이전트 모두 서로 다른 빈 포트를 고른다 (가짜 System 은 짝수 포트를 QMP 로 본다)
  const { sys, driver } = make(
    { platform: 'win32', agent: pingOnly },
    SPEC,
    fakePorts([], [41000, 41000, 41010, 41011])
  );
  await driver.start({ ...CONFIG, ...WIN });
  assert.deepEqual(sys.calls.find((c) => c.kind === 'connect')!.target, {
    host: '127.0.0.1',
    port: 41011,
  });
  assert.match(
    readFileSync(join(sys.home, '.env'), 'utf8'),
    /IRIS_BOX_VM_QMP_PORT=41010\nIRIS_BOX_VM_AGENT_PORT=41011\nIRIS_BOX_AUTO_PORTS=IRIS_BOX_PORT,IRIS_BOX_VM_QMP_PORT,IRIS_BOX_VM_AGENT_PORT\n$/
  );
  assert.equal(
    sys.calls.find((c) => c.kind === 'spawn')!.cmd,
    'qemu-system-x86_64.exe'
  );

  const custom = make({ platform: 'win32', agent: pingOnly });
  await custom.driver.start({
    ...CONFIG,
    ...WIN,
    IRIS_BOX_VM_QMP_PORT: '5000',
    IRIS_BOX_VM_AGENT_PORT: '5001',
  });
  assert.deepEqual(custom.sys.calls.find((c) => c.kind === 'connect')!.target, {
    host: '127.0.0.1',
    port: 5001,
  });
  assert.ok(
    custom.sys.calls
      .find((c) => c.kind === 'spawn')!
      .args!.includes(
        'socket,id=qmp0,host=127.0.0.1,port=5000,server=on,wait=off'
      )
  );

  for (const value of ['abc', '0', '70000', '80.5']) {
    await assert.rejects(
      make({ platform: 'win32' }).driver.start({
        ...CONFIG,
        ...WIN,
        IRIS_BOX_VM_AGENT_PORT: value,
      }),
      isCli(/IRIS_BOX_VM_AGENT_PORT은\(는\) 1~65535/)
    );
  }
  await assert.rejects(
    make({ platform: 'win32' }).driver.start({
      ...CONFIG,
      ...WIN,
      IRIS_BOX_VM_QMP_PORT: '-1',
    }),
    isCli(/IRIS_BOX_VM_QMP_PORT/)
  );
});

function running(opts?: VmSysOptions) {
  const made = make(opts);
  mkdirSync(made.sys.vmDir, { recursive: true });
  writeFileSync(made.driver.paths.pid, '4242\n');
  return made;
}

it('stop: 꺼져 있으면 false (pid 파일 없음 · 죽은 pid · 엉뚱한 내용)', async () => {
  assert.equal(await make().driver.stop(CONFIG), false);
  assert.equal(
    await running({ alive: () => false }).driver.stop(CONFIG),
    false
  );
  const garbage = running();
  writeFileSync(garbage.driver.paths.pid, 'not-a-pid');
  assert.equal(await garbage.driver.stop(CONFIG), false);
});

it('stop: 게스트에 종료를 요청하고 QEMU가 끝날 때까지 기다린다', async () => {
  const { sys, driver } = running({
    agent: pingOnly,
    alive: (pid, n) => n < 4,
  });
  assert.equal(await driver.stop(CONFIG), true);
  const agent = sys.vm.sockets.find((s) => s.name === 'agent')!.socket;
  assert.deepEqual(
    agent.sent.map((m) => m.execute),
    ['guest-sync-delimited', 'guest-shutdown', 'guest-ping']
  );
  assert.equal(existsSync(driver.paths.pid), false);
  assert.deepEqual(sys.vm.killed, []);
  assert.deepEqual(
    sys.vm.sockets
      .filter((s) => s.name === 'qmp')
      .map((s) => s.socket.sent.at(-1)!.execute),
    ['query-name'],
    'QMP로는 우리 VM 인지만 확인했다'
  );
});

it('stop: 종료 요청 뒤 ping에 답이 없어도 괜찮다 (게스트가 이미 내려가는 중)', async () => {
  const agent = {
    ...agentUp,
    'guest-ping': () => {
      throw new Error('going down');
    },
  };
  const { driver } = running({ agent, alive: (pid, n) => n < 2 });
  assert.equal(await driver.stop(CONFIG), true);
});

it('stop: 게스트가 답하지 않으면 기다리다가 QMP로 끝낸다', async () => {
  let quit = false;
  const { sys, driver } = running({
    agent: null,
    qmp: ourQmp({
      quit: () => {
        quit = true;
        return {};
      },
    }),
    alive: () => !quit,
  });
  assert.equal(await driver.stop(CONFIG), true);
  assert.equal(sys.vm.sleeps.length, 120);
  assert.deepEqual(
    sys.vm.sockets.at(-1)!.socket.sent.map((m) => m.execute),
    ['qmp_capabilities', 'quit']
  );
  assert.equal(sys.vm.sockets.at(-1)!.socket.destroyed, true);
  assert.deepEqual(sys.vm.killed, []);
});

it('stop: 우리 VM 임을 확인한 뒤 QMP도 답하지 않게 되면 강제로 끝낸다', async () => {
  let connects = 0;
  const { sys, driver } = running({
    agent: null,
    qmp: () => (++connects === 1 ? ourQmp() : {}),
  });
  assert.equal(await driver.stop(CONFIG), true);
  assert.deepEqual(sys.vm.killed, [4242]);
  assert.equal(sys.vm.sleeps.length, 130);
  assert.equal(existsSync(driver.paths.pid), false);
});

it('status: 꺼짐 · 게스트가 적은 상태 · 아직 답이 없으면 booting', async () => {
  assert.deepEqual(await make().driver.status(CONFIG), { running: false });
  const up = running({
    agent: execAgent(() => ({
      out: 'pulling redroid/redroid:14.0.0-latest\n',
    })),
  });
  assert.deepEqual(await up.driver.status(CONFIG), {
    running: true,
    state: 'pulling redroid/redroid:14.0.0-latest',
  });
  assert.deepEqual(
    up.sys.vm.sockets.find((x) => x.name === 'agent')!.socket.sent[1]!
      .arguments,
    { path: '/bin/cat', arg: ['/run/iris-box/state'], 'capture-output': true }
  );
  const early = running({
    agent: execAgent(() => ({ code: 1, err: 'No such file' })),
  });
  assert.deepEqual(await early.driver.status(CONFIG), {
    running: true,
    state: 'booting',
  });
  assert.deepEqual(await running({ agent: null }).driver.status(CONFIG), {
    running: true,
    state: 'booting',
  });
  assert.deepEqual(await running({ agent: {} }).driver.status(CONFIG), {
    running: true,
    state: 'booting',
  });
});

it('exec: 게스트의 iris-android 명령으로 안드로이드에서 실행한다 (인자 배열, 입력 전달)', async () => {
  const seen: unknown[] = [];
  const { sys, driver } = running({
    agent: execAgent((path, args, input) => {
      seen.push({ path, args, input });
      return { out: 'SM-T970\n' };
    }),
  });
  assert.deepEqual(await driver.exec(CONFIG, ['getprop', 'ro.product.model']), {
    ok: true,
    code: 0,
    out: 'SM-T970',
    err: '',
  });
  await driver.exec(CONFIG, ['sh', '-c', 'cat > /data/x'], { input: 'hello' });
  assert.deepEqual(seen, [
    {
      path: '/usr/local/bin/iris-android',
      args: ['getprop', 'ro.product.model'],
      input: undefined,
    },
    {
      path: '/usr/local/bin/iris-android',
      args: ['sh', '-c', 'cat > /data/x'],
      input: 'hello',
    },
  ]);
  assert.ok(sys.vm.sockets.every((s) => s.socket.destroyed));
});

it('기본 ping 제한 시간으로도 만들어진다', () => {
  const sys = vmSys();
  assert.equal(
    createVmDriver(sys, sys.home, { ports: fakePorts() }).name,
    'vm'
  );
});

it('exec: VM에 붙지 못하거나 게스트가 답하지 않으면 스택 대신 한 줄 오류(IrisBoxError)', async () => {
  await assert.rejects(
    running({ agent: null }).driver.exec(CONFIG, ['true']),
    isCli(/VM에 연결하지 못했습니다/)
  );
  await assert.rejects(
    running({ agent: {} }).driver.exec(CONFIG, ['true']),
    isCli(
      /VM 안의 작업이 실패했습니다: VM이 응답하지 않습니다 \(guest-sync-delimited\)/
    )
  );
  const broken = execAgent(() => ({}), {
    'guest-exec': () => {
      throw new Error('guest-exec is disabled');
    },
  });
  await assert.rejects(
    running({ agent: broken }).driver.exec(CONFIG, ['true']),
    isCli(/VM 안의 작업이 실패했습니다: guest-exec is disabled/)
  );
});

it('guestExec·upload·forward', async () => {
  const seen: string[][] = [];
  const writes: string[] = [];
  const agent = execAgent((path, args) => void seen.push([path, ...args]), {
    'guest-file-open': (a: { path: string }) => {
      writes.push(a.path);
      return 9;
    },
    'guest-file-write': (a) => {
      const b = Buffer.from(a['buf-b64'], 'base64');
      writes.push(b.toString());
      return { count: b.length };
    },
    'guest-file-close': () => ({}),
  });
  const { sys, driver } = running({ agent });
  assert.equal(
    (await driver.guestExec(CONFIG, '/bin/mkdir', ['-p', '/x'])).ok,
    true
  );
  assert.equal(
    (await driver.guestExec(CONFIG, '/bin/true', [], { timeoutMs: 5 })).code,
    0
  );
  assert.deepEqual(seen, [['/bin/mkdir', '-p', '/x'], ['/bin/true']]);
  const file = join(sys.base, 'k.apk');
  writeFileSync(file, 'KAKAO');
  await driver.upload(CONFIG, file, '/var/lib/iris-box/tmp/kakao-0.apk');
  assert.deepEqual(writes, ['/var/lib/iris-box/tmp/kakao-0.apk', 'KAKAO']);
  assert.deepEqual(driver.forward({ IRIS_BOX_PORT: '3100' }), {
    host: '127.0.0.1',
    port: '3100',
  });
});

it('start: QEMU가 포트를 열지 못해 바로 끝나면 이번 실행의 qemu.log를 읽어 그 포트를 쉬운 말로 알려 준다', async () => {
  /** QEMU 가 뜨자마자 log 에 그 줄을 남기고 끝난 것처럼 */
  const dying = (line: string, opts: VmSysOptions = {}) => {
    const made = make({
      ...opts,
      alive: () => {
        appendFileSync(made.driver.paths.log, `${line}\n`);
        return false;
      },
    });
    return made;
  };
  const HOSTFWD =
    "qemu-system-aarch64: -netdev user,id=net0,hostfwd=tcp:127.0.0.1:41000-:3000: Could not set up host forwarding rule 'tcp:127.0.0.1:41000-:3000'";

  // 앱이 고른 포트: 다시 켜면 새로 고른다
  const auto = dying(HOSTFWD);
  await assert.rejects(
    auto.driver.start(CONFIG),
    isCli(
      /^포트 41000\(Iris-EX\)를 이 컴퓨터의 다른 프로그램이 사용 중이어서 QEMU가 시작 직후 종료되었습니다\. 다시 시작하면 빈 포트를 새로 선택합니다\. \(로그: .*qemu\.log\)$/
    )
  );

  // 사용자가 정한 포트: 바꾸는 방법을 알려 준다
  const explicit = dying(HOSTFWD);
  await assert.rejects(
    explicit.driver.start({ ...CONFIG, IRIS_BOX_PORT: '3100' }),
    isCli(/포트 3100\(Iris-EX\).*iris-box init --port auto/)
  );

  // 지난 실행이 남긴 줄은 이번 실패의 까닭이 아니다 (log 는 이어 붙인다)
  const old = dying('qemu: 다른 까닭');
  mkdirSync(old.sys.vmDir, { recursive: true });
  writeFileSync(old.driver.paths.log, `${HOSTFWD}\n`);
  await assert.rejects(
    old.driver.start(CONFIG),
    isCli(/^QEMU가 시작 직후 종료되었습니다\. 로그를 확인하세요: .*qemu\.log$/)
  );

  // Windows 의 제어 채널 포트
  const control = dying(
    'qemu-system-x86_64.exe: -chardev socket,id=qmp0,host=127.0.0.1,port=41010,server=on,wait=off: Failed to bind socket: Address already in use',
    { platform: 'win32' }
  );
  await assert.rejects(
    control.driver.start({ ...CONFIG, ...WIN }),
    isCli(
      /^VM 제어 포트\(41001·41002\)를 이 컴퓨터의 다른 프로그램이 사용 중이어서 QEMU가 시작 직후 종료되었습니다\..*IRIS_BOX_VM_QMP_PORT·IRIS_BOX_VM_AGENT_PORT 줄을 삭제하고/
    )
  );
  // 제어 채널이 유닉스 소켓이면 그 줄은 포트 문제가 아니다
  const unix = dying('qemu: Failed to bind socket: Address already in use');
  await assert.rejects(
    unix.driver.start(CONFIG),
    isCli(/^QEMU가 시작 직후 종료되었습니다\./)
  );
});

it('start: 사용자가 정한 Iris-EX 포트를 다른 프로그램이 사용 중이면 QEMU를 띄우지 않고 알려 준다', async () => {
  const { sys, driver } = make({ agent: pingOnly }, SPEC, fakePorts([3100]));
  await assert.rejects(
    driver.start({ ...CONFIG, IRIS_BOX_PORT: '3100' }),
    (e: IrisBoxError) =>
      e.code === 'config' && /포트 3100\(Iris-EX\)/.test(e.message)
  );
  assert.equal(
    sys.calls.some((c) => c.kind === 'spawn'),
    false
  );
});

it('detect: 포트를 쓰고 있는 것이 우리 VM이면 괜찮고, 아니면 직접 정한 포트는 [주의]로 알린다', async () => {
  const config = { IRIS_BOX_PORT: '3100' };
  const off = make({}, SPEC, fakePorts([3100]));
  const warned = (await off.driver.detect(config)).find(
    (c) => c.title === '포트 (Iris-EX)'
  )!;
  assert.equal(warned.level, 'warn');
  assert.match(
    warned.detail,
    /포트 3100\(Iris-EX\)를 이 컴퓨터의 다른 프로그램이/
  );

  const on = make({}, SPEC, fakePorts([3100]));
  mkdirSync(on.sys.vmDir, { recursive: true });
  writeFileSync(on.driver.paths.pid, '777\n');
  const ours = (await on.driver.detect(config)).find(
    (c) => c.title === '포트 (Iris-EX)'
  )!;
  assert.deepEqual([ours.level, ours.detail], ['ok', '127.0.0.1:3100']);
});
