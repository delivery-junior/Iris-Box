import { it, vi } from 'vitest';
// test/vm-commands.test.mjs 를 옮겼다 (단언 그대로).
// vm 드라이버를 골랐을 때의 명령. 가짜 드라이버로 "무엇을 부르고 무엇을 보여 주는가"를 확인하고,
// 끝에서 main() 을 거쳐 실제 드라이버(가짜 sys)까지 한 번 이어 본다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from './helpers.ts';
import type { ExecResult, EnvValues, VmStatus } from '@iris-box/core/driver';
import { irisLogPoll, irisLogTail } from '@iris-box/core/driver';
import type { Check } from '@iris-box/core/host';
import {
  fakeApk,
  fakeKakaoApk,
  type FakeSystemOptions,
} from '@iris-box/testkit';
import { describeState, vmCommands as commands } from '../src/vm-commands.ts';
import {
  execAgent,
  fakeSys,
  isCli,
  missing,
  vmSys,
  writeConfig,
} from './helpers.ts';

// main() 을 거친 끝의 시험은 이미 설치된 QEMU(가짜 sys 의 PATH)로 켠다 — 앱 목록의 vm 항목을 비운다.
// 목록의 QEMU·게스트 이미지를 받아 쓰는 흐름은 core 의 test/driver/vm-tools.test.ts 가 본다.
vi.mock('../../core/src/artifacts/vm.ts', async (original) => ({
  ...(await original<object>()),
  QEMU_ARTIFACTS: [],
  GUEST_ARTIFACTS: [],
}));

const ENV: EnvValues = { IRIS_TOKEN: 'secret-token', IRIS_BOX_PORT: '3100' };
const okChecks: Check[] = [{ level: 'ok', title: 'QEMU', detail: 'v' }];

type ExecOpts = { input?: string | Buffer; timeoutMs?: number };
interface FakeDriver {
  log: unknown[];
  paths: { apk: string; apkMine: string };
  detect(env: EnvValues): Check[];
  isRunning(env: EnvValues): Promise<boolean>;
  prepare(env: EnvValues): Promise<void>;
  start(env: EnvValues): Promise<boolean>;
  stop(env: EnvValues): Promise<boolean>;
  status(env: EnvValues): Promise<VmStatus>;
  exec(
    env: EnvValues,
    argv: readonly string[],
    opts?: ExecOpts
  ): Promise<ExecResult>;
  guestExec(
    env: EnvValues,
    path: string,
    args: readonly string[],
    opts?: ExecOpts
  ): Promise<ExecResult>;
  upload(env: EnvValues, file: string, to: string): Promise<void>;
  backup?(env: EnvValues, file: string | undefined): Promise<string>;
  restore?(
    env: EnvValues,
    file: string | undefined,
    yes: boolean
  ): Promise<void>;
}
type Over = Partial<Omit<FakeDriver, 'log'>> & ThisType<FakeDriver>;
/** 옛 테스트처럼 아무 모양의 문맥으로 부른다 (가짜 드라이버·가짜 sys) */
type Loose = (ctx?: unknown, ...args: string[]) => Promise<number>;
type Name =
  | 'up'
  | 'down'
  | 'restart'
  | 'status'
  | 'logs'
  | 'iris-restart'
  | 'install-kakao'
  | 'build'
  | 'shell'
  | 'backup'
  | 'restore';
const vmCommands = commands as unknown as Record<Name, Loose>;
/** 가짜 드라이버가 적은 기록 한 줄 (배열) */
const entry = (log: unknown[], i: number) => log.at(i) as unknown[];
/** 읽기 전용 속성(isTTY, stdin, env)을 테스트에서 바꾼다 */
const set = (target: object, props: Record<string, unknown>) =>
  Object.assign(target, props);

/** 부른 순서를 적는 가짜 드라이버 */
function fakeDriver(
  over: Over = {},
  installed: [number, string] | null = null
): FakeDriver {
  const log: unknown[] = [];
  let kakao = installed;
  const driver: FakeDriver = {
    log,
    paths: {
      apk: '/nowhere/Iris-EX.apk',
      apkMine: '/nowhere/Iris-EX.apk.mine',
    },
    detect: () => okChecks,
    async isRunning() {
      return false;
    },
    async prepare() {
      log.push('prepare');
    },
    async start() {
      log.push('start');
      return true;
    },
    async stop() {
      log.push('stop');
      return true;
    },
    async status() {
      return { running: true, state: 'running' };
    },
    async exec(env, argv, opts) {
      log.push(['exec', argv, opts]);
      // install-kakao 가 묻는 것: 기기 값, 설치된 카카오톡(설치 스크립트가 성공하면 11.4.2), 지우기. 나머지 명령에는 빈 출력.
      const command = argv.at(-1) as string;
      const out = command.startsWith('getprop ro.product')
        ? 'arm64-v8a\n240\nko-KR'
        : command.startsWith('dumpsys')
          ? kakao
            ? `versionCode=${kakao[0]}\nversionName=${kakao[1]}`
            : ''
          : command === 'getprop init.svc.iris-ex'
            ? 'running'
            : command.startsWith('pm uninstall')
              ? 'Success'
              : '';
      return { ok: true, code: 0, out, err: '' };
    },
    async guestExec(env, path, args, opts) {
      log.push(['guest', path, args, opts]);
      if (path === '/bin/sh') kakao = [11_040_200, '11.4.2'];
      return { ok: true, code: 0, out: '', err: '' };
    },
    async upload(env, file, to) {
      log.push(['upload', file, to]);
    },
    ...over,
  };
  return driver;
}

function ctx(
  driverOver?: Over,
  sysOver?: FakeSystemOptions,
  installed: [number, string] | null = null
) {
  const sys = fakeSys(sysOver);
  const driver = fakeDriver(driverOver, installed);
  return {
    sys,
    driver,
    home: sys.home,
    loadEnv: () => ENV,
    endpoint: (env: EnvValues) => ({
      host: '127.0.0.1',
      port: env.IRIS_BOX_PORT,
    }),
  };
}

it('describeState: 게스트가 적은 상태를 사람이 읽을 글로', () => {
  assert.match(
    describeState('pulling redroid/redroid:14.0.0-latest'),
    /이미지를 다운로드하는 중 \(redroid\/redroid:14\.0\.0-latest\)/
  );
  assert.equal(
    describeState('error: could not pull x'),
    '오류: could not pull x'
  );
  assert.equal(describeState('starting'), '안드로이드 부팅 중');
  assert.equal(describeState('something-new'), 'something-new');
  assert.equal(describeState(''), '알 수 없음');
  assert.equal(describeState(), '알 수 없음');
});

it('up: 점검 → 준비 → 켜기', async () => {
  const c = ctx();
  assert.equal(await vmCommands.up(c), 0);
  assert.deepEqual(c.driver.log, ['prepare', 'start']);
  assert.match(c.sys.lines.out[0]!, /VM을 시작했습니다/);

  // 켜져 있으면 쓰고 있는 디스크를 건드리지 않도록 준비(prepare)도 하지 않는다.
  const again = ctx({
    async isRunning() {
      return true;
    },
  });
  assert.equal(await vmCommands.up(again), 0);
  assert.equal(again.sys.lines.out[0], '이미 실행 중입니다.');
  assert.deepEqual(again.driver.log, []);
});

it('up: 점검에서 불가가 나오면 준비하지 않고 이유를 보여 준다', async () => {
  const c = ctx({
    detect: () => [{ level: 'fail', title: 'QEMU', detail: '없음' }],
  });
  await assert.rejects(
    vmCommands.up(c),
    isCli(/vm 방식으로 실행할 수 없습니다/)
  );
  assert.match(c.sys.lines.out[0]!, /\[실패\] QEMU: 없음/);
  assert.deepEqual(c.driver.log, []);
});

it('down, restart', async () => {
  const c = ctx();
  assert.equal(await vmCommands.down(c), 0);
  assert.equal(c.sys.lines.out[0], 'VM을 중지했습니다.');
  const off = ctx({
    async stop() {
      return false;
    },
  });
  await vmCommands.down(off);
  assert.equal(off.sys.lines.out[0], '이미 중지되어 있습니다.');

  const r = ctx();
  assert.equal(await vmCommands.restart(r), 0);
  assert.deepEqual(r.driver.log, ['stop', 'prepare', 'start']);
});

it('status: 꺼져 있을 때, 아직 안드로이드가 뜨기 전', async () => {
  const off = ctx({
    async status() {
      return { running: false };
    },
  });
  assert.equal(await vmCommands.status(off), 0);
  assert.deepEqual(off.sys.lines.out, [
    'VM: 중지됨',
    'Iris-EX 주소: http://127.0.0.1:3100',
  ]);

  const pulling = ctx({
    async status() {
      return { running: true, state: 'pulling redroid/redroid:14.0.0-latest' };
    },
  });
  assert.equal(await vmCommands.status(pulling), 0);
  assert.equal(pulling.sys.lines.out[0], 'VM: 실행 중');
  assert.match(
    pulling.sys.lines.out[2]!,
    /상태: 안드로이드 이미지를 다운로드하는 중/
  );
  assert.equal(pulling.sys.lines.out.length, 3);
  assert.deepEqual(pulling.driver.log, []);
});

it('status: 안드로이드가 떠 있으면 부팅·카카오톡·Iris-EX를 보여 준다', async () => {
  const answers = {
    'getprop sys.boot_completed': '1',
    'dumpsys package com.kakao.talk | grep -m1 versionName':
      '    versionName=26.10.0',
    'ls /data/data/com.kakao.talk/databases 2>/dev/null | grep -c KakaoTalk.db':
      '2',
  };
  const exec = async (_env: EnvValues, argv: readonly string[]) => ({
    ok: true,
    code: 0,
    out: answers[argv[2] as keyof typeof answers],
    err: '',
  });
  const fetch = async () => ({
    ok: true,
    json: async () => ({
      name: 'Iris-EX',
      version: '0.1.0',
      realtime: { mode: 'inotify' },
    }),
  });
  const c = ctx({ exec }, { fetch });
  assert.equal(await vmCommands.status(c), 0);
  assert.deepEqual(c.sys.lines.out, [
    'VM: 실행 중',
    'Iris-EX 주소: http://127.0.0.1:3100',
    '상태: 안드로이드 실행 중',
    '안드로이드 부팅: 완료',
    '카카오톡: 설치됨 (26.10.0)',
    '카카오톡 DB: 있음',
    'Iris-EX: Iris-EX 0.1.0 · 감지 방식 inotify',
  ]);
  const call = c.sys.calls.find((k) => k.kind === 'fetch');
  assert.equal(call!.url, 'http://127.0.0.1:3100/ex/info');
  assert.equal(
    (call!.init!.headers as Record<string, string>).Authorization,
    'Bearer secret-token'
  );
});

it('status: 부팅 중 · 카카오톡 없음 · Iris-EX 응답 없음 / HTTP 오류 / realtime 없는 응답', async () => {
  const exec = async () => ({ ok: true, code: 0, out: '', err: '' });
  const quiet = ctx({ exec });
  await vmCommands.status(quiet);
  assert.deepEqual(quiet.sys.lines.out.slice(3), [
    '안드로이드 부팅: 진행 중',
    '카카오톡: 미설치 (iris-box install-kakao <apk>로 설치)',
    '카카오톡 DB: 없음 (로그인 필요)',
    'Iris-EX: 응답 없음',
  ]);

  const denied = ctx(
    { exec },
    { fetch: async () => ({ ok: false, status: 401 }) }
  );
  await vmCommands.status(denied);
  assert.equal(denied.sys.lines.out.at(-1), 'Iris-EX: HTTP 401');

  const old = ctx(
    { exec },
    {
      fetch: async () => ({
        ok: true,
        json: async () => ({ name: 'Iris', version: '1' }),
      }),
    }
  );
  await vmCommands.status(old);
  assert.equal(
    old.sys.lines.out.at(-1),
    'Iris-EX: Iris 1 · 감지 방식 undefined'
  );
});

it('logs: Iris-EX 로그 또는 logcat을 보여 주고 종료 코드를 그대로 돌려준다', async () => {
  const c = ctx({
    async exec(env, argv) {
      this.log.push(argv[2]);
      return { ok: true, code: 0, out: 'line 1\nline 2', err: '' };
    },
  });
  assert.equal(await vmCommands.logs(c), 0);
  assert.equal(await vmCommands.logs(c, '--android'), 0);
  assert.deepEqual(c.driver.log, [irisLogTail(), 'logcat -d -t 300']);
  assert.deepEqual(c.sys.lines.out, ['line 1\nline 2', 'line 1\nline 2']);

  const failing = ctx({
    async exec() {
      return { ok: false, code: 1, out: '', err: 'No such file' };
    },
  });
  assert.equal(await vmCommands.logs(failing), 1);
  assert.deepEqual(failing.sys.lines, { out: [], err: ['No such file'] });
});

it('iris-restart', async () => {
  const c = ctx();
  assert.equal(await vmCommands['iris-restart'](c), 0);
  assert.deepEqual(entry(c.driver.log, 0)[1], [
    '/system/bin/sh',
    '-c',
    'setprop ctl.restart iris-ex',
  ]);
  await assert.rejects(
    vmCommands['iris-restart'](
      ctx({
        async exec() {
          return { ok: false, code: 1, out: '', err: 'denied' };
        },
      })
    ),
    isCli(/denied/)
  );
  await assert.rejects(
    vmCommands['iris-restart'](
      ctx({
        async exec() {
          return { ok: false, code: 1, out: '', err: '' };
        },
      })
    ),
    isCli(/다시 시작하지 못했습니다/)
  );
});

it('install-kakao: 인자 검사', async () => {
  const c = ctx();
  await assert.rejects(
    vmCommands['install-kakao'](c),
    isCli(/설치 파일을 지정하세요/)
  );
  await assert.rejects(
    vmCommands['install-kakao'](c, join(c.sys.base, 'nope.apk')),
    isCli(/파일이 없습니다/)
  );
  assert.deepEqual(c.driver.log, []);
});

/** 로그에서 게스트로 올린 것과 마지막 설치 스크립트 */
const uploads = (log: unknown[]) =>
  (log as unknown[][]).filter((l) => l[0] === 'upload').map((l) => l.slice(1));
const installScript = (log: unknown[]) =>
  (
    (log as unknown[][]).findLast(
      (l) => l[0] === 'guest' && l[1] === '/bin/sh'
    )![2] as string[]
  )[1]!;

it('install-kakao: APK 하나 — 게스트로 올린 뒤 크기를 알려 주고 pm 세션에 흘려 넣는다', async () => {
  const c = ctx();
  const apk = join(c.sys.base, "Kakao Talk'; rm -rf $HOME.apk");
  const data = fakeKakaoApk();
  writeFileSync(apk, data);
  assert.equal(await vmCommands['install-kakao'](c, apk), 0);
  assert.deepEqual(uploads(c.driver.log), [
    [apk, '/var/lib/iris-box/tmp/kakao-0.apk'],
  ]);
  const guest = (c.driver.log as unknown[][]).find((l) => l[0] === 'guest');
  assert.deepEqual(guest, [
    'guest',
    '/bin/mkdir',
    ['-p', '/var/lib/iris-box/tmp'],
    undefined,
  ]);
  const script = installScript(c.driver.log);
  assert.match(
    script,
    new RegExp(
      `^session=\\$\\(/usr/local/bin/iris-android /system/bin/sh -c 'pm install-create -r -S ${data.length}' \\| sed -n `
    )
  );
  assert.ok(
    script.includes(
      `pm install-write -S ${data.length} '"$session"' part0.apk -' < /var/lib/iris-box/tmp/kakao-0.apk`
    )
  );
  assert.ok(
    script.endsWith(
      `pm install-commit '"$session"''; rc=$?; rm -f /var/lib/iris-box/tmp/kakao-*.apk; exit $rc`
    )
  );
  assert.ok(
    !script.includes('Kakao Talk'),
    '사용자가 준 파일 이름은 셸 문자열에 들어가지 않는다'
  );
  const last = (c.driver.log as unknown[][]).findLast((l) => l[0] === 'guest')!;
  assert.equal((last[3] as ExecOpts).timeoutMs, 600_000);
  assert.equal(
    c.sys.lines.out[0],
    '카카오톡 11.4.2 (11040200)을(를) 설치합니다.'
  );
  assert.equal(
    c.sys.lines.out[1],
    `올리는 중: ${"Kakao Talk'; rm -rf $HOME.apk"}`
  );
  assert.match(c.sys.lines.out.at(-2)!, /서브로 사용하기/);
});

it('install-kakao: 여러 파일은 이 기기에 맞는 분할만 한 세션으로 설치한다', async () => {
  const c = ctx();
  const files = (
    [
      ['base.apk', undefined],
      ['split_config.arm64_v8a.apk', 'config.arm64_v8a'],
      ['split_config.x86_64.apk', 'config.x86_64'],
    ] as const
  ).map(([n, split]) => {
    const f = join(c.sys.base, n);
    writeFileSync(f, fakeKakaoApk(11_040_200, '11.4.2', split));
    return f;
  });
  assert.equal(await vmCommands['install-kakao'](c, ...files), 0);
  assert.deepEqual(uploads(c.driver.log), [
    [files[0], '/var/lib/iris-box/tmp/kakao-0.apk'],
    [files[1], '/var/lib/iris-box/tmp/kakao-1.apk'],
  ]);
  const script = installScript(c.driver.log);
  assert.match(script, /&& \[ -n "\$session" \] &&/);
  assert.ok(
    script.includes(`part1.apk -' < /var/lib/iris-box/tmp/kakao-1.apk`)
  );
  assert.ok(!script.includes('part2.apk'));
});

it('install-kakao: 설치가 실패하면 pm의 출력을 보여 준다', async () => {
  const apk = (c: ReturnType<typeof ctx>) => {
    const f = join(c.sys.base, 'k.apk');
    writeFileSync(f, fakeKakaoApk());
    return f;
  };
  const failing = (r: ExecResult): Over => ({
    async guestExec(_env, path) {
      return path === '/bin/sh' ? r : { ok: true, code: 0, out: '', err: '' };
    },
  });
  const a = ctx(
    failing({
      ok: false,
      code: 1,
      out: 'Failure [INSTALL_FAILED_INVALID_APK]',
      err: '',
    })
  );
  await assert.rejects(
    vmCommands['install-kakao'](a, apk(a)),
    isCli(/설치에 실패했습니다: Failure \[INSTALL_FAILED_INVALID_APK\]/)
  );
  const b = ctx(failing({ ok: false, code: 1, out: '', err: 'no container' }));
  await assert.rejects(
    vmCommands['install-kakao'](b, apk(b)),
    isCli(/no container/)
  );
});

it('install-kakao: 카카오톡이 아닌 APK는 올리기 전에 거절한다', async () => {
  const c = ctx();
  const f = join(c.sys.base, 'other.apk');
  writeFileSync(f, fakeApk({ package: 'org.example' }));
  await assert.rejects(
    vmCommands['install-kakao'](c, f),
    isCli(/카카오톡\(com\.kakao\.talk\) 설치 파일이 아닙니다/)
  );
  assert.deepEqual(uploads(c.driver.log), []);
  assert.ok(!c.sys.lines.out.some((l) => l.includes('설치했습니다')));
});

it('install-kakao: 낮은 버전은 --yes 가 있어야 Iris-EX를 멈추고 삭제 후 다시 설치한다', async () => {
  const write = (c: ReturnType<typeof ctx>) => {
    const f = join(c.sys.base, 'k.apk');
    writeFileSync(f, fakeKakaoApk());
    return f;
  };
  const no = ctx(undefined, undefined, [11_050_000, '11.5.0']);
  await assert.rejects(
    vmCommands['install-kakao'](no, write(no)),
    isCli(/계속하려면 --yes를 붙이세요/)
  );
  assert.deepEqual(uploads(no.driver.log), []);

  const yes = ctx(undefined, undefined, [11_050_000, '11.5.0']);
  assert.equal(
    await vmCommands['install-kakao']({ ...yes, yes: true }, write(yes)),
    0
  );
  const steps = (yes.driver.log as unknown[][])
    .map((l) =>
      l[0] === 'exec'
        ? (l[1] as string[]).at(-1)
        : l[0] === 'guest' && l[1] === '/bin/sh'
          ? 'install'
          : undefined
    )
    .filter((x) =>
      [
        'setprop ctl.stop iris-ex',
        'pm uninstall com.kakao.talk',
        'install',
        'setprop ctl.start iris-ex',
      ].includes(x as string)
    );
  assert.deepEqual(steps, [
    'setprop ctl.stop iris-ex',
    'pm uninstall com.kakao.talk',
    'install',
    'setprop ctl.start iris-ex',
  ]);
  assert.ok(
    yes.sys.lines.out.includes(
      "카카오톡을 다시 설치했습니다. 'iris-box screen'으로 화면을 열어 다시 로그인하세요."
    )
  );
});

it('build: 얹을 Iris-EX APK를 바꾸거나, 받아 둔 것을 지운다', async () => {
  const c = ctx();
  c.driver.paths.apk = join(c.sys.home, 'Iris-EX.apk');
  c.driver.paths.apkMine = join(c.sys.home, 'Iris-EX.apk.mine');
  const mine = join(c.sys.base, 'mine.apk');
  writeFileSync(mine, 'MINE');
  assert.equal(await vmCommands.build(c, mine), 0);
  assert.equal(readFileSync(c.driver.paths.apk, 'utf8'), 'MINE');
  // 사용자가 고른 APK 라는 표시 — 켤 때 고정 판과 다르다고 바꾸지 않는다
  assert.ok(existsSync(c.driver.paths.apkMine));
  assert.match(c.sys.lines.out[0]!, /APK를 교체했습니다/);
  assert.equal(await vmCommands.build(c), 0);
  assert.equal(existsSync(c.driver.paths.apk), false);
  assert.equal(existsSync(c.driver.paths.apkMine), false);
  await assert.rejects(
    vmCommands.build(c, join(c.sys.base, 'nope.apk')),
    isCli(/파일이 없습니다/)
  );
});

it('shell: 터미널이면 아직 없다고, 파이프면 표준 입력을 안드로이드 셸로 실행한다', async () => {
  const tty = ctx();
  await assert.rejects(
    vmCommands.shell(tty),
    isCli(
      /아직 대화형 셸이 없습니다.*echo "getprop ro.product.model" \| iris-box shell/
    )
  );
  assert.deepEqual(tty.driver.log, []);

  const piped = ctx({
    async exec(env, argv, opts) {
      piped.driver.log.push([argv, opts!.input]);
      return { ok: false, code: 3, out: 'SM-T970', err: 'warn' };
    },
  });
  set(piped.sys, { isTTY: false });
  set(piped.sys, {
    stdin: [Buffer.from('getprop ro.product.model\r\n'), 'exit 3\n'],
  });
  assert.equal(await vmCommands.shell(piped), 3);
  assert.deepEqual(piped.driver.log, [
    [['/system/bin/sh'], 'getprop ro.product.model\nexit 3\n'],
  ]);
  assert.deepEqual(
    [piped.sys.lines.out, piped.sys.lines.err],
    [['SM-T970'], ['warn']]
  );

  const quiet = ctx();
  set(quiet.sys, { isTTY: false });
  set(quiet.sys, { stdin: [] });
  assert.equal(await vmCommands.shell(quiet), 0);
  assert.deepEqual([quiet.sys.lines.out, quiet.sys.lines.err], [[], []]);
});

it('backup · restore: 드라이버에 넘기고 끝난 뒤 안내한다 (restore는 --yes를 그대로 넘긴다)', async () => {
  const calls: unknown[] = [];
  const c = {
    ...ctx({
      backup: async (env: EnvValues, file: string | undefined) => {
        calls.push(['backup', env, file]);
        return `/abs/${file}`;
      },
      restore: async (env: EnvValues, file: string | undefined, yes: boolean) =>
        void calls.push(['restore', env, file, yes]),
    } as Over),
    yes: true,
  };
  assert.equal(await vmCommands.backup(c, 'b.tar'), 0);
  assert.equal(await vmCommands.restore(c, 'b.tar'), 0);
  assert.deepEqual(calls, [
    ['backup', ENV, 'b.tar'],
    ['restore', ENV, 'b.tar', true],
  ]);
  assert.deepEqual(c.sys.lines.out, [
    '백업: /abs/b.tar',
    '이 파일에는 카카오톡 로그인 정보가 그대로 들어 있습니다. 안전한 곳에 두세요.',
    '복원했습니다. `iris-box status`로 확인하세요.',
  ]);
});

it('logs -f: 새 줄을 이어서 보여 준다 (Iris-EX 로그와 logcat 모두, 멈출 때까지)', async () => {
  // 세 번째 물음에서 VM 이 끊긴 것처럼 던져 끝없는 흘려 읽기를 멈춘다
  const gone = new Error('끊김');
  const answers: (string | Error)[] = [
    'w 77 2\na\nb',
    'w 77 3\nc',
    gone,
    '2026-12-07 10:00:00.001 1 1 I t: x\n2026-12-07 10:00:00.002 1 1 I t: y',
    gone,
  ];
  const scripts: string[] = [];
  const c = ctx({
    async exec(env, argv) {
      scripts.push(argv[2] as string);
      const answer = answers[scripts.length - 1] as string | Error;
      if (answer instanceof Error) throw answer;
      return { ok: true, code: 0, out: answer, err: '' };
    },
  });
  await assert.rejects(vmCommands.logs(c, '-f'), /끊김/);
  assert.deepEqual(c.sys.lines.out, ['a', 'b', 'c']);
  assert.equal(scripts[0], irisLogPoll({}));
  await assert.rejects(vmCommands.logs(c, '--android', '--follow'), /끊김/);
  assert.deepEqual(c.sys.lines.out.slice(3), [
    '2026-12-07 10:00:00.001 1 1 I t: x',
    '2026-12-07 10:00:00.002 1 1 I t: y',
  ]);
  assert.equal(scripts[3], 'logcat -d -v year -t 300');
});

// ── main() 을 거쳐: 드라이버 고르기 ─────────────────────────────────────────────

it('main: 알 수 없는 드라이버 이름은 오류 (명령줄 · 환경변수)', async () => {
  const sys = vmSys();
  assert.equal(await main(['up', '--driver', 'docker'], sys), 1);
  assert.match(sys.lines.err[0]!, /오류: 알 수 없는 실행 방식입니다: docker/);
  writeConfig(sys);
  set(sys.env, { IRIS_BOX_DRIVER: 'nope' });
  assert.equal(await main(['status'], sys), 1);
  assert.match(sys.lines.err[1]!, /알 수 없는 실행 방식입니다: nope/);
});

it('main: mcp의 인자는 건드리지 않는다 (--driver를 떼어 내지 않는다)', async () => {
  const sys = vmSys();
  writeConfig(sys);
  const code = await main(['mcp', '--driver', 'docker'], sys);
  assert.equal(code, 1);
  assert.ok(
    !sys.lines.err.join('\n').includes('알 수 없는 드라이버'),
    'mcp가 자기 옵션으로 읽고 스스로 판단한다'
  );
});

it('main: init --driver vm은 설정에 남기고, 그 뒤로는 옵션 없이도 vm 방식를 쓴다', async () => {
  const sys = vmSys({ agent: execAgent(() => ({ out: 'starting' })) });
  assert.equal(await main(['init', '--driver', 'vm'], sys), 0);
  assert.match(
    readFileSync(join(sys.home, '.env'), 'utf8'),
    /^IRIS_BOX_DRIVER=vm$/m
  );

  assert.equal(await main(['up'], sys), 0);
  const spawn = sys.calls.find((c) => c.kind === 'spawn');
  assert.equal(spawn!.cmd, 'qemu-system-x86_64');
  assert.ok(
    !sys.calls.some(
      (c) =>
        c.cmd === 'docker' && c.args![0] === 'compose' && c.args!.includes('up')
    ),
    'docker compose로 띄우지 않는다'
  );
  assert.ok(
    readFileSync(join(sys.vmDir, 'payload.tar'), 'latin1').includes(
      'IRIS_TOKEN='
    )
  );
  assert.ok(
    !sys.lines.out
      .join('\n')
      .includes(
        readFileSync(join(sys.home, '.env'), 'utf8').match(
          /IRIS_TOKEN=(\w+)/
        )![1]!
      ),
    '토큰을 화면에 찍지 않는다'
  );

  assert.equal(await main(['status'], sys), 0);
  // 처음 켤 때 고른 빈 포트가 설정에 남고, 상태가 그 주소를 보여 준다
  assert.deepEqual(sys.lines.out.slice(-3), [
    'VM: 실행 중',
    'Iris-EX 주소: http://127.0.0.1:41000 (자동 선택된 포트)',
    '상태: 안드로이드 부팅 중',
  ]);

  // 공통 명령(token)은 그대로 동작하고, --driver direct 로 그때만 바꿀 수 있다.
  assert.equal(await main(['token'], sys), 0);
  assert.equal(await main(['status', '--driver=direct'], sys), 0);
  assert.match(sys.lines.out.at(-1)!, /^Iris-EX: /);
});

it('main: --driver vm과 환경변수로도 고를 수 있다', async () => {
  const sys = vmSys();
  writeConfig(sys);
  assert.equal(await main(['status', '--driver', 'vm'], sys), 0);
  assert.equal(sys.lines.out.at(-2), 'VM: 중지됨');
  set(sys.env, { IRIS_BOX_DRIVER: 'vm' });
  assert.equal(await main(['down'], sys), 0);
  assert.equal(sys.lines.out.at(-1), '이미 중지되어 있습니다.');
  assert.equal(await main(['shell'], sys), 1);
  assert.match(
    sys.lines.err.at(-1)!,
    /오류: vm 방식 시제품에는 아직 대화형 셸이 없습니다/
  );
});

it('doctor: binder가 없고 VM을 띄울 수 있으면 vm을 권하고 고르는 방법을 알려 준다', async () => {
  const sys = vmSys();
  sys.fs.readFileSync = () => {
    throw new Error('ENOENT');
  }; // /proc/filesystems 에 binder 없음
  sys.fs.existsSync = (p) => p === '/dev/kvm';
  assert.equal(await main(['doctor'], sys), 0);
  assert.match(sys.lines.out[1]!, /\[실패\] binder/);
  assert.match(sys.lines.out[3]!, /\[정상\] 가상화 가속: KVM/);
  assert.match(sys.lines.out[5]!, /권장: vm —/);
  assert.match(sys.lines.out[6]!, /iris-box init --driver vm/);
});

it('doctor: 설정에 적어 둔 게스트 이미지 위치를 따른다', async () => {
  const sys = vmSys({
    guest: false,
    capture: (cmd) => (cmd.startsWith('qemu') ? missing() : null),
  });
  writeConfig(
    sys,
    `IRIS_BOX_VM_GUEST=${join(sys.base, 'elsewhere')}\nIRIS_TOKEN=x\n`
  );
  assert.equal(await main(['doctor'], sys), 0);
  assert.match(
    sys.lines.out[3]!,
    /elsewhere에 vmlinuz, initramfs, rootfs\.qcow2이\(가\) 없습니다/
  );
  assert.match(sys.lines.out[5]!, /권장: direct/);
});
