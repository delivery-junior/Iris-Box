import { sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHANNEL_PORT,
  createAppProtocolHandler,
  startMain,
  type ElectronLike,
  type MainConfig,
} from '../src/main/app.ts';
import {
  APP_ENTRY,
  CONTENT_SECURITY_POLICY,
  WINDOW_SECURITY,
  isAppUrl,
  resolveAppFile,
} from '../src/main/security.ts';

const root = `${sep}opt${sep}app${sep}renderer`;

describe('창 보안 설정', () => {
  it('화면에 Node 권한을 주지 않는다 (docs/ARCHITECTURE.md 의 표와 같은 값)', () => {
    expect(WINDOW_SECURITY).toEqual({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
    });
  });

  it('CSP 는 앱 안의 것만 허용하고 네트워크를 막는다', () => {
    expect(CONTENT_SECURITY_POLICY).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe');
  });
});

describe('앱 안 파일 주소', () => {
  it('우리 주소만 우리 화면으로 본다', () => {
    expect(isAppUrl('app://iris-box')).toBe(true);
    expect(isAppUrl('app://iris-box/index.html')).toBe(true);
    expect(isAppUrl('app://iris-box.evil/index.html')).toBe(false);
    expect(isAppUrl('https://example.com/')).toBe(false);
    expect(isAppUrl('file:///etc/passwd')).toBe(false);
  });

  it('주소를 화면 폴더 안의 파일로 바꾼다', () => {
    expect(resolveAppFile(root, 'app://iris-box/')).toBe(
      `${root}${sep}index.html`
    );
    expect(resolveAppFile(root, 'app://iris-box/assets/a%20b.js')).toBe(
      `${root}${sep}assets${sep}a b.js`
    );
  });

  it('주소 해석 단계에서 접힌 ".." 는 화면 폴더 안에 머문다', () => {
    // URL 은 %2e%2e 를 ".." 로 보고 주소의 맨 위에서 멈춘다 → 폴더 밖으로 나가지 못한다
    expect(
      resolveAppFile(root, 'app://iris-box/%2e%2e/%2e%2e/etc/passwd')
    ).toBe(`${root}${sep}etc${sep}passwd`);
  });

  it('폴더를 벗어나는 주소, 다른 주소, 깨진 주소는 받지 않는다', () => {
    for (const url of [
      'app://iris-box/..%2f..%2fsecret',
      'app://iris-box/a/%00.js',
      'app://iris-box/%E0%A4%A',
      'app://other/index.html',
      'https://iris-box/index.html',
      'not a url',
    ]) {
      expect(resolveAppFile(root, url), url).toBeNull();
    }
  });

  it('app:// 요청에 파일 내용과 CSP 를 함께 준다', async () => {
    const fetched: string[] = [];
    const handler = createAppProtocolHandler(root, async (url) => {
      fetched.push(url);
      return new Response('<html></html>', {
        headers: { 'content-type': 'text/html' },
      });
    });
    const response = await handler({ url: APP_ENTRY });
    expect(fetched).toHaveLength(1);
    expect(fetched[0]?.startsWith('file://')).toBe(true);
    expect(fetched[0]?.endsWith('/renderer/index.html')).toBe(true);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<html></html>');
    expect(response.headers.get('content-type')).toBe('text/html');
    expect(response.headers.get('content-security-policy')).toBe(
      CONTENT_SECURITY_POLICY
    );
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('종류를 모르는 파일도 CSP 를 붙여 주고, 폴더 밖은 404 로 답한다', async () => {
    const fetchFile = vi.fn(async () => {
      const response = new Response('x');
      response.headers.delete('content-type');
      return response;
    });
    const handler = createAppProtocolHandler(root, fetchFile);
    const plain = await handler({ url: 'app://iris-box/data.bin' });
    expect(plain.headers.get('content-security-policy')).toBe(
      CONTENT_SECURITY_POLICY
    );
    // 원래 응답에 종류가 없었으므로 fetchFile 의 것을 옮기지 않는다
    expect(fetchFile).toHaveBeenCalledTimes(1);

    const outside = await handler({ url: 'app://iris-box/..%2f..%2fsecret' });
    expect(outside.status).toBe(404);
    expect(fetchFile).toHaveBeenCalledTimes(1);
  });
});

// ── 가짜 Electron ─────────────────────────────────────────────────────
function fakeElectron() {
  const log: string[] = [];
  const appListeners: Record<string, () => void> = {};
  const contentListeners: Record<string, (...args: never[]) => void> = {};
  let ready: () => void = () => {};
  const whenReady = new Promise<void>((resolve) => (ready = resolve));

  const backend = { postMessage: vi.fn() };
  const contents = {
    setWindowOpenHandler: vi.fn(),
    on: (event: string, listener: (...args: never[]) => void) =>
      void (contentListeners[event] = listener),
    postMessage: vi.fn(),
    session: { setPermissionRequestHandler: vi.fn() },
  };
  const windowOptions: unknown[] = [];
  const windowListeners: Record<string, () => void> = {};
  const loadURL = vi.fn(async () => {});
  const channels: { port1: object; port2: object }[] = [];
  const handle = vi.fn();
  const fetch = vi.fn(async () => new Response('file'));

  const electron = {
    app: {
      whenReady: () => whenReady,
      on: (event: string, listener: () => void) =>
        void (appListeners[event] = listener),
      quit: vi.fn(() => log.push('quit')),
    },
    BrowserWindow: class {
      webContents = contents;
      loadURL = loadURL;
      on = (event: string, listener: () => void) =>
        void (windowListeners[event] = listener);
      constructor(options: unknown) {
        windowOptions.push(options);
      }
    },
    MessageChannelMain: class {
      port1 = {};
      port2 = {};
      constructor() {
        channels.push(this);
      }
    },
    utilityProcess: { fork: vi.fn(() => backend) },
    protocol: {
      registerSchemesAsPrivileged: vi.fn(() => log.push('register')),
      handle,
    },
    net: { fetch },
  };
  return {
    electron: electron as unknown as ElectronLike,
    raw: electron,
    log,
    backend,
    contents,
    windowOptions,
    windowListeners,
    loadURL,
    channels,
    handle,
    fetch,
    appListeners,
    contentListeners,
    ready: async () => {
      ready();
      await whenReady;
      await Promise.resolve();
    },
  };
}

const config: MainConfig = {
  rendererDir: root,
  preloadFile: '/opt/app/preload/preload.cjs',
  backendEntry: '/opt/app/backend-host/main.js',
  environment: {
    version: '1.2.3',
    homeDir: '/nonexistent/home',
    resourcesDir: '/nonexistent/resources',
    platform: 'linux',
    arch: 'x64',
  },
};

describe('startMain', () => {
  it('준비되기 전에 app:// 를 등록하고, 준비된 뒤에 창과 백엔드를 만든다', async () => {
    const fake = fakeElectron();
    startMain(fake.electron, config);
    expect(fake.raw.protocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      {
        scheme: 'app',
        privileges: { standard: true, secure: true, supportFetchAPI: true },
      },
    ]);
    expect(fake.windowOptions).toHaveLength(0);
    expect(fake.raw.utilityProcess.fork).not.toHaveBeenCalled();

    await fake.ready();
    expect(fake.raw.utilityProcess.fork).toHaveBeenCalledWith(
      config.backendEntry,
      [],
      {
        serviceName: 'iris-box-backend',
      }
    );
    expect(fake.backend.postMessage).toHaveBeenCalledWith({
      type: 'init',
      environment: config.environment,
    });
    expect(fake.windowOptions).toEqual([
      {
        width: 1200,
        height: 800,
        minWidth: 960,
        minHeight: 600,
        title: 'Iris-Box',
        backgroundColor: '#f9f7f3',
        webPreferences: { ...WINDOW_SECURITY, preload: config.preloadFile },
      },
    ]);
    expect(fake.loadURL).toHaveBeenCalledWith('app://iris-box/index.html');
  });

  it('app:// 처리기는 화면 폴더의 파일을 Electron 의 net.fetch 로 읽는다', async () => {
    const fake = fakeElectron();
    startMain(fake.electron, config);
    await fake.ready();
    expect(fake.handle).toHaveBeenCalledWith('app', expect.any(Function));
    const handler = fake.handle.mock.calls[0]?.[1] as (request: {
      url: string;
    }) => Promise<Response>;
    const response = await handler({ url: 'app://iris-box/index.html' });
    expect(await response.text()).toBe('file');
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });

  it('새 창을 막고, 우리 화면 밖으로의 이동을 막고, 권한 요청을 모두 거절한다', async () => {
    const fake = fakeElectron();
    startMain(fake.electron, config);
    await fake.ready();

    const openHandler = fake.contents.setWindowOpenHandler.mock
      .calls[0]?.[0] as () => unknown;
    expect(openHandler()).toEqual({ action: 'deny' });

    const navigate = fake.contentListeners['will-navigate'] as unknown as (
      event: { preventDefault(): void },
      url: string
    ) => void;
    const outside = { preventDefault: vi.fn() };
    navigate(outside, 'https://example.com/');
    expect(outside.preventDefault).toHaveBeenCalledTimes(1);
    const inside = { preventDefault: vi.fn() };
    navigate(inside, 'app://iris-box/index.html');
    expect(inside.preventDefault).not.toHaveBeenCalled();

    const permission = fake.contents.session.setPermissionRequestHandler.mock
      .calls[0]?.[0] as (
      contents: unknown,
      permission: string,
      callback: (granted: boolean) => void
    ) => void;
    const callback = vi.fn();
    permission({}, 'media', callback);
    expect(callback).toHaveBeenCalledWith(false);
  });

  it('화면이 읽힐 때마다 포트 한 쌍을 새로 만들어 백엔드와 화면에 하나씩 넘긴다', async () => {
    const fake = fakeElectron();
    startMain(fake.electron, config);
    await fake.ready();
    const loaded = fake.contentListeners[
      'did-finish-load'
    ] as unknown as () => void;

    loaded();
    loaded(); // 화면을 다시 읽음
    expect(fake.channels).toHaveLength(2);
    for (const channel of fake.channels) {
      expect(fake.backend.postMessage).toHaveBeenCalledWith(
        { type: 'attach' },
        [channel.port1]
      );
      expect(fake.contents.postMessage).toHaveBeenCalledWith(
        CHANNEL_PORT,
        null,
        [channel.port2]
      );
    }
    expect(CHANNEL_PORT).toBe('iris-box:port');
  });

  it('창이 닫히면 쥐고 있던 참조를 놓는다', async () => {
    const fake = fakeElectron();
    startMain(fake.electron, config);
    await fake.ready();
    expect(fake.windowListeners.closed).toBeTypeOf('function');
    expect(() => fake.windowListeners.closed?.()).not.toThrow();
  });

  it('창이 모두 닫히면 백엔드에 끝내라고 알리고 앱을 끝낸다', async () => {
    const fake = fakeElectron();
    startMain(fake.electron, config);
    await fake.ready();
    fake.appListeners['window-all-closed']?.();
    expect(fake.backend.postMessage).toHaveBeenLastCalledWith({
      type: 'shutdown',
    });
    expect(fake.log).toEqual(['register', 'quit']);
  });
});

describe('진입 파일 (main/main.ts)', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('electron');
    delete (process as { resourcesPath?: string }).resourcesPath;
  });

  it('진짜 Electron 과 빌드 결과의 경로로 startMain 을 부른다', async () => {
    const fake = fakeElectron();
    (process as { resourcesPath?: string }).resourcesPath =
      '/opt/app/resources';
    vi.doMock('electron', () => ({
      ...fake.raw,
      app: {
        ...fake.raw.app,
        getVersion: () => '4.5.6',
        getPath: (name: string) => `/home/user/.config/${name}`,
      },
    }));
    await import('../src/main/main.ts');
    await fake.ready();

    const [modulePath] = fake.raw.utilityProcess.fork.mock
      .calls[0] as unknown as [string];
    expect(modulePath.endsWith(`${sep}backend-host${sep}main.js`)).toBe(true);
    expect(fake.backend.postMessage).toHaveBeenCalledWith({
      type: 'init',
      environment: {
        version: '4.5.6',
        homeDir: '/home/user/.config/userData',
        resourcesDir: '/opt/app/resources',
        platform: process.platform,
        arch: process.arch,
      },
    });
    const [options] = fake.windowOptions as [
      { webPreferences: { preload: string } },
    ];
    expect(
      options.webPreferences.preload.endsWith(`${sep}preload${sep}preload.cjs`)
    ).toBe(true);
  });
});
