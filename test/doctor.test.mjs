import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, formatChecks } from '../lib/doctor.mjs';
import { parseEnv, serializeEnv } from '../lib/envfile.mjs';

const linuxOk = {
  platform: 'linux', arch: 'arm64', dockerInstalled: true, dockerReachable: true, composeAvailable: true,
  dockerOs: 'Ubuntu 24.04', dockerKernel: '6.8.0', dockerArch: 'aarch64',
  filesystems: 'nodev\tbinder\n\text4\n', binderDevice: false, pageSize: 4096, kernelConfig: null, isWsl: false, dmaHeap: true,
};
const levels = (f) => evaluate(f).map((c) => `${c.level}:${c.title}`);

test('검증된 구성(Ubuntu arm64 + binderfs)은 전부 통과', () => {
  assert.deepEqual(levels(linuxOk), ['ok:Docker', 'ok:binder', 'ok:메모리 페이지']);
  assert.match(formatChecks(evaluate(linuxOk)), /실행할 수 있습니다/);
});

test('docker 가 없거나 접속할 수 없으면 거기서 멈춘다', () => {
  assert.deepEqual(levels({ ...linuxOk, dockerInstalled: false }), ['fail:Docker']);
  const denied = evaluate({ ...linuxOk, dockerReachable: false, dockerError: 'permission denied' });
  assert.equal(denied.length, 1);
  assert.match(denied[0].detail, /permission denied/);
});

test('binder 가 없으면 불가 — WSL 과 일반 Linux 의 안내가 다르다', () => {
  const none = { ...linuxOk, filesystems: 'ext4\n' };
  assert.match(evaluate(none).find((c) => c.title === 'binder').detail, /linux-modules-extra/);
  assert.match(evaluate({ ...none, isWsl: true }).find((c) => c.title === 'binder').detail, /wslconfig/);
  // binderfs 는 없어도 /dev/binder 가 있으면 된다
  assert.equal(evaluate({ ...none, binderDevice: true }).find((c) => c.title === 'binder').level, 'ok');
});

test('"binder" 가 다른 낱말의 일부일 때는 속지 않는다', () => {
  const f = { ...linuxOk, filesystems: 'nodev\tnotbinderfs\n' };
  assert.equal(evaluate(f).find((c) => c.title === 'binder').level, 'fail');
});

test('16K 페이지 커널은 불가', () => {
  assert.equal(evaluate({ ...linuxOk, pageSize: 16384 }).find((c) => c.title === '메모리 페이지').level, 'fail');
});

test('Docker Desktop 기본 VM 과 OrbStack 은 불가', () => {
  const mac = { ...linuxOk, platform: 'darwin', dockerOs: 'Docker Desktop' };
  assert.ok(levels(mac).includes('fail:실행 환경'));
  assert.ok(levels({ ...linuxOk, platform: 'darwin', dockerOs: 'OrbStack' }).includes('fail:실행 환경'));
  // WSL 안에서 Docker Desktop 백엔드를 쓰는 경우는 커널(binder)로 판단한다
  assert.ok(!levels({ ...linuxOk, dockerOs: 'Docker Desktop', isWsl: true }).includes('fail:실행 환경'));
});

test('주의 항목: x86_64, Rust binder, dma_heap 없음', () => {
  const f = { ...linuxOk, dockerArch: 'x86_64', kernelConfig: 'CONFIG_ANDROID_BINDER_IPC_RUST=y\n', dmaHeap: false };
  const got = levels(f).filter((l) => l.startsWith('warn'));
  assert.deepEqual(got, ['warn:binder 드라이버', 'warn:화면 인코더', 'warn:CPU']);
  assert.match(formatChecks(evaluate(f)), /실행할 수 있습니다/);
});

test('.env 읽고 쓰기', () => {
  const env = parseEnv('# 주석\nIRIS_TOKEN=abc=def\n\nIRIS_BOX_PORT = 3000\r\n잘못된줄\n');
  assert.deepEqual(env, { IRIS_TOKEN: 'abc=def', IRIS_BOX_PORT: '3000' });
  assert.equal(serializeEnv(env), 'IRIS_TOKEN=abc=def\nIRIS_BOX_PORT=3000\n');
  assert.throws(() => serializeEnv({ 'bad key': '1' }));
  assert.throws(() => serializeEnv({ IRIS_TOKEN: 'a\nb' }));
});
