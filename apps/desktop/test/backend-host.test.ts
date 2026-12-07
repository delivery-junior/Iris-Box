import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import type {
  Backend,
  BackendEnvironment,
  BackendOptions,
  BackendPort,
} from '@iris-box/backend';
import {
  startBackendHost,
  toBackendPort,
  type HostServices,
  type ParentPortLike,
  type PortLike,
} from '../src/backend-host/host.ts';
import { GRANT_LIMIT } from '../src/backend-host/protocol.ts';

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
    expect(create).toHaveBeenCalledWith(environment, {
      requestSecret: expect.any(Function),
      resolveGrant: expect.any(Function),
      consumeGrant: expect.any(Function),
    });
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

  it('init 이 두 번 와도 백엔드는 하나만 띄운다', async () => {
    const host = fakeParent();
    const create = vi.fn(async () => fakeBackend().backend);
    startBackendHost(host.parent, create, vi.fn());
    host.send({ type: 'init', environment });
    host.send({ type: 'init', environment });
    await settle();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('비밀값은 main 에 묻고 같은 번호의 답으로 끝난다 (실패는 그 문장 그대로)', async () => {
    const host = fakeParent();
    let services!: HostServices;
    startBackendHost(
      host.parent,
      async (_environment, given) => {
        services = given;
        return fakeBackend().backend;
      },
      vi.fn()
    );
    host.send({ type: 'init', environment });
    await settle();

    const first = services.requestSecret({ op: 'get', name: 'iris-token' });
    const second = services.requestSecret({ op: 'list' });
    expect(host.posted).toEqual([
      { type: 'ready' },
      { type: 'secret', id: 1, request: { op: 'get', name: 'iris-token' } },
      { type: 'secret', id: 2, request: { op: 'list' } },
    ]);
    host.send({ type: 'secret-answer', id: 2, error: '암호화할 수 없습니다.' });
    host.send({ type: 'secret-answer', id: 1, answer: { value: 'v' } });
    host.send({ type: 'secret-answer', id: 9, answer: {} }); // 모르는 번호는 버린다
    await expect(first).resolves.toEqual({ value: 'v' });
    await expect(second).rejects.toMatchObject({
      code: 'config',
      message: '암호화할 수 없습니다.',
    });
  });

  it('고른 경로는 main 이 알려 준 표와 종류가 맞을 때만 돌려준다', async () => {
    const host = fakeParent();
    let services!: HostServices;
    startBackendHost(
      host.parent,
      async (_environment, given) => {
        services = given;
        return fakeBackend().backend;
      },
      vi.fn()
    );
    host.send({ type: 'init', environment });
    host.send({ type: 'grant', grant: 'g-1', kind: 'apk', path: '/x/a.apk' });
    await settle();
    expect(services.resolveGrant('g-1', 'apk')).toBe('/x/a.apk');
    expect(services.resolveGrant('g-1', 'project-dir')).toBeUndefined();
    expect(services.resolveGrant('g-2', 'apk')).toBeUndefined();
    // 쓴 표는 잊는다. 모르는 표를 잊으라고 해도 아무 일도 없다
    services.consumeGrant('g-1');
    services.consumeGrant('g-2');
    expect(services.resolveGrant('g-1', 'apk')).toBeUndefined();
  });

  it('고른 경로는 main 과 같은 한도까지만 기억하고 오래된 것부터 잊는다', async () => {
    const host = fakeParent();
    let services!: HostServices;
    startBackendHost(
      host.parent,
      async (_environment, given) => {
        services = given;
        return fakeBackend().backend;
      },
      vi.fn()
    );
    host.send({ type: 'init', environment });
    await settle();
    for (let i = 0; i <= GRANT_LIMIT; i += 1) {
      host.send({ type: 'grant', grant: `g${i}`, kind: 'apk', path: `/${i}` });
    }
    expect(services.resolveGrant('g0', 'apk')).toBeUndefined();
    expect(services.resolveGrant('g1', 'apk')).toBe('/1');
    expect(services.resolveGrant(`g${GRANT_LIMIT}`, 'apk')).toBe(
      `/${GRANT_LIMIT}`
    );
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

  it('process.parentPort 에 붙어 진짜 구현을 꽂은 createBackend 로 시작하고, 끝낼 때 process.exit 를 부른다', async () => {
    const host = fakeParent();
    (process as unknown as { parentPort: ParentPortLike }).parentPort =
      host.parent;
    const { backend } = fakeBackend();
    const createBackend = vi.fn(async () => backend);
    vi.doMock('@iris-box/backend', async (importOriginal) => ({
      ...(await importOriginal<object>()),
      createBackend,
    }));
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation((() => {}) as never);

    await import('../src/backend-host/main.ts');
    host.send({ type: 'init', environment });
    await settle();
    expect(createBackend).toHaveBeenCalledTimes(1);
    const [given, options] = createBackend.mock.calls[0] as unknown as [
      BackendEnvironment,
      BackendOptions,
    ];
    expect(given).toBe(environment);
    expect(Object.keys(options.areas ?? {}).sort()).toEqual([
      'bot',
      'iris',
      'runtime',
      'studio',
    ]);
    expect(options.projects).toBeDefined();
    expect(options.secrets).toBeDefined();
    expect(options.system?.root).toBe(
      fileURLToPath(new URL('../../../', import.meta.url))
    );
    expect(options.processHost).toBeDefined();
    expect(host.posted).toEqual([{ type: 'ready' }]);
    host.send({ type: 'shutdown' });
    await settle();
    expect(exit).toHaveBeenCalledWith(0);
    exit.mockRestore();
  });
});
