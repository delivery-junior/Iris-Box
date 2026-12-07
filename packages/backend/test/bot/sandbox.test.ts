// 샌드박스 전용 프로세스 (가짜 ProcessHost). docs/STUDIO.md 5.2: 보내지 않고 시험한다.
import { afterEach, describe, expect, it } from 'vitest';
import { BOT_MESSAGES, SANDBOX_SCRIPT } from '../../src/bot/index.ts';
import type { SandboxInput } from '@iris-box/studio-core';
import { until } from './fake-process-host.ts';
import {
  PROJECT_ID,
  SCORE_KEY,
  TOKEN,
  harness,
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

const input: SandboxInput = {
  roomId: '18400000000000001',
  roomName: '본방',
  senderId: '1',
  senderName: '나',
  senderRole: 'NORMAL',
  kind: 'message',
  text: '안녕',
};

describe('샌드박스', () => {
  it('처음에는 빌드하고, 프로젝트의 런타임으로 startSandbox를 부르는 프로세스를 띄운다 (Iris 주소·토큰 없이)', async () => {
    const h = setup();
    const result = await h.manager.sandbox(PROJECT_ID, input);
    expect(result).toEqual({
      matched: ['hello'],
      trace: [],
      sends: [],
      codeHandlersRan: false,
    });
    expect(h.host.children.map(h.kindOf)).toEqual(['build', 'sandbox']);
    const sandbox = h.host.last;
    expect(sandbox.spec.args).toEqual(['-e', SANDBOX_SCRIPT]);
    expect(SANDBOX_SCRIPT).toContain('"@iris-box/studio-runtime"');
    expect(SANDBOX_SCRIPT).toContain('startSandbox');
    expect(sandbox.spec.ipc).toBe(true);
    expect(sandbox.spec.env).toEqual({
      PATH: '/opt/node/bin:/usr/bin',
      SCORE_API_KEY: SCORE_KEY,
      TZ: 'Asia/Seoul',
      IRIS_BOX_STUDIO: '1',
    });
    expect(sandbox.sent).toEqual([{ type: 'sandbox', id: 1, input }]);
    // 봇 상태는 바뀌지 않는다
    expect(h.statuses).toEqual([]);
  });

  it('같은 프로세스를 다시 쓰고, 코드가 바뀌면 멈춘 뒤 다시 빌드해 새로 띄운다', async () => {
    const h = setup();
    await h.manager.sandbox(PROJECT_ID, input);
    await h.manager.sandbox(PROJECT_ID, input);
    expect(h.host.children.map(h.kindOf)).toEqual(['build', 'sandbox']);
    expect(h.host.last.sent).toHaveLength(2);

    const first = h.host.last;
    await h.manager.codeChanged(PROJECT_ID);
    expect(first.sent.at(-1)).toEqual({ type: 'shutdown' });
    await h.manager.sandbox(PROJECT_ID, input);
    expect(h.host.children.map(h.kindOf)).toEqual([
      'build',
      'sandbox',
      'build',
      'sandbox',
    ]);
  });

  it('봇이 빌드한 뒤에는 다시 빌드하지 않는다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await until(() => h.statuses.at(-1) === 'running');
    await h.manager.sandbox(PROJECT_ID, input);
    expect(h.host.children.map(h.kindOf)).toEqual(['build', 'run', 'sandbox']);
  });

  it('결과에 든 비밀값은 가리고, 모양을 확인한다', async () => {
    const h = setup({
      pilot: {
        sandboxAnswer: () => ({
          matched: ['hello', 3],
          trace: [
            {
              featureId: 'hello',
              at: 'step:0:reply',
              outcome: 'ran',
              note: TOKEN,
            },
          ],
          sends: [
            { kind: 'text', roomId: '1', body: `토큰 ${TOKEN}` },
            {
              kind: 'kakaolink',
              roomId: '1',
              body: '',
              card: { templateId: 7, args: { a: 'b', n: 3 } },
            },
            { kind: 'fax', roomId: '1', body: '' },
          ],
          codeHandlersRan: 'yes',
        }),
      },
    });
    await h.manager.start(PROJECT_ID);
    const result = await h.manager.sandbox(PROJECT_ID, input);
    expect(result).toEqual({
      matched: ['hello'],
      trace: [
        { featureId: 'hello', at: 'step:0:reply', outcome: 'ran', note: '***' },
      ],
      sends: [
        { kind: 'text', roomId: '1', body: '토큰 ***' },
        {
          kind: 'kakaolink',
          roomId: '1',
          body: '',
          card: { templateId: 7, args: { a: 'b' } },
        },
      ],
      codeHandlersRan: false,
    });
  });

  it('결과의 모양이 틀리면 runtime 오류', async () => {
    const h = setup({ pilot: { sandboxAnswer: () => ({ matched: 'x' }) } });
    await expect(h.manager.sandbox(PROJECT_ID, input)).rejects.toMatchObject({
      code: 'runtime',
      message: BOT_MESSAGES.sandboxBadResult,
    });
  });

  it('의존성이 없으면 먼저 봇을 시작하라고 한다', async () => {
    const h = setup({ dir: tempProject({ installed: false }) });
    await expect(h.manager.sandbox(PROJECT_ID, input)).rejects.toMatchObject({
      code: 'runtime',
      message: BOT_MESSAGES.sandboxNotInstalled,
    });
    expect(h.host.children).toHaveLength(0);
  });

  it('빌드에 실패하면 시험하지 않는다', async () => {
    const h = setup({ pilot: { buildExit: 2 } });
    await expect(h.manager.sandbox(PROJECT_ID, input)).rejects.toMatchObject({
      message: BOT_MESSAGES.sandboxBuildFailed,
    });
    expect(h.host.children.map(h.kindOf)).toEqual(['build']);
  });

  it('봇이 빌드하는 중에 다시 빌드해야 하면 기다리라고 한다', async () => {
    const h = setup({ pilot: { buildExit: null } });
    await h.manager.start(PROJECT_ID);
    await until(() => h.host.children.length === 1);
    await expect(h.manager.sandbox(PROJECT_ID, input)).rejects.toMatchObject({
      message: BOT_MESSAGES.sandboxBusy,
    });
    // 실패해도 다음 요청은 이어서 받는다
    h.host.last.exit(0);
    await until(() => h.statuses.at(-1) === 'running');
    expect((await h.manager.sandbox(PROJECT_ID, input)).matched).toEqual([
      'hello',
    ]);
  });

  it('ready 전에 끝나면 마지막 줄과 함께 실패. 제시간에 ready가 없으면 멈추고 실패', async () => {
    const h = setup({ pilot: { sandboxReady: false } });
    const waiting = h.manager.sandbox(PROJECT_ID, input);
    await until(() => h.kindOf(h.host.last) === 'sandbox');
    h.host.last.line(
      'stderr',
      `Cannot find module '@iris-box/studio-runtime' ${SCORE_KEY}`
    );
    h.host.last.line('stderr', '   ');
    h.host.last.exit(1);
    await expect(waiting).rejects.toMatchObject({
      code: 'runtime',
      message: BOT_MESSAGES.sandboxStartFailed(
        "Cannot find module '@iris-box/studio-runtime' ***"
      ),
    });
    expect(h.lines.at(-2)?.line).toBe(
      "[샌드박스] Cannot find module '@iris-box/studio-runtime' ***"
    );

    const slow = h.manager.sandbox(PROJECT_ID, input);
    await expect(slow).rejects.toMatchObject({
      message: BOT_MESSAGES.sandboxStartFailed(''),
    });
    expect(h.host.last.sent).toEqual([{ type: 'shutdown' }]);
  });

  it('답이 없으면 시간 제한, 기다리는 중에 끝나면 sandboxEnded', async () => {
    const h = setup({ pilot: { sandboxAnswer: null } });
    await expect(h.manager.sandbox(PROJECT_ID, input)).rejects.toMatchObject({
      message: BOT_MESSAGES.sandboxTimeout,
    });
    const waiting = h.manager.sandbox(PROJECT_ID, input);
    await until(() => h.host.last.sent.length === 2);
    h.host.last.exit(1);
    await expect(waiting).rejects.toMatchObject({
      message: BOT_MESSAGES.sandboxEnded,
    });
    // 끝난 뒤에는 새로 띄운다 (빌드는 그대로)
    h.pilot.sandboxAnswer = () => ({ matched: [], trace: [], sends: [] });
    expect(await h.manager.sandbox(PROJECT_ID, input)).toEqual({
      matched: [],
      trace: [],
      sends: [],
      codeHandlersRan: false,
    });
    expect(h.host.children.map(h.kindOf)).toEqual([
      'build',
      'sandbox',
      'sandbox',
    ]);
  });

  it('알 수 없는 id의 답과 알 수 없는 메시지는 버리고, 실행 기록·로그는 봇과 같이 받는다', async () => {
    const h = setup({ pilot: { sandboxAnswer: null } });
    const waiting = h.manager.sandbox(PROJECT_ID, input);
    await until(() => h.host.last.sent.length === 1);
    const traces: unknown[] = [];
    h.manager.traces(PROJECT_ID).subscribe((t) => traces.push(t));
    h.host.last.message({
      type: 'sandbox-result',
      id: 99,
      result: { matched: [], trace: [], sends: [] },
    });
    h.host.last.message({ type: 'nope' });
    h.host.last.message({
      type: 'trace',
      steps: [{ featureId: 'hello', at: 'trigger', outcome: 'pass' }],
    });
    h.host.last.message({ type: 'log', level: 'error', message: '실패' });
    h.host.last.message({
      type: 'sandbox-result',
      id: 1,
      result: { matched: [], trace: [], sends: [] },
    });
    expect((await waiting).matched).toEqual([]);
    expect(traces).toHaveLength(1);
    expect(h.lines.at(-1)).toMatchObject({
      stream: 'stderr',
      line: '[studio] 실패',
    });
  });

  it('다시 읽기는 샌드박스에도 보낸다 (막 끝나 보낼 수 없으면 넘어간다)', async () => {
    const h = setup();
    await h.manager.sandbox(PROJECT_ID, input);
    expect(await h.manager.reload(PROJECT_ID, 'features')).toBe(false);
    expect(h.host.last.sent.at(-1)).toEqual({
      type: 'reload',
      reason: 'features',
    });
    h.host.last.sendThrows = true;
    expect(await h.manager.reload(PROJECT_ID, 'rooms')).toBe(false);
  });

  it('알 수 없는 프로젝트는 input', async () => {
    const h = setup();
    await expect(h.manager.sandbox('nope', input)).rejects.toMatchObject({
      code: 'input',
    });
  });
});

describe('샌드박스의 빌드는 봇의 상태를 건드리지 않는다', () => {
  it('봇이 떠 있을 때 코드가 바뀌어 다시 빌드해도, 그 뒤 정지는 봇을 바로 멈춘다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await until(() => h.statuses.at(-1) === 'running');
    const run = h.host.last;
    await h.manager.codeChanged(PROJECT_ID);
    await h.manager.sandbox(PROJECT_ID, input);
    expect(h.host.children.map(h.kindOf)).toEqual([
      'build',
      'run',
      'build',
      'sandbox',
    ]);
    expect((await h.manager.stop(PROJECT_ID)).state).toBe('stopped');
    expect(run.sent).toContainEqual({ type: 'shutdown' });
  });

  it('봇을 멈춘 뒤에도 코드가 바뀌면 샌드박스가 다시 빌드한다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await until(() => h.statuses.at(-1) === 'running');
    await h.manager.stop(PROJECT_ID);
    await h.manager.codeChanged(PROJECT_ID);
    expect((await h.manager.sandbox(PROJECT_ID, input)).matched).toEqual([
      'hello',
    ]);
    expect(h.host.children.map(h.kindOf)).toEqual([
      'build',
      'run',
      'build',
      'sandbox',
    ]);
  });

  it('샌드박스 빌드의 오류 줄은 봇의 마지막 오류로 남지 않는다', async () => {
    const h = setup();
    await h.manager.start(PROJECT_ID);
    await until(() => h.statuses.at(-1) === 'running');
    const run = h.host.last;
    await h.manager.codeChanged(PROJECT_ID);
    h.pilot.buildExit = null;
    const waiting = h.manager.sandbox(PROJECT_ID, input);
    await until(() => h.host.children.length === 3);
    h.host.last.line('stderr', 'sandbox build error');
    h.host.last.exit(1);
    await expect(waiting).rejects.toMatchObject({
      message: BOT_MESSAGES.sandboxBuildFailed,
    });
    run.exit(5);
    await until(() => h.statuses.at(-1) === 'crashed');
    expect((await h.manager.status(PROJECT_ID)).lastError).toBe(
      BOT_MESSAGES.exited(5)
    );
  });
});

describe('검토 반영 (#55)', () => {
  it('보내는 순간 IPC가 닫혀 있으면 기다리지 않고 바로 실패한다', async () => {
    const h = setup();
    await h.manager.sandbox(PROJECT_ID, input);
    h.host.last.sendThrows = true;
    await expect(h.manager.sandbox(PROJECT_ID, input)).rejects.toMatchObject({
      message: BOT_MESSAGES.sandboxEnded,
    });
    // 끝나는 쪽의 정리가 다시 거절해도 처리되지 않은 거절이 남지 않는다
    h.host.last.exit(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  it('ready 시간이 지나면 그 프로세스를 지우고 끝날 때까지 기다린다 — 다음 요청은 새 프로세스로', async () => {
    const h = setup({ pilot: { sandboxReady: false } });
    await expect(h.manager.sandbox(PROJECT_ID, input)).rejects.toMatchObject({
      message: BOT_MESSAGES.sandboxStartFailed(''),
    });
    expect(h.host.last.done).toBe(true);
    h.pilot.sandboxReady = true;
    await h.manager.sandbox(PROJECT_ID, input);
    expect(h.host.children.map(h.kindOf)).toEqual([
      'build',
      'sandbox',
      'sandbox',
    ]);
  });

  it('빌드는 프로젝트마다 하나씩: 샌드박스가 빌드하는 동안 봇을 시작하면 그 빌드가 끝난 뒤에 빌드한다', async () => {
    const h = setup({ pilot: { buildExit: null } });
    const sandbox = h.manager.sandbox(PROJECT_ID, input);
    await until(() => h.host.children.length === 1);
    await h.manager.start(PROJECT_ID);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(h.host.children).toHaveLength(1);
    h.host.children[0]?.exit(0);
    await sandbox;
    await until(
      () => h.host.children.filter((c) => h.kindOf(c) === 'build').length === 2
    );
    h.host.children.filter((c) => h.kindOf(c) === 'build')[1]?.exit(0);
    await until(() => h.statuses.at(-1) === 'running');
  });
});
