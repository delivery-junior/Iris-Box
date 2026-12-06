import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHANNEL_PORT,
  PORT_MESSAGE,
  installBridge,
  type IrisBoxBridge,
} from '../src/preload/bridge.ts';
import { CHANNEL_PORT as MAIN_CHANNEL_PORT } from '../src/main/app.ts';

function harness() {
  let onPort: (event: { ports: unknown[] }) => void = () => {};
  const exposed: Record<string, Record<string, unknown>> = {};
  const posted: unknown[][] = [];
  installBridge(
    {
      on: (channel, listener) =>
        void (channel === CHANNEL_PORT && (onPort = listener)),
    },
    { exposeInMainWorld: (key, api) => void (exposed[key] = api) },
    { postMessage: (...args) => void posted.push(args) }
  );
  return {
    exposed,
    posted,
    arrive: (port: unknown) => onPort({ ports: [port] }),
    api: exposed.irisBox as unknown as IrisBoxBridge,
  };
}

describe('preload', () => {
  it('화면에 내놓는 것은 irisBox.connect 하나뿐이다', () => {
    const { exposed } = harness();
    expect(Object.keys(exposed)).toEqual(['irisBox']);
    expect(Object.keys(exposed.irisBox ?? {})).toEqual(['connect']);
    expect(CHANNEL_PORT).toBe(MAIN_CHANNEL_PORT);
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
});

describe('진입 파일 (preload/preload.ts)', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('electron');
    vi.unstubAllGlobals();
  });

  it('Electron 의 ipcRenderer · contextBridge 와 window 를 넘긴다', async () => {
    const on = vi.fn();
    const exposeInMainWorld = vi.fn();
    vi.doMock('electron', () => ({
      ipcRenderer: { on },
      contextBridge: { exposeInMainWorld },
    }));
    vi.stubGlobal('window', { postMessage: vi.fn() });
    await import('../src/preload/preload.ts');
    expect(on).toHaveBeenCalledWith('iris-box:port', expect.any(Function));
    expect(exposeInMainWorld).toHaveBeenCalledWith('irisBox', {
      connect: expect.any(Function),
    });
  });
});
