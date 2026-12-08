// 봇 프로세스의 상태 전이 (가짜 ProcessHost). docs/STUDIO.md 5.5, docs/WORK-BREAKDOWN.md WP-09 "봇".
import { realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { IrisBoxError } from '@iris-box/core';
import { npmEnv } from '@iris-box/core/host';
import {
  BOT_LOG_LINES,
  BOT_MESSAGES,
  projectSecretName,
} from '../../src/bot/index.ts';
import { NPM_FAILURE_LINES } from '../../src/bot/npm-failure.ts';
import { until } from './fake-process-host.ts';
import {
  PROJECT_ID,
  SCORE_KEY,
  TOKEN,
  harness,
  project,
  tempProject,
} from './harness.ts';

const cleanups: (() => void)[] = [];
function setup(...args: Parameters<typeof harness>) {
  const h = harness(...args);
  cleanups.push(h.cleanup);
  return h;
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** 설치·빌드 단계에 더해지는 npm 설정 (앱의 캐시 폴더 등. harness 의 homeDir 은 /home/test) */
const NPM = npmEnv('/home/test');

const idle = (h: ReturnType<typeof harness>, state: string) =>
  until(() => h.statuses.at(-1) === state, state);

describe('시작', () => {
  it('설치된 프로젝트: 빌드 → 실행 → ready를 받으면 running', async () => {
    const h = setup();
    const first = await h.manager.start(PROJECT_ID);
    expect(first.state).toBe('starting');
    await idle(h, 'running');
    expect(h.statuses).toEqual(['starting', 'starting', 'running']);
    expect(h.host.children.map(h.kindOf)).toEqual(['build', 'run']);

    const [build, run] = h.host.children;
    expect(build?.spec).toMatchObject({
      cmd: '/opt/node/bin/node',
      args: ['/opt/npm/bin/npm-cli.js', 'run', 'build'],
      cwd: realpathSync(h.dir),
      ipc: false,
    });
    expect(run?.spec).toMatchObject({
      cmd: '/opt/node/bin/node',
      args: ['dist/index.js'],
      ipc: true,
    });
    const status = await h.manager.status(PROJECT_ID);
    expect(status).toEqual({
      state: 'running',
      pid: run?.pid,
      startedAtMs: 5_000,
      restartPending: false,
      runtimeVersion: '0.0.1',
    });
    expect(h.manager.codeCommands(PROJECT_ID)).toEqual([
      { names: ['점수'], controller: 'ScoreController' },
    ]);
    expect(h.manager.isActive(PROJECT_ID)).toBe(true);
  });

  it('비밀값은 실행 단계의 환경 변수로만 간다. 부모의 IRIS_*는 물려주지 않는다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    const [build, run] = h.host.children;
    expect(build?.spec.env).toEqual({
      PATH: '/opt/node/bin:/usr/bin',
      ...NPM,
    });
    expect(run?.spec.env).toEqual({
      PATH: '/opt/node/bin:/usr/bin',
      SCORE_API_KEY: SCORE_KEY,
      IRIS_URL: 'http://127.0.0.1:9',
      IRIS_TOKEN: TOKEN,
      IRIS_TLS_FINGERPRINT: 'AA:BB',
      TZ: 'Asia/Seoul',
      IRIS_BOX_STUDIO: '1',
    });
    // 저장소에 없는 비밀값(KAKAOLINK_APP_KEY)은 넣지 않는다
    expect(run?.spec.env).not.toHaveProperty('KAKAOLINK_APP_KEY');
  });

  it('토큰·지문이 없는 연결 정보면 그 변수를 넣지 않는다', async () => {
    const h = setup({
      connections: { connection: async () => ({ url: 'http://127.0.0.1:9' }) },
      secrets: {},
    });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    expect(h.host.last.spec.env).toEqual({
      PATH: '/opt/node/bin:/usr/bin',
      IRIS_URL: 'http://127.0.0.1:9',
      TZ: 'Asia/Seoul',
      IRIS_BOX_STUDIO: '1',
    });
  });

  it('process.env를 기본으로 물려준다', async () => {
    const h = setup({ deps: { baseEnv: undefined } });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    // 실행기의 node 가 있는 폴더를 PATH 맨 앞에 둔다
    expect(h.host.children[0]?.spec.env?.PATH).toBe(
      `/opt/node/bin:${process.env.PATH}`
    );
  });

  it('node_modules가 없으면 먼저 설치한다 (잠금 파일이 있으면 npm ci, 없으면 npm install)', async () => {
    const h = setup({ dir: tempProject({ installed: false }) });
    expect((await h.manager.start(PROJECT_ID)).state).toBe('installing');
    await idle(h, 'running');
    expect(h.statuses).toEqual([
      'installing',
      'starting',
      'starting',
      'running',
    ]);
    expect(h.host.children[0]?.spec.args).toEqual([
      '/opt/npm/bin/npm-cli.js',
      'install',
      '--no-audit',
      '--no-fund',
    ]);
    // 설치 단계에도 비밀값을 넘기지 않는다
    expect(h.host.children[0]?.spec.env).toEqual({
      PATH: '/opt/node/bin:/usr/bin',
      ...NPM,
    });
    expect(h.npmCaches).toEqual(['/home/test', '/home/test']);

    const locked = setup({
      dir: tempProject({ installed: false, lock: true }),
    });
    await locked.manager.start(PROJECT_ID);
    await idle(locked, 'running');
    expect(locked.host.children[0]?.spec.args.slice(1, 2)).toEqual(['ci']);
  });

  it('설치에 실패하면 crashed — 마지막 줄을 보여 주고 빌드하지 않는다', async () => {
    const h = setup({
      dir: tempProject({ installed: false }),
      pilot: { installExit: null },
    });
    await h.manager.start(PROJECT_ID);
    await until(() => h.host.children.length === 1);
    h.host.last.line('stderr', 'npm ERR! 404 Not Found');
    h.host.last.exit(1);
    await idle(h, 'crashed');
    const status = await h.manager.status(PROJECT_ID);
    expect(status).toMatchObject({
      state: 'crashed',
      exitCode: 1,
      lastError: BOT_MESSAGES.installFailed('npm ERR! 404 Not Found'),
    });
    expect(h.host.children).toHaveLength(1);
  });

  it('빌드에 실패하면 crashed이고 오류 줄은 로그에 그대로 간다', async () => {
    const h = setup({ pilot: { buildExit: null } });
    await h.manager.start(PROJECT_ID);
    await until(() => h.host.children.length === 1);
    h.host.last.line(
      'stdout',
      "src/app.ts(3,1): error TS2304: Cannot find name 'x'."
    );
    h.host.last.exit(2);
    await idle(h, 'crashed');
    expect(await h.manager.status(PROJECT_ID)).toMatchObject({
      exitCode: 2,
      lastError: BOT_MESSAGES.buildFailed(
        "src/app.ts(3,1): error TS2304: Cannot find name 'x'."
      ),
    });
    expect(h.lines.map((l) => l.line)).toContain(
      "src/app.ts(3,1): error TS2304: Cannot find name 'x'."
    );
    expect(h.host.children).toHaveLength(1);
  });

  it('출력 없이 실패하면 빈 줄로', async () => {
    const h = setup({ pilot: { buildExit: 1 } });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'crashed');
    // 자동 조종의 빌드는 'tsc' 한 줄을 낸다
    expect((await h.manager.status(PROJECT_ID)).lastError).toBe(
      BOT_MESSAGES.buildFailed('tsc')
    );
    const quiet = setup({
      dir: tempProject({ installed: false }),
      pilot: { installExit: 9 },
    });
    await quiet.manager.start(PROJECT_ID);
    await idle(quiet, 'crashed');
    expect((await quiet.manager.status(PROJECT_ID)).lastError).toBe(
      BOT_MESSAGES.installFailed('')
    );
  });

  it('설치 실패의 까닭을 npm 출력에서 골라 안내한다 (권한 · 실행 불가)', async () => {
    const h = setup({
      dir: tempProject({ installed: false }),
      pilot: { installExit: null },
    });
    await h.manager.start(PROJECT_ID);
    await until(() => h.host.children.length === 1);
    h.host.last.line(
      'stderr',
      'npm notice New major version of npm available!'
    );
    h.host.last.line('stderr', 'npm error code EACCES');
    h.host.last.line('stderr', 'npm error syscall mkdir');
    h.host.last.line('stderr', 'npm error path /work/bot/node_modules/x');
    h.host.last.line(
      'stderr',
      'npm error A complete log of this run can be found in: /x.log'
    );
    h.host.last.exit(243);
    await idle(h, 'crashed');
    expect((await h.manager.status(PROJECT_ID)).lastError).toBe(
      BOT_MESSAGES.installFailed(
        `이 폴더에 쓸 권한이 없습니다: /work/bot/node_modules/x. 터미널에서 다음 명령을 실행한 뒤 다시 시작해 주세요: sudo chown -R "$(id -u):$(id -g)" '/work/bot/node_modules/x'`
      )
    );

    // 아무것도 출력하지 않고 신호 없이 끝남 = 실행 파일을 띄우지 못함
    const gone = setup({
      dir: tempProject({ installed: false }),
      pilot: { installExit: null },
    });
    await gone.manager.start(PROJECT_ID);
    await until(() => gone.host.children.length === 1);
    gone.host.last.exit(null);
    await idle(gone, 'crashed');
    expect((await gone.manager.status(PROJECT_ID)).lastError).toMatch(
      /Node\.js 또는 npm을 실행할 수 없습니다/
    );

    // 까닭은 최근 줄(NPM_FAILURE_LINES)에서만 고른다: 오래전 줄의 EACCES 는 보지 않는다
    const long = setup({
      dir: tempProject({ installed: false }),
      pilot: { installExit: null },
    });
    await long.manager.start(PROJECT_ID);
    await until(() => long.host.children.length === 1);
    long.host.last.line('stderr', 'npm error code EACCES');
    for (let i = 0; i < NPM_FAILURE_LINES; i += 1) {
      long.host.last.line('stdout', `npm http fetch GET 200 /p${i}`);
    }
    long.host.last.line('stderr', 'npm error 404 Not Found - GET /nope');
    long.host.last.exit(1);
    await idle(long, 'crashed');
    expect((await long.manager.status(PROJECT_ID)).lastError).toBe(
      BOT_MESSAGES.installFailed('npm error 404 Not Found - GET /nope')
    );
  });

  it('부모 환경의 npm 캐시 설정은 대소문자와 상관없이 앱의 것으로 바꾼다. 캐시 폴더를 만들지 못하면 crashed', async () => {
    const h = setup({
      deps: {
        baseEnv: {
          PATH: '/usr/bin',
          NPM_CONFIG_CACHE: '/root-owned/.npm',
          npm_config_update_notifier: 'true',
          npm_config_registry: 'https://registry.example',
        },
      },
    });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    expect(h.host.children[0]?.spec.env).toEqual({
      PATH: '/opt/node/bin:/usr/bin',
      npm_config_registry: 'https://registry.example',
      ...NPM,
    });
    // 실행 단계에는 더하지 않는다
    expect(h.host.last.spec.env?.npm_config_cache).toBeUndefined();

    const broken = setup({
      deps: {
        npmCache: () => {
          throw new IrisBoxError('host', 'npm 캐시 폴더 자리에 …');
        },
      },
    });
    await broken.manager.start(PROJECT_ID);
    await idle(broken, 'crashed');
    expect((await broken.manager.status(PROJECT_ID)).lastError).toBe(
      'npm 캐시 폴더 자리에 …'
    );
    expect(broken.host.children).toHaveLength(0);
  });

  it('이미 떠 있거나 준비 중이면 다시 띄우지 않는다', async () => {
    const h = setup({ pilot: { buildExit: null } });
    await h.manager.start(PROJECT_ID);
    expect((await h.manager.start(PROJECT_ID)).state).toBe('starting');
    await until(() => h.host.children.length === 1);
    h.host.last.exit(0);
    await idle(h, 'running');
    expect((await h.manager.start(PROJECT_ID)).state).toBe('running');
    expect(h.host.children).toHaveLength(2);
  });

  it('준비하는 동안 다른 시작이 먼저 들어가면 그것을 따른다', async () => {
    const h = setup();
    const [a, b] = await Promise.all([
      h.manager.start(PROJECT_ID),
      h.manager.start(PROJECT_ID),
    ]);
    // 어느 쪽이 먼저 들어갔든 둘 다 진행 중인 상태를 받고, 봇은 한 번만 띄운다
    expect(['starting', 'running']).toContain(a.state);
    expect(['starting', 'running']).toContain(b.state);
    await idle(h, 'running');
    expect(h.host.children.map(h.kindOf)).toEqual(['build', 'run']);
  });

  it('연결 정보를 기다리는 사이에 먼저 시작된 것이 있으면 그 상태를 돌려준다', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    const h = setup({
      connections: {
        async connection() {
          if (first) {
            first = false;
            await gate;
          }
          return { url: 'http://127.0.0.1:9' };
        },
      },
    });
    // 어느 호출이 먼저 접속 정보를 묻든, 하나는 문에서 기다리고 다른 하나가 먼저 시작한다
    const both = Promise.all([
      h.manager.start(PROJECT_ID),
      h.manager.start(PROJECT_ID),
    ]);
    await until(() => h.statuses.length > 0, '먼저 시작');
    release();
    for (const status of await both) {
      expect(['starting', 'running']).toContain(status.state);
    }
    await idle(h, 'running');
    expect(h.host.children.map(h.kindOf)).toEqual(['build', 'run']);
  });

  it('알 수 없는 프로젝트·틀린 설정·없는 연결 정보는 띄우기 전에 거절한다', async () => {
    const h = setup();
    await expect(h.manager.start('nope')).rejects.toMatchObject({
      code: 'input',
      message: BOT_MESSAGES.noProject,
    });
    await expect(h.manager.status('nope')).rejects.toBeInstanceOf(IrisBoxError);

    const broken = setup({ dir: tempProject({ project: '{ not json' }) });
    await expect(broken.manager.start(PROJECT_ID)).rejects.toMatchObject({
      code: 'config',
      message: BOT_MESSAGES.badProject,
    });
    const invalid = setup({
      dir: tempProject({
        project: { ...project, bot: { ...project.bot, timezone: 'Mars/Base' } },
      }),
    });
    await expect(invalid.manager.start(PROJECT_ID)).rejects.toMatchObject({
      code: 'config',
    });
    const shapeless = setup({
      dir: tempProject({ project: JSON.stringify({ schemaVersion: 1 }) }),
    });
    await expect(shapeless.manager.start(PROJECT_ID)).rejects.toMatchObject({
      code: 'config',
    });

    const unknown = setup({
      connections: { connection: async () => undefined },
    });
    await expect(unknown.manager.start(PROJECT_ID)).rejects.toMatchObject({
      code: 'config',
      message: BOT_MESSAGES.noConnection('local'),
    });
    expect(unknown.host.children).toHaveLength(0);
  });

  it('프로젝트 폴더가 없어지면 input', async () => {
    const h = setup();
    rmSync(h.dir, { recursive: true });
    await expect(h.manager.start(PROJECT_ID)).rejects.toMatchObject({
      code: 'input',
    });
  });

  it('띄우는 것 자체가 실패하면 crashed (IrisBoxError는 그 문구, 그 밖은 정해진 문구)', async () => {
    const h = setup();
    h.host.onSpawn = () => {
      throw new IrisBoxError(
        'host',
        '이 실행 환경에서는 프로그램을 실행할 수 없습니다.'
      );
    };
    await h.manager.start(PROJECT_ID);
    await idle(h, 'crashed');
    expect((await h.manager.status(PROJECT_ID)).lastError).toBe(
      '이 실행 환경에서는 프로그램을 실행할 수 없습니다.'
    );

    const other = setup();
    other.host.onSpawn = () => {
      throw new Error('EACCES /secret/path');
    };
    await other.manager.start(PROJECT_ID);
    await idle(other, 'crashed');
    expect((await other.manager.status(PROJECT_ID)).lastError).toBe(
      BOT_MESSAGES.startFailed
    );
    expect(
      other.records.some((r) => r.message === '봇을 시작하지 못했습니다')
    ).toBe(true);
  });
});

describe('실행 중', () => {
  it('스스로 죽으면 crashed로 두고 다시 띄우지 않는다 (마지막 오류 줄과 종료 코드)', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.line('stderr', 'TypeError: boom');
    h.host.last.line('stdout', 'bye');
    h.host.last.exit(3);
    await idle(h, 'crashed');
    expect(await h.manager.status(PROJECT_ID)).toEqual({
      state: 'crashed',
      exitCode: 3,
      lastError: 'TypeError: boom',
      restartPending: false,
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(h.host.children).toHaveLength(2);
  });

  it('오류 줄이 없으면 종료 코드로 문구를 만든다 (신호로 끝났으면 그렇게)', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.exit(null, 'SIGKILL');
    await idle(h, 'crashed');
    expect((await h.manager.status(PROJECT_ID)).lastError).toBe(
      BOT_MESSAGES.exited(null)
    );
    expect(BOT_MESSAGES.exited(4)).toContain('4');
  });

  it('15초(시험에서는 짧게) 안에 ready가 없으면 running으로 두되 안내를 띄운다', async () => {
    const h = setup({ pilot: { ready: false } });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    const status = await h.manager.status(PROJECT_ID);
    expect(status.lastError).toBe(BOT_MESSAGES.notReady);
    expect(status.pid).toBe(h.host.last.pid);
    expect(h.lines.at(-1)?.line).toBe(`[Studio] ${BOT_MESSAGES.notReady}`);
    // 늦게 온 ready 는 안내를 지운다
    h.host.last.message({
      type: 'ready',
      runtimeVersion: '0.0.2',
      features: [],
    });
    const late = await h.manager.status(PROJECT_ID);
    expect(late).toMatchObject({ state: 'running', runtimeVersion: '0.0.2' });
    expect(late.lastError).toBeUndefined();
  });

  it('ready 타이머가 끝나기 전에 죽은 봇에는 안내를 띄우지 않는다', async () => {
    const h = setup({ pilot: { ready: false } });
    await h.manager.start(PROJECT_ID);
    await until(() => h.kindOf(h.host.last) === 'run');
    h.host.last.exit(1);
    await idle(h, 'crashed');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(h.statuses.at(-1)).toBe('crashed');
  });

  it('봇이 IPC로 보낸 값은 모양을 확인하고, 옛 프로세스의 것은 버린다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    const run = h.host.last;
    run.message('nonsense');
    run.message({ type: 'ready', codeCommands: 'x' });
    expect(h.manager.codeCommands(PROJECT_ID)).toEqual([]);
    run.message({ type: 'sandbox-result', id: 1, result: {} });
    run.message({
      type: 'trace',
      steps: [
        {
          featureId: 'hello',
          at: 'trigger',
          outcome: 'pass',
          note: `t=${TOKEN}`,
          ms: 2,
        },
        { featureId: 'hello', at: 'x', outcome: 'weird' },
      ],
    });
    const traces: unknown[] = [];
    h.manager.traces(PROJECT_ID).subscribe((t) => traces.push(t));
    run.message({
      type: 'trace',
      steps: [
        {
          featureId: 'hello',
          at: 'scope',
          outcome: 'block',
          note: `key ${TOKEN}`,
        },
      ],
    });
    expect(traces).toEqual([
      { featureId: 'hello', at: 'scope', outcome: 'block', note: 'key ***' },
    ]);
    run.message({ type: 'log', level: 'warn', message: `조심 ${TOKEN}` });
    run.message({ type: 'log', level: 'info', message: '알림' });
    expect(h.lines.slice(-2)).toEqual([
      { timeMs: 5_000, stream: 'stderr', line: '[studio] 조심 ***' },
      { timeMs: 5_000, stream: 'stdout', line: '[studio] 알림' },
    ]);

    await h.manager.stop(PROJECT_ID);
    const before = h.lines.length;
    run.message({ type: 'log', level: 'info', message: '늦은 줄' });
    expect(h.lines).toHaveLength(before);
  });

  it('봇의 출력에 든 토큰은 로그에 ***로 나간다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.line('stdout', `connecting with ${TOKEN}`);
    h.host.last.line('stdout', `key=${SCORE_KEY}`);
    expect(h.lines.slice(-2).map((l) => l.line)).toEqual([
      'connecting with ***',
      'key=***',
    ]);
    const file = h.written.get('/home/test/logs/bot-my-bot.log') ?? '';
    expect(file).toContain('stdout connecting with ***');
    expect(file).not.toContain(TOKEN);
  });
});

describe('로그', () => {
  it('구독하면 남은 줄(최근 5,000줄)을 먼저 받고 그 뒤로 새 줄', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    for (let i = 0; i < BOT_LOG_LINES + 5; i += 1) {
      h.host.last.line('stdout', `줄 ${String(i)}`);
    }
    const got: string[] = [];
    const sub = h.manager.logs(PROJECT_ID).subscribe((l) => got.push(l.line));
    expect(got).toHaveLength(BOT_LOG_LINES);
    expect(got[0]).not.toBe('tsc');
    h.host.last.line('stderr', '새 줄');
    expect(got.at(-1)).toBe('새 줄');
    sub.unsubscribe();
  });

  it('아주 긴 줄은 자른다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.line('stdout', 'x'.repeat(20_000));
    expect(h.lines.at(-1)?.line.length).toBe(8_001);
  });

  it('로그 파일에 쓰지 못해도 봇은 계속 돈다 (경고는 한 번만)', async () => {
    const h = setup({
      deps: {
        files: {
          read: () => undefined,
          writeAtomic: () => undefined,
          append: () => {
            throw new Error('disk full');
          },
          list: () => [],
          remove: () => undefined,
        },
      },
    });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.line('stdout', 'a');
    h.host.last.line('stdout', 'b');
    expect(
      h.records.filter((r) => r.message === '봇 로그 파일에 쓰지 못했습니다')
    ).toHaveLength(1);
    expect(h.lines.map((l) => l.line).slice(-2)).toEqual(['a', 'b']);
  });

  it('상태 이벤트는 마지막 값을 남긴다 (늦게 구독해도 지금 상태)', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    const got: string[] = [];
    h.manager.statusChanges(PROJECT_ID).subscribe((s) => got.push(s.state));
    expect(got).toEqual(['running']);
  });
});

describe('정지', () => {
  it('shutdown 메시지 → 끝나면 stopped. 멈춘 것을 또 멈춰도 그대로', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    const run = h.host.last;
    const stopped = await h.manager.stop(PROJECT_ID);
    expect(stopped).toEqual({ state: 'stopped', restartPending: false });
    expect(run.sent).toEqual([{ type: 'shutdown' }]);
    expect(run.stops).toEqual([]);
    expect(h.statuses.slice(-2)).toEqual(['stopping', 'stopped']);
    expect((await h.manager.stop(PROJECT_ID)).state).toBe('stopped');
    expect(h.manager.isActive(PROJECT_ID)).toBe(false);
  });

  it('메시지에 답하지 않으면 신호로 (정지의 단계)', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.exitOnShutdown = false;
    await h.manager.stop(PROJECT_ID);
    expect(h.host.last.stops).toEqual([10]);
  });

  it('IPC가 닫혀 있으면 기다리지 않고 신호로', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.sendThrows = true;
    await h.manager.stop(PROJECT_ID);
    expect(h.host.last.stops).toEqual([10]);
  });

  it('crashed에서 멈추면 stopped로 지운다', async () => {
    const h = setup({ pilot: { buildExit: 1 } });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'crashed');
    expect(await h.manager.stop(PROJECT_ID)).toEqual({
      state: 'stopped',
      restartPending: false,
    });
  });

  it('설치·빌드 중에 멈추면 그 단계를 멈추고 다음으로 가지 않는다', async () => {
    const install = setup({
      dir: tempProject({ installed: false }),
      pilot: { installExit: null },
    });
    await install.manager.start(PROJECT_ID);
    await until(() => install.host.children.length === 1);
    expect((await install.manager.stop(PROJECT_ID)).state).toBe('stopped');
    expect(install.host.children).toHaveLength(1);
    expect(install.host.last.stops).toEqual([10]);

    const build = setup({ pilot: { buildExit: null } });
    await build.manager.start(PROJECT_ID);
    await until(() => build.host.children.length === 1);
    expect((await build.manager.stop(PROJECT_ID)).state).toBe('stopped');
    expect(build.host.children).toHaveLength(1);
  });

  it('두 번 동시에 멈춰도 한 번만', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.exitOnShutdown = false;
    const [a, b] = await Promise.all([
      h.manager.stop(PROJECT_ID),
      h.manager.stop(PROJECT_ID),
    ]);
    expect([a.state, b.state]).toEqual(['stopped', 'stopped']);
    expect(h.host.last.stops).toHaveLength(1);
  });

  it('다시 시작: 멈추고 새로 띄운다. 다시 시작 표시를 지운다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.manager.markRestartPending(PROJECT_ID);
    h.manager.markRestartPending(PROJECT_ID);
    expect((await h.manager.status(PROJECT_ID)).restartPending).toBe(true);
    const restarted = await h.manager.restart(PROJECT_ID);
    expect(restarted).toEqual({ state: 'starting', restartPending: false });
    await idle(h, 'running');
    expect(h.host.children.map(h.kindOf)).toEqual([
      'build',
      'run',
      'build',
      'run',
    ]);
  });

  it('멈춘 봇에는 다시 시작 표시를 하지 않는다', async () => {
    const h = setup();
    h.manager.markRestartPending(PROJECT_ID);
    expect((await h.manager.status(PROJECT_ID)).restartPending).toBe(false);
  });

  it('백엔드를 끝내면 봇도 멈춘다 (SHUTDOWN_ORDER.bot)', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    await h.lifecycle.shutdown();
    expect(h.host.last.sent).toEqual([{ type: 'shutdown' }]);
    await idle(h, 'crashed');
  });
});

describe('다시 읽기 (reload)', () => {
  it('떠 있지 않으면 false', async () => {
    const h = setup();
    expect(await h.manager.reload(PROJECT_ID, 'features')).toBe(false);
  });

  it('봇이 받아들이면 true, 거절하면 false와 로그 한 줄', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    expect(await h.manager.reload(PROJECT_ID, 'rooms')).toBe(true);
    expect(h.host.last.sent).toEqual([{ type: 'reload', reason: 'rooms' }]);

    h.pilot.reloadAnswer = { ok: false, message: `F002 ${TOKEN}` };
    expect(await h.manager.reload(PROJECT_ID, 'features')).toBe(false);
    expect(h.lines.at(-1)?.line).toBe(BOT_MESSAGES.reloadFailed('F002 ***'));
    h.pilot.reloadAnswer = { ok: false };
    expect(await h.manager.reload(PROJECT_ID, 'features')).toBe(false);
    expect(h.lines.at(-1)?.line).toBe(BOT_MESSAGES.reloadFailed(''));
  });

  it('답이 없으면 false (시간 제한), IPC가 닫혔으면 바로 false', async () => {
    const h = setup({ pilot: { reloadAnswer: null } });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    expect(await h.manager.reload(PROJECT_ID, 'project')).toBe(false);
    h.host.last.sendThrows = true;
    expect(await h.manager.reload(PROJECT_ID, 'project')).toBe(false);
  });

  it('기다리는 중에 봇이 끝나면 false', async () => {
    const h = setup({ pilot: { reloadAnswer: null } });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    const waiting = h.manager.reload(PROJECT_ID, 'features');
    // 프로젝트를 읽고 보낸 뒤, 답을 기다리는 중에 끝난다
    await until(() =>
      h.host.last.sent.some(
        (message) => (message as { type?: string }).type === 'reload'
      )
    );
    h.host.last.exit(1);
    expect(await waiting).toBe(false);
  });

  it('프로젝트를 읽는 동안 봇이 끝나면 보내지 않고 false', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    const sent = h.host.last.sent.length;
    const waiting = h.manager.reload(PROJECT_ID, 'features');
    h.host.last.exit(1);
    expect(await waiting).toBe(false);
    expect(h.host.last.sent).toHaveLength(sent);
  });

  it('프로젝트를 읽는 동안 정지가 들어오면 보내지 않고 false', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    h.host.last.exitOnShutdown = false;
    const sent = h.host.last.sent.length;
    const waiting = h.manager.reload(PROJECT_ID, 'features');
    const stopping = h.manager.stop(PROJECT_ID);
    expect(await waiting).toBe(false);
    h.host.last.exit(0);
    await stopping;
    expect(h.host.last.sent.slice(sent)).not.toContainEqual({
      type: 'reload',
      reason: 'features',
    });
  });

  it('시간이 지난 답은 다음 요청에 섞이지 않는다', async () => {
    const h = setup({ pilot: { reloadAnswer: null } });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    expect(await h.manager.reload(PROJECT_ID, 'features')).toBe(false);
    h.host.last.message({ type: 'reloaded', ok: true });
    h.pilot.reloadAnswer = { ok: true };
    expect(await h.manager.reload(PROJECT_ID, 'features')).toBe(true);
  });
});

describe('비밀값 이름', () => {
  it('프로젝트의 비밀값은 studio.<id>.<이름>으로 저장소에 있다', () => {
    expect(projectSecretName('my-bot', 'SCORE_API_KEY')).toBe(
      'studio.my-bot.SCORE_API_KEY'
    );
  });
});

describe('파일이 바뀌는 경우', () => {
  it('잠금 파일 자리에 폴더가 있으면 npm install', async () => {
    const dir = tempProject({ installed: false });
    writeFileSync(join(dir, 'package.json'), '{}');
    const h = setup({ dir });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    expect(h.host.children[0]?.spec.args[1]).toBe('install');
  });
});

describe('틈새', () => {
  it('준비하는 사이(자식이 없을 때)에 멈추면 띄우지 않고 stopped', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { nodeProjectFs } = await import('../../src/studio/project-fs.ts');
    const real = nodeProjectFs();
    const h = setup({
      dir: tempProject({ installed: false }),
      deps: {
        fs: {
          ...real,
          async kind(path) {
            if (path.endsWith('package-lock.json')) await gate;
            return real.kind(path);
          },
        },
      },
    });
    await h.manager.start(PROJECT_ID);
    const stopping = h.manager.stop(PROJECT_ID);
    await until(() => h.statuses.at(-1) === 'stopping');
    release();
    expect((await stopping).state).toBe('stopped');
    expect(h.host.children).toHaveLength(0);
  });

  it('빈 줄은 마지막 줄로 치지 않는다. 출력이 하나도 없이 빌드가 실패하면 빈 문구', async () => {
    const h = setup({ pilot: { buildExit: null } });
    await h.manager.start(PROJECT_ID);
    await until(() => h.host.children.length === 1);
    h.host.last.line('stdout', '   ');
    h.host.last.exit(1);
    await idle(h, 'crashed');
    expect((await h.manager.status(PROJECT_ID)).lastError).toBe(
      BOT_MESSAGES.buildFailed('')
    );
  });

  it('비밀값이 없는 프로젝트', async () => {
    const plain = structuredClone(project);
    delete plain.secrets;
    delete plain.kakaoLink;
    const h = setup({ dir: tempProject({ project: plain }) });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    // 저장소의 값은 넣지 않는다. 부모의 같은 이름 변수는 이 프로젝트의 비밀값이 아니므로 그대로 물려준다
    expect(h.host.last.spec.env?.SCORE_API_KEY).toBe('from-parent');
    expect(h.host.children[0]?.spec.env).toEqual({
      PATH: '/opt/node/bin:/usr/bin',
      SCORE_API_KEY: 'from-parent',
      ...NPM,
    });
  });

  it('정지하는 중에 ready가 오거나 ready 타이머가 끝나도 running으로 돌아가지 않는다', async () => {
    const h = setup({
      pilot: { ready: false },
      deps: { timing: { readyMs: 5, stopGraceMs: 60 } },
    });
    await h.manager.start(PROJECT_ID);
    await until(() => h.kindOf(h.host.last) === 'run');
    // ready 타이머(5ms)보다 먼저 정지를 시작한다
    h.host.last.exitOnShutdown = false;
    const stopping = h.manager.stop(PROJECT_ID);
    await until(() => h.statuses.at(-1) === 'stopping');
    h.host.last.message({ type: 'ready', runtimeVersion: '1', features: [] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.statuses.at(-1)).toBe('stopping');
    expect((await stopping).state).toBe('stopped');
  });
});

describe('pid를 모를 때', () => {
  it('상태에 pid를 적지 않는다', async () => {
    const h = setup();
    const pilot = h.host.onSpawn;
    h.host.onSpawn = (child) => {
      Object.defineProperty(child, 'pid', { value: undefined });
      pilot?.(child);
    };
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    expect(await h.manager.status(PROJECT_ID)).not.toHaveProperty('pid');
  });
});

describe('검토 반영 (#55)', () => {
  it('연결 정보를 읽는 사이에 정지가 들어오면 그 시작은 띄우지 않는다', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const h = setup({
      connections: {
        async connection() {
          await gate;
          return { url: 'http://127.0.0.1:9' };
        },
      },
    });
    const starting = h.manager.start(PROJECT_ID);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await h.manager.stop(PROJECT_ID)).state).toBe('stopped');
    release();
    expect((await starting).state).toBe('stopped');
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(h.host.children).toHaveLength(0);
  });

  it('시간을 넘긴 reload의 늦은 답이 다음 reload의 답이 되지 않는다', async () => {
    const h = setup({ pilot: { reloadAnswer: null } });
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    expect(await h.manager.reload(PROJECT_ID, 'features')).toBe(false);
    const next = h.manager.reload(PROJECT_ID, 'rooms');
    // 첫 요청의 늦은 "성공" → 버린다. 그다음 답이 두 번째 요청의 것
    h.host.last.message({ type: 'reloaded', ok: true });
    h.host.last.message({ type: 'reloaded', ok: false });
    expect(await next).toBe(false);
  });

  it('로그 구독은 구독하는 순간의 줄을 먼저 받는다 (만든 때가 아니라)', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await idle(h, 'running');
    const stream = h.manager.logs(PROJECT_ID);
    h.host.last.line('stdout', '만든 뒤의 줄');
    const got: string[] = [];
    stream.subscribe((l) => got.push(l.line)).unsubscribe();
    expect(got.at(-1)).toBe('만든 뒤의 줄');
  });
});
