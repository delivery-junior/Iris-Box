import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHANNEL_BACKEND_STATE,
  CHANNEL_PICK,
  CHANNEL_PORT,
  CHANNEL_QUIT_BEHAVIOR,
  CHANNEL_WINDOW,
  PORT_MESSAGE,
  installBridge,
  type BackendStatePayload,
  type IrisBoxBridge,
} from '../src/preload/bridge.ts';
import { CHANNELS } from '../src/main/ipc.ts';

function harness() {
  const listeners: Record<
    string,
    (event: { ports: unknown[] }, payload?: unknown) => void
  > = {};
  const exposed: Record<string, Record<string, unknown>> = {};
  const posted: unknown[][] = [];
  const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => ({
    grants: ['g'],
  }));
  installBridge(
    {
      on: (channel, listener) => void (listeners[channel] = listener),
      invoke,
    },
    { exposeInMainWorld: (key, api) => void (exposed[key] = api) },
    { postMessage: (...args) => void posted.push(args) }
  );
  return {
    exposed,
    posted,
    invoke,
    listeners,
    arrive: (port: unknown) => listeners[CHANNEL_PORT]?.({ ports: [port] }),
    state: (payload: BackendStatePayload) =>
      listeners[CHANNEL_BACKEND_STATE]?.({ ports: [] }, payload),
    api: exposed.irisBox as unknown as IrisBoxBridge,
  };
}

const ready: BackendStatePayload = { state: 'ready', secretProtection: 'os' };

describe('preload', () => {
  it('화면에 내놓는 것은 irisBox의 여섯 함수뿐이고, 채널은 main의 표와 같다', () => {
    const { exposed, listeners } = harness();
    expect(Object.keys(exposed)).toEqual(['irisBox']);
    expect(Object.keys(exposed.irisBox ?? {}).sort()).toEqual([
      'connect',
      'onBackendState',
      'pick',
      'quitBehavior',
      'setQuitBehavior',
      'windowControl',
    ]);
    expect([
      CHANNEL_PORT,
      CHANNEL_BACKEND_STATE,
      CHANNEL_PICK,
      CHANNEL_WINDOW,
      CHANNEL_QUIT_BEHAVIOR,
    ]).toEqual([...CHANNELS]);
    // 듣는 채널은 main → 화면 둘뿐
    expect(Object.keys(listeners).sort()).toEqual([
      CHANNEL_BACKEND_STATE,
      CHANNEL_PORT,
    ]);
  });

  it('포트가 먼저 오면 쥐고 있다가 화면이 달라고 할 때 넘긴다', () => {
    const { posted, arrive, api } = harness();
    const port = { name: 'port' };
    arrive(port);
    expect(posted).toEqual([]);
    api.connect();
    expect(posted).toEqual([[PORT_MESSAGE, '*', [port]]]);
    api.connect(); // 넘긴 포트를 다시 넘기지 않는다
    expect(posted).toHaveLength(1);
  });

  it('화면이 먼저 달라고 했으면 포트가 오는 대로 넘긴다 (백엔드가 다시 떠서 또 올 때도)', () => {
    const { posted, arrive, api } = harness();
    api.connect();
    expect(posted).toEqual([]);
    arrive('first');
    arrive('second');
    expect(posted).toEqual([
      [PORT_MESSAGE, '*', ['first']],
      [PORT_MESSAGE, '*', ['second']],
    ]);
  });

  it('백엔드 상태: 늦게 들어도 마지막 상태를 곧바로 받고, 그만 들으면 더 받지 않는다', () => {
    const { api, state } = harness();
    const early = vi.fn();
    const stopEarly = api.onBackendState(early);
    expect(early).not.toHaveBeenCalled(); // 아직 받은 상태가 없다
    state({ state: 'starting', secretProtection: 'os' });
    state(ready);
    const late = vi.fn();
    api.onBackendState(late);
    expect(late).toHaveBeenCalledWith(ready);
    stopEarly();
    state({ state: 'restarting', secretProtection: 'os' });
    expect(early).toHaveBeenCalledTimes(2);
    expect(late).toHaveBeenCalledTimes(2);
  });

  it('고르기 창과 창 조작은 정해진 채널로만 보낸다', async () => {
    const { api, invoke } = harness();
    await expect(api.pick('apk')).resolves.toEqual({ grants: ['g'] });
    await expect(
      api.windowControl({ action: 'theme', theme: 'dark' })
    ).resolves.toBeUndefined();
    invoke.mockResolvedValueOnce('ask').mockResolvedValueOnce('background');
    await expect(api.quitBehavior()).resolves.toBe('ask');
    await expect(api.setQuitBehavior('background')).resolves.toBe('background');
    expect(invoke.mock.calls).toEqual([
      [CHANNEL_PICK, 'apk'],
      [CHANNEL_WINDOW, { action: 'theme', theme: 'dark' }],
      [CHANNEL_QUIT_BEHAVIOR],
      [CHANNEL_QUIT_BEHAVIOR, { behavior: 'background' }],
    ]);
  });
});

describe('진입 파일 (preload/preload.ts)', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('electron');
    vi.unstubAllGlobals();
  });

  it('Electron의 ipcRenderer · contextBridge와 window를 넘긴다', async () => {
    const on = vi.fn();
    const exposeInMainWorld = vi.fn();
    vi.doMock('electron', () => ({
      ipcRenderer: { on, invoke: vi.fn() },
      contextBridge: { exposeInMainWorld },
    }));
    vi.stubGlobal('window', { postMessage: vi.fn() });
    await import('../src/preload/preload.ts');
    expect(on).toHaveBeenCalledWith('iris-box:port', expect.any(Function));
    expect(exposeInMainWorld).toHaveBeenCalledWith('irisBox', {
      connect: expect.any(Function),
      onBackendState: expect.any(Function),
      pick: expect.any(Function),
      windowControl: expect.any(Function),
      quitBehavior: expect.any(Function),
      setQuitBehavior: expect.any(Function),
    });
  });
});
