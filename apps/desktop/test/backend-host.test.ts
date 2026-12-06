import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Backend,
  BackendEnvironment,
  BackendPort,
} from '@iris-box/backend';
import {
  startBackendHost,
  toBackendPort,
  type ParentPortLike,
  type PortLike,
} from '../src/backend-host/host.ts';

const environment: BackendEnvironment = {
  version: '1.2.3',
  homeDir: '/nonexistent/home',
  resourcesDir: '/nonexistent/resources',
  platform: 'linux',
  arch: 'x64',
};

function fakePort() {
  const listeners: Record<string, ((event: { data: unknown }) => void)[]> = {};
  const port: PortLike = {
    on: (event: string, listener: (event: { data: unknown }) => void) => {
      (listeners[event] ??= []).push(listener);
    },
    postMessage: vi.fn(),
    start: vi.fn(),
  };
  return {
    port,
    emit: (event: string, data?: unknown) =>
      listeners[event]?.forEach((listener) => listener({ data })),
  };
}

function fakeParent() {
  let listener: (event: {
    data: unknown;
    ports: PortLike[];
  }) => void = () => {};
  const posted: unknown[] = [];
  const parent: ParentPortLike = {
    on: (_event, next) => void (listener = next),
    postMessage: (message) => void posted.push(message),
  };
  return {
    parent,
    posted,
    send: (data: unknown, ports: PortLike[] = []) => listener({ data, ports }),
  };
}

function fakeBackend() {
  const attached: BackendPort[] = [];
  const backend: Backend = {
    attach: (port) => void attached.push(port),
    close: vi.fn(async () => {}),
  };
  return { backend, attached };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('toBackendPort', () => {
  it('봉투를 그대로 싣고, 듣기 시작할 때 포트를 연다', () => {
    const { port, emit } = fakePort();
    const backendPort = toBackendPort(port);
    const frames: unknown[] = [];
    let closed = 0;
    backendPort.onFrame((frame) => frames.push(frame));
    backendPort.onClose(() => (closed += 1));
    expect(port.start).toHaveBeenCalledTimes(1);

    emit('message', {
      t: 'req',
      id: 1,
      method: 'app.ping',
      params: { nonce: 'a' },
    });
    expect(frames).toEqual([
      { t: 'req', id: 1, method: 'app.ping', params: { nonce: 'a' } },
    ]);
    backendPort.post({ t: 'res', id: 1, ok: true, result: 1 });
    expect(port.postMessage).toHaveBeenCalledWith({
      t: 'res',
      id: 1,
      ok: true,
      result: 1,
    });
    emit('close');
    expect(closed).toBe(1);
  });
});

describe('startBackendHost', () => {
  it('init 을 받으면 백엔드를 띄우고 ready 를 알린다. 그 뒤에 온 포트는 바로 붙인다', async () => {
    const host = fakeParent();
    const { backend, attached } = fakeBackend();
    const create = vi.fn(async () => backend);
    const exit = vi.fn();
    startBackendHost(host.parent, create, exit);

    host.send({ type: 'init', environment });
    await settle();
    expect(create).toHaveBeenCalledWith(environment);
    expect(host.posted).toEqual([{ type: 'ready' }]);

    host.send({ type: 'attach' }, [fakePort().port]);
    expect(attached).toHaveLength(1);
    host.send({ type: 'attach' }); // 포트 없이 온 것은 무시한다
    expect(attached).toHaveLength(1);
    expect(exit).not.toHaveBeenCalled();
  });

  it('백엔드가 뜨기 전에 온 포트는 모아 두었다가 붙인다', async () => {
    const host = fakeParent();
    const { backend, attached } = fakeBackend();
    startBackendHost(host.parent, async () => backend, vi.fn());

    host.send({ type: 'attach' }, [fakePort().port]);
    host.send({ type: 'attach' }, [fakePort().port]);
    expect(attached).toHaveLength(0);
    host.send({ type: 'init', environment });
    await settle();
    expect(attached).toHaveLength(2);
  });

  it('shutdown 을 받으면 백엔드를 닫고 0 으로 끝난다', async () => {
    const host = fakeParent();
    const { backend } = fakeBackend();
    const exit = vi.fn();
    startBackendHost(host.parent, async () => backend, exit);
    host.send({ type: 'init', environment });
    await settle();
    host.send({ type: 'shutdown' });
    await settle();
    expect(backend.close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('백엔드가 뜨기 전에 shutdown 이 와도 끝난다', async () => {
    const host = fakeParent();
    const exit = vi.fn();
    startBackendHost(host.parent, () => new Promise(() => {}), exit);
    host.send({ type: 'shutdown' });
    await settle();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('모르는 메시지는 버린다', async () => {
    const host = fakeParent();
    const create = vi.fn(async () => fakeBackend().backend);
    const exit = vi.fn();
    startBackendHost(host.parent, create, exit);
    for (const data of [null, undefined, 'text', 42, {}, { type: 'other' }]) {
      host.send(data);
    }
    await settle();
    expect(create).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    expect(host.posted).toEqual([]);
  });

  it('백엔드를 띄우지 못하면 1 로 끝난다', async () => {
    const host = fakeParent();
    const exit = vi.fn();
    startBackendHost(
      host.parent,
      () => Promise.reject(new Error('boom')),
      exit
    );
    host.send({ type: 'init', environment });
    await settle();
    expect(exit).toHaveBeenCalledWith(1);
    expect(host.posted).toEqual([]);
  });
});

describe('진입 파일 (backend-host/main.ts)', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('@iris-box/backend');
    delete (process as { parentPort?: unknown }).parentPort;
  });

  it('process.parentPort 에 붙어 진짜 createBackend 로 시작하고, 끝낼 때 process.exit 를 부른다', async () => {
    const host = fakeParent();
    (process as unknown as { parentPort: ParentPortLike }).parentPort =
      host.parent;
    const { backend } = fakeBackend();
    const createBackend = vi.fn(async () => backend);
    vi.doMock('@iris-box/backend', () => ({ createBackend }));
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as never);

    await import('../src/backend-host/main.ts');
    host.send({ type: 'init', environment });
    await settle();
    expect(createBackend).toHaveBeenCalledWith(environment);
    expect(host.posted).toEqual([{ type: 'ready' }]);
    host.send({ type: 'shutdown' });
    await settle();
    expect(exit).toHaveBeenCalledWith(0);
    exit.mockRestore();
  });
});
