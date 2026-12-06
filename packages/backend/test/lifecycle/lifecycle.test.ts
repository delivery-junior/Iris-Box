import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IrisBoxError,
  type ChildExit,
  type ChildHandle,
  type ChildSpec,
  type ProcessHost,
} from '@iris-box/core';
import { Logger, Redactor, type LogRecord } from '../../src/logging/index.ts';
import {
  ChildSupervisor,
  DEFAULT_GRACE_MS,
  DEFAULT_KEPT_LINES,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  Lifecycle,
  SHUTDOWN_ORDER,
  TIMED_OUT,
  stopChild,
  withTimeout,
} from '../../src/lifecycle/index.ts';

afterEach(() => {
  vi.useRealTimers();
});

function logs(redactor = new Redactor()) {
  const records: LogRecord[] = [];
  const logger = new Logger({ clock: () => 0, redactor });
  logger.addSink({ write: (r) => void records.push(r) });
  return { records, log: logger.for('lifecycle') };
}

/** 가짜 자식 프로세스. 메시지·신호에 어떻게 답할지 고른다 */
function fakeChild(
  options: {
    onMessage?: 'exit' | 'ignore' | 'throw';
    pid?: number;
  } = {}
) {
  let finish: (exit: ChildExit) => void = () => {};
  const exited = new Promise<ChildExit>((resolve) => (finish = resolve));
  let lineListener: (s: 'stdout' | 'stderr', l: string) => void = () => {};
  const calls: string[] = [];
  const handle: ChildHandle = {
    pid: options.pid ?? 1234,
    onLine: (listener) => void (lineListener = listener),
    onMessage: () => {},
    send: (message) => {
      calls.push(`send:${JSON.stringify(message)}`);
      if (options.onMessage === 'throw') throw new Error('ipc closed');
      if (options.onMessage === 'exit') finish({ code: 0, signal: null });
    },
    exited,
    stop: async (graceMs) => {
      calls.push(`stop:${graceMs}`);
      finish({ code: null, signal: 'SIGTERM' });
      return exited;
    },
  };
  return {
    handle,
    calls,
    line: (s: 'stdout' | 'stderr', l: string) => lineListener(s, l),
    exit: (exit: ChildExit) => finish(exit),
  };
}

describe('withTimeout', () => {
  it('먼저 끝난 쪽을 돌려준다', async () => {
    expect(await withTimeout(Promise.resolve(1), 1000)).toBe(1);
    vi.useFakeTimers();
    const pending = withTimeout(new Promise(() => {}), 50);
    await vi.advanceTimersByTimeAsync(50);
    expect(await pending).toBe(TIMED_OUT);
  });
});

describe('Lifecycle', () => {
  it('번호가 작은 것부터 차례로, 같은 번호는 함께 돈다. 한 번만 돈다', async () => {
    const { log } = logs();
    const lifecycle = new Lifecycle(log);
    const order: string[] = [];
    lifecycle.onShutdown({
      name: 'vm',
      order: SHUTDOWN_ORDER.runtime,
      run: () => void order.push('vm'),
    });
    lifecycle.onShutdown({
      name: 'bot',
      order: SHUTDOWN_ORDER.bot,
      run: async () => {
        await Promise.resolve();
        order.push('bot');
      },
    });
    lifecycle.onShutdown({
      name: 'scrcpy',
      order: SHUTDOWN_ORDER.screen,
      run: () => void order.push('scrcpy'),
    });
    const removed = lifecycle.onShutdown({
      name: 'gone',
      order: 1,
      run: () => void order.push('gone'),
    });
    removed();
    expect(lifecycle.closing).toBe(false);
    const first = lifecycle.shutdown();
    expect(lifecycle.closing).toBe(true);
    expect(lifecycle.shutdown()).toBe(first);
    await first;
    expect(order).toEqual(['bot', 'scrcpy', 'vm']);
    expect(() =>
      lifecycle.onShutdown({ name: 'late', order: 1, run: () => {} })
    ).toThrow('late');
  });

  it('실패하거나 시간을 넘긴 일은 경고를 남기고 넘어간다', async () => {
    vi.useFakeTimers();
    const { log, records } = logs();
    const lifecycle = new Lifecycle(log);
    const ran: string[] = [];
    lifecycle.onShutdown({
      name: 'throws',
      order: 1,
      run: () => {
        throw new Error('boom');
      },
    });
    lifecycle.onShutdown({
      name: 'hangs',
      order: 2,
      timeoutMs: 100,
      run: () => new Promise(() => {}),
    });
    lifecycle.onShutdown({
      name: 'default-timeout',
      order: 3,
      run: () => new Promise(() => {}),
    });
    lifecycle.onShutdown({
      name: 'after',
      order: 4,
      run: () => void ran.push('after'),
    });
    const done = lifecycle.shutdown();
    await vi.advanceTimersByTimeAsync(100 + DEFAULT_SHUTDOWN_TIMEOUT_MS);
    await done;
    expect(ran).toEqual(['after']);
    expect(records.map((r) => r.message)).toEqual([
      '끝내기: throws 에서 오류가 나 넘어갑니다',
      '끝내기: hangs 이(가) 100ms 안에 끝나지 않아 넘어갑니다',
      `끝내기: default-timeout 이(가) ${DEFAULT_SHUTDOWN_TIMEOUT_MS}ms 안에 끝나지 않아 넘어갑니다`,
    ]);
    expect(records[0]?.fields).toMatchObject({ error: { message: 'boom' } });
  });
});

describe('stopChild', () => {
  it('메시지 없이: 바로 신호(기본 5초)', async () => {
    const child = fakeChild();
    expect(await stopChild(child.handle)).toEqual({
      code: null,
      signal: 'SIGTERM',
    });
    expect(child.calls).toEqual([`stop:${DEFAULT_GRACE_MS}`]);
  });

  it('메시지로 끝나면 신호를 보내지 않는다', async () => {
    const child = fakeChild({ onMessage: 'exit' });
    const exit = await stopChild(child.handle, {
      message: { type: 'shutdown' },
    });
    expect(exit).toEqual({ code: 0, signal: null });
    expect(child.calls).toEqual(['send:{"type":"shutdown"}']);
  });

  it('메시지를 무시하면 기다린 뒤 신호, IPC 가 닫혀 있으면 기다리지 않고 바로 신호', async () => {
    vi.useFakeTimers();
    const ignoring = fakeChild({ onMessage: 'ignore' });
    const stopped = stopChild(ignoring.handle, {
      message: 'bye',
      messageGraceMs: 1000,
      signalGraceMs: 2000,
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(ignoring.calls).toEqual(['send:"bye"']);
    await vi.advanceTimersByTimeAsync(1);
    await stopped;
    expect(ignoring.calls).toEqual(['send:"bye"', 'stop:2000']);

    const closed = fakeChild({ onMessage: 'throw' });
    await stopChild(closed.handle, { message: 'bye' }); // 타이머를 돌리지 않아도 끝난다
    expect(closed.calls).toEqual(['send:"bye"', `stop:${DEFAULT_GRACE_MS}`]);
  });
});

describe('ChildSupervisor', () => {
  function setup(keptLines?: number) {
    const redactor = new Redactor();
    redactor.remember('fake-bot-token-77');
    const { log, records } = logs(redactor);
    const lifecycle = new Lifecycle(log);
    const children: ReturnType<typeof fakeChild>[] = [];
    const specs: ChildSpec[] = [];
    const host: ProcessHost = {
      spawn: (spec) => {
        specs.push(spec);
        const child = fakeChild({ pid: 100 + children.length });
        children.push(child);
        return child.handle;
      },
    };
    const supervisor = new ChildSupervisor(
      host,
      lifecycle,
      log,
      redactor,
      keptLines
    );
    return { supervisor, lifecycle, children, specs, records };
  }

  it('띄우고, 줄을 모으고, 스스로 끝나면 경고만 남기고 다시 띄우지 않는다', async () => {
    const { supervisor, children, specs, records } = setup(2);
    const seen: string[] = [];
    const child = supervisor.start(
      'bot',
      {
        cmd: 'node',
        args: ['dist/index.js'],
        env: { IRIS_TOKEN: 'fake-bot-token-77' },
        ipc: true,
      },
      { onLine: (stream, line) => seen.push(`${stream}:${line}`) }
    );
    expect(child.name).toBe('bot');
    expect(child.pid).toBe(100);
    expect(supervisor.running()).toEqual([child]);
    const fake = children[0]!;
    fake.line('stdout', 'one');
    fake.line('stderr', 'two');
    fake.line('stdout', 'three');
    expect(child.lastLines()).toEqual(['two', 'three']);
    expect(seen).toEqual(['stdout:one', 'stderr:two', 'stdout:three']);
    fake.exit({ code: 1, signal: null });
    expect(await child.exited).toEqual({ code: 1, signal: null });
    await Promise.resolve();
    expect(supervisor.running()).toEqual([]);
    expect(specs).toHaveLength(1); // 다시 띄우지 않았다
    expect(records.map((r) => `${r.level}:${r.message}`)).toEqual([
      'info:시작: bot',
      'warn:스스로 끝남: bot',
    ]);
    expect(records[0]?.fields).toEqual({
      pid: 100,
      cmd: 'node',
      args: ['dist/index.js'],
    });
    expect(JSON.stringify(records)).not.toContain('fake-bot-token-77');
  });

  it('자식의 출력 줄은 남기거나 넘기기 전에 가린다', () => {
    const { supervisor, children } = setup();
    const seen: string[] = [];
    const child = supervisor.start(
      'bot',
      { cmd: 'node', args: [], env: { IRIS_TOKEN: 'fake-bot-token-77' } },
      { onLine: (_stream, line) => seen.push(line) }
    );
    children[0]!.line('stdout', 'token=fake-bot-token-77');
    children[0]!.line('stderr', 'Authorization: Bearer abc.def');
    expect(child.lastLines()).toEqual([
      'token=***',
      'Authorization: Bearer ***',
    ]);
    expect(seen).toEqual(child.lastLines());
  });

  it('줄을 받지 않아도 되고, 0 으로 끝나면 info 다. 기본으로 200줄을 남긴다', async () => {
    const { supervisor, children, records } = setup();
    expect(DEFAULT_KEPT_LINES).toBe(200);
    const child = supervisor.start(
      'quiet',
      { cmd: 'x', args: [] },
      { stop: { message: 'bye' } }
    );
    for (let i = 0; i < 205; i += 1) children[0]!.line('stdout', `l${i}`);
    expect(child.lastLines()).toHaveLength(200);
    children[0]!.exit({ code: 0, signal: null });
    await child.exited;
    await Promise.resolve();
    expect(records.at(-1)?.message).toBe('끝남: quiet');
  });

  it('stop 은 한 번만 하고, 끝내기에서 순서대로 멈춘 뒤에는 새로 띄우지 않는다', async () => {
    const { supervisor, lifecycle, children, records } = setup();
    const bot = supervisor.start(
      'bot',
      { cmd: 'node', args: [] },
      {
        order: SHUTDOWN_ORDER.bot,
        stop: { message: 'x', messageGraceMs: 10, signalGraceMs: 20 },
      }
    );
    const screen = supervisor.start(
      'scrcpy',
      { cmd: 'scrcpy', args: [] },
      { order: SHUTDOWN_ORDER.screen, shutdownTimeoutMs: 50 }
    );
    expect(bot.stop()).toBe(bot.stop());
    await bot.stop();
    await lifecycle.shutdown();
    expect(children[0]!.calls).toEqual(['send:"x"', 'stop:20']);
    expect(children[1]!.calls).toEqual([`stop:${DEFAULT_GRACE_MS}`]);
    await screen.exited;
    await Promise.resolve();
    expect(records.filter((r) => r.level === 'warn')).toEqual([]);
    expect(() => supervisor.start('late', { cmd: 'x', args: [] })).toThrow(
      IrisBoxError
    );
  });
});
