// vm 드라이버를 골랐을 때의 명령. 가짜 드라이버로 "무엇을 부르고 무엇을 보여 주는가"를 확인하고,
// 끝에서 main() 을 거쳐 실제 드라이버(가짜 sys)까지 한 번 이어 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../lib/cli.mjs';
import { CliError } from '../lib/errors.mjs';
import { describeState, vmCommands } from '../lib/vm/commands.mjs';
import { fakeSys, writeConfig } from './helpers.mjs';
import { execAgent, missing, vmSys } from './vm-helpers.mjs';

const ENV = { IRIS_TOKEN: 'secret-token', IRIS_BOX_PORT: '3100' };
const isCli = (re) => (e) => e instanceof CliError && re.test(e.message);
const okChecks = [{ level: 'ok', title: 'QEMU', detail: 'v' }];

/** 부른 순서를 적는 가짜 드라이버 */
function fakeDriver(over = {}) {
  const log = [];
  const driver = {
    log,
    paths: { apk: '/nowhere/Iris-EX.apk' },
    detect: () => okChecks,
    async isRunning() { return false; },
    async prepare() { log.push('prepare'); },
    async start() { log.push('start'); return true; },
    async stop() { log.push('stop'); return true; },
    async status() { return { running: true, state: 'running' }; },
    async exec(env, argv, opts) {
      log.push(['exec', argv, opts]);
      // install-kakao 가 설치 뒤 확인하는 목록. 나머지 명령에는 빈 출력.
      return { ok: true, code: 0, out: argv.at(-1) === 'pm list packages com.kakao.talk' ? 'package:com.kakao.talk' : '', err: '' };
    },
    async guestExec(env, path, args, opts) { log.push(['guest', path, args, opts]); return { ok: true, code: 0, out: '', err: '' }; },
    async upload(env, file, to) { log.push(['upload', file, to]); },
    ...over,
  };
  return driver;
}

function ctx(t, driverOver, sysOver) {
  const sys = fakeSys(t, sysOver);
  const driver = fakeDriver(driverOver);
  return { sys, driver, home: sys.home, loadEnv: () => ENV, endpoint: (env) => ({ host: '127.0.0.1', port: env.IRIS_BOX_PORT }) };
}

test('describeState: 게스트가 적은 상태를 사람이 읽을 글로', () => {
  assert.match(describeState('pulling redroid/redroid:14.0.0-latest'), /이미지를 받는 중 \(redroid\/redroid:14\.0\.0-latest\)/);
  assert.equal(describeState('error: could not pull x'), '오류 — could not pull x');
  assert.equal(describeState('starting'), '안드로이드 부팅 중');
  assert.equal(describeState('something-new'), 'something-new');
  assert.equal(describeState(''), '알 수 없음');
  assert.equal(describeState(), '알 수 없음');
});

test('up: 점검 → 준비 → 켜기', async (t) => {
  const c = ctx(t);
  assert.equal(await vmCommands.up(c), 0);
  assert.deepEqual(c.driver.log, ['prepare', 'start']);
  assert.match(c.sys.lines.out[0], /VM 을 켰습니다/);

  // 켜져 있으면 쓰고 있는 디스크를 건드리지 않도록 준비(prepare)도 하지 않는다.
  const again = ctx(t, { async isRunning() { return true; } });
  assert.equal(await vmCommands.up(again), 0);
  assert.equal(again.sys.lines.out[0], '이미 켜져 있습니다.');
  assert.deepEqual(again.driver.log, []);
});

test('up: 점검에서 불가가 나오면 준비하지 않고 이유를 보여 준다', async (t) => {
  const c = ctx(t, { detect: () => [{ level: 'fail', title: 'QEMU', detail: '없음' }] });
  await assert.rejects(vmCommands.up(c), isCli(/vm 드라이버로 실행할 수 없습니다/));
  assert.match(c.sys.lines.out[0], /\[불가\] QEMU: 없음/);
  assert.deepEqual(c.driver.log, []);
});

test('down, restart', async (t) => {
  const c = ctx(t);
  assert.equal(await vmCommands.down(c), 0);
  assert.equal(c.sys.lines.out[0], 'VM 을 껐습니다.');
  const off = ctx(t, { async stop() { return false; } });
  await vmCommands.down(off);
  assert.equal(off.sys.lines.out[0], '이미 꺼져 있습니다.');

  const r = ctx(t);
  assert.equal(await vmCommands.restart(r), 0);
  assert.deepEqual(r.driver.log, ['stop', 'prepare', 'start']);
});

test('status: 꺼져 있을 때, 아직 안드로이드가 뜨기 전', async (t) => {
  const off = ctx(t, { async status() { return { running: false }; } });
  assert.equal(await vmCommands.status(off), 0);
  assert.deepEqual(off.sys.lines.out, ['VM: 꺼짐']);

  const pulling = ctx(t, { async status() { return { running: true, state: 'pulling redroid/redroid:14.0.0-latest' }; } });
  assert.equal(await vmCommands.status(pulling), 0);
  assert.equal(pulling.sys.lines.out[0], 'VM: 켜짐');
  assert.match(pulling.sys.lines.out[1], /상태: 안드로이드 이미지를 받는 중/);
  assert.equal(pulling.sys.lines.out.length, 2);
  assert.deepEqual(pulling.driver.log, []);
});

test('status: 안드로이드가 떠 있으면 부팅·카카오톡·Iris-EX 를 보여 준다', async (t) => {
  const answers = { 'getprop sys.boot_completed': '1', 'dumpsys package com.kakao.talk | grep -m1 versionName': '    versionName=26.10.0', 'ls /data/data/com.kakao.talk/databases 2>/dev/null | grep -c KakaoTalk.db': '2' };
  const exec = async (env, argv) => ({ ok: true, code: 0, out: answers[argv[2]], err: '' });
  const fetch = async () => ({ ok: true, json: async () => ({ name: 'Iris-EX', version: '0.1.0', realtime: { mode: 'inotify' } }) });
  const c = ctx(t, { exec }, { fetch });
  assert.equal(await vmCommands.status(c), 0);
  assert.deepEqual(c.sys.lines.out, [
    'VM: 켜짐',
    '상태: 안드로이드 실행 중',
    '안드로이드 부팅: 완료',
    '카카오톡: 설치됨 (26.10.0)',
    '카카오톡 DB: 있음',
    'Iris-EX: Iris-EX 0.1.0 · 감지 방식 inotify',
  ]);
  const call = c.sys.calls.find((k) => k.kind === 'fetch');
  assert.equal(call.url, 'http://127.0.0.1:3100/ex/info');
  assert.equal(call.init.headers.Authorization, 'Bearer secret-token');
});

test('status: 부팅 중 · 카카오톡 없음 · Iris-EX 응답 없음 / HTTP 오류 / realtime 없는 응답', async (t) => {
  const exec = async () => ({ ok: true, code: 0, out: '', err: '' });
  const quiet = ctx(t, { exec });
  await vmCommands.status(quiet);
  assert.deepEqual(quiet.sys.lines.out.slice(2), ['안드로이드 부팅: 진행 중', '카카오톡: 설치 안 됨 — iris-box install-kakao <apk>', '카카오톡 DB: 없음 (로그인 전)', 'Iris-EX: 응답 없음']);

  const denied = ctx(t, { exec }, { fetch: async () => ({ ok: false, status: 401 }) });
  await vmCommands.status(denied);
  assert.equal(denied.sys.lines.out.at(-1), 'Iris-EX: HTTP 401');

  const old = ctx(t, { exec }, { fetch: async () => ({ ok: true, json: async () => ({ name: 'Iris', version: '1' }) }) });
  await vmCommands.status(old);
  assert.equal(old.sys.lines.out.at(-1), 'Iris-EX: Iris 1 · 감지 방식 undefined');
});

test('logs: Iris-EX 로그 또는 logcat 을 보여 주고 종료 코드를 그대로 돌려준다', async (t) => {
  const c = ctx(t, { async exec(env, argv) { this.log.push(argv[2]); return { ok: true, code: 0, out: 'line 1\nline 2', err: '' }; } });
  assert.equal(await vmCommands.logs(c), 0);
  assert.equal(await vmCommands.logs(c, '--android'), 0);
  assert.deepEqual(c.driver.log, ['tail -n 200 /data/iris-ex/iris.log', 'logcat -d -t 300']);
  assert.deepEqual(c.sys.lines.out, ['line 1\nline 2', 'line 1\nline 2']);

  const failing = ctx(t, { async exec() { return { ok: false, code: 1, out: '', err: 'No such file' }; } });
  assert.equal(await vmCommands.logs(failing), 1);
  assert.deepEqual(failing.sys.lines, { out: [], err: ['No such file'] });
});

test('iris-restart', async (t) => {
  const c = ctx(t);
  assert.equal(await vmCommands['iris-restart'](c), 0);
  assert.deepEqual(c.driver.log[0][1], ['/system/bin/sh', '-c', 'setprop ctl.restart iris-ex']);
  await assert.rejects(vmCommands['iris-restart'](ctx(t, { async exec() { return { ok: false, code: 1, out: '', err: 'denied' }; } })), isCli(/denied/));
  await assert.rejects(vmCommands['iris-restart'](ctx(t, { async exec() { return { ok: false, code: 1, out: '', err: '' }; } })), isCli(/다시 시작하지 못했습니다/));
});

test('install-kakao: 인자 검사', async (t) => {
  const c = ctx(t);
  await assert.rejects(vmCommands['install-kakao'](c), isCli(/APK 파일을 지정하세요/));
  await assert.rejects(vmCommands['install-kakao'](c, join(c.sys.base, 'nope.apk')), isCli(/파일이 없습니다/));
  assert.deepEqual(c.driver.log, []);
});

test('install-kakao: APK 하나 — 게스트로 올린 뒤 크기를 알려 주고 pm 에 흘려 넣는다', async (t) => {
  const c = ctx(t);
  const apk = join(c.sys.base, "Kakao Talk'; rm -rf $HOME.apk");
  writeFileSync(apk, 'x'.repeat(1234));
  assert.equal(await vmCommands['install-kakao'](c, apk), 0);
  assert.deepEqual(c.driver.log[0], ['guest', '/bin/mkdir', ['-p', '/var/lib/iris-box/tmp'], undefined]);
  assert.deepEqual(c.driver.log[1], ['upload', apk, '/var/lib/iris-box/tmp/kakao-0.apk']);
  const [, path, args, opts] = c.driver.log[2];
  assert.deepEqual(c.driver.log[3][1], ['/system/bin/sh', '-c', 'pm list packages com.kakao.talk']);
  assert.equal(path, '/bin/sh');
  assert.equal(args[1], "/usr/local/bin/iris-android /system/bin/sh -c 'pm install -r -S 1234' < /var/lib/iris-box/tmp/kakao-0.apk; rc=$?; rm -f /var/lib/iris-box/tmp/kakao-*.apk; exit $rc");
  assert.ok(!args[1].includes('Kakao Talk'), '사용자가 준 파일 이름은 셸 문자열에 들어가지 않는다');
  assert.equal(opts.timeoutMs, 600_000);
  assert.match(c.sys.lines.out.at(-2), /서브로 사용하기/);
});

test('install-kakao: 여러 파일은 분할 APK 세션으로 설치한다', async (t) => {
  const c = ctx(t);
  const files = ['base.apk', 'split_config.arm64_v8a.apk'].map((n, i) => {
    const f = join(c.sys.base, n);
    writeFileSync(f, 'y'.repeat(100 * (i + 1)));
    return f;
  });
  assert.equal(await vmCommands['install-kakao'](c, ...files), 0);
  assert.deepEqual(c.driver.log.filter((l) => l[0] === 'upload').map((l) => l[2]), ['/var/lib/iris-box/tmp/kakao-0.apk', '/var/lib/iris-box/tmp/kakao-1.apk']);
  const script = c.driver.log.findLast((l) => l[0] === 'guest')[2][1];
  assert.match(script, /^session=\$\(\/usr\/local\/bin\/iris-android \/system\/bin\/sh -c 'pm install-create -r -S 300' \| sed -n /);
  assert.match(script, /&& \[ -n "\$session" \] &&/);
  assert.ok(script.includes(`pm install-write -S 100 '"$session"' part0.apk -' < /var/lib/iris-box/tmp/kakao-0.apk`));
  assert.ok(script.includes(`pm install-write -S 200 '"$session"' part1.apk -' < /var/lib/iris-box/tmp/kakao-1.apk`));
  assert.ok(script.includes(`pm install-commit '"$session"''; rc=$?`));
});

test('install-kakao: 설치가 실패하면 pm 의 출력을 보여 준다', async (t) => {
  const apk = (c) => { const f = join(c.sys.base, 'k.apk'); writeFileSync(f, 'k'); return f; };
  const failing = (r) => ({ async guestExec(env, path) { return path === '/bin/sh' ? r : { ok: true, code: 0, out: '', err: '' }; } });
  const a = ctx(t, failing({ ok: false, code: 1, out: 'Failure [INSTALL_FAILED_INVALID_APK]', err: '' }));
  await assert.rejects(vmCommands['install-kakao'](a, apk(a)), isCli(/설치에 실패했습니다: Failure \[INSTALL_FAILED_INVALID_APK\]/));
  const b = ctx(t, failing({ ok: false, code: 1, out: '', err: 'no container' }));
  await assert.rejects(vmCommands['install-kakao'](b, apk(b)), isCli(/no container/));
});

test('install-kakao: 카카오톡이 아닌 APK 면 설치됐어도 "설치했습니다"라고 하지 않는다', async (t) => {
  const c = ctx(t, { async exec() { return { ok: true, code: 0, out: '', err: '' }; } });
  const f = join(c.sys.base, 'other.apk');
  writeFileSync(f, 'o');
  await assert.rejects(vmCommands['install-kakao'](c, f), isCli(/카카오톡\(com\.kakao\.talk\)이 아닙니다/));
  assert.ok(!c.sys.lines.out.some((l) => l.includes('설치했습니다')));
});

test('build: 얹을 Iris-EX APK 를 바꾸거나, 받아 둔 것을 지운다', async (t) => {
  const c = ctx(t);
  c.driver.paths.apk = join(c.sys.home, 'Iris-EX.apk');
  const mine = join(c.sys.base, 'mine.apk');
  writeFileSync(mine, 'MINE');
  assert.equal(await vmCommands.build(c, mine), 0);
  assert.equal(readFileSync(c.driver.paths.apk, 'utf8'), 'MINE');
  assert.match(c.sys.lines.out[0], /APK 를 바꿨습니다/);
  assert.equal(await vmCommands.build(c), 0);
  assert.equal(existsSync(c.driver.paths.apk), false);
  await assert.rejects(vmCommands.build(c, join(c.sys.base, 'nope.apk')), isCli(/파일이 없습니다/));
});

test('shell: 터미널이면 아직 없다고, 파이프면 표준 입력을 안드로이드 셸로 실행한다', async (t) => {
  const tty = ctx(t);
  await assert.rejects(vmCommands.shell(tty), isCli(/아직 대화형 셸이 없습니다.*echo "getprop ro.product.model" \| iris-box shell/));
  assert.deepEqual(tty.driver.log, []);

  const piped = ctx(t, { async exec(env, argv, opts) { piped.driver.log.push([argv, opts.input.toString()]); return { ok: false, code: 3, out: 'SM-T970', err: 'warn' }; } });
  piped.sys.isTTY = false;
  piped.sys.stdin = [Buffer.from('getprop ro.product.model\n'), 'exit 3\n'];
  assert.equal(await vmCommands.shell(piped), 3);
  assert.deepEqual(piped.driver.log, [[['/system/bin/sh'], 'getprop ro.product.model\nexit 3\n']]);
  assert.deepEqual([piped.sys.lines.out, piped.sys.lines.err], [['SM-T970'], ['warn']]);

  const quiet = ctx(t);
  quiet.sys.isTTY = false;
  quiet.sys.stdin = [];
  assert.equal(await vmCommands.shell(quiet), 0);
  assert.deepEqual([quiet.sys.lines.out, quiet.sys.lines.err], [[], []]);
});

test('아직 없는 명령은 대신 할 수 있는 일을 알려 준다', () => {
  assert.throws(() => vmCommands.backup(), isCli(/data\.qcow2/));
  assert.throws(() => vmCommands.restore(), isCli(/data\.qcow2/));
});

// ── main() 을 거쳐: 드라이버 고르기 ─────────────────────────────────────────────

test('main: 모르는 드라이버 이름은 오류 (명령줄 · 환경변수)', async (t) => {
  const sys = vmSys(t);
  assert.equal(await main(['up', '--driver', 'docker'], sys), 1);
  assert.match(sys.lines.err[0], /오류: 모르는 드라이버입니다: docker/);
  writeConfig(sys);
  sys.env.IRIS_BOX_DRIVER = 'nope';
  assert.equal(await main(['status'], sys), 1);
  assert.match(sys.lines.err[1], /모르는 드라이버입니다: nope/);
});

test('main: mcp 의 인자는 건드리지 않는다 (--driver 를 떼어 내지 않는다)', async (t) => {
  const sys = vmSys(t);
  writeConfig(sys);
  const code = await main(['mcp', '--driver', 'docker'], sys);
  assert.equal(code, 1);
  assert.ok(!sys.lines.err.join('\n').includes('모르는 드라이버'), 'mcp 가 자기 옵션으로 읽고 스스로 판단한다');
});

test('main: init --driver vm 은 설정에 남기고, 그 뒤로는 옵션 없이도 vm 드라이버를 쓴다', async (t) => {
  const sys = vmSys(t, { agent: execAgent(() => ({ out: 'starting' })) });
  assert.equal(await main(['init', '--driver', 'vm'], sys), 0);
  assert.match(readFileSync(join(sys.home, '.env'), 'utf8'), /^IRIS_BOX_DRIVER=vm$/m);

  assert.equal(await main(['up'], sys), 0);
  const spawn = sys.calls.find((c) => c.kind === 'spawn');
  assert.equal(spawn.cmd, 'qemu-system-x86_64');
  assert.ok(!sys.calls.some((c) => c.cmd === 'docker' && c.args[0] === 'compose' && c.args.includes('up')), 'docker compose 로 띄우지 않는다');
  assert.ok(readFileSync(join(sys.vmDir, 'payload.tar'), 'latin1').includes('IRIS_TOKEN='));
  assert.ok(!sys.lines.out.join('\n').includes(readFileSync(join(sys.home, '.env'), 'utf8').match(/IRIS_TOKEN=(\w+)/)[1]), '토큰을 화면에 찍지 않는다');

  assert.equal(await main(['status'], sys), 0);
  assert.deepEqual(sys.lines.out.slice(-2), ['VM: 켜짐', '상태: 안드로이드 부팅 중']);

  // 공통 명령(token)은 그대로 동작하고, --driver direct 로 그때만 바꿀 수 있다.
  assert.equal(await main(['token'], sys), 0);
  assert.equal(await main(['status', '--driver=direct'], sys), 0);
  assert.match(sys.lines.out.at(-1), /^Iris-EX: /);
});

test('main: --driver vm 과 환경변수로도 고를 수 있다', async (t) => {
  const sys = vmSys(t);
  writeConfig(sys);
  assert.equal(await main(['status', '--driver', 'vm'], sys), 0);
  assert.equal(sys.lines.out.at(-1), 'VM: 꺼짐');
  sys.env.IRIS_BOX_DRIVER = 'vm';
  assert.equal(await main(['down'], sys), 0);
  assert.equal(sys.lines.out.at(-1), '이미 꺼져 있습니다.');
  assert.equal(await main(['shell'], sys), 1);
  assert.match(sys.lines.err.at(-1), /오류: vm 드라이버 시제품에는 아직 대화형 셸이 없습니다/);
});

test('doctor: binder 가 없고 VM 을 띄울 수 있으면 vm 을 권하고 고르는 방법을 알려 준다', async (t) => {
  const sys = vmSys(t);
  sys.fs.readFileSync = () => { throw new Error('ENOENT'); }; // /proc/filesystems 에 binder 없음
  sys.fs.existsSync = (p) => p === '/dev/kvm';
  assert.equal(await main(['doctor'], sys), 0);
  assert.match(sys.lines.out[1], /\[불가\] binder/);
  assert.match(sys.lines.out[3], /\[확인\] 가상화 가속: KVM/);
  assert.match(sys.lines.out[4], /권장: vm —/);
  assert.match(sys.lines.out[5], /iris-box init --driver vm/);
});

test('doctor: 설정에 적어 둔 게스트 이미지 위치를 따른다', async (t) => {
  const sys = vmSys(t, { guest: false, capture: (cmd) => (cmd.startsWith('qemu') ? missing() : null) });
  writeConfig(sys, `IRIS_BOX_VM_GUEST=${join(sys.base, 'elsewhere')}\nIRIS_TOKEN=x\n`);
  assert.equal(await main(['doctor'], sys), 0);
  assert.match(sys.lines.out[3], /elsewhere 에 vmlinuz, initramfs, rootfs\.qcow2 이\(가\) 없습니다/);
  assert.match(sys.lines.out[4], /권장: direct/);
});
