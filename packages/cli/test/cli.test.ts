import { describe, it, vi } from 'vitest';
// test/cli.test.mjs 를 옮겼다 (단언 그대로).
// lib/cli.mjs: 모든 명령을 가짜 sys 로 실행한다 (docker·네트워크·진짜 홈 폴더 없음).
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { ArtifactSpec } from '@iris-box/core';
import { HELPER_IMAGE, irisLogTail, tarEntry } from '@iris-box/core/driver';
import {
  irisEndpoint as endpoint,
  npmCacheDir,
  resolveHome,
  withAppNpm,
} from '@iris-box/core/host';
import { HELP } from '../src/main.ts';
import { main } from './helpers.ts';
import {
  printFollow,
  processInterrupts,
  type CommandDeps,
} from '../src/commands.ts';
import type { CaptureResult, RuntimeDriver } from '@iris-box/core';
import {
  fakeApk,
  fakeKakaoApk,
  type FakeSystem,
  type FakeSystemOptions,
} from '@iris-box/testkit';
import { bad, dockerArgs, fakeSys, ok, writeConfig } from './helpers.ts';

const IRIS_EX_RELEASE = 'https://example.invalid/Iris-EX.apk';
/** 고정 값이 정해진 Iris-EX APK 항목 (테스트용 — 가짜 주소·해시) */
const SPEC: ArtifactSpec = {
  id: 'iris-ex-apk',
  version: 'v0.36',
  platform: 'any',
  arch: 'any',
  url: IRIS_EX_RELEASE,
  sha256: createHash('sha256').update('DOWNLOADED').digest('hex'),
  bytes: 10,
  license: 'MIT',
  sourceUrl: 'https://example.invalid/src',
  notice: '시험용 고지',
};

type Cap = (cmd: string, args: readonly string[]) => CaptureResult | null;
const lastErr = (sys: FakeSystem) => sys.lines.err.at(-1) as string;
/** 메타데이터가 없는 옛 형식의 백업 (볼륨 내용만 든 tar) */
const LEGACY_TAR = Buffer.concat([...tarEntry('./', 0), Buffer.alloc(1024)]);
const shellOf = (args: readonly string[]) => args.at(-1) as string;
/** 컨테이너가 꺼진 것처럼 답하는 capture */
const stopped: Cap = (_cmd, args) =>
  args[0] === 'inspect' ? ok('false') : null;

/** 켜져 있다가 compose stop 을 받으면 꺼지고 start 를 받으면 다시 켜지는 컨테이너 (backup 은 끈 뒤 꺼졌는지 확인한다) */
function stoppableSys(
  run: (cmd: string, args: readonly string[]) => number = () => 0
) {
  let running = true;
  return fakeSys({
    capture: (cmd, args) =>
      args[0] === 'inspect' ? ok(String(running)) : null,
    run(cmd, args) {
      if (args.includes('stop')) running = false;
      if (args.at(-1) === 'start') running = true;
      return run(cmd, args);
    },
  });
}

it('help와 알 수 없는 명령', async () => {
  for (const argv of [[], ['help'], ['--help'], ['-h'], ['--yes']]) {
    const sys = fakeSys();
    assert.equal(await main(argv, sys), 0);
    assert.deepEqual(sys.lines, { out: [HELP], err: [] });
  }
  const sys = fakeSys();
  assert.equal(await main(['nope'], sys), 1);
  assert.deepEqual(sys.lines, {
    out: [HELP],
    err: ['알 수 없는 명령입니다: nope\n'],
  });
  // 객체에 원래 있는 이름(constructor 등)을 명령으로 착각하지 않는다
  assert.equal(await main(['constructor'], fakeSys()), 1);
  assert.equal(sys.calls.length, 0);
});

it('resolveHome: IRIS_BOX_HOME → HOME → USERPROFILE → 현재 폴더', () => {
  assert.equal(resolveHome({ IRIS_BOX_HOME: '/x', HOME: '/h' }), '/x');
  assert.equal(
    resolveHome({ HOME: '/h', USERPROFILE: '/u' }),
    join('/h', '.iris-box')
  );
  assert.equal(resolveHome({ USERPROFILE: '/u' }), join('/u', '.iris-box'));
  assert.equal(resolveHome({}), join('.', '.iris-box'));
});

it('endpoint: 기본값과 0.0.0.0 처리', () => {
  assert.deepEqual(endpoint({}), { host: '127.0.0.1', port: '3000' });
  assert.deepEqual(
    endpoint({ IRIS_BOX_BIND: '0.0.0.0', IRIS_BOX_PORT: '3100' }),
    { host: '127.0.0.1', port: '3100' }
  );
  assert.deepEqual(endpoint({ IRIS_BOX_BIND: '192.0.2.7' }), {
    host: '192.0.2.7',
    port: '3000',
  });
});

it('설정이 없으면 init을 안내하고 아무것도 실행하지 않는다', async () => {
  for (const name of [
    'build',
    'up',
    'down',
    'restart',
    'status',
    'install-kakao',
    'open',
    'token',
    'logs',
    'shell',
    'iris-restart',
    'backup',
    'restore',
    'bot',
  ]) {
    const sys = fakeSys();
    assert.equal(await main([name], sys), 1, name);
    assert.match(lastErr(sys), /^오류: 설정이 없습니다/);
    assert.equal(sys.calls.length, 0);
  }
});

it('init: 설정을 만들고, 다시 실행하면 토큰과 바꾼 값을 유지한다', async () => {
  const sys = fakeSys();
  assert.equal(await main(['init'], sys), 0);
  const file = join(sys.home, '.env');
  const first = readFileSync(file, 'utf8');
  assert.match(
    first,
    /^IRIS_BOX_IMAGE=iris-box:local\nIRIS_BOX_NAME=iris-box\nIRIS_BOX_BIND=127\.0\.0\.1\nIRIS_BOX_MEMORY=4g\nIRIS_TOKEN=[0-9a-f]{64}\n$/
  );
  assert.match(sys.lines.out[1]!, /새로 만들었습니다/);
  // Iris-EX 포트는 적지 않는다 — 처음 켤 때 빈 포트를 고른다
  assert.equal(
    sys.lines.out[2],
    'Iris-EX 주소: 아직 없음 (처음 시작할 때 빈 포트를 선택해 설정에 저장합니다)'
  );

  writeFileSync(file, `${first}IRIS_BOX_PORT=3999\n`);
  assert.equal(await main(['init'], sys), 0);
  assert.equal(readFileSync(file, 'utf8'), `${first}IRIS_BOX_PORT=3999\n`);
  assert.match(sys.lines.out.at(-3)!, /기존 접속 토큰을 유지/);
  assert.equal(sys.lines.out.at(-2), 'Iris-EX 주소: http://127.0.0.1:3999');
  assert.equal(sys.calls.length, 0);
});

it('doctor: direct를 쓸 수 있으면 0이고 direct를 권한다', async () => {
  const good = fakeSys();
  assert.equal(await main(['doctor'], good), 0);
  assert.match(good.lines.out[0]!, /direct 방식/);
  assert.match(
    good.lines.out[1]!,
    /\[정상\] binder: binderfs 사용 가능[\s\S]*실행할 수 있습니다\.$/
  );
  assert.match(good.lines.out[2]!, /vm 방식 \(시제품\)/);
  assert.match(
    good.lines.out[3]!,
    /\[실패\] 가상화 가속: \/dev\/kvm이 없습니다/
  );
  assert.equal(
    good.lines.out[4],
    '\nIris-EX 주소: 아직 없음 (처음 시작할 때 빈 포트를 선택해 설정에 저장합니다)'
  );
  assert.match(good.lines.out[5]!, /권장: direct —/);
  assert.equal(good.lines.out.length, 6);
});

it('doctor: 둘 다 안 되면 1', async () => {
  const noDocker = fakeSys({
    capture: (cmd) => (cmd === 'docker' ? { ...bad(), missing: true } : null),
  });
  assert.equal(await main(['doctor'], noDocker), 1);
  assert.match(
    noDocker.lines.out[1]!,
    /\[실패\] Docker: docker 명령이 없습니다/
  );
  assert.match(noDocker.lines.out[5]!, /권장: 없음 —/);
});

it('token, open', async () => {
  const sys = fakeSys();
  writeConfig(
    sys,
    'IRIS_BOX_BIND=0.0.0.0\nIRIS_BOX_PORT=3100\nIRIS_TOKEN=abc\n'
  );
  assert.equal(await main(['token'], sys), 0);
  assert.equal(await main(['open'], sys), 0);
  assert.deepEqual(sys.lines.out.slice(0, 2), [
    'abc',
    '대시보드: http://127.0.0.1:3100/dashboard',
  ]);

  const noToken = fakeSys();
  writeConfig(noToken, 'IRIS_BOX_PORT=3000\n');
  assert.equal(await main(['token'], noToken), 1);
  assert.match(lastErr(noToken), /IRIS_TOKEN/);
  assert.deepEqual(noToken.lines.out, []);
});

it('build: 준 APK를 이미지 폴더에 복사하고 docker build', async () => {
  const sys = fakeSys({ run: () => 4 });
  writeConfig(sys, 'IRIS_BOX_IMAGE=my/image:1\nIRIS_TOKEN=abc\n');
  const apk = join(sys.base, 'given.apk');
  writeFileSync(apk, 'APK-BYTES');
  assert.equal(await main(['build', apk], sys), 4); // docker build 의 종료 코드를 그대로
  assert.equal(
    readFileSync(join(sys.root, 'image', 'Iris-EX.apk'), 'utf8'),
    'APK-BYTES'
  );
  assert.deepEqual(dockerArgs(sys), [
    ['build', '-t', 'my/image:1', join(sys.root, 'image')],
  ]);

  const missing = fakeSys();
  writeConfig(missing);
  assert.equal(
    await main(['build', join(missing.base, 'none.apk')], missing),
    1
  );
  assert.match(lastErr(missing), /파일이 없습니다/);
  assert.equal(missing.calls.length, 0);
});

it('build: APK를 주지 않으면 고정한 판을 받아 SHA-256을 확인한다 (가짜 fetch)', async () => {
  const sys = fakeSys({
    fetch: async () => new Response('DOWNLOADED', { status: 200 }),
  });
  writeConfig(sys, 'IRIS_TOKEN=abc\n'); // IRIS_BOX_IMAGE 가 없으면 기본 이름
  assert.equal(await main(['build'], sys, { irisApk: SPEC }), 0);
  assert.equal(
    readFileSync(join(sys.root, 'image', 'Iris-EX.apk'), 'utf8'),
    'DOWNLOADED'
  );
  const fetched = sys.calls.find((c) => c.kind === 'fetch')!;
  assert.equal(fetched.url, IRIS_EX_RELEASE);
  assert.equal(fetched.init!.redirect, 'manual');
  assert.equal(
    sys.lines.out[0],
    `Iris-EX v0.36을 다운로드합니다: ${IRIS_EX_RELEASE}`
  );
  assert.deepEqual(dockerArgs(sys), [
    ['build', '-t', 'iris-box:local', join(sys.root, 'image')],
  ]);

  // 이미 고정 판이 있으면 다시 받지 않는다
  assert.equal(await main(['build'], sys, { irisApk: SPEC }), 0);
  assert.equal(sys.calls.filter((c) => c.kind === 'fetch').length, 1);
  // 옛 판(또는 전에 직접 준 APK)이 있으면 고정 판으로 바꾼다
  writeFileSync(join(sys.root, 'image', 'Iris-EX.apk'), 'OLD-APK');
  assert.equal(await main(['build'], sys, { irisApk: SPEC }), 0);
  assert.equal(sys.calls.filter((c) => c.kind === 'fetch').length, 2);
  assert.equal(
    readFileSync(join(sys.root, 'image', 'Iris-EX.apk'), 'utf8'),
    'DOWNLOADED'
  );
  assert.ok(
    sys.lines.out.includes('Iris-EX를 v0.36 버전으로 업데이트했습니다.')
  );

  const notFound = fakeSys({
    fetch: async () => new Response(null, { status: 404 }),
  });
  writeConfig(notFound);
  assert.equal(await main(['build'], notFound, { irisApk: SPEC }), 1);
  assert.match(lastErr(notFound), /HTTP 404/);
  assert.ok(!existsSync(join(notFound.root, 'image', 'Iris-EX.apk')));
  assert.deepEqual(dockerArgs(notFound), []);

  // 받은 것이 고정 값과 다르면 두지 않고 빌드하지 않는다
  const tampered = fakeSys({
    fetch: async () => new Response('TAMPERED!!', { status: 200 }),
  });
  writeConfig(tampered);
  assert.equal(await main(['build'], tampered, { irisApk: SPEC }), 1);
  assert.match(lastErr(tampered), /SHA-256이 목록과 다릅니다/);
  assert.ok(!existsSync(join(tampered.root, 'image', 'Iris-EX.apk')));
  assert.deepEqual(dockerArgs(tampered), []);
});

it('build: 고정 값이 "미정"인 목록이면 내려받지 않고 APK를 직접 지정하라고 한다', async () => {
  const sys = fakeSys({ fetch: async () => assert.fail('받으면 안 됨') });
  writeConfig(sys);
  const pending = { ...SPEC, version: '미정', url: '미정', sha256: '미정' };
  assert.equal(await main(['build'], sys, { irisApk: pending }), 1);
  assert.match(
    lastErr(sys),
    /^오류: 다운로드할 Iris-EX APK의 고정 버전과 SHA-256이 아직 정해지지 않아 다운로드하지 않습니다\. APK 파일을 직접 지정하세요: iris-box build <Iris-EX\.apk>$/
  );
  assert.deepEqual(sys.calls, []);
});

it('예상하지 못한 오류는 삼키지 않고 그대로 던진다', async () => {
  // 설정 파일에 쓸 수 없는 이름이 들어 있으면 init 이 다시 쓰다가 일반 Error 가 난다 (버그로 보고 스택을 보인다)
  const sys = fakeSys();
  writeConfig(sys, 'bad-key=1\n');
  await assert.rejects(main(['init'], sys), /잘못된 설정 이름: bad-key/);
});

it('up: 점검 → compose up → 토큰 넣기', async () => {
  const sys = fakeSys();
  writeConfig(sys);
  assert.equal(await main(['up'], sys), 0);
  const envFile = join(sys.home, '.env');
  assert.deepEqual(sys.calls.find((c) => c.kind === 'run')!.args, [
    'compose',
    '-f',
    join(sys.root, 'compose.yaml'),
    '--env-file',
    envFile,
    'up',
    '-d',
  ]);
  const put = sys.calls.at(-1);
  assert.deepEqual(put!.args!.slice(0, 5), [
    'exec',
    '-i',
    'box1',
    '/system/bin/sh',
    '-c',
  ]);
  assert.match(shellOf(put!.args!), /cat > \/data\/iris-ex\/env && chmod 600/);
  assert.deepEqual(put!.options, { input: 'IRIS_TOKEN=secret-token\n' });
  assert.match(sys.lines.out.at(-1)!, /시작했습니다/);
});

it('up: 실패하는 경우들', async () => {
  const noToken = fakeSys();
  writeConfig(noToken, 'IRIS_BOX_NAME=box1\n');
  assert.equal(await main(['up'], noToken), 1);
  assert.match(lastErr(noToken), /IRIS_TOKEN/);
  assert.equal(noToken.calls.length, 0);

  const noBinder = fakeSys({
    props: {
      fs: {
        existsSync: () => false,
        readFileSync: () => 'ext4\n',
      } as unknown as FakeSystem['fs'],
    },
  });
  writeConfig(noBinder);
  assert.equal(await main(['up'], noBinder), 1);
  assert.match(noBinder.lines.out[0]!, /\[실패\] binder/);
  assert.match(lastErr(noBinder), /아직 실행할 수 없습니다/);
  assert.deepEqual(
    noBinder.calls.filter((c) => c.kind === 'run'),
    []
  );

  const composeFails = fakeSys({ run: () => 3 });
  writeConfig(composeFails);
  assert.equal(await main(['up'], composeFails), 1);
  assert.ok(!composeFails.calls.some((c) => c.args![0] === 'exec'));

  const putFails = fakeSys({
    capture: (cmd, args) =>
      args[0] === 'exec' ? bad('no such container\nmore') : null,
  });
  writeConfig(putFails);
  assert.equal(await main(['up'], putFails), 1);
  assert.equal(
    lastErr(putFails),
    '오류: 토큰을 컨테이너에 전달하지 못했습니다: no such container'
  );
  // 30초 동안(0.5초 간격 60번) 다시 해 본 뒤에 포기한다
  assert.equal(putFails.calls.filter((c) => c.args?.[0] === 'exec').length, 60);
  assert.deepEqual(
    putFails.calls.filter((c) => c.kind === 'sleep').map((c) => c.ms),
    Array(59).fill(500)
  );

  const silent = fakeSys({
    capture: (cmd, args) => (args[0] === 'exec' ? bad('') : null),
  });
  writeConfig(silent);
  assert.equal(await main(['up'], silent), 1);
  assert.equal(lastErr(silent), '오류: 토큰을 컨테이너에 전달하지 못했습니다.');
});

it('up: 막 켜진 컨테이너가 아직 셸을 실행하지 못하면 될 때까지 다시 넣는다', async () => {
  // redroid 14 에서 본 것: 켠 직후 약 0.3초 동안 `exec /system/bin/sh: no such file or directory`
  let execs = 0;
  const sys = fakeSys({
    capture: (cmd, args) =>
      args[0] === 'exec' && ++execs < 3
        ? bad('exec /system/bin/sh: no such file or directory')
        : null,
  });
  writeConfig(sys);
  assert.equal(await main(['up'], sys), 0);
  assert.equal(execs, 3);
  assert.equal(sys.calls.filter((c) => c.kind === 'sleep').length, 2);
  assert.match(sys.lines.out.at(-1)!, /시작했습니다/);
});

it('down: 안드로이드에 정상 종료를 요청하고, docker stop이 끝나기를 기다린다', async () => {
  const sys = fakeSys();
  writeConfig(sys);
  assert.equal(await main(['down'], sys), 0);
  const docker = sys.calls
    .filter((c) => c.cmd === 'docker')
    .map((c) => [c.kind, c.args]);
  assert.deepEqual(docker.slice(1), [
    // -d: 기다리지 않는다. 컨테이너 안에서 2초 뒤에 요청해서 docker stop 이 먼저 시작되게 한다 (restart 정책이 다시 켜지 않게).
    [
      'capture',
      [
        'exec',
        '-d',
        'box1',
        '/system/bin/sh',
        '-c',
        'sleep 2; setprop sys.powerctl shutdown',
      ],
    ],
    [
      'run',
      [
        'compose',
        '-f',
        join(sys.root, 'compose.yaml'),
        '--env-file',
        join(sys.home, '.env'),
        'stop',
        '-t',
        '30',
      ],
    ],
  ]);
  assert.equal(docker[0]![1]![0], 'inspect');
  assert.match(sys.lines.out[0]!, /정상 종료합니다 \(최대 30초\)/);
});

it('down: 요청을 넣지 못하면 그냥 docker로 끄고, 꺼져 있으면 compose stop만', async () => {
  const failing = fakeSys({
    capture: (cmd, args) =>
      args[0] === 'exec' ? bad('container is restarting') : null,
    run: () => 3,
  });
  writeConfig(failing);
  assert.equal(await main(['down'], failing), 3);
  assert.deepEqual(
    dockerArgs(failing, 'run').map((a) => a!.slice(-1)),
    [['stop']]
  );
  assert.match(failing.lines.err[0]!, /종료를 요청하지 못해/);

  const off = fakeSys({ capture: stopped });
  writeConfig(off);
  assert.equal(await main(['down'], off), 0);
  assert.ok(!dockerArgs(off).some((a) => a![0] === 'exec'));
  assert.deepEqual(
    dockerArgs(off, 'run').map((a) => a!.at(-1)),
    ['stop']
  );
});

it('restart: 정상 종료 뒤 다시 켠다. 끄지 못하면 켜지 않는다', async () => {
  const sys = fakeSys({
    run: (cmd, args) => (args.at(-1) === 'start' ? 2 : 0),
  });
  writeConfig(sys);
  assert.equal(await main(['restart'], sys), 2);
  assert.deepEqual(
    dockerArgs(sys, 'run').map((a) => a!.slice(-3)),
    [
      ['stop', '-t', '30'],
      ['--env-file', join(sys.home, '.env'), 'start'],
    ]
  );

  const stuck = fakeSys({ run: () => 1 });
  writeConfig(stuck);
  assert.equal(await main(['restart'], stuck), 1);
  assert.equal(dockerArgs(stuck, 'run').length, 1);
});

it('status: 꺼져 있을 때', async () => {
  for (const capture of [
    stopped,
    (_cmd: string, args: readonly string[]) =>
      args[0] === 'inspect' ? bad('No such object') : null,
  ]) {
    const sys = fakeSys({ capture });
    writeConfig(sys);
    assert.equal(await main(['status'], sys), 0);
    assert.deepEqual(sys.lines.out, [
      '컨테이너: 중지됨',
      'Iris-EX 주소: http://127.0.0.1:3000 (자동 선택된 포트)',
    ]);
    assert.ok(!sys.calls.some((c) => c.kind === 'fetch'));
  }
});

/** status 가 컨테이너 안에서 실행하는 명령에 답한다 */
function androidState({
  boot = '1',
  version = '    versionName=26.10.0',
  dbCount = '1',
}: { boot?: string; version?: string; dbCount?: string | null } = {}): Cap {
  return (_cmd, args) => {
    if (args[0] !== 'exec') return null;
    const sh = shellOf(args);
    if (sh.startsWith('getprop')) return ok(boot);
    if (sh.startsWith('dumpsys')) return ok(version.trim());
    if (sh.startsWith('ls '))
      return dbCount === null ? bad('exec failed') : ok(dbCount);
    return null;
  };
}

it('status: 켜져 있고 Iris-EX가 응답할 때', async () => {
  const sys = fakeSys({
    capture: androidState(),
    fetch: async () => ({
      ok: true,
      json: async () => ({
        name: 'Iris-EX',
        version: '0.1.0',
        realtime: { mode: 'inotify' },
      }),
    }),
  });
  writeConfig(sys);
  assert.equal(await main(['status'], sys), 0);
  assert.deepEqual(sys.lines.out, [
    '컨테이너: 실행 중',
    'Iris-EX 주소: http://127.0.0.1:3000 (자동 선택된 포트)',
    '안드로이드 부팅: 완료',
    '카카오톡: 설치됨 (26.10.0)',
    '카카오톡 DB: 있음',
    'Iris-EX: Iris-EX 0.1.0 · 감지 방식 inotify',
  ]);
  const req = sys.calls.find((c) => c.kind === 'fetch');
  assert.equal(req!.url, 'http://127.0.0.1:3000/ex/info');
  assert.deepEqual(req!.init!.headers, {
    Authorization: 'Bearer secret-token',
  });
  assert.ok(req!.init!.signal instanceof AbortSignal);
});

it('status: 부팅 중 · 카카오톡 없음 · Iris-EX 응답 없음', async () => {
  const sys = fakeSys({
    capture: androidState({ boot: '', version: '', dbCount: '0' }),
    fetch: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  writeConfig(sys);
  assert.equal(await main(['status'], sys), 0);
  assert.deepEqual(sys.lines.out.slice(2), [
    '안드로이드 부팅: 진행 중',
    '카카오톡: 미설치 (iris-box install-kakao <apk>로 설치)',
    '카카오톡 DB: 없음 (로그인 필요)',
    'Iris-EX: 응답 없음',
  ]);
});

it('status: DB 확인 명령이 실패하면 "있음"으로 읽지 않는다, HTTP 오류와 realtime 없는 응답', async () => {
  const unauthorized = fakeSys({
    capture: androidState({ dbCount: null }),
    fetch: async () => ({ ok: false, status: 401 }),
  });
  writeConfig(unauthorized);
  assert.equal(await main(['status'], unauthorized), 0);
  assert.deepEqual(unauthorized.lines.out.slice(4), [
    '카카오톡 DB: 없음 (로그인 필요)',
    'Iris-EX: HTTP 401',
  ]);

  const old = fakeSys({
    capture: androidState(),
    fetch: async () => ({
      ok: true,
      json: async () => ({ name: 'Iris', version: '9' }),
    }),
  });
  writeConfig(old);
  assert.equal(await main(['status'], old), 0);
  assert.equal(old.lines.out.at(-1), 'Iris-EX: Iris 9 · 감지 방식 undefined');
});

it('install-kakao: 인자 검사와 꺼진 컨테이너', async () => {
  const sys = fakeSys({ capture: stopped });
  writeConfig(sys);
  assert.equal(await main(['install-kakao'], sys), 1);
  assert.match(lastErr(sys), /설치 파일을 지정하세요/);
  assert.equal(
    await main(['install-kakao', join(sys.base, 'none.apk')], sys),
    1
  );
  assert.match(lastErr(sys), /파일이 없습니다/);
  assert.equal(sys.calls.length, 0);

  const apk = join(sys.base, 'k.apk');
  writeFileSync(apk, fakeKakaoApk());
  assert.equal(await main(['install-kakao', apk], sys), 1);
  assert.match(lastErr(sys), /컨테이너가 중지되어 있습니다/);
  assert.ok(!sys.calls.some((c) => c.kind === 'pipe'));
});

/**
 * 카카오톡 설치에 답하는 안드로이드: 기기 값, 설치된 버전(dumpsys), pm 세션·지우기.
 * 세션을 커밋하면 설치된 버전이 그 파일의 것(11.4.2)이 된다.
 */
function kakaoAndroid({
  installed = null as [number, string] | null,
  create = ok('Success: created install session [42]'),
  commit = ok('Success'),
} = {}): Cap {
  let now = installed;
  return (_cmd, args) => {
    if (args[0] !== 'exec') return null;
    const sh = shellOf(args);
    if (sh.startsWith('getprop ro.product')) return ok('arm64-v8a\n240\nko-KR');
    if (sh.startsWith('dumpsys'))
      return ok(now ? `versionCode=${now[0]}\nversionName=${now[1]}` : '');
    if (sh.startsWith('pm install-create')) return create;
    if (sh.startsWith('pm install-commit')) {
      if (commit.ok) now = [11_040_200, '11.4.2'];
      return commit;
    }
    if (sh.startsWith('pm uninstall')) {
      now = null;
      return ok('Success');
    }
    if (sh === 'getprop init.svc.iris-ex') return ok('running');
    return null;
  };
}

const execShells = (sys: FakeSystem) =>
  sys.calls
    .filter((c) => c.args![0] === 'exec')
    .map((c) =>
      c.kind === 'pipe' ? `<pipe> ${shellOf(c.args!)}` : shellOf(c.args!)
    );

it('install-kakao: APK 하나도 pm 세션으로 흘려 넣고, 바뀌는 버전을 알린다', async () => {
  const sys = fakeSys({ capture: kakaoAndroid() });
  writeConfig(sys, 'IRIS_TOKEN=abc\n'); // IRIS_BOX_NAME 이 없으면 기본 컨테이너 이름
  const apk = join(sys.base, 'k.apk');
  const data = fakeKakaoApk();
  writeFileSync(apk, data);
  assert.equal(await main(['install-kakao', apk], sys), 0);
  const [pipe] = sys.calls.filter((c) => c.kind === 'pipe');
  assert.deepEqual(pipe, {
    kind: 'pipe',
    file: apk,
    cmd: 'docker',
    args: [
      'exec',
      '-i',
      'iris-box',
      '/system/bin/sh',
      '-c',
      `pm install-write -S ${data.length} 42 part0.apk -`,
    ],
  });
  assert.deepEqual(execShells(sys), [
    'getprop ro.product.cpu.abilist; getprop ro.sf.lcd_density; getprop persist.sys.locale',
    "dumpsys package com.kakao.talk | grep -E 'versionCode=|versionName=' | head -2",
    `pm install-create -r -S ${data.length}`,
    `<pipe> pm install-write -S ${data.length} 42 part0.apk -`,
    'pm install-commit 42',
    "dumpsys package com.kakao.talk | grep -E 'versionCode=|versionName=' | head -2",
  ]);
  assert.deepEqual(sys.lines.out.slice(0, 2), [
    '카카오톡 11.4.2 (11040200)을(를) 설치합니다.',
    '카카오톡을 설치했습니다. 화면에서 로그인하세요. 반드시 "서브로 사용하기"(보조 기기)를 선택하세요.',
  ]);

  // 카카오톡이 아닌 APK 는 설치하기 전에 거절한다
  const other = fakeSys({ capture: kakaoAndroid() });
  writeConfig(other);
  const otherApk = join(other.base, 'k.apk');
  writeFileSync(otherApk, fakeApk({ package: 'org.example' }));
  assert.equal(await main(['install-kakao', otherApk], other), 1);
  assert.match(
    lastErr(other),
    /카카오톡\(com\.kakao\.talk\) 설치 파일이 아닙니다/
  );
  assert.ok(!other.calls.some((c) => c.kind === 'pipe'));
  assert.deepEqual(other.lines.out, []);
});

function splitApks(sys: FakeSystem) {
  const a = join(sys.base, 'base.apk');
  const b = join(sys.base, 'split.apk');
  const c = join(sys.base, 'x86.apk');
  writeFileSync(a, fakeKakaoApk());
  writeFileSync(b, fakeKakaoApk(11_040_200, '11.4.2', 'config.arm64_v8a'));
  writeFileSync(c, fakeKakaoApk(11_040_200, '11.4.2', 'config.x86_64'));
  return [a, b, c] as [string, string, string];
}

it('install-kakao: 여러 파일은 이 기기에 맞는 분할만 한 세션으로 설치한다', async () => {
  const sys = fakeSys({ capture: kakaoAndroid() });
  writeConfig(sys);
  const files = splitApks(sys);
  assert.equal(await main(['install-kakao', ...files], sys), 0);
  const [a, b] = files.map((f) => statSync(f).size);
  const shells = execShells(sys);
  assert.ok(shells.includes(`pm install-create -r -S ${a! + b!}`));
  assert.deepEqual(
    sys.calls
      .filter((c) => c.kind === 'pipe')
      .map((c) => [c.file, shellOf(c.args!)]),
    [
      [files[0], `pm install-write -S ${a} 42 part0.apk -`],
      [files[1], `pm install-write -S ${b} 42 part1.apk -`],
    ]
  );
});

it('install-kakao: 분할 설치가 단계마다 실패하는 경우', async () => {
  const cases: [FakeSystemOptions, RegExp][] = [
    [
      { capture: kakaoAndroid({ create: ok('weird output') }) },
      /설치 세션을 만들지 못했습니다: weird output/,
    ],
    [
      { capture: kakaoAndroid({ create: bad('pm: not found') }) },
      /설치 세션을 만들지 못했습니다: pm: not found/,
    ],
    [
      {
        capture: kakaoAndroid(),
        pipeFile: (file: string) => (file.endsWith('split.apk') ? 1 : 0),
      },
      /split\.apk을\(를\) 올리지 못했습니다/,
    ],
    [
      {
        capture: kakaoAndroid({
          commit: bad('', 'Failure [INSTALL_FAILED_INVALID_APK]'),
        }),
      },
      /설치에 실패했습니다: Failure \[INSTALL_FAILED_INVALID_APK\]/,
    ],
    [
      { capture: kakaoAndroid({ commit: bad('device offline') }) },
      /설치에 실패했습니다: device offline/,
    ],
  ];
  for (const [over, message] of cases) {
    const sys = fakeSys(over);
    writeConfig(sys);
    assert.equal(await main(['install-kakao', ...splitApks(sys)], sys), 1);
    assert.match(lastErr(sys), message);
    assert.equal(sys.lines.out.length, 1, '바뀌는 버전 안내 한 줄만');
  }
  // 올리지 못하면 세션을 버린다
  const sys = fakeSys({ capture: kakaoAndroid(), pipeFile: () => 1 });
  writeConfig(sys);
  await main(['install-kakao', ...splitApks(sys)], sys);
  assert.ok(execShells(sys).includes('pm install-abandon 42'));
});

it('install-kakao: 낮은 버전은 --yes 가 있어야 삭제 후 다시 설치한다', async () => {
  const sys = fakeSys({
    capture: kakaoAndroid({ installed: [11_050_000, '11.5.0'] }),
  });
  writeConfig(sys);
  const apk = join(sys.base, 'k.apk');
  writeFileSync(apk, fakeKakaoApk());
  assert.equal(await main(['install-kakao', apk], sys), 1);
  assert.match(
    lastErr(sys),
    /낮은 버전\(11\.4\.2\)은 덮어 설치할 수 없습니다\. .* 계속하려면 --yes를 붙이세요\./
  );
  assert.ok(!execShells(sys).includes('pm uninstall com.kakao.talk'));

  const yes = fakeSys({
    capture: kakaoAndroid({ installed: [11_050_000, '11.5.0'] }),
  });
  writeConfig(yes);
  const again = join(yes.base, 'k.apk');
  writeFileSync(again, fakeKakaoApk());
  assert.equal(await main(['install-kakao', again, '--yes'], yes), 0);
  const shells = execShells(yes);
  const at = (c: string) => shells.indexOf(c);
  assert.ok(at('setprop ctl.stop iris-ex') < at('pm uninstall com.kakao.talk'));
  assert.ok(at('pm uninstall com.kakao.talk') < at('pm install-commit 42'));
  assert.ok(at('pm install-commit 42') < at('setprop ctl.start iris-ex'));
  assert.ok(
    yes.lines.out.includes(
      "카카오톡을 다시 설치했습니다. 'iris-box screen'으로 화면을 열어 다시 로그인하세요."
    )
  );
});

it('logs, shell: 컨테이너가 켜져 있어야 하고 종료 코드를 그대로 돌려준다', async () => {
  const sys = fakeSys({ run: (cmd, args) => (args.includes('-it') ? 130 : 0) });
  writeConfig(sys);
  assert.equal(await main(['logs'], sys), 0);
  assert.equal(await main(['logs', '--android'], sys), 0);
  assert.equal(await main(['shell'], sys), 130);
  const [irisLog, logcat, shell] = dockerArgs(sys, 'run');
  assert.deepEqual(irisLog!.slice(0, 4), [
    'exec',
    'box1',
    '/system/bin/sh',
    '-c',
  ]);
  // 로그 파일이 아직 없으면(카카오톡 로그인 전) tail 오류 대신 안내를 찍는다 (irisLogTail)
  assert.equal(shellOf(irisLog!), irisLogTail());
  assert.deepEqual(logcat, [
    'exec',
    'box1',
    '/system/bin/sh',
    '-c',
    'logcat -d -t 300',
  ]);
  assert.deepEqual(shell, ['exec', '-it', 'box1', '/system/bin/sh']);

  // 터미널이 아니면(파이프, ssh 명령) -t 를 붙이지 않는다
  const piped = fakeSys({ props: { isTTY: false } });
  writeConfig(piped);
  assert.equal(await main(['shell'], piped), 0);
  assert.deepEqual(dockerArgs(piped, 'run'), [
    ['exec', '-i', 'box1', '/system/bin/sh'],
  ]);

  for (const name of ['logs', 'shell', 'iris-restart']) {
    const off = fakeSys({ capture: stopped });
    writeConfig(off);
    assert.equal(await main([name], off), 1);
    assert.match(lastErr(off), /컨테이너가 중지되어 있습니다/);
    assert.deepEqual(dockerArgs(off, 'run'), []);
  }
});

it('logs -f: 켜진 컨테이너에서 새 줄을 이어서 보여 준다 (꺼져 있으면 시작하지 않는다)', async () => {
  // 두 번째 물음에서 docker 가 끊긴 것처럼 던져 끝없는 흘려 읽기를 멈춘다
  let polls = 0;
  const sys = fakeSys({
    capture: (_cmd, args) => {
      if (args[0] === 'inspect') return ok('true');
      if (args[0] !== 'exec') return null;
      if (polls++ > 0) throw new Error('docker 끊김');
      return ok(
        String(args.at(-1)).startsWith('logcat')
          ? '2026-12-07 10:00:00.001 1 1 I t: x'
          : 'w 5 1\nhello'
      );
    },
  });
  writeConfig(sys);
  await assert.rejects(main(['logs', '-f'], sys), /docker 끊김/);
  assert.deepEqual(sys.lines.out, ['hello']);
  polls = 0;
  await assert.rejects(
    main(['logs', '--follow', '--android'], sys),
    /docker 끊김/
  );
  assert.deepEqual(sys.lines.out.at(-1), '2026-12-07 10:00:00.001 1 1 I t: x');
  assert.deepEqual(dockerArgs(sys, 'run'), []);

  const off = fakeSys({ capture: stopped });
  writeConfig(off);
  assert.equal(await main(['logs', '-f'], off), 1);
  assert.match(lastErr(off), /컨테이너가 중지되어 있습니다/);
});

it('printFollow: signal이 멈추면 0으로 돌아온다', async () => {
  const sys = fakeSys();
  const stop = new AbortController();
  const code = await printFollow(
    sys,
    false,
    async () => {
      stop.abort();
      return '1 1\nonly';
    },
    stop.signal
  );
  assert.equal(code, 0);
  assert.deepEqual(sys.lines.out, []);
});

it('iris-restart', async () => {
  const sys = fakeSys();
  writeConfig(sys);
  assert.equal(await main(['iris-restart'], sys), 0);
  assert.equal(shellOf(sys.calls.at(-1)!.args!), 'setprop ctl.restart iris-ex');
  assert.deepEqual(sys.lines.out, ['Iris-EX를 다시 시작했습니다.']);

  const restartFails =
    (err: string) => (_cmd: string, args: readonly string[]) =>
      args[0] === 'exec' ? bad(err) : null;
  const withReason = fakeSys({ capture: restartFails('setprop: denied') });
  writeConfig(withReason);
  assert.equal(await main(['iris-restart'], withReason), 1);
  assert.equal(lastErr(withReason), '오류: setprop: denied');
  const silent = fakeSys({ capture: restartFails('') });
  writeConfig(silent);
  assert.equal(await main(['iris-restart'], silent), 1);
  assert.equal(lastErr(silent), '오류: 다시 시작하지 못했습니다.');
});

it('backup: 끄고 → 볼륨을 tar로 → 다시 켠다', async () => {
  const sys = stoppableSys();
  writeConfig(sys);
  assert.equal(await main(['backup'], sys), 1);
  assert.match(lastErr(sys), /백업 파일 이름을 지정하세요/);
  const existing = join(sys.base, 'old.tar');
  writeFileSync(existing, '');
  assert.equal(await main(['backup', existing], sys), 1);
  assert.match(lastErr(sys), /이미 있는 파일입니다/);
  assert.equal(sys.calls.length, 0);

  const out = join(sys.base, 'new backup.tar');
  assert.equal(await main(['backup', out], sys), 0);
  const [stop, tar, start] = dockerArgs(sys, 'run');
  assert.deepEqual(stop!.slice(-3), ['stop', '-t', '30']);
  // 메타데이터를 쓴 이 사용자의 파일(600)에 볼륨 내용을 덧붙이기만 한다. 이름은 인자로 넘긴다.
  assert.deepEqual(tar, [
    'run',
    '--rm',
    '-v',
    'iris-box_android-data:/data:ro',
    '-v',
    `${sys.base}:/backup`,
    HELPER_IMAGE,
    'sh',
    '-c',
    'tar -cpf - --numeric-owner -C /data . >> "/backup/$1"',
    'sh',
    'new backup.tar',
  ]);
  assert.equal(statSync(out).mode & 0o777, 0o600);
  assert.equal(start!.at(-1), 'start');
  assert.match(sys.lines.out[0]!, /잠시 중지합니다/);
  assert.match(sys.lines.out.at(-1)!, /로그인 정보가 그대로/);
});

it('backup/restore 도우미 이미지는 digest로 고정한다', () => {
  assert.match(HELPER_IMAGE, /^busybox:[\w.-]+@sha256:[0-9a-f]{64}$/);
});

it('backup: 데이터 볼륨이 없으면 빈 볼륨을 만들지 않고 멈춘다', async () => {
  const sys = fakeSys({
    capture: (cmd, args) =>
      args[0] === 'volume' ? bad('no such volume') : null,
  });
  writeConfig(sys);
  assert.equal(await main(['backup', join(sys.base, 'b.tar')], sys), 1);
  assert.match(lastErr(sys), /데이터 볼륨\(iris-box_android-data\)이 없습니다/);
  assert.deepEqual(dockerArgs(sys, 'run'), []);
});

it('backup: 꺼져 있던 컨테이너는 켜지 않는다', async () => {
  const sys = fakeSys({ capture: stopped });
  writeConfig(sys);
  assert.equal(await main(['backup', join(sys.base, 'b.tar')], sys), 0);
  const runs = dockerArgs(sys, 'run');
  assert.equal(runs.length, 1);
  assert.equal(runs[0]![0], 'run');
  assert.match(sys.lines.out[0]!, /^백업: /);
});

it('backup: 실패해도 컨테이너는 다시 켠다', async () => {
  const sys = stoppableSys((_cmd, args) => (args[0] === 'run' ? 1 : 0));
  writeConfig(sys);
  assert.equal(await main(['backup', join(sys.base, 'b.tar')], sys), 1);
  assert.equal(lastErr(sys), '오류: 백업에 실패했습니다.');
  assert.equal(dockerArgs(sys, 'run').at(-1)!.at(-1), 'start');
});

it('backup: 끈 뒤에도 켜져 있으면 묶지 않고 멈춘다', async () => {
  const sys = fakeSys({ run: () => 1 }); // compose stop 이 실패해 계속 켜져 있다
  writeConfig(sys);
  assert.equal(await main(['backup', join(sys.base, 'b.tar')], sys), 1);
  assert.match(lastErr(sys), /컨테이너를 중지하지 못해 백업하지 않았습니다/);
  const runs = dockerArgs(sys, 'run');
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0]!.slice(-3), ['stop', '-t', '30']);
  assert.equal(existsSync(join(sys.base, 'b.tar')), false);
});

it('backup: 백업 파일을 만들 수 없는 자리면 컨테이너를 끄지 않고 멈춘다', async () => {
  const sys = stoppableSys();
  writeConfig(sys);
  assert.equal(
    await main(['backup', join(sys.base, 'no-such-dir', 'b.tar')], sys),
    1
  );
  assert.match(
    lastErr(sys),
    /백업 파일을 만들지 못했습니다 \(ENOENT.*b\.tar'\)\./
  );
  assert.deepEqual(dockerArgs(sys, 'run'), []);
});

it('restore: --yes 없이는 지우지 않는다', async () => {
  const sys = fakeSys();
  writeConfig(sys);
  assert.equal(await main(['restore'], sys), 1);
  assert.equal(await main(['restore', join(sys.base, 'none.tar')], sys), 1);
  assert.match(lastErr(sys), /복원할 백업 파일을 지정하세요/);
  const file = join(sys.base, 'b.tar');
  writeFileSync(file, '');
  assert.equal(await main(['restore', file], sys), 1);
  assert.match(lastErr(sys), /--yes/);
  assert.equal(sys.calls.length, 0);
});

it('restore: 파일 이름을 셸 문자열에 끼워 넣지 않는다', async () => {
  const sys = fakeSys({ capture: stopped });
  writeConfig(sys);
  const name = 'a"; rm -rf $(x) #.tar';
  const file = join(sys.base, name);
  writeFileSync(file, LEGACY_TAR);
  for (const argv of [
    ['restore', file, '--yes'],
    ['--yes', 'restore', file],
  ]) {
    sys.calls.length = 0;
    assert.equal(await main(argv, sys), 0);
    const [stop, create, untar, start] = dockerArgs(sys, 'run');
    assert.equal(stop!.at(-1), 'stop');
    // 볼륨을 docker run -v 가 아니라 Compose 가 만들게 한다 (라벨이 없으면 Compose 가 켤 때마다 경고)
    assert.equal(create!.at(-1), 'create');
    assert.deepEqual(untar, [
      'run',
      '--rm',
      '-v',
      'iris-box_android-data:/data',
      '-v',
      `${sys.base}:/backup:ro`,
      HELPER_IMAGE,
      'sh',
      '-c',
      // 옛 형식에는 메타데이터 항목이 없으니 /data 의 같은 이름 파일을 지우지 않는다
      'find /data -mindepth 1 -delete && tar -xpf "/backup/$1" --numeric-owner -C /data',
      'sh',
      name,
    ]);
    // 컨테이너가 없어도(지운 뒤, 새 컴퓨터) 켜지도록 start 가 아니라 up -d
    assert.deepEqual(start!.slice(-2), ['up', '-d']);
  }
});

it('restore: 컨테이너·볼륨을 만들지 못하면 데이터를 지우기 전에 멈춘다', async () => {
  const sys = fakeSys({
    capture: stopped,
    run: (cmd, args) => (args.at(-1) === 'create' ? 1 : 0),
  });
  writeConfig(sys);
  const file = join(sys.base, 'b.tar');
  writeFileSync(file, LEGACY_TAR);
  assert.equal(await main(['restore', file, '--yes'], sys), 1);
  assert.match(lastErr(sys), /iris-box build.*데이터는 그대로/);
  assert.ok(
    !dockerArgs(sys, 'run').some((a) => String(a!.at(-3)).startsWith('find '))
  );
});

it('restore: 데이터는 되돌렸는데 컨테이너를 켜지 못하면 알린다', async () => {
  const sys = fakeSys({
    capture: stopped,
    run: (cmd, args) => (args.at(-1) === '-d' ? 1 : 0),
  });
  writeConfig(sys);
  const file = join(sys.base, 'b.tar');
  writeFileSync(file, LEGACY_TAR);
  assert.equal(await main(['restore', file, '--yes'], sys), 1);
  assert.match(
    lastErr(sys),
    /데이터는 복원했지만 컨테이너를 시작하지 못했습니다/
  );
  assert.deepEqual(sys.lines.out, []);
});

it('restore: 실패하면 컨테이너를 켜지 않는다', async () => {
  const sys = fakeSys({
    capture: stopped,
    run: (cmd, args) => (String(args.at(-3)).startsWith('find ') ? 2 : 0),
  });
  writeConfig(sys);
  const file = join(sys.base, 'b.tar');
  writeFileSync(file, LEGACY_TAR);
  assert.equal(await main(['restore', file, '--yes'], sys), 1);
  assert.match(lastErr(sys), /복원하지 못했습니다/);
  assert.ok(!dockerArgs(sys, 'run').some((a) => a!.at(-1) === '-d'));
});

it('restore: 옛 형식이 끝까지 읽히지 않거나 컨테이너가 꺼지지 않으면 아무것도 지우지 않는다', async () => {
  const deleted = (sys: ReturnType<typeof fakeSys>) =>
    dockerArgs(sys, 'run').some((a) => String(a!.at(-3)).startsWith('find '));
  // 첫 머리만 tar 이고 뒤가 잘린 파일 (끝 표시가 없음)
  const cut = fakeSys({ capture: stopped });
  writeConfig(cut);
  const file = join(cut.base, 'b.tar');
  writeFileSync(file, LEGACY_TAR.subarray(0, 512));
  assert.equal(await main(['restore', file, '--yes'], cut), 1);
  assert.match(lastErr(cut), /끝 표시 전에 끝납니다/);
  assert.deepEqual(dockerArgs(cut, 'run'), []);
  // compose stop 이 실패하거나, 성공했다면서 아직 켜져 있으면
  for (const [run, capture] of [
    [
      (_c: string, args: readonly string[]) => (args.at(-1) === 'stop' ? 1 : 0),
      stopped,
    ],
    [() => 0, undefined],
  ] as const) {
    const sys = fakeSys({ run, capture });
    writeConfig(sys);
    const f = join(sys.base, 'b.tar');
    writeFileSync(f, LEGACY_TAR);
    assert.equal(await main(['restore', f, '--yes'], sys), 1);
    assert.match(
      lastErr(sys),
      /컨테이너를 중지하지 못해 복원하지 않았습니다.*데이터는 그대로/
    );
    assert.equal(deleted(sys), false);
  }
});

it('restore: 심볼릭 링크는 실제 파일의 폴더를 넘기고, 일반 파일이 아니면 거절한다', async () => {
  const sys = fakeSys({ capture: stopped });
  writeConfig(sys);
  const real = join(sys.base, 'real');
  mkdirSync(real);
  writeFileSync(join(real, 'b.tar'), LEGACY_TAR);
  symlinkSync(join(real, 'b.tar'), join(sys.base, 'link.tar'));
  assert.equal(
    await main(['restore', join(sys.base, 'link.tar'), '--yes'], sys),
    0
  );
  const untar = dockerArgs(sys, 'run').find((a) =>
    String(a!.at(-3)).startsWith('find ')
  );
  assert.equal(untar![5], `${realpathSync(real)}:/backup:ro`);
  assert.equal(untar!.at(-1), 'b.tar');
  const dir = fakeSys({ capture: stopped });
  writeConfig(dir);
  mkdirSync(join(dir.base, 'd.tar'));
  assert.equal(
    await main(['restore', join(dir.base, 'd.tar'), '--yes'], dir),
    1
  );
  assert.match(lastErr(dir), /일반 파일이 아닙니다/);
  assert.deepEqual(dockerArgs(dir, 'run'), []);
});

it('bot: create-node-iris-app을 실행하고 접속 주소를 알려 준다', async () => {
  const sys = fakeSys();
  writeConfig(sys);
  assert.equal(await main(['bot'], sys), 1);
  assert.match(lastErr(sys), /폴더 이름을 지정하세요/);
  assert.equal(await main(['bot', 'my-bot'], sys), 0);
  // npm 캐시는 사용자의 ~/.npm 이 아니라 설정 폴더의 npm-cache (0700)
  assert.deepEqual(sys.calls, [
    {
      kind: 'run',
      cmd: 'npx',
      args: ['--yes', '@delivery-junior/create-node-iris-app@latest', 'my-bot'],
      options: { shell: false, env: withAppNpm(sys.env, sys.home) },
    },
  ]);
  assert.ok(statSync(npmCacheDir(sys.home)).isDirectory());
  assert.equal(sys.lines.out[0], '\n이 환경의 Iris-EX 주소: 127.0.0.1:3000');

  const win = fakeSys({
    run: () => 5,
    props: { platform: 'win32' },
    env: { NPM_CONFIG_CACHE: 'C:\\root-owned' },
  });
  writeConfig(win);
  assert.equal(await main(['bot', 'my-bot'], win), 5);
  const options = win.calls[0]!.options as {
    shell: boolean;
    env: Record<string, string>;
  };
  assert.equal(options.shell, true);
  assert.equal(options.env.NPM_CONFIG_CACHE, undefined);
  assert.equal(options.env.npm_config_cache, npmCacheDir(win.home));
  assert.deepEqual(win.lines.out, []);
  assert.match(lastErr(win), /종료 코드 5\).*폴더 권한\(EACCES\)/);
});

it('오류 글에 접속 토큰이 섞여 있으면 가린다 (설정 파일·환경 변수의 토큰)', async () => {
  // docker 가 돌려준 오류 글에 토큰이 들어 있는 경우를 흉내 낸다
  const leak = (token: string) =>
    fakeSys({
      capture: (_cmd, args) =>
        args[0] === 'exec' && args[1] === '-i'
          ? bad(`cannot write IRIS_TOKEN=${token}`)
          : null,
    });
  const sys = leak('secret-token');
  writeConfig(sys);
  assert.equal(await main(['up'], sys), 1);
  assert.equal(
    lastErr(sys),
    '오류: 토큰을 컨테이너에 전달하지 못했습니다: cannot write IRIS_TOKEN=[가림]'
  );
  const fromEnv = leak('env-token-1234');
  writeConfig(fromEnv, 'IRIS_TOKEN=env-token-1234\n');
  Object.assign(fromEnv.env, { IRIS_TOKEN: 'env-token-1234' });
  assert.equal(await main(['up'], fromEnv), 1);
  assert.doesNotMatch(lastErr(fromEnv), /env-token-1234/);
});

it('상태를 바꾸는 명령은 한 번에 하나 — 다른 작업이 잠금을 가지면 아무것도 하지 않고 거절, 끝나면 잠금을 푼다', async () => {
  const { acquireDriverLock, LOCK_FILE } =
    await import('@iris-box/core/driver');
  const { LOCKED_COMMANDS } = await import('../src/main.ts');
  assert.deepEqual([...LOCKED_COMMANDS].sort(), [
    'backup',
    'build',
    'down',
    'install-kakao',
    'iris-restart',
    'restart',
    'restore',
    'up',
  ]);
  for (const driver of ['direct', 'vm']) {
    for (const name of LOCKED_COMMANDS) {
      const sys = fakeSys();
      writeConfig(sys);
      const home = resolveHome(sys.env);
      const lock = acquireDriverLock(home, 'backup');
      assert.equal(await main([name, '--driver', driver], sys), 1, name);
      assert.match(lastErr(sys), /^오류: 다른 작업\(백업, pid \d+, /);
      assert.deepEqual(
        sys.calls.filter((c) => c.kind === 'run'),
        [],
        name
      );
      lock.release();
    }
  }
  // 잠금이 필요 없는 명령은 그대로 돈다
  const sys = fakeSys({ capture: stopped });
  writeConfig(sys);
  const lock = acquireDriverLock(resolveHome(sys.env), 'backup');
  assert.equal(await main(['status'], sys), 0);
  lock.release();
  // 끝난 명령은 잠금을 남기지 않는다 (실패해도)
  assert.equal(await main(['down'], sys), 0);
  assert.equal(await main(['restore'], sys), 1);
  assert.equal(existsSync(join(resolveHome(sys.env), LOCK_FILE)), false);
});

describe('screen', () => {
  /** 가짜 화면 보기: 받은 옵션과 드라이버를 적고, 세션을 손으로 끝낸다 */
  function fakeViewer(available = true) {
    const seen: {
      options?: Parameters<NonNullable<CommandDeps['screenViewer']>>[0];
      driver?: RuntimeDriver;
    } = {};
    let finish!: () => void;
    const closed = new Promise<void>((done) => (finish = done));
    const close = vi.fn(async () => finish());
    const screenViewer = (options: NonNullable<typeof seen.options>) => {
      seen.options = options;
      return {
        available: async () => available,
        open: async (driver: RuntimeDriver) => {
          seen.driver = driver;
          return { pid: 1, closed, close };
        },
      };
    };
    return { seen, screenViewer, finish, close };
  }

  it('scrcpy가 없으면 설치를 안내하고 adb를 열지 않는다', async () => {
    const sys = fakeSys();
    writeConfig(sys);
    const v = fakeViewer(false);
    assert.equal(
      await main(['screen'], sys, { screenViewer: v.screenViewer }),
      1
    );
    assert.match(lastErr(sys), /scrcpy를 찾지 못했습니다\. 설치하세요/);
    assert.equal(v.seen.driver, undefined);
    // 기본 ProcessHost 는 진짜 createProcessHost (띄우지는 않는다)
    assert.equal(typeof v.seen.options?.processes.spawn, 'function');
    assert.equal(v.seen.options?.system, sys);
  });

  it('고른 드라이버로 화면을 열고, 창이 닫히면 0', async () => {
    for (const [argv, id] of [
      [['screen'], 'direct'],
      [['screen', '--driver', 'vm'], 'vm'],
    ] as const) {
      const sys = fakeSys();
      writeConfig(sys);
      const v = fakeViewer();
      const stops: number[] = [];
      const processes = { spawn: vi.fn() };
      const running = main([...argv], sys, {
        screenViewer: v.screenViewer,
        processes,
        interrupts: () => () => void stops.push(1),
      });
      await vi.waitFor(() => assert.ok(v.seen.driver));
      assert.equal(v.seen.driver?.id, id);
      assert.equal(v.seen.options?.processes, processes);
      v.finish();
      assert.equal(await running, 0);
      assert.deepEqual(sys.lines.out, [
        '화면을 열었습니다. 창을 닫거나 Ctrl+C를 누르면 종료합니다.',
        '화면 보기를 닫았습니다.',
      ]);
      assert.deepEqual(stops, [1]);
    }
  });

  it('Ctrl+C를 받으면 scrcpy와 adb를 닫고 끝난다. 끝난 뒤의 신호는 아무 일도 하지 않는다', async () => {
    const sys = fakeSys();
    writeConfig(sys);
    const v = fakeViewer();
    let interrupt!: () => void;
    const running = main(['screen'], sys, {
      screenViewer: v.screenViewer,
      interrupts: (handler) => {
        interrupt = handler;
        return () => {};
      },
    });
    await vi.waitFor(() => assert.ok(v.seen.driver));
    interrupt();
    assert.equal(await running, 0);
    assert.equal(v.close.mock.calls.length, 1);
    // 이미 끝난 뒤 다시 와서 닫기가 실패해도 처리되지 않은 reject 로 남지 않는다
    v.close.mockRejectedValueOnce(new Error('gone'));
    interrupt();
    await Promise.resolve();
  });

  it('여는 중에 Ctrl+C를 받으면 열리자마자 닫는다', async () => {
    const sys = fakeSys();
    writeConfig(sys);
    const v = fakeViewer();
    let interrupt!: () => void;
    let opening!: () => void;
    const gate = new Promise<void>((r) => (opening = r));
    const viewer = (options: Parameters<typeof v.screenViewer>[0]) => {
      const inner = v.screenViewer(options);
      return {
        ...inner,
        open: async (driver: RuntimeDriver) => {
          await gate;
          return inner.open(driver);
        },
      };
    };
    const running = main(['screen'], sys, {
      screenViewer: viewer,
      interrupts: (handler) => {
        interrupt = handler;
        return () => {};
      },
    });
    await vi.waitFor(() => assert.ok(interrupt));
    interrupt();
    opening();
    assert.equal(await running, 0);
    assert.equal(v.close.mock.calls.length, 1);
    assert.deepEqual(sys.lines.out, ['화면 보기를 닫았습니다.']);
  });

  it('닫다 실패하면 기다리지 않고 알린다', async () => {
    const sys = fakeSys();
    writeConfig(sys);
    const v = fakeViewer();
    v.close.mockRejectedValueOnce(new Error('adb gone'));
    let interrupt!: () => void;
    const running = main(['screen'], sys, {
      screenViewer: v.screenViewer,
      interrupts: (handler) => {
        interrupt = handler;
        return () => {};
      },
    });
    await vi.waitFor(() => assert.ok(v.seen.driver));
    interrupt();
    assert.equal(await running, 1);
    assert.match(
      lastErr(sys),
      /화면 보기를 닫지 못했습니다: adb gone. adb가 켜진 채 남아 있을 수 있습니다/
    );
  });

  it('기본 부품: 진짜 화면 보기는 PATH의 scrcpy를 찾고, 진짜 신호 듣기는 끝나면 그만 듣는다', async () => {
    const sys = fakeSys({
      capture: (cmd) => (cmd === 'scrcpy' ? { ...bad(), missing: true } : null),
    });
    writeConfig(sys);
    assert.equal(await main(['screen'], sys), 1);
    assert.match(lastErr(sys), /scrcpy를 찾지 못했습니다/);

    const before = process.listenerCount('SIGINT');
    const v = fakeViewer();
    const ok2 = fakeSys();
    writeConfig(ok2);
    const running = main(['screen'], ok2, { screenViewer: v.screenViewer });
    await vi.waitFor(() =>
      assert.equal(process.listenerCount('SIGINT'), before + 1)
    );
    v.finish();
    assert.equal(await running, 0);
    assert.equal(process.listenerCount('SIGINT'), before);
  });

  it('설정이 없으면 화면을 찾기 전에 init을 안내한다', async () => {
    const sys = fakeSys();
    const v = fakeViewer();
    assert.equal(
      await main(['screen'], sys, { screenViewer: v.screenViewer }),
      1
    );
    assert.equal(v.seen.options, undefined);
  });

  it('processInterrupts: SIGINT·SIGTERM을 듣고, 돌려준 함수로 그만 듣는다', () => {
    const before = [
      process.listenerCount('SIGINT'),
      process.listenerCount('SIGTERM'),
    ];
    const handler = vi.fn();
    const stop = processInterrupts(handler);
    process.emit('SIGINT');
    process.emit('SIGTERM');
    assert.equal(handler.mock.calls.length, 2);
    stop();
    assert.deepEqual(
      [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')],
      before
    );
  });
});
