import { describe, expect, it, vi } from 'vitest';
import type { HostMessage } from '../src/backend-host/protocol.ts';
import {
  BackendSupervisor,
  RESTART_LIMIT,
  RESTART_WINDOW_MS,
  SHUTDOWN_TIMEOUT_MS,
  type BackendState,
  type SupervisorDeps,
  type UtilityProcessLike,
} from '../src/main/backend-supervisor.ts';

const environment = {
  version: '1.2.3',
  homeDir: '/nonexistent/home',
  resourcesDir: '/nonexistent/resources',
  platform: 'linux' as const,
  arch: 'x64',
};

function fakeChild() {
  const listeners: Record<string, ((value: never) => void)[]> = {};
  const posted: [HostMessage, unknown[] | undefined][] = [];
  const child: UtilityProcessLike = {
    postMessage: (message, transfer) => void posted.push([message, transfer]),
    on: (event: string, listener: (value: never) => void) =>
      void (listeners[event] ??= []).push(listener),
    kill: vi.fn(() => true),
  };
  return {
    child,
    posted,
    send: (message: unknown) =>
      listeners.message?.forEach((listener) => listener(message as never)),
    exit: (code = 1) =>
      listeners.exit?.forEach((listener) => listener(code as never)),
  };
}

function harness(overrides: Partial<SupervisorDeps> = {}) {
  const children: ReturnType<typeof fakeChild>[] = [];
  const states: BackendState[] = [];
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  let now = 1_000_000;
  const onSpawn = vi.fn();
  const onActivity = vi.fn();
  const supervisor = new BackendSupervisor({
    fork: () => {
      const next = fakeChild();
      children.push(next);
      return next.child;
    },
    environment,
    onState: (state) => states.push(state),
    onSpawn,
    answerSecret: async () => ({ names: [] }),
    onActivity,
    now: () => now,
    setTimer: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => void (timer.cancelled = true);
    },
    ...overrides,
  });
  return {
    supervisor,
    children,
    states,
    timers,
    onSpawn,
    onActivity,
    advance: (ms: number) => void (now += ms),
    /** 걸려 있는 가장 최근 타이머를 돌린다 */
    fire: () => {
      const timer = timers.filter((t) => !t.cancelled).at(-1)!;
      timer.cancelled = true;
      timer.run();
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('BackendSupervisor', () => {
  it('띄우면 init을 보내고 onSpawn을 부른다. ready가 오면 ready', () => {
    const h = harness();
    h.supervisor.start();
    expect(h.children).toHaveLength(1);
    expect(h.children[0]!.posted[0]).toEqual([
      { type: 'init', environment },
      undefined,
    ]);
    expect(h.onSpawn).toHaveBeenCalledTimes(1);
    expect(h.supervisor.state).toBe('starting');
    h.children[0]!.send({ type: 'ready' });
    expect(h.states).toEqual(['starting', 'ready']);
  });

  it('post는 지금 프로세스에 보낸다. 다시 띄우는 사이에는 false', () => {
    const h = harness();
    h.supervisor.start();
    expect(h.supervisor.post({ type: 'attach' }, ['port'])).toBe(true);
    expect(h.supervisor.post({ type: 'shutdown' })).toBe(true);
    expect(h.children[0]!.posted.slice(1)).toEqual([
      [{ type: 'attach' }, ['port']],
      [{ type: 'shutdown' }, undefined],
    ]);
    h.children[0]!.exit();
    expect(h.supervisor.post({ type: 'attach' }, ['port'])).toBe(false);
  });

  it('죽으면 1초 · 2초 · 4초 뒤에 다시 띄우고, 60초 안에 네 번째로 죽으면 failed에서 멈춘다', () => {
    const h = harness();
    h.supervisor.start();
    const delays: number[] = [];
    for (let i = 0; i < RESTART_LIMIT; i += 1) {
      h.children.at(-1)!.exit();
      expect(h.supervisor.state).toBe('restarting');
      delays.push(h.timers.at(-1)!.ms);
      h.advance(1_000);
      h.fire();
      expect(h.children).toHaveLength(i + 2);
    }
    expect(delays).toEqual([1_000, 2_000, 4_000]);
    h.children.at(-1)!.exit();
    expect(h.supervisor.state).toBe('failed');
    expect(h.children).toHaveLength(RESTART_LIMIT + 1);
    expect(h.timers.filter((t) => !t.cancelled)).toHaveLength(0);
    expect(h.states.at(-1)).toBe('failed');
  });

  it('60초가 지난 재시작은 세지 않는다', () => {
    const h = harness();
    h.supervisor.start();
    for (let i = 0; i < RESTART_LIMIT; i += 1) {
      h.children.at(-1)!.exit();
      h.fire();
    }
    h.advance(RESTART_WINDOW_MS);
    h.children.at(-1)!.exit();
    expect(h.supervisor.state).toBe('restarting');
    expect(h.timers.at(-1)!.ms).toBe(1_000);
  });

  it('예전 프로세스가 보낸 것과 예전 프로세스의 종료는 무시한다', () => {
    const h = harness();
    h.supervisor.start();
    const old = h.children[0]!;
    old.exit();
    h.fire();
    old.send({ type: 'ready' });
    old.exit();
    expect(h.supervisor.state).toBe('restarting');
    expect(h.children).toHaveLength(2);
  });

  it('모르는 메시지는 버린다', () => {
    const h = harness();
    h.supervisor.start();
    for (const message of [null, 'x', {}, { type: 'secret', id: 'a' }]) {
      h.children[0]!.send(message);
    }
    expect(h.states).toEqual(['starting']);
    expect(h.children[0]!.posted).toHaveLength(1);
  });

  it('비밀값 요청은 그 프로세스에게만 같은 번호로 답한다 (실패는 문장만)', async () => {
    const answerSecret = vi
      .fn()
      .mockResolvedValueOnce({ value: 'v' })
      .mockRejectedValueOnce(new Error('암호화할 수 없습니다.'))
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('늦음'));
    const h = harness({ answerSecret });
    h.supervisor.start();
    const child = h.children[0]!;
    child.send({ type: 'secret', id: 1, request: { op: 'get', name: 'a' } });
    child.send({ type: 'secret', id: 2, request: { op: 'list' } });
    await settle();
    expect(answerSecret).toHaveBeenCalledWith({ op: 'get', name: 'a' });
    expect(child.posted.slice(1)).toEqual([
      [{ type: 'secret-answer', id: 1, answer: { value: 'v' } }, undefined],
      [
        { type: 'secret-answer', id: 2, error: '암호화할 수 없습니다.' },
        undefined,
      ],
    ]);

    // 답이 오기 전에 프로세스가 바뀌면 새 프로세스에 엉뚱한 답을 보내지 않는다
    child.send({ type: 'secret', id: 3, request: { op: 'list' } });
    child.send({ type: 'secret', id: 4, request: { op: 'list' } });
    child.exit();
    h.fire();
    await settle();
    expect(child.posted).toHaveLength(3);
    expect(h.children[1]!.posted).toHaveLength(1); // init 뿐
  });

  it('stop: shutdown을 보내고 끝나기를 기다린다. 그 뒤에는 다시 띄우지 않는다', async () => {
    const h = harness();
    h.supervisor.start();
    const child = h.children[0]!;
    const stopped = h.supervisor.stop();
    expect(h.supervisor.stop()).toBe(stopped);
    expect(child.posted.at(-1)).toEqual([{ type: 'shutdown' }, undefined]);
    child.exit(0);
    await stopped;
    expect(child.child.kill).not.toHaveBeenCalled();
    expect(h.timers.at(-1)!.cancelled).toBe(true);
    expect(h.children).toHaveLength(1);
    expect(h.supervisor.state).toBe('starting');
  });

  it('stop: stopAndroid를 주면 안드로이드도 중지하라고 함께 알리고, 준 시간만큼 기다린다', async () => {
    const h = harness();
    h.supervisor.start();
    const child = h.children[0]!;
    const stopped = h.supervisor.stop(90_000, { stopAndroid: true });
    expect(child.posted.at(-1)).toEqual([
      { type: 'shutdown', stopAndroid: true },
      undefined,
    ]);
    expect(h.timers.at(-1)!.ms).toBe(90_000);
    child.exit(0);
    await stopped;
  });

  it('activity 보고는 모양을 확인한 뒤에만 넘긴다 (지난 프로세스의 것은 버린다)', () => {
    const h = harness();
    h.supervisor.start();
    const first = h.children[0]!;
    first.send({ type: 'activity', activity: { android: 'ready', bots: 2 } });
    expect(h.onActivity).toHaveBeenLastCalledWith({
      android: 'ready',
      bots: 2,
    });
    for (const activity of [
      undefined,
      { android: 3, bots: 0 },
      { android: null, bots: -1 },
      { android: null, bots: 1.5 },
      { android: null, bots: '1' },
    ]) {
      first.send({ type: 'activity', activity });
    }
    expect(h.onActivity).toHaveBeenCalledTimes(1);
    first.send({ type: 'activity', activity: { android: null, bots: 0 } });
    expect(h.onActivity).toHaveBeenLastCalledWith({ android: null, bots: 0 });
    first.exit();
    first.send({ type: 'activity', activity: { android: 'ready', bots: 0 } });
    expect(h.onActivity).toHaveBeenCalledTimes(2);
  });

  it('stop: 늦으면 강제로 끝낸다', async () => {
    const h = harness();
    h.supervisor.start();
    const stopped = h.supervisor.stop();
    expect(h.timers.at(-1)!.ms).toBe(SHUTDOWN_TIMEOUT_MS);
    h.fire();
    await stopped;
    expect(h.children[0]!.child.kill).toHaveBeenCalledTimes(1);
  });

  it('stop: 다시 띄우려고 기다리는 중이면 그 예약을 지우고 바로 끝난다', async () => {
    const h = harness();
    h.supervisor.start();
    h.children[0]!.exit();
    const pending = h.timers.at(-1)!;
    await h.supervisor.stop();
    expect(pending.cancelled).toBe(true);
    expect(h.children).toHaveLength(1);
  });

  it('stop: 시작 전이면 바로 끝난다', async () => {
    const h = harness();
    await h.supervisor.stop();
    expect(h.children).toHaveLength(0);
  });

  it('기본 시계·타이머로도 돈다', async () => {
    vi.useFakeTimers();
    try {
      const children: ReturnType<typeof fakeChild>[] = [];
      const supervisor = new BackendSupervisor({
        fork: () => {
          const next = fakeChild();
          children.push(next);
          return next.child;
        },
        environment,
        onState: () => {},
        onSpawn: () => {},
        answerSecret: async () => ({}),
        onActivity: () => {},
      });
      supervisor.start();
      children[0]!.exit();
      vi.advanceTimersByTime(1_000);
      expect(children).toHaveLength(2);
      // 제때 끝나면 강제 종료 타이머를 지운다
      const stopped = supervisor.stop(10);
      children[1]!.exit(0);
      await stopped;
      vi.advanceTimersByTime(10);
      expect(children[1]!.child.kill).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
