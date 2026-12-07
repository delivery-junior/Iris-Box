// test/doctor.test.mjs 를 옮겼다 (단언 그대로). probe → probeHost, evaluate → evaluateHost.
import assert from 'node:assert/strict';
import { it } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  checkHost,
  evaluateHost as evaluate,
  formatChecks,
  probeHost as probe,
  type HostFacts,
  type ProbeSystem,
} from '../../src/host/index.ts';
import { parseEnv, serializeEnv } from '../../src/host/index.ts';
import { bad, fakeHostFs, hostCapture, ok } from '@iris-box/testkit';

const linuxOk: HostFacts = {
  platform: 'linux',
  arch: 'arm64',
  dockerInstalled: true,
  dockerReachable: true,
  composeAvailable: true,
  dockerOs: 'Ubuntu 24.04',
  dockerKernel: '6.8.0',
  dockerArch: 'aarch64',
  filesystems: 'nodev\tbinder\n\text4\n',
  binderDevice: false,
  pageSize: 4096,
  kernelConfig: null,
  isWsl: false,
  dmaHeap: true,
};
const levels = (f: HostFacts) =>
  evaluate(f).map((c) => `${c.level}:${c.title}`);

it('검증된 구성(Ubuntu arm64 + binderfs)은 전부 통과', () => {
  assert.deepEqual(levels(linuxOk), [
    'ok:Docker',
    'ok:binder',
    'ok:메모리 페이지',
  ]);
  assert.match(formatChecks(evaluate(linuxOk)), /실행할 수 있습니다/);
});

it('docker 가 없거나 접속할 수 없으면 거기서 멈춘다', () => {
  assert.deepEqual(levels({ ...linuxOk, dockerInstalled: false }), [
    'fail:Docker',
  ]);
  const denied = evaluate({
    ...linuxOk,
    dockerReachable: false,
    dockerError: 'permission denied',
  });
  assert.equal(denied.length, 1);
  assert.match(denied[0]!.detail, /permission denied/);
});

it('binder 가 없으면 불가 — WSL 과 일반 Linux 의 안내가 다르다', () => {
  const none = { ...linuxOk, filesystems: 'ext4\n' };
  assert.match(
    evaluate(none).find((c) => c.title === 'binder')!.detail,
    /linux-modules-extra/
  );
  assert.match(
    evaluate({ ...none, isWsl: true }).find((c) => c.title === 'binder')!
      .detail,
    /wslconfig/
  );
  // binderfs 는 없어도 /dev/binder 가 있으면 된다
  assert.equal(
    evaluate({ ...none, binderDevice: true }).find((c) => c.title === 'binder')!
      .level,
    'ok'
  );
});

it('"binder" 가 다른 낱말의 일부일 때는 속지 않는다', () => {
  const f = { ...linuxOk, filesystems: 'nodev\tnotbinderfs\n' };
  assert.equal(evaluate(f).find((c) => c.title === 'binder')!.level, 'fail');
});

it('16K 페이지 커널은 불가', () => {
  assert.equal(
    evaluate({ ...linuxOk, pageSize: 16384 }).find(
      (c) => c.title === '메모리 페이지'
    )!.level,
    'fail'
  );
});

it('Docker Desktop 기본 VM 과 OrbStack 은 불가', () => {
  const mac = { ...linuxOk, platform: 'darwin', dockerOs: 'Docker Desktop' };
  assert.ok(levels(mac).includes('fail:실행 환경'));
  assert.ok(
    levels({ ...linuxOk, platform: 'darwin', dockerOs: 'OrbStack' }).includes(
      'fail:실행 환경'
    )
  );
  // WSL 안에서 Docker Desktop 백엔드를 쓰는 경우는 커널(binder)로 판단한다
  assert.ok(
    !levels({ ...linuxOk, dockerOs: 'Docker Desktop', isWsl: true }).includes(
      'fail:실행 환경'
    )
  );
});

it('주의 항목: x86_64, Rust binder, dma_heap 없음', () => {
  const f = {
    ...linuxOk,
    dockerArch: 'x86_64',
    kernelConfig: 'CONFIG_ANDROID_BINDER_IPC_RUST=y\n',
    dmaHeap: false,
  };
  const got = levels(f).filter((l) => l.startsWith('warn'));
  assert.deepEqual(got, [
    'warn:binder 드라이버',
    'warn:화면 인코더',
    'warn:CPU',
  ]);
  assert.match(formatChecks(evaluate(f)), /실행할 수 있습니다/);
});

it('주의 항목: 모듈 자동 적재가 꺼졌는데 xt_nat 이 없으면 포트 연결이 실패할 수 있다', () => {
  // 안드로이드 컨테이너를 한 번 켠 호스트에서 실제로 본 상태 (Ubuntu 26.04, 커널 7.0)
  const warned = evaluate({
    ...linuxOk,
    moduleAutoloadOff: true,
    natModuleLoaded: false,
  });
  assert.match(
    warned.find((c) => c.title === '포트 연결')!.detail,
    /sudo modprobe xt_nat/
  );
  assert.equal(warned.find((c) => c.title === '포트 연결')!.level, 'warn');
  for (const fine of [
    { moduleAutoloadOff: true, natModuleLoaded: true },
    { moduleAutoloadOff: false, natModuleLoaded: false },
  ]) {
    assert.ok(
      !evaluate({ ...linuxOk, ...fine }).some((c) => c.title === '포트 연결')
    );
  }
});

it('.env 읽고 쓰기', () => {
  const env = parseEnv(
    '# 주석\nIRIS_TOKEN=abc=def\n\nIRIS_BOX_PORT = 3000\r\n잘못된줄\n'
  );
  assert.deepEqual(env, { IRIS_TOKEN: 'abc=def', IRIS_BOX_PORT: '3000' });
  assert.equal(serializeEnv(env), 'IRIS_TOKEN=abc=def\nIRIS_BOX_PORT=3000\n');
  assert.throws(() => serializeEnv({ 'bad key': '1' }));
  assert.throws(() => serializeEnv({ IRIS_TOKEN: 'a\nb' }));
});

it('접속 오류 내용이 없으면 괄호 없이 안내하고, compose 가 없으면 불가', () => {
  const denied = evaluate({
    ...linuxOk,
    dockerReachable: false,
    dockerError: null,
  });
  assert.doesNotMatch(denied[0]!.detail, /\(/);
  assert.ok(
    levels({ ...linuxOk, composeAvailable: false }).includes(
      'fail:Docker Compose'
    )
  );
  assert.match(
    formatChecks(evaluate({ ...linuxOk, composeAvailable: false })),
    /실행할 수 없는 항목이 1개/
  );
});

it('Linux 가 아니면 VM 안에서 확인하라고 안내하고 멈춘다', () => {
  // docker info 가 운영체제 이름을 주지 않아도 죽지 않는다
  const got = evaluate({
    platform: 'darwin',
    arch: 'arm64',
    dockerInstalled: true,
    dockerReachable: true,
    composeAvailable: true,
  });
  assert.deepEqual(
    got.map((c) => `${c.level}:${c.title}`),
    ['ok:Docker', 'warn:운영체제']
  );
});

it('페이지 크기를 모르면 그 항목은 건너뛴다', () => {
  const got = levels({
    ...linuxOk,
    pageSize: null,
    filesystems: null,
    binderDevice: true,
    dockerArch: undefined,
  });
  assert.deepEqual(got, ['ok:Docker', 'ok:binder']);
});

const sysWith = (over: Record<string, unknown>): ProbeSystem => ({
  platform: 'linux',
  arch: 'x64',
  capture: hostCapture as ProbeSystem['capture'],
  fs: fakeHostFs(),
  ...over,
});

it('probe: Linux 에서 모으는 사실', async () => {
  const config = gzipSync('CONFIG_ANDROID_BINDER_IPC=y\n');
  const fs = fakeHostFs(
    {
      '/proc/filesystems': 'nodev\tbinder\n',
      '/proc/version': 'Linux version 6.6 (Microsoft)',
      '/proc/config.gz': config,
      '/proc/sys/kernel/modprobe': '\n',
      '/proc/modules':
        'nf_nat 61440 2 xt_nat,xt_MASQUERADE, Live\nxt_nat 12288 0 - Live\n',
    },
    ['/dev/binderfs']
  );
  assert.deepEqual(await probe(sysWith({ fs })), {
    platform: 'linux',
    arch: 'x64',
    dockerInstalled: true,
    dockerReachable: true,
    dockerError: null,
    dockerOs: 'Ubuntu 24.04',
    dockerKernel: '6.8.0',
    dockerArch: 'aarch64',
    composeAvailable: true,
    filesystems: 'nodev\tbinder\n',
    binderDevice: true,
    pageSize: 4096,
    kernelConfig: 'CONFIG_ANDROID_BINDER_IPC=y\n',
    isWsl: true,
    dmaHeap: false,
    moduleAutoloadOff: true,
    natModuleLoaded: true,
  });
  // 보통의 호스트: 자동 적재가 켜져 있고(/sbin/modprobe) xt_nat 은 아직 올라오지 않음
  const usual = await probe(
    sysWith({
      fs: fakeHostFs({
        '/proc/sys/kernel/modprobe': '/sbin/modprobe\n',
        '/proc/modules': 'nf_nat 61440 1 xt_MASQUERADE, Live\n',
      }),
    })
  );
  assert.equal(usual.moduleAutoloadOff, false);
  assert.equal(usual.natModuleLoaded, false);
});

it('probe: 읽을 수 없는 것은 null, docker 가 없거나 접속하지 못할 때', async () => {
  const none = {
    platform: 'linux',
    arch: 'x64',
    fs: fakeHostFs({}, ['/dev/binder']),
  };
  const missing = await probe({
    ...none,
    capture: () => ({ ...bad(), missing: true }),
  });
  assert.deepEqual(missing, {
    platform: 'linux',
    arch: 'x64',
    dockerInstalled: false,
    dockerReachable: false,
    dockerError: null,
    composeAvailable: false,
    filesystems: null,
    binderDevice: true,
    pageSize: null,
    kernelConfig: null,
    isWsl: false,
    dmaHeap: false,
    moduleAutoloadOff: false,
    natModuleLoaded: false,
  });
  const denied = await probe({
    ...none,
    capture: () => bad('permission denied while trying to connect\nmore'),
  });
  assert.equal(denied.dockerInstalled, true);
  assert.equal(denied.dockerError, 'permission denied while trying to connect');
});

it('probe: Linux 가 아니면 /proc 을 보지 않는다', async () => {
  const fs = {
    existsSync: () => assert.fail('보면 안 됨'),
    readFileSync: () => assert.fail('보면 안 됨'),
  };
  const facts = await probe(
    sysWith({
      platform: 'darwin',
      arch: 'arm64',
      capture: (_cmd: string, args: readonly string[]) =>
        args[0] === 'info' ? ok('Docker Desktop|6.10|aarch64') : ok(),
      fs,
    })
  );
  assert.deepEqual(facts, {
    platform: 'darwin',
    arch: 'arm64',
    dockerInstalled: true,
    dockerReachable: true,
    dockerError: null,
    dockerOs: 'Docker Desktop',
    dockerKernel: '6.10',
    dockerArch: 'aarch64',
    composeAvailable: true,
  });
  assert.deepEqual(
    (await checkHost(sysWith({}))).map((c) => c.level),
    ['ok', 'ok', 'ok']
  );
});
