// bot 영역을 createBackend 에 꽂고 계약의 이름으로 부른다. 자식은 `node` 자신으로 만든 가짜 봇·가짜 npm·가짜 런타임이다
// (네트워크 없음. 샌드박스 시험의 가짜 Iris 는 127.0.0.1).
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { startFakeIris } from '@iris-box/testkit';
import {
  BOT_MESSAGES,
  BOT_RUNNER_NOT_YET,
  BotAreaModule,
  systemNode,
  type BotAreaOptions,
  type BotStatus,
} from '../../src/bot/index.ts';
import { MemorySecretStore } from '../../src/secrets/index.ts';
import { startArea, type AreaClient } from './area-client.ts';
import { until } from './fake-process-host.ts';
import {
  PROJECT_ID,
  SCORE_KEY,
  TOKEN,
  harness,
  tempProject,
} from './harness.ts';
import { nodeProcessHost } from './node-host.ts';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function project(
  options: {
    npm?: { installExit?: number; buildExit?: number };
    installed?: boolean;
  } = {}
) {
  const dir = tempProject({ installed: options.installed ?? false });
  copyFileSync(join(fixtures, 'fake-bot.cjs'), join(dir, 'bot-source.cjs'));
  if (options.npm) {
    writeFileSync(join(dir, 'fake-npm.json'), JSON.stringify(options.npm));
  }
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 가짜 런타임을 프로젝트의 node_modules 에 넣는다 (샌드박스가 프로젝트의 런타임을 쓰므로) */
function installFakeRuntime(dir: string) {
  const runtime = join(dir, 'node_modules', '@iris-box', 'studio-runtime');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(
    join(runtime, 'package.json'),
    JSON.stringify({ name: '@iris-box/studio-runtime', main: 'index.js' })
  );
  copyFileSync(join(fixtures, 'fake-runtime.cjs'), join(runtime, 'index.js'));
}

async function start(
  dir: string,
  options: { url?: string; baseEnv?: BotAreaOptions['baseEnv'] } = {}
): Promise<AreaClient> {
  const area = await startArea({
    processHost: nodeProcessHost(),
    secrets: new MemorySecretStore({
      [`studio.${PROJECT_ID}.SCORE_API_KEY`]: SCORE_KEY,
    }),
    projects: { resolve: async (id) => (id === PROJECT_ID ? dir : undefined) },
    areas: {
      bot: BotAreaModule.register({
        runner: systemNode({
          nodePath: process.execPath,
          platform: process.platform,
          npmCli: join(fixtures, 'fake-npm-cli.mjs'),
        }),
        connections: {
          connection: async () => ({
            url: options.url ?? 'http://127.0.0.1:9',
            token: TOKEN,
          }),
        },
        baseEnv: options.baseEnv ?? { PATH: process.env.PATH },
        timing: { readyMs: 5_000, stopGraceMs: 2_000 },
      }),
    },
  });
  cleanups.push(() => area.backend.close());
  return area;
}

const stateOf = async (area: AreaClient) =>
  (await area.ok<BotStatus>('bot.status', { projectId: PROJECT_ID })).state;

async function waitFor(area: AreaClient, state: BotStatus['state']) {
  for (let i = 0; i < 500; i += 1) {
    if ((await stateOf(area)) === state) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`${state} 가 되지 않았습니다 (지금 ${await stateOf(area)})`);
}

describe('bot 영역 (node 로 만든 가짜 봇)', () => {
  it('봇 실행기: 지금은 앱에 든 Node 만 — system 을 고르면 config 오류', async () => {
    const area = await start(project({ installed: true }));
    expect(await area.ok('bot.runner', {})).toEqual({ selected: 'bundled' });
    expect(await area.ok('bot.setRunner', { runner: 'bundled' })).toEqual({
      selected: 'bundled',
    });
    expect(
      await area.call('bot.setRunner', { runner: 'system' })
    ).toMatchObject({
      t: 'res',
      ok: false,
      error: { code: 'config', message: BOT_RUNNER_NOT_YET },
    });
  });

  it('설치 → 빌드 → 실행 → running, 로그의 토큰은 가려지고, 정지는 shutdown 메시지로 깔끔하게', async () => {
    const dir = project();
    const area = await start(dir);
    const statuses = area.subscribe('bot.statusChanged', {
      projectId: PROJECT_ID,
    });
    const logs = area.subscribe('bot.log', { projectId: PROJECT_ID });
    const traces = area.subscribe('bot.trace', { projectId: PROJECT_ID });

    const started = await area.ok<BotStatus>('bot.start', {
      projectId: PROJECT_ID,
    });
    expect(started.state).toBe('installing');
    await waitFor(area, 'running');
    const running = await area.ok<BotStatus>('bot.status', {
      projectId: PROJECT_ID,
    });
    expect(running).toMatchObject({
      runtimeVersion: 'fake-1',
      restartPending: false,
    });
    expect(running.pid).toEqual(expect.any(Number));

    const lines = () => (logs.got as { line: string }[]).map((l) => l.line);
    await until(() => lines().includes('token in env: ***'), '가린 토큰 줄');
    expect(lines()).toContain('fake npm install');
    expect(lines()).toContain('built');
    expect(lines()).toContain('iris url: http://127.0.0.1:9');
    expect(lines().join('\n')).not.toContain(TOKEN);
    const file = area.written.get(
      join('/nonexistent/home', 'logs', 'bot-my-bot.log')
    );
    expect(file).toContain('token in env: ***');

    const stopped = await area.ok<BotStatus>('bot.stop', {
      projectId: PROJECT_ID,
    });
    expect(stopped.state).toBe('stopped');
    await until(() => lines().includes('graceful bye'), '정상 종료 줄');
    expect((statuses.got as BotStatus[]).map((s) => s.state)).toEqual([
      'installing',
      'starting',
      'starting',
      'running',
      'stopping',
      'stopped',
    ]);
    expect(readFileSync(join(dir, 'dist', 'index.js'), 'utf8')).toContain(
      'ready'
    );
    // 가짜 봇은 실행 기록을 보내지 않는다
    expect(traces.got).toEqual([]);
  }, 30_000);

  it('스스로 죽으면 crashed 로 두고 다시 띄우지 않는다', async () => {
    const dir = project({ installed: true });
    const area = await start(dir, {
      baseEnv: { PATH: process.env.PATH, FAKE_BOT_CRASH: '1' },
    });
    await area.ok('bot.start', { projectId: PROJECT_ID });
    await waitFor(area, 'crashed');
    expect(
      await area.ok('bot.status', { projectId: PROJECT_ID })
    ).toMatchObject({
      state: 'crashed',
      exitCode: 3,
      lastError: 'Error: boom',
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await stateOf(area)).toBe('crashed');
  }, 30_000);

  it('빌드에 실패하면 crashed, 설치에 실패해도 crashed', async () => {
    const build = await start(
      project({ installed: true, npm: { buildExit: 2 } })
    );
    await build.ok('bot.start', { projectId: PROJECT_ID });
    await waitFor(build, 'crashed');
    expect(
      await build.ok('bot.status', { projectId: PROJECT_ID })
    ).toMatchObject({
      exitCode: 2,
      lastError: BOT_MESSAGES.buildFailed(
        "src/app.ts(1,7): error TS2304: Cannot find name 'oops'."
      ),
    });

    const install = await start(project({ npm: { installExit: 1 } }));
    await install.ok('bot.start', { projectId: PROJECT_ID });
    await waitFor(install, 'crashed');
    expect(
      (await install.ok<BotStatus>('bot.status', { projectId: PROJECT_ID }))
        .lastError
    ).toBe(BOT_MESSAGES.installFailed('npm ERR! code E404'));
  }, 30_000);

  it('다시 시작과, 백엔드를 끝낼 때 봇 정지', async () => {
    const dir = project({ installed: true });
    const area = await start(dir);
    await area.ok('bot.start', { projectId: PROJECT_ID });
    await waitFor(area, 'running');
    const first = await area.ok<BotStatus>('bot.status', {
      projectId: PROJECT_ID,
    });
    await area.ok('bot.restart', { projectId: PROJECT_ID });
    await waitFor(area, 'running');
    const second = await area.ok<BotStatus>('bot.status', {
      projectId: PROJECT_ID,
    });
    expect(second.pid).not.toBe(first.pid);
    const logs = area.subscribe('bot.log', { projectId: PROJECT_ID });
    await area.backend.close();
    expect((logs.got as { line: string }[]).map((l) => l.line)).toContain(
      'graceful bye'
    );
  }, 30_000);

  it('모르는 프로젝트는 input 오류', async () => {
    const area = await start(project());
    expect(await area.call('bot.start', { projectId: 'nope' })).toMatchObject({
      ok: false,
      error: { code: 'input', message: BOT_MESSAGES.noProject },
    });
  });

  it('샌드박스: 프로젝트의 런타임으로 띄우고, Iris 주소·토큰을 주지 않으므로 가짜 Iris 의 /reply 가 0건', async () => {
    const iris = await startFakeIris();
    cleanups.push(() => iris.close());
    const dir = project({ installed: true });
    installFakeRuntime(dir);
    // studio.sandbox 처리기는 studio 영역에 있다. 여기서는 같은 BotManager 를 진짜 프로세스로 부른다
    const h = harness({
      dir,
      connections: {
        connection: async () => ({ url: iris.url, token: TOKEN }),
      },
      deps: {
        processHost: nodeProcessHost(),
        runner: systemNode({
          nodePath: process.execPath,
          platform: process.platform,
          npmCli: join(fixtures, 'fake-npm-cli.mjs'),
        }),
        baseEnv: { PATH: process.env.PATH },
        timing: {
          sandboxReadyMs: 10_000,
          sandboxMs: 10_000,
          stopGraceMs: 2_000,
        },
      },
    });
    cleanups.push(() => h.lifecycle.shutdown());
    // 봇도 띄워 두어 토큰이 이 프로세스(백엔드)에 있는 상태에서 시험한다
    await h.manager.start(PROJECT_ID);
    await until(() => h.statuses.at(-1) === 'running', 'running', 2_000);
    const result = await h.manager.sandbox(PROJECT_ID, {
      roomId: '18400000000000001',
      roomName: '본방',
      senderId: '1',
      senderName: '나',
      senderRole: 'NORMAL',
      kind: 'message',
      text: '안녕',
    });
    expect(result).toEqual({
      matched: ['hello'],
      trace: [
        {
          featureId: 'hello',
          at: 'trigger',
          outcome: 'pass',
          note: 'iris=없음 token=없음',
        },
      ],
      sends: [
        { kind: 'text', roomId: '18400000000000001', body: '나님 안녕하세요!' },
      ],
      codeHandlersRan: false,
    });
    expect(iris.requests.filter((r) => r.path === '/reply')).toHaveLength(0);
    await h.manager.stop(PROJECT_ID);
  }, 30_000);
});
