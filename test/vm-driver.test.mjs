// lib/vm/driver.mjs: 가짜 sys 로 "어떤 QEMU 인자를 만들고 게스트 에이전트에 무엇을 보내는가"까지만 확인한다.
// 실제 QEMU 는 띄우지 않는다. 실제 환경에서 확인한 내용은 docs/VERIFICATION.md 에 있다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError } from '../lib/errors.mjs';
import { createVmDriver } from '../lib/vm/driver.mjs';
import { bad, execAgent, missing, ok, ourQmp, vmSys } from './vm-helpers.mjs';

const RELEASE = 'https://example.invalid/Iris-EX.apk';
const endpoint = (config) => ({ host: '127.0.0.1', port: config.IRIS_BOX_PORT || '3000' });
const make = (t, opts) => {
  const sys = vmSys(t, opts);
  return { sys, driver: createVmDriver(sys, sys.home, { irisRelease: RELEASE, endpoint, pingTimeoutMs: 5 }) };
};
const CONFIG = { IRIS_TOKEN: 'secret-token' };
const levels = (checks) => Object.fromEntries(checks.map((c) => [c.title, c.level]));
const isCli = (re) => (e) => e instanceof CliError && re.test(e.message);
const after = (args, flag) => args[args.indexOf(flag) + 1];
const pingOnly = { 'guest-ping': () => ({}), 'guest-set-time': () => ({}) };

test('detect: Linux x86_64 + KVM + QEMU + 게스트 이미지가 있으면 통과 (번역기 주의만)', (t) => {
  const { sys, driver } = make(t);
  const checks = driver.detect({});
  assert.deepEqual(levels(checks), { QEMU: 'ok', '가상화 가속': 'ok', '게스트 이미지': 'ok', CPU: 'warn' });
  assert.match(checks[0].detail, /qemu-system-x86_64 version 8\.2\.2$/);
  assert.equal(checks[1].detail, 'KVM');
  assert.equal(checks[2].detail, sys.guestDir);
  assert.equal(driver.name, 'vm');
});

test('detect: 지원하지 않는 운영체제·CPU 구조', (t) => {
  for (const opts of [{ platform: 'freebsd' }, { arch: 'riscv64' }, { platform: 'win32', arch: 'arm64' }]) {
    const checks = make(t, opts).driver.detect({});
    assert.equal(checks.length, 1);
    assert.equal(checks[0].level, 'fail');
    assert.match(checks[0].detail, /아직 지원하지 않습니다/);
  }
});

test('detect: QEMU 또는 qemu-img 가 없으면 설치 방법을 알려 준다', (t) => {
  const noQemu = make(t, { capture: (cmd) => (cmd.startsWith('qemu-system') ? missing() : null) }).driver.detect({});
  assert.equal(levels(noQemu).QEMU, 'fail');
  assert.match(noQemu[0].detail, /qemu-system-x86_64 명령이 없습니다.*apt install/);
  const noImg = make(t, { capture: (cmd) => (cmd === 'qemu-img' ? missing() : null) }).driver.detect({});
  assert.match(noImg[0].detail, /qemu-img 명령이 없습니다/);
});

test('detect: /dev/kvm 이 없거나 권한이 없으면 불가', (t) => {
  const none = make(t, { kvm: 'none' }).driver.detect({});
  assert.equal(levels(none)['가상화 가속'], 'fail');
  assert.match(none[1].detail, /\/dev\/kvm 이 없습니다/);
  const denied = make(t, { kvm: 'denied' }).driver.detect({});
  assert.match(denied[1].detail, /권한이 없습니다.*usermod -aG kvm/);
});

test('detect: 게스트 이미지가 없으면 빠진 파일과 만드는 방법을 알려 준다. 위치는 설정 > 환경변수 > 기본', (t) => {
  const { sys, driver } = make(t, { guest: false });
  const checks = driver.detect({});
  assert.equal(levels(checks)['게스트 이미지'], 'fail');
  assert.match(checks[2].detail, /vmlinuz, initramfs, rootfs\.qcow2 이\(가\) 없습니다.*build\.sh/);

  const other = join(sys.base, 'other-guest');
  mkdirSync(other);
  for (const f of ['vmlinuz', 'initramfs']) writeFileSync(join(other, f), '');
  assert.ok(driver.detect({ IRIS_BOX_VM_GUEST: other })[2].detail.startsWith(`${other} 에 rootfs.qcow2 이`));
  sys.env.IRIS_BOX_VM_GUEST = other;
  writeFileSync(join(other, 'rootfs.qcow2'), '');
  assert.equal(driver.detect({})[2].detail, other);
});

test('detect: macOS 는 sysctl 로 HVF 를 확인하고, PATH 에 없으면 Homebrew 폴더에서 찾는다. 미검증 표시', (t) => {
  const brew = (cmd, args) => {
    if (cmd === 'sysctl') return ok('1');
    if (args[0] === '--version') return cmd.startsWith('/opt/homebrew/bin/') ? ok(`QEMU emulator version 10.1.0`) : missing();
    return null;
  };
  const { sys, driver } = make(t, { platform: 'darwin', arch: 'arm64', capture: brew });
  const checks = driver.detect({});
  assert.deepEqual(levels(checks), { QEMU: 'ok', '가상화 가속': 'ok', '게스트 이미지': 'ok', '검증 상태': 'warn' });
  assert.match(checks[1].detail, /HVF/);
  assert.match(checks[3].detail, /darwin arm64 는 미검증/);
  assert.deepEqual(sys.calls.filter((c) => c.cmd === 'sysctl')[0].args, ['-n', 'kern.hv_support']);

  const off = make(t, { platform: 'darwin', arch: 'x64', capture: (cmd) => (cmd === 'sysctl' ? ok('0') : null) }).driver.detect({});
  assert.equal(levels(off)['가상화 가속'], 'fail');
  assert.equal(levels(off)['검증 상태'], 'warn');
  const failed = make(t, { platform: 'darwin', arch: 'arm64', capture: (cmd) => (cmd === 'sysctl' ? bad('boom') : null) }).driver.detect({});
  assert.equal(levels(failed)['가상화 가속'], 'fail');
});

const WIN = { IRIS_BOX_VM_TCP_CONTROL: '1' };

test('detect: Windows 는 QEMU 에게 whpx 지원을 묻고, QEMU 가 없으면 가속은 따지지 않는다', (t) => {
  const withWhpx = (cmd, args) => (args[0] === '-accel' ? ok('Accelerators supported in QEMU binary:\ntcg\nwhpx') : null);
  const { sys, driver } = make(t, { platform: 'win32', capture: withWhpx });
  assert.equal(levels(driver.detect(WIN))['가상화 가속'], 'ok');
  assert.equal(sys.calls.find((c) => c.args[0] === '-accel').cmd, 'qemu-system-x86_64.exe');

  const without = make(t, { platform: 'win32', capture: (cmd, args) => (args[0] === '-accel' ? ok('tcg') : null) }).driver.detect(WIN);
  assert.match(without.find((c) => c.title === '가상화 가속').detail, /WHPX 가속을 지원하지 않습니다/);

  const noQemu = make(t, { platform: 'win32', capture: (cmd) => (cmd.includes('qemu-system') ? missing() : null) }).driver.detect(WIN);
  assert.equal(levels(noQemu).QEMU, 'fail');
  assert.equal('가상화 가속' in levels(noQemu), false);
});

test('인증 없는 TCP 제어 채널(Windows)은 설정으로 직접 허용해야만 쓴다', async (t) => {
  const withWhpx = (cmd, args) => (args[0] === '-accel' ? ok('whpx') : null);
  const { sys, driver } = make(t, { platform: 'win32', capture: withWhpx, agent: pingOnly });
  const refused = driver.detect({}).find((c) => c.title === '제어 채널');
  assert.equal(refused.level, 'fail');
  assert.match(refused.detail, /127\.0\.0\.1 TCP.*인증이 없어.*IRIS_BOX_VM_TCP_CONTROL=1 을 넣으세요/);
  await assert.rejects(driver.start(CONFIG), isCli(/IRIS_BOX_VM_TCP_CONTROL=1/));
  assert.equal(sys.calls.some((c) => c.kind === 'spawn'), false);

  const allowed = driver.detect(WIN).find((c) => c.title === '제어 채널');
  assert.equal(allowed.level, 'warn');
  assert.match(allowed.detail, /허용함/);
  assert.equal(levels(make(t).driver.detect({}))['제어 채널'], undefined, '유닉스 소켓을 쓰는 곳에는 이 항목이 없다');
});

test('detect·start: IRIS_BOX_VM_ACCEL·IRIS_BOX_VM_CPU 로 가속과 CPU 모델을 바꿀 수 있다 (시험용)', async (t) => {
  const { sys, driver } = make(t, { kvm: 'none', agent: pingOnly });
  const config = { ...CONFIG, IRIS_BOX_VM_ACCEL: 'tcg', IRIS_BOX_VM_CPU: 'max' };
  const checks = driver.detect(config);
  assert.equal(levels(checks)['가상화 가속'], 'warn');
  assert.match(checks[1].detail, /KVM 대신 tcg/);
  assert.equal(levels(driver.detect({ IRIS_BOX_VM_ACCEL: 'kvm' }))['가상화 가속'], 'fail', '기본값과 같으면 평소처럼 확인한다');
  await driver.start(config);
  const args = sys.calls.find((c) => c.kind === 'spawn').args;
  assert.equal(after(args, '-accel'), 'tcg');
  assert.equal(after(args, '-cpu'), 'max');
});

test('prepare: 덧씌움 OS 디스크와 데이터 디스크를 만들고, 넘길 파일을 0600 tar 로 묶는다', async (t) => {
  const { sys, driver } = make(t);
  await driver.prepare(CONFIG);
  const img = sys.calls.filter((c) => c.cmd === 'qemu-img' && c.args[0] === 'create').map((c) => c.args);
  assert.deepEqual(img, [
    ['create', '-q', '-f', 'qcow2', '-F', 'qcow2', '-b', join(sys.guestDir, 'rootfs.qcow2'), driver.paths.os],
    ['create', '-q', '-f', 'qcow2', driver.paths.data, '32G'],
  ]);
  const payload = readFileSync(driver.paths.payload);
  assert.equal(payload.length % 512, 0);
  const text = payload.toString('latin1');
  for (const name of ['config', 'env', 'Dockerfile', 'NOTICE', 'Iris-EX.apk', 'run-iris.sh', 'firstboot.sh', 'iris-ex.rc']) assert.ok(text.includes(`${name}\0`), name);
  assert.ok(!text.includes('IMAGE='), '바탕 이미지를 정하지 않으면 게스트가 Dockerfile 의 값을 쓴다');
  assert.ok(text.includes('IRIS_TOKEN=secret-token\n'));
  assert.ok(text.includes('APK-BYTES'));
  assert.equal(statSync(driver.paths.payload).mode & 0o777, 0o600);
});

test('prepare: 디스크는 있으면 다시 만들지 않고, 게스트 이미지가 바뀌면 OS 디스크만 다시 만든다', async (t) => {
  const { sys, driver } = make(t);
  const creates = () => sys.calls.filter((c) => c.cmd === 'qemu-img' && c.args[0] === 'create').map((c) => (c.args.at(-1) === '32G' ? 'data' : 'os'));
  await driver.prepare(CONFIG);
  // 가짜 qemu-img 는 파일을 만들지 않으므로 만들어진 것처럼 둔다.
  writeFileSync(driver.paths.os, 'os');
  writeFileSync(driver.paths.data, 'data');
  await driver.prepare(CONFIG);
  assert.deepEqual(creates(), ['os', 'data']);

  // 이미지 교체(업그레이드): 데이터 디스크는 그대로 두고 OS 디스크만 새로.
  utimesSync(join(sys.guestDir, 'rootfs.qcow2'), new Date(1e12), new Date(1e12));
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

test('prepare: 데이터 디스크 크기와 안드로이드 이미지를 설정으로 바꿀 수 있다', async (t) => {
  const { sys, driver } = make(t);
  await driver.prepare({ ...CONFIG, IRIS_BOX_VM_DATA_SIZE: '64G', IRIS_BOX_VM_ANDROID_IMAGE: 'redroid/redroid:14.0.0_64only-latest' });
  assert.equal(sys.calls.filter((c) => c.cmd === 'qemu-img').at(-1).args.at(-1), '64G');
  assert.ok(readFileSync(driver.paths.payload, 'latin1').includes('IMAGE=redroid/redroid:14.0.0_64only-latest\n'));
});

test('prepare: 실패하는 경우들', async (t) => {
  await assert.rejects(make(t, { platform: 'freebsd' }).driver.prepare(CONFIG), isCli(/freebsd x64.*지원하지 않습니다/));
  await assert.rejects(make(t, { capture: (cmd) => (cmd === 'qemu-img' ? missing() : null) }).driver.prepare(CONFIG), isCli(/QEMU 가 없습니다.*apt install/));
  await assert.rejects(make(t, { capture: (cmd) => (cmd.startsWith('qemu-system') ? missing() : null) }).driver.prepare(CONFIG), isCli(/QEMU 가 없습니다/));
  await assert.rejects(make(t).driver.prepare({}), isCli(/IRIS_TOKEN/));
  for (const image of ['redroid/redroid:14\nIMAGE=evil', 'a b', "x'y", 'Redroid/X']) {
    await assert.rejects(make(t).driver.prepare({ ...CONFIG, IRIS_BOX_VM_ANDROID_IMAGE: image }), isCli(/IRIS_BOX_VM_ANDROID_IMAGE 가 이미지 이름이 아닙니다/));
  }
  await assert.rejects(make(t, { guest: false }).driver.prepare(CONFIG), isCli(/게스트 이미지 파일이 없습니다: .*vmlinuz/));
  const imgFails = (text) => (cmd, args) => (cmd === 'qemu-img' && args[0] === 'create' ? text : null);
  await assert.rejects(make(t, { capture: imgFails(bad('no space left')) }).driver.prepare(CONFIG), isCli(/디스크 이미지를 만들지 못했습니다: no space left/));
  await assert.rejects(make(t, { capture: imgFails(bad('', 'stdout says')) }).driver.prepare(CONFIG), isCli(/stdout says/));
});

test('prepare: Iris-EX APK — 지정한 파일, 없으면 받아서 보관, 받지 못하면 오류', async (t) => {
  const { sys, driver } = make(t, { apk: false, fetch: async () => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode('DOWNLOADED').buffer }) });
  await driver.prepare(CONFIG);
  assert.deepEqual(sys.calls.find((c) => c.kind === 'fetch'), { kind: 'fetch', url: RELEASE, init: { redirect: 'follow' } });
  assert.equal(readFileSync(driver.paths.apk, 'utf8'), 'DOWNLOADED');
  assert.ok(readFileSync(driver.paths.payload, 'latin1').includes('DOWNLOADED'));
  assert.match(sys.lines.out.join('\n'), /최신 릴리스를 받습니다/);

  const own = join(sys.base, 'mine.apk');
  writeFileSync(own, 'MY-OWN-APK');
  await driver.prepare({ ...CONFIG, IRIS_BOX_IRIS_APK: own });
  assert.ok(readFileSync(driver.paths.payload, 'latin1').includes('MY-OWN-APK'));
  await assert.rejects(driver.prepare({ ...CONFIG, IRIS_BOX_IRIS_APK: join(sys.base, 'nope.apk') }), isCli(/Iris-EX APK 파일이 없습니다: .*nope\.apk/));

  const offline = make(t, { apk: false, fetch: async () => ({ ok: false, status: 404 }) });
  await assert.rejects(offline.driver.prepare(CONFIG), isCli(/HTTP 404/));
});

test('start: QEMU 를 떼어 띄우고, 게스트 에이전트가 답할 때까지 기다린 뒤 시계를 맞춘다', async (t) => {
  let tries = 0;
  const { sys, driver } = make(t, { agent: () => (++tries < 3 ? {} : pingOnly) });
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(driver.paths.qmp, 'stale');
  assert.equal(await driver.start({ ...CONFIG, IRIS_BOX_PORT: '3100', IRIS_BOX_VM_MEMORY: '2G', IRIS_BOX_VM_CPUS: '2' }), true);
  const spawn = sys.calls.find((c) => c.kind === 'spawn');
  assert.equal(spawn.cmd, 'qemu-system-x86_64');
  assert.equal(spawn.logFile, driver.paths.log);
  assert.equal(after(spawn.args, '-accel'), 'kvm');
  assert.equal(after(spawn.args, '-m'), '2G');
  assert.equal(after(spawn.args, '-smp'), '2');
  assert.equal(after(spawn.args, '-kernel'), join(sys.guestDir, 'vmlinuz'));
  assert.equal(after(spawn.args, '-netdev'), 'user,id=net0,hostfwd=tcp:127.0.0.1:3100-:3000');
  assert.equal(existsSync(driver.paths.qmp), false, '이전 실행이 남긴 소켓 파일을 지운다');
  assert.deepEqual(sys.calls.filter((c) => c.kind === 'connect').map((c) => c.target), Array(3).fill(driver.paths.agent));
  assert.deepEqual(sys.vm.sleeps, [500, 500]);
  const sent = sys.vm.sockets.at(-1).socket.sent;
  assert.equal(sent.at(-1).execute, 'guest-set-time');
  assert.ok(Math.abs(sent.at(-1).arguments.time / 1e6 - Date.now()) < 60_000);
  assert.equal(sys.vm.sockets.at(-1).socket.destroyed, true);
});

test('start: 기본값은 3G·4코어·127.0.0.1:3000, 주소는 IRIS_BOX_BIND 를 따른다', async (t) => {
  const { sys, driver } = make(t, { agent: pingOnly });
  await driver.start(CONFIG);
  const args = sys.calls.find((c) => c.kind === 'spawn').args;
  assert.equal(after(args, '-m'), '3G');
  assert.equal(after(args, '-smp'), '4');
  assert.equal(after(args, '-netdev'), 'user,id=net0,hostfwd=tcp:127.0.0.1:3000-:3000');

  const other = make(t, { agent: pingOnly });
  await other.driver.start({ ...CONFIG, IRIS_BOX_BIND: '0.0.0.0' });
  assert.match(after(other.sys.calls.find((c) => c.kind === 'spawn').args, '-netdev'), /hostfwd=tcp:0\.0\.0\.0:3000-/);
});

test('start: 이미 켜져 있으면 아무것도 하지 않는다', async (t) => {
  const { sys, driver } = make(t);
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(driver.paths.pid, '777\n');
  assert.equal(await driver.isRunning(CONFIG), true);
  assert.equal(await driver.start(CONFIG), false);
  assert.equal(sys.calls.some((c) => c.kind === 'spawn'), false);
});

test('isRunning: pid 파일만 믿지 않는다 — 살아 있는 pid 여도 우리 QMP 에서 iris-box 라고 답해야 켜진 것', async (t) => {
  const cases = [
    { qmp: null }, // QMP 소켓에 붙지 못함 (지난 실행의 pid 파일 + 그 번호를 쓰는 다른 프로세스)
    { qmp: {} }, // 붙었지만 답이 없음
    { qmp: { qmp_capabilities: () => ({}), 'query-name': () => ({ name: 'someone-else' }) } },
    { qmp: { qmp_capabilities: () => ({}), 'query-name': () => null } },
    { alive: () => false },
  ];
  for (const opts of cases) {
    const { sys, driver } = make(t, { agent: pingOnly, ...opts });
    mkdirSync(sys.vmDir, { recursive: true });
    writeFileSync(driver.paths.pid, '777\n');
    assert.equal(await driver.isRunning(CONFIG), false);
    assert.equal(await driver.stop(CONFIG), false);
    assert.deepEqual(sys.vm.killed, [], '확인하지 못한 pid 에는 신호를 보내지 않는다');
    assert.equal(existsSync(driver.paths.pid), false, '지난 실행의 pid 파일은 치운다');
  }
  assert.equal(await make(t, { platform: 'freebsd' }).driver.isRunning(CONFIG), false);
  assert.deepEqual(await make(t, { arch: 'riscv64' }).driver.status(CONFIG), { running: false });
});

test('start: QEMU 가 바로 죽으면 로그 위치를, 게스트가 끝내 답하지 않으면 콘솔 로그 위치를 알려 준다', async (t) => {
  const died = make(t, { alive: () => false });
  await assert.rejects(died.driver.start(CONFIG), isCli(/QEMU 가 바로 끝났습니다.*qemu\.log/));
  const silent = make(t, { agent: null });
  await assert.rejects(silent.driver.start(CONFIG), isCli(/게스트가 응답하지 않았습니다.*console\.log/));
  assert.equal(silent.sys.vm.sleeps.length, 120);
  await assert.rejects(make(t, { platform: 'freebsd' }).driver.start(CONFIG), isCli(/지원하지 않습니다/));
});

test('start: Windows 는 127.0.0.1 TCP 포트로 붙는다 (기본값과 설정값)', async (t) => {
  const { sys, driver } = make(t, { platform: 'win32', agent: pingOnly });
  await driver.start({ ...CONFIG, ...WIN });
  assert.deepEqual(sys.calls.find((c) => c.kind === 'connect').target, { host: '127.0.0.1', port: 47611 });
  assert.equal(sys.calls.find((c) => c.kind === 'spawn').cmd, 'qemu-system-x86_64.exe');

  const custom = make(t, { platform: 'win32', agent: pingOnly });
  await custom.driver.start({ ...CONFIG, ...WIN, IRIS_BOX_VM_QMP_PORT: '5000', IRIS_BOX_VM_AGENT_PORT: '5001' });
  assert.deepEqual(custom.sys.calls.find((c) => c.kind === 'connect').target, { host: '127.0.0.1', port: 5001 });
  assert.ok(custom.sys.calls.find((c) => c.kind === 'spawn').args.includes('socket,id=qmp0,host=127.0.0.1,port=5000,server=on,wait=off'));

  for (const value of ['abc', '0', '70000', '80.5']) {
    await assert.rejects(make(t, { platform: 'win32' }).driver.start({ ...CONFIG, ...WIN, IRIS_BOX_VM_AGENT_PORT: value }), isCli(/IRIS_BOX_VM_AGENT_PORT 은\(는\) 1~65535/));
  }
  await assert.rejects(make(t, { platform: 'win32' }).driver.start({ ...CONFIG, ...WIN, IRIS_BOX_VM_QMP_PORT: '-1' }), isCli(/IRIS_BOX_VM_QMP_PORT/));
});

function running(t, opts) {
  const made = make(t, opts);
  mkdirSync(made.sys.vmDir, { recursive: true });
  writeFileSync(made.driver.paths.pid, '4242\n');
  return made;
}

test('stop: 꺼져 있으면 false (pid 파일 없음 · 죽은 pid · 엉뚱한 내용)', async (t) => {
  assert.equal(await make(t).driver.stop(CONFIG), false);
  assert.equal(await running(t, { alive: () => false }).driver.stop(CONFIG), false);
  const garbage = running(t);
  writeFileSync(garbage.driver.paths.pid, 'not-a-pid');
  assert.equal(await garbage.driver.stop(CONFIG), false);
});

test('stop: 게스트에 종료를 요청하고 QEMU 가 끝날 때까지 기다린다', async (t) => {
  const { sys, driver } = running(t, { agent: pingOnly, alive: (pid, n) => n < 4 });
  assert.equal(await driver.stop(CONFIG), true);
  const agent = sys.vm.sockets.find((s) => s.name === 'agent').socket;
  assert.deepEqual(agent.sent.map((m) => m.execute), ['guest-ping', 'guest-shutdown', 'guest-ping']);
  assert.equal(existsSync(driver.paths.pid), false);
  assert.deepEqual(sys.vm.killed, []);
  assert.deepEqual(sys.vm.sockets.filter((s) => s.name === 'qmp').map((s) => s.socket.sent.at(-1).execute), ['query-name'], 'QMP 로는 우리 VM 인지만 확인했다');
});

test('stop: 종료 요청 뒤 ping 에 답이 없어도 괜찮다 (게스트가 이미 내려가는 중)', async (t) => {
  let pings = 0;
  const agent = { 'guest-ping': () => { if (++pings > 1) throw new Error('going down'); return {}; } };
  const { driver } = running(t, { agent, alive: (pid, n) => n < 2 });
  assert.equal(await driver.stop(CONFIG), true);
});

test('stop: 게스트가 답하지 않으면 기다리다가 QMP 로 끝낸다', async (t) => {
  let quit = false;
  const { sys, driver } = running(t, { agent: null, qmp: ourQmp({ quit: () => { quit = true; return {}; } }), alive: () => !quit });
  assert.equal(await driver.stop(CONFIG), true);
  assert.equal(sys.vm.sleeps.length, 120);
  assert.deepEqual(sys.vm.sockets.at(-1).socket.sent.map((m) => m.execute), ['qmp_capabilities', 'quit']);
  assert.equal(sys.vm.sockets.at(-1).socket.destroyed, true);
  assert.deepEqual(sys.vm.killed, []);
});

test('stop: 우리 VM 임을 확인한 뒤 QMP 도 답하지 않게 되면 강제로 끝낸다', async (t) => {
  let connects = 0;
  const { sys, driver } = running(t, { agent: null, qmp: () => (++connects === 1 ? ourQmp() : {}) });
  assert.equal(await driver.stop(CONFIG), true);
  assert.deepEqual(sys.vm.killed, [4242]);
  assert.equal(sys.vm.sleeps.length, 130);
  assert.equal(existsSync(driver.paths.pid), false);
});

test('status: 꺼짐 · 게스트가 적은 상태 · 아직 답이 없으면 booting', async (t) => {
  assert.deepEqual(await make(t).driver.status(CONFIG), { running: false });
  const up = running(t, { agent: execAgent((path, args) => ({ out: 'pulling redroid/redroid:14.0.0-latest\n' })) });
  assert.deepEqual(await up.driver.status(CONFIG), { running: true, state: 'pulling redroid/redroid:14.0.0-latest' });
  assert.deepEqual(up.sys.vm.sockets.find((x) => x.name === 'agent').socket.sent[1].arguments, { path: '/bin/cat', arg: ['/run/iris-box/state'], 'capture-output': true });
  const early = running(t, { agent: execAgent(() => ({ code: 1, err: 'No such file' })) });
  assert.deepEqual(await early.driver.status(CONFIG), { running: true, state: 'booting' });
  assert.deepEqual(await running(t, { agent: null }).driver.status(CONFIG), { running: true, state: 'booting' });
  assert.deepEqual(await running(t, { agent: {} }).driver.status(CONFIG), { running: true, state: 'booting' });
});

test('exec: 게스트의 iris-android 명령으로 안드로이드에서 실행한다 (인자 배열, 입력 전달)', async (t) => {
  const seen = [];
  const { sys, driver } = running(t, { agent: execAgent((path, args, input) => { seen.push({ path, args, input }); return { out: 'SM-T970\n' }; }) });
  assert.deepEqual(await driver.exec(CONFIG, ['getprop', 'ro.product.model']), { ok: true, code: 0, out: 'SM-T970', err: '' });
  await driver.exec(CONFIG, ['sh', '-c', 'cat > /data/x'], { input: 'hello' });
  assert.deepEqual(seen, [
    { path: '/usr/local/bin/iris-android', args: ['getprop', 'ro.product.model'], input: undefined },
    { path: '/usr/local/bin/iris-android', args: ['sh', '-c', 'cat > /data/x'], input: 'hello' },
  ]);
  assert.ok(sys.vm.sockets.every((s) => s.socket.destroyed));
});

test('기본 ping 제한 시간으로도 만들어진다', (t) => {
  const sys = vmSys(t);
  assert.equal(createVmDriver(sys, sys.home, { irisRelease: RELEASE, endpoint }).name, 'vm');
});

test('exec: VM 에 붙지 못하거나 게스트가 답하지 않으면 스택 대신 한 줄 오류(CliError)', async (t) => {
  await assert.rejects(running(t, { agent: null }).driver.exec(CONFIG, ['true']), isCli(/VM 에 붙지 못했습니다/));
  await assert.rejects(running(t, { agent: {} }).driver.exec(CONFIG, ['true']), isCli(/VM 안의 작업이 실패했습니다: VM 이 응답하지 않습니다 \(guest-ping\)/));
  const broken = execAgent(() => ({}), { 'guest-exec': () => { throw new Error('guest-exec is disabled'); } });
  await assert.rejects(running(t, { agent: broken }).driver.exec(CONFIG, ['true']), isCli(/VM 안의 작업이 실패했습니다: guest-exec is disabled/));
});

test('guestExec·upload·forward', async (t) => {
  const seen = [];
  const writes = [];
  const agent = execAgent((path, args) => void seen.push([path, ...args]), {
    'guest-file-open': (a) => { writes.push(a.path); return 9; },
    'guest-file-write': (a) => { const b = Buffer.from(a['buf-b64'], 'base64'); writes.push(b.toString()); return { count: b.length }; },
    'guest-file-close': () => ({}),
  });
  const { sys, driver } = running(t, { agent });
  assert.equal((await driver.guestExec(CONFIG, '/bin/mkdir', ['-p', '/x'])).ok, true);
  assert.equal((await driver.guestExec(CONFIG, '/bin/true', [], { timeoutMs: 5 })).code, 0);
  assert.deepEqual(seen, [['/bin/mkdir', '-p', '/x'], ['/bin/true']]);
  const file = join(sys.base, 'k.apk');
  writeFileSync(file, 'KAKAO');
  await driver.upload(CONFIG, file, '/var/lib/iris-box/tmp/kakao-0.apk');
  assert.deepEqual(writes, ['/var/lib/iris-box/tmp/kakao-0.apk', 'KAKAO']);
  assert.deepEqual(driver.forward({ IRIS_BOX_PORT: '3100' }), { host: '127.0.0.1', port: '3100' });
});
