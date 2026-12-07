// 옛 CLI(lib/cli.mjs)와 새 CLI(packages/cli)를 같은 가짜 실행 환경에서 같은 명령으로 돌리는 대본.
// 시나리오마다 새 가짜 System(임시 폴더)을 만들고, 종료 코드·표준 출력·표준 오류·바깥으로 나간 호출(docker·QEMU 인자,
// 표준 입력으로 넘긴 내용, 내려받기 주소, 기다린 시간, 붙은 소켓)을 기록한다. 임시 폴더 경로는 <base> 로 바꾼다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { CaptureResult, HostSystem } from '@iris-box/core';
import {
  bad,
  createFakeSystem,
  createVmSystem,
  execAgent,
  missing,
  ok,
  ourQmp,
  writeConfig,
  type FakeSystem,
  type FakeSystemOptions,
  type VmSysOptions,
} from '@iris-box/testkit';

/** 옛 것과 새 것이 같은 모양: main(argv, sys) → 종료 코드 */
export type Main = (argv: string[], sys: HostSystem) => Promise<number>;

export interface Scenario {
  name: string;
  argv: string[];
  /** 기본은 direct 용 가짜 System. vm 이면 QEMU 쪽 가짜까지 */
  vm?: VmSysOptions;
  /** 상태가 있는 가짜(몇 번째 호출인지 세는 것)는 돌릴 때마다 새로 만들도록 함수로 준다 */
  sys?: FakeSystemOptions | (() => FakeSystemOptions);
  /** 명령 전에 설정 파일·입력 파일을 만든다 */
  setup?: (sys: FakeSystem) => void;
  /** 명령 뒤에 남은 파일 가운데 기록할 것 (base 기준 상대 경로) */
  files?: string[];
}

export interface Outcome {
  name: string;
  code: number | string;
  out: string[];
  err: string[];
  calls: unknown[];
  files: Record<string, string | null>;
}

const CONFIG =
  'IRIS_BOX_IMAGE=iris-box:local\nIRIS_BOX_NAME=box1\nIRIS_BOX_BIND=127.0.0.1\nIRIS_BOX_PORT=3000\nIRIS_TOKEN=secret-token\n';
const config =
  (text = CONFIG) =>
  (sys: FakeSystem) =>
    writeConfig(sys, text);
const withFile =
  (name: string, body: string, text = CONFIG) =>
  (sys: FakeSystem) => {
    writeConfig(sys, text);
    writeFileSync(join(sys.base, name), body);
  };

const inspect =
  (running: boolean) => (_cmd: string, args: readonly string[]) =>
    args[0] === 'inspect' ? ok(String(running)) : null;
const stopped = inspect(false);
const shellOf = (args: readonly string[]) => String(args.at(-1));

/** 켜진 컨테이너 안의 안드로이드가 답하는 docker exec */
const android =
  (answers: Record<string, CaptureResult>) =>
  (_cmd: string, args: readonly string[]): CaptureResult | null => {
    if (args[0] === 'inspect') return ok('true');
    if (args[0] !== 'exec') return null;
    const sh = shellOf(args);
    for (const [prefix, r] of Object.entries(answers))
      if (sh.startsWith(prefix)) return r;
    return null;
  };

const irisInfo = async () => ({
  ok: true,
  status: 200,
  json: async () => ({
    name: 'Iris-EX',
    version: '0.36',
    realtime: { mode: 'inotify' },
  }),
});

const stateAgent = (state: string, answers: Record<string, string> = {}) =>
  execAgent((path, args) =>
    path === '/bin/cat'
      ? { out: state }
      : { out: answers[String(args.at(-1))] ?? '' }
  );

const vmRunning = (sys: FakeSystem) => {
  writeConfig(sys, `${CONFIG}IRIS_BOX_DRIVER=vm\n`);
  mkdirSync(join(sys.home, 'vm'), { recursive: true });
  writeFileSync(join(sys.home, 'vm', 'qemu.pid'), '4242\n');
};

export const SCENARIOS: Scenario[] = [
  // ── 공통 ──
  { name: 'help', argv: ['help'] },
  { name: 'no args', argv: [] },
  { name: '--yes only', argv: ['--yes'] },
  { name: 'unknown command', argv: ['nope'] },
  { name: 'prototype name', argv: ['constructor'] },
  { name: 'bad --driver', argv: ['up', '--driver', 'docker'] },
  { name: 'empty --driver', argv: ['status', '--driver='] },
  {
    name: 'bad IRIS_BOX_DRIVER',
    argv: ['status'],
    sys: { env: { IRIS_BOX_DRIVER: 'qemu' } },
    setup: config(),
  },
  { name: 'no config', argv: ['status'] },
  {
    name: 'init fresh',
    argv: ['init'],
    files: ['home/.env:keys'],
  },
  {
    name: 'init keeps token, --driver vm',
    argv: ['init', '--driver', 'vm'],
    setup: config('IRIS_TOKEN=keep\nIRIS_BOX_PORT=3100\n'),
    files: ['home/.env'],
  },
  { name: 'token', argv: ['token'], setup: config() },
  {
    name: 'token missing',
    argv: ['token'],
    setup: config('IRIS_BOX_PORT=1\n'),
  },
  {
    name: 'open 0.0.0.0',
    argv: ['open'],
    setup: config('IRIS_BOX_BIND=0.0.0.0\nIRIS_BOX_PORT=3100\nIRIS_TOKEN=x\n'),
  },
  {
    name: 'bot',
    argv: ['bot', 'my-bot'],
    setup: config(),
  },
  { name: 'bot no dir', argv: ['bot'], setup: config() },
  {
    name: 'bot fails',
    argv: ['bot', 'x'],
    sys: { run: () => 9 },
    setup: config(),
  },
  { name: 'mcp --help', argv: ['mcp', '--help'] },
  { name: 'mcp no address', argv: ['mcp'] },
  { name: 'mcp --token', argv: ['mcp', '--token', 'abc'] },
  { name: 'mcp keeps --driver', argv: ['mcp', '--driver', 'docker'] },

  // ── doctor ──
  { name: 'doctor direct ok', argv: ['doctor'] },
  {
    name: 'doctor no docker',
    argv: ['doctor'],
    sys: { capture: () => missing() },
  },
  {
    name: 'doctor vm recommended',
    argv: ['doctor'],
    vm: {},
    setup: (sys) => {
      Object.assign(sys.fs, {
        readFileSync: () => {
          throw new Error('ENOENT');
        },
        existsSync: (p: string) => p === '/dev/kvm',
      });
    },
  },
  {
    name: 'doctor none',
    argv: ['doctor'],
    vm: {
      platform: 'freebsd',
      capture: (cmd) => (cmd === 'docker' ? missing() : null),
    },
  },

  // ── direct ──
  {
    name: 'build with apk',
    argv: ['build', '<base>/mine.apk'],
    setup: withFile('mine.apk', 'MINE'),
    files: ['root/image/Iris-EX.apk'],
  },
  {
    name: 'build missing apk',
    argv: ['build', '<base>/none.apk'],
    setup: config(),
  },
  {
    name: 'build without apk (download)',
    argv: ['build'],
    sys: { fetch: async () => ({ ok: false, status: 404 }) },
    setup: config(),
  },
  { name: 'up', argv: ['up'], setup: config() },
  {
    name: 'up retries token',
    argv: ['up'],
    sys: () => {
      let n = 0;
      return {
        capture: (_cmd: string, args: readonly string[]) =>
          args[0] === 'exec' && args[1] === '-i' && ++n < 3
            ? bad('exec failed: no such file or directory')
            : null,
      };
    },
    setup: config(),
  },
  {
    name: 'up token fails',
    argv: ['up'],
    sys: {
      capture: (_cmd, args) =>
        args[0] === 'exec' && args[1] === '-i' ? bad('') : null,
    },
    setup: config(),
  },
  {
    name: 'up host fails',
    argv: ['up'],
    sys: {
      capture: (_cmd, args) =>
        args[0] === 'info' ? bad('Cannot connect to the Docker daemon') : null,
    },
    setup: config(),
  },
  {
    name: 'up 0.0.0.0',
    argv: ['up'],
    setup: config('IRIS_BOX_BIND=0.0.0.0\nIRIS_TOKEN=t\n'),
  },
  {
    name: 'doctor 0.0.0.0',
    argv: ['doctor'],
    vm: {},
    setup: config('IRIS_BOX_BIND=0.0.0.0\nIRIS_TOKEN=t\n'),
  },
  {
    name: 'up compose fails',
    argv: ['up'],
    sys: { run: () => 1 },
    setup: config(),
  },
  { name: 'up no token', argv: ['up'], setup: config('IRIS_BOX_PORT=3000\n') },
  { name: 'down running', argv: ['down'], setup: config() },
  {
    name: 'down shutdown request fails',
    argv: ['down'],
    sys: {
      capture: (_cmd, args) => (args[1] === '-d' ? bad('x') : null),
    },
    setup: config(),
  },
  {
    name: 'down stopped',
    argv: ['down'],
    sys: { capture: stopped },
    setup: config(),
  },
  { name: 'restart', argv: ['restart'], setup: config() },
  {
    name: 'restart stop fails',
    argv: ['restart'],
    sys: { run: () => 5 },
    setup: config(),
  },
  {
    name: 'status off',
    argv: ['status'],
    sys: { capture: stopped },
    setup: config(),
  },
  {
    name: 'status on',
    argv: ['status'],
    sys: {
      capture: android({
        getprop: ok('1'),
        dumpsys: ok('versionName=26.10.0'),
        'ls ': ok('2'),
      }),
      fetch: irisInfo,
    },
    setup: config(),
  },
  {
    name: 'status booting, iris 401',
    argv: ['status'],
    sys: {
      capture: android({ getprop: ok(''), dumpsys: ok(''), 'ls ': bad('x') }),
      fetch: async () => ({ ok: false, status: 401 }),
    },
    setup: config(),
  },
  {
    name: 'install-kakao single',
    argv: ['install-kakao', '<base>/k.apk'],
    setup: withFile('k.apk', 'x'.repeat(1234)),
  },
  {
    name: 'install-kakao split',
    argv: ['install-kakao', '<base>/a.apk', '<base>/b.apk'],
    sys: {
      capture: (_cmd, args) => {
        const sh = args[0] === 'exec' ? shellOf(args) : '';
        if (sh.startsWith('pm install-create'))
          return ok('Success: created install session [42]');
        if (sh.startsWith('pm install-commit')) return ok('Success');
        return null;
      },
    },
    setup: (sys) => {
      writeConfig(sys);
      writeFileSync(join(sys.base, 'a.apk'), 'a'.repeat(10));
      writeFileSync(join(sys.base, 'b.apk'), 'b'.repeat(20));
    },
  },
  {
    name: 'install-kakao not kakao',
    argv: ['install-kakao', '<base>/k.apk'],
    sys: {
      capture: (_cmd, args) =>
        args[0] === 'exec' && shellOf(args).startsWith('pm list')
          ? ok('')
          : null,
    },
    setup: withFile('k.apk', 'k'),
  },
  {
    name: 'install-kakao no files',
    argv: ['install-kakao'],
    setup: config(),
  },
  {
    name: 'install-kakao stopped',
    argv: ['install-kakao', '<base>/k.apk'],
    sys: { capture: stopped },
    setup: withFile('k.apk', 'k'),
  },
  {
    name: 'install-kakao pm fails',
    argv: ['install-kakao', '<base>/k.apk'],
    sys: { pipeFile: () => 1 },
    setup: withFile('k.apk', 'k'),
  },
  { name: 'logs', argv: ['logs'], setup: config() },
  { name: 'logs --android', argv: ['logs', '--android'], setup: config() },
  {
    name: 'logs stopped',
    argv: ['logs'],
    sys: { capture: stopped },
    setup: config(),
  },
  { name: 'shell tty', argv: ['shell'], setup: config() },
  {
    name: 'shell pipe',
    argv: ['shell'],
    sys: { props: { isTTY: false } },
    setup: config(),
  },
  { name: 'iris-restart', argv: ['iris-restart'], setup: config() },
  {
    name: 'iris-restart fails',
    argv: ['iris-restart'],
    sys: { capture: android({ setprop: bad('denied') }) },
    setup: config(),
  },
  {
    name: 'backup',
    argv: ['backup', '<base>/b.tar'],
    sys: () => {
      let running = true;
      return {
        capture: (_cmd: string, args: readonly string[]) => {
          if (args[0] !== 'inspect') return null;
          const r = ok(String(running));
          running = false;
          return r;
        },
      };
    },
    setup: config(),
  },
  {
    name: 'backup no volume',
    argv: ['backup', '<base>/b.tar'],
    sys: {
      capture: (_cmd, args) =>
        args[0] === 'volume' ? bad('no such volume') : null,
    },
    setup: config(),
  },
  {
    name: 'backup exists',
    argv: ['backup', '<base>/b.tar'],
    setup: withFile('b.tar', ''),
  },
  { name: 'backup no name', argv: ['backup'], setup: config() },
  {
    name: 'restore without --yes',
    argv: ['restore', '<base>/b.tar'],
    setup: withFile('b.tar', ''),
  },
  {
    name: 'restore --yes',
    argv: ['restore', '<base>/b.tar', '--yes'],
    setup: withFile('b.tar', ''),
  },
  {
    name: 'restore create fails',
    argv: ['--yes', 'restore', '<base>/b.tar'],
    sys: { run: (_cmd, args) => (args.includes('create') ? 1 : 0) },
    setup: withFile('b.tar', ''),
  },

  // ── vm ──
  {
    name: 'vm up (first run)',
    argv: ['up', '--driver', 'vm'],
    vm: { agent: execAgent(() => ({ out: 'starting' })) },
    setup: config(),
  },
  {
    name: 'vm up 0.0.0.0',
    argv: ['up', '--driver', 'vm'],
    vm: { agent: execAgent(() => ({ out: 'starting' })) },
    setup: config(`${CONFIG}IRIS_BOX_BIND=0.0.0.0\n`),
  },
  {
    name: 'vm up already running',
    argv: ['up'],
    vm: { agent: execAgent(() => ({})) },
    setup: vmRunning,
  },
  {
    name: 'vm up cannot',
    argv: ['up', '--driver=vm'],
    vm: { kvm: 'none' },
    setup: config(),
  },
  {
    name: 'vm status pulling',
    argv: ['status'],
    vm: { agent: stateAgent('pulling redroid/redroid:14.0.0-latest') },
    setup: vmRunning,
  },
  {
    name: 'vm status running',
    argv: ['status'],
    vm: {
      agent: stateAgent('running', {
        'getprop sys.boot_completed': '1',
        'dumpsys package com.kakao.talk | grep -m1 versionName':
          'versionName=26.10.0',
      }),
      fetch: irisInfo,
    },
    setup: vmRunning,
  },
  {
    name: 'vm status off',
    argv: ['status', '--driver', 'vm'],
    vm: {},
    setup: config(),
  },
  {
    name: 'vm down',
    argv: ['down'],
    vm: { agent: execAgent(() => ({})), alive: (_pid, n) => n < 2 },
    setup: vmRunning,
  },
  {
    name: 'vm logs',
    argv: ['logs', '--android'],
    vm: { agent: execAgent(() => ({ out: 'L1\nL2', err: 'warn', code: 3 })) },
    setup: vmRunning,
  },
  {
    name: 'vm shell pipe',
    argv: ['shell'],
    vm: { agent: execAgent((_p, _a, input) => ({ out: `ran:${input}` })) },
    setup: (sys) => {
      vmRunning(sys);
      Object.assign(sys, {
        isTTY: false,
        stdin: Readable.from(['getprop ro.product.model\r\n']),
      });
    },
  },
  { name: 'vm shell tty', argv: ['shell'], vm: {}, setup: vmRunning },
  {
    name: 'vm build apk',
    argv: ['build', '<base>/mine.apk'],
    vm: {},
    setup: (sys) => {
      vmRunning(sys);
      writeFileSync(join(sys.base, 'mine.apk'), 'MINE');
    },
    files: ['home/Iris-EX.apk'],
  },
  {
    name: 'vm build reset',
    argv: ['build'],
    vm: {},
    setup: vmRunning,
    files: ['home/Iris-EX.apk'],
  },
  { name: 'vm backup', argv: ['backup', 'x.tar'], vm: {}, setup: vmRunning },
  { name: 'vm restore', argv: ['restore', 'x.tar'], vm: {}, setup: vmRunning },
  {
    name: 'vm iris-restart',
    argv: ['iris-restart'],
    vm: { agent: execAgent(() => ({ code: 1, err: 'denied' })) },
    setup: vmRunning,
  },
  {
    name: 'vm install-kakao',
    argv: ['install-kakao', '<base>/k.apk'],
    vm: {
      agent: execAgent(
        (_p, args) =>
          args.at(-1) === 'pm list packages com.kakao.talk'
            ? { out: 'package:com.kakao.talk' }
            : {},
        {
          'guest-file-open': () => 1,
          'guest-file-write': (a: { 'buf-b64': string }) => ({
            count: Buffer.from(a['buf-b64'], 'base64').length,
          }),
          'guest-file-close': () => ({}),
        }
      ),
      qmp: ourQmp(),
    },
    setup: (sys) => {
      vmRunning(sys);
      writeFileSync(join(sys.base, 'k.apk'), 'K'.repeat(77));
    },
  },
  {
    name: 'vm restart',
    argv: ['restart'],
    vm: {
      agent: execAgent(() => ({})),
      alive: (_pid, n) => n !== 1,
    },
    setup: vmRunning,
  },
];

const clean =
  (base: string) =>
  (value: unknown): unknown =>
    JSON.parse(JSON.stringify(value ?? null).replaceAll(base, '<base>'));

/** 시나리오 하나를 돌려 기록한다 */
export async function runScenario(
  main: Main,
  scenario: Scenario
): Promise<Outcome> {
  const options =
    typeof scenario.sys === 'function' ? scenario.sys() : scenario.sys;
  const sys: FakeSystem = scenario.vm
    ? createVmSystem(scenario.vm)
    : createFakeSystem(options);
  try {
    scenario.setup?.(sys);
    const argv = scenario.argv.map((a) => a.replaceAll('<base>', sys.base));
    let code: number | string;
    try {
      code = await main(argv, sys);
    } catch (e) {
      code = `throws: ${(e as Error).message}`;
    }
    const tidy = clean(sys.base);
    const files: Record<string, string | null> = {};
    for (const spec of scenario.files ?? []) {
      const [rel, mode] = spec.split(':') as [string, string | undefined];
      const path = join(sys.base, rel);
      const text = existsSync(path) ? readFileSync(path, 'utf8') : null;
      // 토큰처럼 매번 다른 값은 이름만 남긴다
      files[spec] =
        mode === 'keys' && text !== null
          ? text
              .split('\n')
              .map((l) => l.split('=')[0])
              .join('\n')
          : text;
    }
    return {
      name: scenario.name,
      code,
      out: tidy(sys.lines.out) as string[],
      err: tidy(sys.lines.err) as string[],
      calls: tidy(
        sys.calls.map(({ init, ...call }) =>
          init === undefined
            ? call
            : { ...call, redirect: init.redirect ?? null }
        )
      ) as unknown[],
      files,
    };
  } finally {
    sys.cleanup();
  }
}

export async function runAll(main: Main): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const scenario of SCENARIOS) out.push(await runScenario(main, scenario));
  return out;
}
