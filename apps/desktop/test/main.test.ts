import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { sep } from 'node:path';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  CHANNEL_PORT,
  REFUSED,
  createAppProtocolHandler,
  isReleasePage,
  startMain,
  trayBitmap,
  trayIconFile,
  type UpdatesLike,
  type ElectronLike,
  type MainConfig,
  type WindowOptions,
} from '../src/main/app.ts';
import { backgroundNotice, quitDetail } from '../src/main/background.ts';
import type { SmallFiles } from '../src/main/files.ts';
import type { InvokeEventLike } from '../src/main/ipc.ts';
import {
  APP_ENTRY,
  CONTENT_SECURITY_POLICY,
  WINDOW_SECURITY,
  isAppUrl,
  resolveAppFile,
} from '../src/main/security.ts';

const root = `${sep}opt${sep}app${sep}renderer`;

describe('창 보안 설정', () => {
  it('화면에 Node 권한을 주지 않는다 (docs/ARCHITECTURE.md의 표와 같은 값)', () => {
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

  it('CSP는 앱 안의 것만 허용하고 네트워크를 막는다', () => {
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

  it('주소 해석 단계에서 접힌 ".."는 화면 폴더 안에 머문다', () => {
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

  it('app:// 요청에 파일 내용과 CSP를 함께 준다', async () => {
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

  it('종류를 모르는 파일도 CSP를 붙여 주고, 폴더 밖은 404로 답한다', async () => {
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
type Listener = (...args: never[]) => unknown;

function fakeChild() {
  const listeners: Record<string, Listener[]> = {};
  return {
    postMessage: vi.fn(),
    on: (event: string, listener: Listener) =>
      void (listeners[event] ??= []).push(listener),
    kill: vi.fn(() => true),
    emit: (event: string, value?: unknown) =>
      listeners[event]?.forEach((listener) =>
        (listener as (value: unknown) => void)(value)
      ),
  };
}

function fakeElectron(options: { locked?: boolean } = {}) {
  const log: string[] = [];
  const appListeners: Record<string, Listener> = {};
  const contentListeners: Record<string, Listener> = {};
  let ready: () => void = () => {};
  const whenReady = new Promise<void>((resolve) => (ready = resolve));

  const children: ReturnType<typeof fakeChild>[] = [];
  const mainFrame = { url: 'app://iris-box/index.html' };
  const contents = {
    mainFrame,
    setWindowOpenHandler: vi.fn(),
    on: (event: string, listener: Listener) =>
      void (contentListeners[event] = listener),
    postMessage: vi.fn(),
    send: vi.fn(),
    session: { setPermissionRequestHandler: vi.fn() },
  };
  const windowOptions: WindowOptions[] = [];
  const windowListeners: Record<string, Listener> = {};
  const win = {
    webContents: contents,
    loadURL: vi.fn(async () => {}),
    on: (event: string, listener: Listener) =>
      void (windowListeners[event] = listener),
    getNormalBounds: () => ({ x: 10, y: 20, width: 1000, height: 700 }),
    isMaximized: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    maximize: vi.fn(),
    minimize: vi.fn(),
    restore: vi.fn(),
    show: vi.fn(),
    hide: vi.fn(),
    focus: vi.fn(),
    close: vi.fn(),
  };
  const channels: { port1: object; port2: object }[] = [];
  const handle = vi.fn();
  const fetch = vi.fn(async () => new Response('file'));
  const ipcHandlers: Record<
    string,
    (event: InvokeEventLike, ...args: unknown[]) => unknown
  > = {};
  const dialog = {
    showOpenDialog: vi.fn(
      async (): Promise<{ canceled: boolean; filePaths: string[] }> => ({
        canceled: false,
        filePaths: ['/x/a.apk'],
      })
    ),
    showMessageBox: vi.fn(
      async (
        _options: unknown
      ): Promise<{ response: number; checkboxChecked: boolean }> => ({
        response: 2,
        checkboxChecked: false,
      })
    ),
  };
  const powerListeners: Record<string, Listener> = {};
  const nativeTheme = { themeSource: 'system' as string };
  let menu: {
    label?: string;
    type?: string;
    checked?: boolean;
    enabled?: boolean;
    click?: () => void;
  }[] = [];
  const notices: {
    options: { title: string; body: string };
    click?: () => void;
  }[] = [];
  let notificationsSupported = true;
  const shell = { openExternal: vi.fn(async () => {}) };
  const images: Record<string, boolean> = {};
  const trayListeners: Record<string, Listener> = {};
  const tray = {
    setToolTip: vi.fn(),
    setContextMenu: vi.fn(),
    on: (event: string, listener: Listener) =>
      void (trayListeners[event] = listener),
    destroy: vi.fn(),
  };

  const electron = {
    app: {
      whenReady: () => whenReady,
      requestSingleInstanceLock: vi.fn(() => options.locked ?? true),
      on: (event: string, listener: Listener) =>
        void (appListeners[event] = listener),
      quit: vi.fn(() => log.push('quit')),
      focus: vi.fn(),
    },
    BrowserWindow: class {
      constructor(options: WindowOptions) {
        windowOptions.push(options);
        return win;
      }
    },
    MessageChannelMain: class {
      port1 = {};
      port2 = {};
      constructor() {
        channels.push(this);
      }
    },
    utilityProcess: {
      fork: vi.fn(() => {
        const child = fakeChild();
        children.push(child);
        return child;
      }),
    },
    protocol: {
      registerSchemesAsPrivileged: vi.fn(() => log.push('register')),
      handle,
    },
    net: { fetch },
    ipcMain: {
      handle: (channel: string, handler: (typeof ipcHandlers)[string]) =>
        void (ipcHandlers[channel] = handler),
    },
    dialog,
    powerMonitor: {
      on: (event: string, listener: Listener) =>
        void (powerListeners[event] = listener),
    },
    nativeTheme,
    screen: {
      getAllDisplays: () => [
        { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      ],
    },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (plain: string) => Buffer.from(plain),
      decryptString: (encrypted: Buffer) => encrypted.toString(),
    },
    Tray: class {
      constructor(icon: unknown) {
        log.push(`tray:${String(icon)}`);
        return tray;
      }
    },
    Menu: {
      buildFromTemplate: (items: typeof menu) => {
        menu = items;
        return 'menu';
      },
    },
    nativeImage: {
      createFromBitmap: (
        buffer: Buffer,
        size: { width: number; height: number }
      ) => `image:${buffer.length}:${size.width}x${size.height}`,
      createFromPath: (path: string) => ({
        isEmpty: () => !images[path],
        toString: () => `file:${path}`,
      }),
    },
    Notification: Object.assign(
      class {
        private readonly notice: (typeof notices)[number];
        constructor(options: { title: string; body: string }) {
          this.notice = { options };
          notices.push(this.notice);
        }
        on(_event: 'click', listener: () => void) {
          this.notice.click = listener;
        }
        show() {
          log.push(`notice:${this.notice.options.title}`);
        }
      },
      { isSupported: () => notificationsSupported }
    ),
    shell,
  };
  const trusted: InvokeEventLike = { sender: contents, senderFrame: mainFrame };
  return {
    electron: electron as unknown as ElectronLike,
    raw: electron,
    log,
    children,
    child: () => children.at(-1)!,
    contents,
    win,
    windowOptions,
    windowListeners,
    channels,
    handle,
    fetch,
    appListeners,
    contentListeners,
    ipcHandlers,
    dialog,
    nativeTheme,
    tray,
    trayListeners,
    powerListeners,
    images,
    notices,
    shell,
    unsupportNotifications: () => void (notificationsSupported = false),
    menu: () => menu,
    trusted,
    invoke: (channel: string, event: InvokeEventLike, ...args: unknown[]) =>
      Promise.resolve().then(() => ipcHandlers[channel]!(event, ...args)),
    loaded: () => (contentListeners['did-finish-load'] as () => void)(),
    ready: async () => {
      ready();
      await whenReady;
      await settle();
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const IDLE = { android: null, bots: 0 };
const BUSY = { android: 'ready', bots: 2 };

/** 백엔드가 실행 중인 것을 알린다 (backend-host 의 activity 보고) */
function report(
  fake: ReturnType<typeof fakeElectron>,
  activity: { android: string | null; bots: number; irisExUpdate?: string }
) {
  fake.child().emit('message', { type: 'activity', activity });
}

/** 끝내기(before-quit)를 보내고, main 이 새로 묻는 것에 activity 로 답한다 */
async function quitWith(
  fake: ReturnType<typeof fakeElectron>,
  activity: { android: string | null; bots: number } = IDLE
) {
  const event = { preventDefault: vi.fn() };
  fake.appListeners['before-quit']!(event as never);
  report(fake, activity);
  await settle();
  return event;
}

/** 보낸 shutdown 메시지들 */
const shutdowns = (fake: ReturnType<typeof fakeElectron>) =>
  fake
    .child()
    .postMessage.mock.calls.map(([message]) => message as { type: string })
    .filter((message) => message.type === 'shutdown');

function memoryFiles(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const files: SmallFiles = {
    read: async (file) => store.get(file),
    write: async (file, text) => void store.set(file, text),
  };
  return { files, store };
}

const environment = {
  version: '1.2.3',
  homeDir: '/nonexistent/home',
  resourcesDir: '/nonexistent/resources',
  platform: 'linux' as const,
  arch: 'x64',
};

/** 새 버전 확인의 가짜. found(release) 로 새 판을 찾은 것처럼 알린다 */
function fakeUpdates() {
  let notify: (release: { version: string; url: string }) => void = () => {};
  let latest: { version: string; url: string } | undefined;
  const state = {
    enabled: true,
    started: 0,
    stopped: 0,
    failSetEnabled: false,
  };
  const updates: UpdatesLike = {
    start: async () => void state.started++,
    isEnabled: () => state.enabled,
    setEnabled: async (enabled) => {
      if (state.failSetEnabled) throw new Error('디스크가 꽉 참');
      state.enabled = enabled;
    },
    latest: () => latest,
    stop: () => void state.stopped++,
  };
  return {
    state,
    create: (onAvailable: typeof notify) => {
      notify = onAvailable;
      return updates;
    },
    found(release: { version: string; url: string }) {
      latest = release;
      notify(release);
    },
  };
}

function configWith(extra: Partial<MainConfig> = {}): MainConfig {
  return {
    rendererDir: root,
    preloadFile: '/opt/app/preload/preload.cjs',
    backendEntry: '/opt/app/backend-host/main.js',
    environment,
    files: memoryFiles().files,
    updates: fakeUpdates().create,
    ...extra,
  };
}

async function started(extra: Partial<MainConfig> = {}) {
  const fake = fakeElectron();
  expect(startMain(fake.electron, configWith(extra))).toBe(true);
  await fake.ready();
  return fake;
}

describe('startMain', () => {
  it('준비되기 전에 app://를 등록하고, 준비된 뒤에 백엔드와 창을 만든다', async () => {
    const fake = fakeElectron();
    startMain(fake.electron, configWith());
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
      '/opt/app/backend-host/main.js',
      [],
      { serviceName: 'iris-box-backend' }
    );
    expect(fake.child().postMessage).toHaveBeenCalledWith({
      type: 'init',
      environment,
    });
    // 창 옵션: 위치 파일이 없으면 기본 크기, 보안 설정은 표의 값 그대로
    expect(fake.windowOptions).toEqual([
      {
        width: 1200,
        height: 800,
        minWidth: 960,
        minHeight: 600,
        title: 'Iris-Box',
        backgroundColor: '#f9f7f3',
        webPreferences: {
          ...WINDOW_SECURITY,
          preload: '/opt/app/preload/preload.cjs',
        },
      },
    ]);
    expect(fake.win.maximize).not.toHaveBeenCalled();
    expect(fake.win.loadURL).toHaveBeenCalledWith('app://iris-box/index.html');
  });

  it('이미 떠 있는 앱이 있으면 아무것도 만들지 않고 끝낸다', () => {
    const fake = fakeElectron({ locked: false });
    expect(startMain(fake.electron, configWith())).toBe(false);
    expect(fake.log).toEqual(['quit']);
    expect(
      fake.raw.protocol.registerSchemesAsPrivileged
    ).not.toHaveBeenCalled();
  });

  it('두 번째 실행이 오면 창을 되살려 앞으로 부른다', async () => {
    const fake = await started();
    fake.appListeners['second-instance']!();
    expect(fake.win.restore).not.toHaveBeenCalled();
    fake.win.isMinimized.mockReturnValue(true);
    fake.appListeners['second-instance']!();
    expect(fake.win.restore).toHaveBeenCalledTimes(1);
    expect(fake.win.show).toHaveBeenCalledTimes(2);
    expect(fake.win.focus).toHaveBeenCalledTimes(2);
  });

  it('창이 사라진 뒤의 두 번째 실행·화면 신호는 조용히 넘긴다', async () => {
    const fake = await started();
    fake.windowListeners.closed!();
    expect(() => fake.appListeners['second-instance']!()).not.toThrow();
    fake.child().emit('message', { type: 'ready' });
    expect(fake.contents.send).not.toHaveBeenCalled();
    await expect(
      fake.invoke('iris-box:pick', fake.trusted, 'apk')
    ).rejects.toThrow(REFUSED);
  });

  it('남겨 둔 창 위치·크기와 최대화를 살린다', async () => {
    const { files } = memoryFiles({
      [join(environment.homeDir, 'window-state.json')]: JSON.stringify({
        x: 30,
        y: 40,
        width: 1100,
        height: 720,
        maximized: true,
      }),
    });
    const fake = await started({ files });
    expect(fake.windowOptions[0]).toMatchObject({
      x: 30,
      y: 40,
      width: 1100,
      height: 720,
    });
    expect(fake.win.maximize).toHaveBeenCalledTimes(1);
  });

  it('창을 닫을 때 위치·크기를 남긴다 (쓰기에 실패해도 닫힌다)', async () => {
    const { files, store } = memoryFiles();
    const fake = await started({ files });
    const event = { preventDefault: vi.fn() };
    fake.windowListeners.close!(event as never);
    await settle();
    expect(
      JSON.parse(store.get(join(environment.homeDir, 'window-state.json'))!)
    ).toEqual({ x: 10, y: 20, width: 1000, height: 700, maximized: false });
    // 아무것도 실행 중이 아니면 앱을 끝낸다. 창은 끝내기 판단(before-quit)을 거칠 때까지 남겨 둔다
    expect(event.preventDefault).toHaveBeenCalled();
    expect(fake.win.hide).not.toHaveBeenCalled();
    expect(fake.log.at(-1)).toBe('quit');

    const failing = await started({
      files: {
        read: async () => undefined,
        write: () => Promise.reject(new Error('EACCES')),
      },
    });
    failing.windowListeners.close!({ preventDefault: vi.fn() } as never);
    await settle();
  });

  it('창 닫기: 안드로이드나 봇이 실행 중이면 숨기고 백그라운드에서 계속한다. 알림은 처음 한 번, 누르면 창이 열린다', async () => {
    const fake = await started();
    report(fake, BUSY);
    const first = { preventDefault: vi.fn() };
    fake.windowListeners.close!(first as never);
    expect(first.preventDefault).toHaveBeenCalled();
    expect(fake.win.hide).toHaveBeenCalledTimes(1);
    expect(fake.log).not.toContain('quit');
    expect(fake.notices.map((notice) => notice.options)).toEqual([
      {
        title: 'Iris-Box가 백그라운드에서 계속 실행됩니다',
        body: backgroundNotice('linux'),
      },
    ]);
    fake.notices[0]!.click!();
    expect(fake.win.show).toHaveBeenCalledTimes(1);

    fake.windowListeners.close!({ preventDefault: vi.fn() } as never);
    expect(fake.win.hide).toHaveBeenCalledTimes(2);
    expect(fake.notices).toHaveLength(1);
  });

  it('창 닫기: 알림을 지원하지 않으면 숨기기만 한다', async () => {
    const fake = await started();
    fake.unsupportNotifications();
    report(fake, { android: null, bots: 1 });
    fake.windowListeners.close!({ preventDefault: vi.fn() } as never);
    expect(fake.win.hide).toHaveBeenCalledTimes(1);
    expect(fake.notices).toHaveLength(0);
  });

  it('창 닫기: 끝내기를 정하는 중에는 닫히지 않고, 끝내는 중에는 닫힌다', async () => {
    const fake = await started();
    fake.appListeners['before-quit']!({ preventDefault: vi.fn() } as never);
    const deciding = { preventDefault: vi.fn() };
    fake.windowListeners.close!(deciding as never);
    expect(deciding.preventDefault).toHaveBeenCalled();
    expect(fake.win.hide).not.toHaveBeenCalled();
    report(fake, IDLE);
    await settle();
    const ending = { preventDefault: vi.fn() };
    fake.windowListeners.close!(ending as never);
    expect(ending.preventDefault).not.toHaveBeenCalled();
  });

  it('app:// 처리기는 화면 폴더의 파일을 Electron의 net.fetch로 읽는다', async () => {
    const fake = await started();
    expect(fake.handle).toHaveBeenCalledWith('app', expect.any(Function));
    const handler = fake.handle.mock.calls[0]?.[1] as (request: {
      url: string;
    }) => Promise<Response>;
    const response = await handler({ url: 'app://iris-box/index.html' });
    expect(await response.text()).toBe('file');
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });

  it('새 창을 막고, 우리 화면 밖으로의 이동을 막고, 권한 요청을 모두 거절한다', async () => {
    const fake = await started();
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

  it('화면이 읽힐 때마다 상태를 알리고 포트 한 쌍을 새로 만들어 하나씩 넘긴다', async () => {
    const fake = await started();
    fake.loaded();
    fake.loaded(); // 화면을 다시 읽음
    expect(fake.channels).toHaveLength(2);
    for (const channel of fake.channels) {
      expect(fake.child().postMessage).toHaveBeenCalledWith(
        { type: 'attach' },
        [channel.port1]
      );
      expect(fake.contents.postMessage).toHaveBeenCalledWith(
        CHANNEL_PORT,
        null,
        [channel.port2]
      );
    }
    expect(fake.contents.send).toHaveBeenCalledWith('iris-box:backend-state', {
      state: 'starting',
      secretProtection: 'os',
    });
    fake.child().emit('message', { type: 'ready' });
    expect(fake.contents.send).toHaveBeenLastCalledWith(
      'iris-box:backend-state',
      { state: 'ready', secretProtection: 'os' }
    );
  });

  it('화면이 읽히기 전에는 상태도 포트도 보내지 않는다', async () => {
    const fake = await started();
    fake.child().emit('message', { type: 'ready' });
    expect(fake.contents.send).not.toHaveBeenCalled();
    expect(fake.channels).toHaveLength(0);
  });

  it('백엔드가 죽으면 restarting을 알리고, 다시 뜨면 고른 경로를 다시 알리고 포트를 새로 잇는다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const fake = fakeElectron();
      startMain(fake.electron, configWith());
      const ready = fake.ready();
      await vi.runOnlyPendingTimersAsync();
      await ready;
      fake.loaded();
      await fake.invoke('iris-box:pick', fake.trusted, 'apk');
      const first = fake.child();
      first.emit('exit', 1);
      expect(fake.contents.send).toHaveBeenLastCalledWith(
        'iris-box:backend-state',
        { state: 'restarting', secretProtection: 'os' }
      );
      // 다시 뜨기 전의 화면 다시 읽기: 포트를 만들지만 넘기지 않는다
      fake.loaded();
      expect(fake.contents.postMessage).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1_000);
      const second = fake.child();
      expect(second).not.toBe(first);
      const types = second.postMessage.mock.calls.map(
        ([message]) => (message as { type: string }).type
      );
      expect(types).toEqual(['init', 'grant', 'attach']);
      expect(fake.contents.postMessage).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('비밀값 요청에는 safeStorage로 답하고, 화면에는 아무것도 보내지 않는다', async () => {
    const { files, store } = memoryFiles();
    const fake = await started({ files });
    fake.loaded();
    fake.contents.send.mockClear();
    fake.contents.postMessage.mockClear();
    const child = fake.child();
    child.emit('message', {
      type: 'secret',
      id: 1,
      request: { op: 'set', name: 'iris-token', value: 'sekret-value' },
    });
    await settle();
    child.emit('message', {
      type: 'secret',
      id: 2,
      request: { op: 'get', name: 'iris-token' },
    });
    await settle();
    expect(child.postMessage).toHaveBeenCalledWith({
      type: 'secret-answer',
      id: 2,
      answer: { value: 'sekret-value' },
    });
    expect(store.has(join(environment.homeDir, 'secrets.json'))).toBe(true);
    // 비밀값은 화면 쪽 어느 채널로도 가지 않는다
    expect(fake.contents.send).not.toHaveBeenCalled();
    expect(fake.contents.postMessage).not.toHaveBeenCalled();
    expect(JSON.stringify(fake.ipcHandlers)).not.toContain('sekret');
  });

  it('화면 → main 채널은 iris-box:pick · iris-box:quit-behavior · iris-box:window 셋뿐이다', async () => {
    const fake = await started();
    expect(Object.keys(fake.ipcHandlers).sort()).toEqual([
      'iris-box:pick',
      'iris-box:quit-behavior',
      'iris-box:window',
    ]);
  });

  it('pick: 고른 경로 대신 표를 주고, 경로는 백엔드에만 알린다', async () => {
    const fake = await started();
    fake.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: Array.from({ length: 25 }, (_, i) => `/x/${i}.apk`),
    });
    const result = (await fake.invoke(
      'iris-box:pick',
      fake.trusted,
      'apk'
    )) as {
      grants: string[];
    };
    expect(fake.dialog.showOpenDialog).toHaveBeenCalledWith(fake.win, {
      title: '카카오톡 설치 파일 선택',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '카카오톡 설치 파일 (APK·APKM·XAPK·APKS)',
          extensions: ['apk', 'apkm', 'xapk', 'apks', 'zip'],
        },
      ],
    });
    expect(result.grants).toHaveLength(20);
    expect(JSON.stringify(result)).not.toContain('/x/');
    const grantMessages = fake
      .child()
      .postMessage.mock.calls.map(([message]) => message as { type: string })
      .filter((message) => message.type === 'grant');
    expect(grantMessages[0]).toEqual({
      type: 'grant',
      grant: result.grants[0],
      kind: 'apk',
      path: '/x/0.apk',
    });
    expect(grantMessages).toHaveLength(20);
  });

  it('pick: 봇 프로젝트 폴더는 projectsDir(없으면 만든다)에서 연다. 만들 수 없으면 그 위 폴더, 다른 종류는 그대로', async () => {
    const root = mkdtempSync(join(tmpdir(), 'iris-box-projects-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const projectsDir = join(root, 'Documents', 'Iris-Box');
    const fake = await started({ projectsDir });
    fake.dialog.showOpenDialog.mockResolvedValue({
      canceled: true,
      filePaths: [],
    });
    await fake.invoke('iris-box:pick', fake.trusted, 'project-dir');
    expect(fake.dialog.showOpenDialog).toHaveBeenLastCalledWith(fake.win, {
      title: '봇 프로젝트 폴더 선택',
      defaultPath: projectsDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    expect(statSync(projectsDir).isDirectory()).toBe(true);
    await fake.invoke('iris-box:pick', fake.trusted, 'backup-file');
    expect(fake.dialog.showOpenDialog).toHaveBeenLastCalledWith(fake.win, {
      title: '백업 파일 선택',
      properties: ['openFile'],
      filters: [{ name: '백업 (tar)', extensions: ['tar'] }],
    });

    // 그 자리에 파일이 있어 만들 수 없으면 위 폴더에서
    const blocked = join(root, 'file');
    writeFileSync(blocked, 'x');
    const other = await started({ projectsDir: join(blocked, 'Iris-Box') });
    other.dialog.showOpenDialog.mockResolvedValue({
      canceled: true,
      filePaths: [],
    });
    await other.invoke('iris-box:pick', other.trusted, 'project-dir');
    expect(other.dialog.showOpenDialog).toHaveBeenLastCalledWith(
      other.win,
      expect.objectContaining({ defaultPath: blocked })
    );
  });

  it('pick: 취소하면 canceled', async () => {
    const fake = await started();
    fake.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    });
    await expect(
      fake.invoke('iris-box:pick', fake.trusted, 'project-dir')
    ).resolves.toEqual({ canceled: true });
    fake.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [],
    });
    await expect(
      fake.invoke('iris-box:pick', fake.trusted, 'backup-file')
    ).resolves.toEqual({ canceled: true });
  });

  it('pick · window: 다른 프레임이 보냈거나 인자가 틀리면 거절한다', async () => {
    const fake = await started();
    const stranger = {
      sender: fake.contents,
      senderFrame: { url: 'app://iris-box/' },
    };
    await expect(fake.invoke('iris-box:pick', stranger, 'apk')).rejects.toThrow(
      REFUSED
    );
    await expect(
      fake.invoke('iris-box:pick', fake.trusted, '/etc/passwd')
    ).rejects.toThrow(REFUSED);
    await expect(
      fake.invoke('iris-box:window', stranger, { action: 'close' })
    ).rejects.toThrow(REFUSED);
    await expect(
      fake.invoke('iris-box:window', fake.trusted, { action: 'eval' })
    ).rejects.toThrow(REFUSED);
    expect(fake.dialog.showOpenDialog).not.toHaveBeenCalled();
    expect(fake.win.close).not.toHaveBeenCalled();
  });

  it('window: 최소화 · 닫기 · 테마', async () => {
    const fake = await started();
    await fake.invoke('iris-box:window', fake.trusted, { action: 'minimize' });
    await fake.invoke('iris-box:window', fake.trusted, { action: 'close' });
    await fake.invoke('iris-box:window', fake.trusted, {
      action: 'theme',
      theme: 'dark',
    });
    expect(fake.win.minimize).toHaveBeenCalledTimes(1);
    expect(fake.win.close).toHaveBeenCalledTimes(1);
    expect(fake.nativeTheme.themeSource).toBe('dark');
  });

  it('트레이: 열기 · 상태 두 줄 · 안드로이드 중지 · 새 버전 확인 · 종료', async () => {
    const updates = fakeUpdates();
    const fake = await started({ updates: updates.create });
    expect(fake.log).toContain('tray:image:1024:16x16');
    expect(fake.tray.setToolTip).toHaveBeenCalledWith('Iris-Box');
    expect(fake.tray.setContextMenu).toHaveBeenCalledWith('menu');
    expect(updates.state.started).toBe(1);
    // Windows 가 아니면 아이콘 클릭은 메뉴를 연다 (따로 듣지 않는다)
    expect(fake.trayListeners.click).toBeUndefined();
    const [
      open,
      separator,
      android,
      bots,
      stop,
      separator2,
      check,
      separator3,
      quit,
    ] = fake.menu();
    expect([open?.label, check?.label, quit?.label]).toEqual([
      'Iris-Box 열기',
      '새 버전 확인',
      '종료',
    ]);
    expect([separator, separator2, separator3]).toEqual([
      { type: 'separator' },
      { type: 'separator' },
      { type: 'separator' },
    ]);
    // 아직 아무것도 실행 중이 아니다: 상태 줄은 누를 수 없고, 중지할 것도 없다
    expect(android).toMatchObject({
      label: '안드로이드 중지됨',
      enabled: false,
    });
    expect(bots).toMatchObject({ label: '실행 중인 봇 없음', enabled: false });
    expect(stop).toMatchObject({ label: '안드로이드 중지', enabled: false });
    expect(quit).toMatchObject({ enabled: true });
    expect(check).toMatchObject({ type: 'checkbox', checked: true });
    open!.click!();
    expect(fake.win.show).toHaveBeenCalledTimes(1);

    // 새 버전 확인을 끄면 메뉴가 다시 만들어지고 체크가 풀린다
    check!.click!();
    await settle();
    expect(updates.state.enabled).toBe(false);
    expect(fake.menu()[6]).toMatchObject({
      label: '새 버전 확인',
      checked: false,
    });
    // 설정을 쓰지 못해도 앱은 그대로
    updates.state.failSetEnabled = true;
    fake.menu()[6]!.click!();
    await settle();
    expect(fake.menu()[6]).toMatchObject({ checked: false });

    fake.menu().at(-1)!.click!();
    expect(fake.log.at(-1)).toBe('quit');
  });

  it('트레이: 백엔드가 알려 준 상태를 보이고, 안드로이드 중지를 누르면 백엔드에 보낸다', async () => {
    const fake = await started();
    report(fake, BUSY);
    expect(fake.tray.setToolTip).toHaveBeenLastCalledWith(
      'Iris-Box · 안드로이드 실행 중 · 봇 2개 실행 중'
    );
    expect(fake.menu().slice(2, 5)).toMatchObject([
      { label: '안드로이드 실행 중', enabled: false },
      { label: '실행 중인 봇 2개', enabled: false },
      { label: '안드로이드 중지', enabled: true },
    ]);
    fake.menu()[4]!.click!();
    expect(fake.child().postMessage).toHaveBeenLastCalledWith({
      type: 'stop-android',
    });
    expect(fake.menu()[4]).toMatchObject({
      label: '안드로이드 중지 중…',
      enabled: false,
    });
    // 중지하는 동안 백엔드가 알린 단계 (중지 중이면 다시 누를 수 없다)
    report(fake, { android: 'stopping', bots: 0 });
    expect(fake.menu().slice(2, 5)).toMatchObject([
      { label: '안드로이드 중지 중' },
      { label: '실행 중인 봇 없음' },
      { label: '안드로이드 중지', enabled: false },
    ]);
    report(fake, { android: 'stopped', bots: 0 });
    expect(fake.menu()[2]).toMatchObject({ label: '안드로이드 중지됨' });
    expect(fake.tray.setToolTip).toHaveBeenLastCalledWith('Iris-Box');
    // 모양이 틀린 보고는 버린다
    report(fake, { android: 'ready', bots: -1 });
    expect(fake.menu()[2]).toMatchObject({ label: '안드로이드 중지됨' });
    // Iris-EX 새 판이 있으면 봇 줄 아래에 한 줄 — 누르면 창을 연다
    report(fake, { android: 'stopped', bots: 0, irisExUpdate: '0.3.1' });
    expect(fake.menu()[4]).toMatchObject({
      label: 'Iris-EX 새 버전 0.3.1 업데이트…',
    });
    fake.menu()[4]!.click!();
    expect(fake.win.show).toHaveBeenCalled();
  });

  it('트레이: Windows는 아이콘을 클릭하면 창을 연다', async () => {
    const fake = await started({
      environment: { ...environment, platform: 'win32' },
    });
    fake.trayListeners.click!();
    expect(fake.win.show).toHaveBeenCalledTimes(1);
  });

  it('Dock 아이콘을 누르면(macOS) 숨긴 창을 다시 연다', async () => {
    const fake = await started();
    fake.appListeners.activate!();
    expect(fake.win.show).toHaveBeenCalledTimes(1);
    expect(fake.win.focus).toHaveBeenCalledTimes(1);
  });

  it('새 버전을 찾으면 트레이와 운영체제 알림으로 알리고, 누르면 릴리스 페이지만 연다', async () => {
    const updates = fakeUpdates();
    const fake = await started({ updates: updates.create });
    const url =
      'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v1.3.0';
    updates.found({ version: '1.3.0', url });
    expect(fake.tray.setToolTip).toHaveBeenLastCalledWith(
      'Iris-Box — 새 버전 1.3.0'
    );
    expect(fake.log).toContain('notice:Iris-Box 새 버전 1.3.0');
    const download = fake.menu()[6]!;
    expect(download.label).toBe('새 버전 1.3.0 다운로드…');
    download.click!();
    fake.notices[0]!.click!();
    expect(fake.shell.openExternal).toHaveBeenCalledTimes(2);
    expect(fake.shell.openExternal).toHaveBeenCalledWith(url);

    // 우리 릴리스 페이지가 아닌 주소는 열지 않는다
    updates.found({ version: '9.9.9', url: 'https://example.com/x' });
    fake.menu()[6]!.click!();
    expect(fake.shell.openExternal).toHaveBeenCalledTimes(2);

    // 알림을 지원하지 않는 곳에서는 트레이만
    fake.unsupportNotifications();
    updates.found({ version: '1.4.0', url });
    expect(fake.notices).toHaveLength(2);
    expect(fake.menu()[6]!.label).toBe('새 버전 1.4.0 다운로드…');
  });

  it('트레이를 만들기 전에 새 버전을 찾아도 알림만 한다', async () => {
    const updates = fakeUpdates();
    const fake = fakeElectron();
    startMain(fake.electron, configWith({ updates: updates.create }));
    updates.found({
      version: '1.3.0',
      url: 'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v1.3.0',
    });
    expect(fake.tray.setContextMenu).not.toHaveBeenCalled();
    expect(fake.notices).toHaveLength(1);
  });

  it('저장된 설정을 읽은 뒤 메뉴의 체크를 맞춘다', async () => {
    const updates = fakeUpdates();
    const create = (onAvailable: Parameters<typeof updates.create>[0]) => {
      const inner = updates.create(onAvailable);
      return {
        ...inner,
        start: async () => {
          updates.state.enabled = false; // update.json 에 꺼 둠
        },
      };
    };
    const fake = await started({ updates: create });
    await settle();
    expect(fake.menu()[6]).toMatchObject({
      label: '새 버전 확인',
      checked: false,
    });
  });

  it('포장 전 실행에서는 새 버전을 묻지 않고 메뉴에도 없다', async () => {
    const updates = fakeUpdates();
    const fake = await started({
      updates: updates.create,
      checkForUpdates: false,
    });
    expect(updates.state.started).toBe(0);
    expect(fake.menu().map((item) => item.label)).toEqual([
      'Iris-Box 열기',
      undefined,
      '안드로이드 중지됨',
      '실행 중인 봇 없음',
      '안드로이드 중지',
      undefined,
      '종료',
    ]);
  });

  it('끝낼 때 새 버전 확인을 멈춘다', async () => {
    const updates = fakeUpdates();
    const fake = await started({ updates: updates.create });
    await quitWith(fake);
    expect(updates.state.stopped).toBe(1);
  });

  it('기본 새 버전 확인은 GitHub 릴리스 목록을 net.fetch로 묻는다', async () => {
    const fake = await started({ updates: undefined });
    await vi.waitFor(() => expect(fake.fetch).toHaveBeenCalled());
    expect(fake.fetch).toHaveBeenCalledWith(
      'https://api.github.com/repos/delivery-junior/Iris-Box/releases?per_page=30',
      expect.objectContaining({
        headers: expect.objectContaining({ 'user-agent': 'Iris-Box/1.2.3' }),
      })
    );
    fake.appListeners['before-quit']!({ preventDefault: vi.fn() } as never);
  });

  it('새 버전 확인이 실패해도 앱은 뜬다', async () => {
    const fake = await started({
      updates: () => ({
        start: () => Promise.reject(new Error('x')),
        isEnabled: () => true,
        setEnabled: async () => {},
        latest: () => undefined,
        stop: () => {},
      }),
    });
    await settle();
    expect(fake.win.loadURL).toHaveBeenCalled();
  });

  it('트레이 그림: 운영체제에 맞는 파일, 못 읽으면 대체 그림', async () => {
    expect(trayIconFile('darwin')).toBe('trayTemplate.png');
    expect(trayIconFile('linux')).toBe('tray.png');
    expect(trayIconFile('win32')).toBe('tray.png');

    const fake = fakeElectron();
    fake.images[join('/opt/app/resources/tray', 'tray.png')] = true;
    startMain(
      fake.electron,
      configWith({ trayDir: '/opt/app/resources/tray' })
    );
    await fake.ready();
    expect(fake.log).toContain(
      `tray:file:${join('/opt/app/resources/tray', 'tray.png')}`
    );

    const missing = fakeElectron();
    startMain(missing.electron, configWith({ trayDir: '/nonexistent/tray' }));
    await missing.ready();
    expect(missing.log).toContain('tray:image:1024:16x16');
  });

  it('열어도 되는 주소는 우리 릴리스 페이지뿐', () => {
    expect(
      isReleasePage(
        'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v1.0.0'
      )
    ).toBe(true);
    for (const url of [
      'https://github.com/delivery-junior/Iris-Box/issues',
      'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v1.0.0?x=1',
      'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v1.0.0#x',
      'https://github.com/delivery-junior/Iris-Box/releases/tag/app v1',
      'https://github.com.evil/delivery-junior/Iris-Box/releases/tag/app-v1.0.0',
      'file:///etc/passwd',
    ]) {
      expect(isReleasePage(url), url).toBe(false);
    }
  });

  it('끝낼 때: 백엔드가 정리하고 끝날 때까지 main은 끝나지 않는다. 그 뒤 트레이를 치우고 끝난다', async () => {
    const fake = await started();
    fake.appListeners['window-all-closed']!();
    expect(fake.log.at(-1)).toBe('quit');
    const first = { preventDefault: vi.fn() };
    fake.appListeners['before-quit']!(first as never);
    expect(first.preventDefault).toHaveBeenCalled();
    // 먼저 무엇이 실행 중인지 새로 묻는다. 아무것도 없으면 안드로이드는 건드리지 않고 끝낸다
    expect(fake.child().postMessage).toHaveBeenLastCalledWith({
      type: 'activity',
    });
    report(fake, IDLE);
    await settle();
    expect(fake.dialog.showMessageBox).not.toHaveBeenCalled();
    expect(fake.child().postMessage).toHaveBeenLastCalledWith({
      type: 'shutdown',
    });
    // 끝나기를 기다리는 동안 다시 끝내라고 해도 한 번만
    const again = { preventDefault: vi.fn() };
    fake.appListeners['before-quit']!(again as never);
    expect(again.preventDefault).toHaveBeenCalled();
    expect(
      fake
        .child()
        .postMessage.mock.calls.filter(
          ([message]) => (message as { type: string }).type === 'shutdown'
        )
    ).toHaveLength(1);
    const quits = fake.log.filter((entry) => entry === 'quit').length;

    fake.child().emit('exit', 0);
    await settle();
    expect(fake.tray.destroy).toHaveBeenCalled();
    expect(fake.log.filter((entry) => entry === 'quit')).toHaveLength(
      quits + 1
    );
    // 마지막 quit 에서 오는 before-quit 은 막지 않는다. 백엔드도 다시 띄우지 않는다
    const last = { preventDefault: vi.fn() };
    fake.appListeners['before-quit']!(last as never);
    expect(last.preventDefault).not.toHaveBeenCalled();
    expect(fake.children).toHaveLength(1);
  });

  it('끝낼 때: 창 위치를 다 쓴 뒤에 끝난다', async () => {
    let finish: () => void = () => {};
    const written: string[] = [];
    const fake = await started({
      files: {
        read: async () => undefined,
        write: (_file, text) =>
          new Promise<void>((resolve) => {
            finish = () => {
              written.push(text);
              resolve();
            };
          }),
      },
    });
    await quitWith(fake);
    fake.child().emit('exit', 0);
    await settle();
    const quits = fake.log.filter((entry) => entry === 'quit').length;
    expect(quits).toBe(0);
    finish();
    await settle();
    expect(written).toHaveLength(1);
    expect(fake.log.filter((entry) => entry === 'quit')).toHaveLength(1);
  });

  it('트레이를 만들기 전에 끝나도 된다', async () => {
    const fake = fakeElectron();
    startMain(fake.electron, configWith());
    fake.appListeners['before-quit']!({ preventDefault: vi.fn() } as never);
    await settle();
    expect(fake.log.at(-1)).toBe('quit');
  });

  it('끝낼 때 실행 중이면 묻는다: 취소하면 그대로, 다시 끝내면 또 묻는다', async () => {
    const fake = await started();
    fake.loaded();
    const event = await quitWith(fake, BUSY);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(fake.raw.app.focus).toHaveBeenCalledWith({ steal: true });
    expect(fake.dialog.showMessageBox).toHaveBeenCalledWith({
      type: 'question',
      title: 'Iris-Box 종료',
      message: '안드로이드와 봇이 실행 중입니다.',
      detail: quitDetail('linux'),
      buttons: ['백그라운드에서 계속 실행', '모두 중지하고 종료', '취소'],
      defaultId: 0,
      cancelId: 2,
      checkboxLabel: '다시 묻지 않기',
      checkboxChecked: false,
      noLink: true,
    });
    expect(shutdowns(fake)).toEqual([]);
    expect(fake.win.hide).not.toHaveBeenCalled();
    // 묻기 창이 실패해도(창을 띄우지 못함) 취소와 같다
    fake.dialog.showMessageBox.mockRejectedValueOnce(new Error('창 없음'));
    await quitWith(fake, BUSY);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(2);
    expect(shutdowns(fake)).toEqual([]);
    // 모르는 답도 취소
    fake.dialog.showMessageBox.mockResolvedValueOnce({
      response: 7,
      checkboxChecked: true,
    });
    await quitWith(fake, BUSY);
    expect(shutdowns(fake)).toEqual([]);
  });

  it('끝낼 때 "백그라운드에서 계속 실행": 창만 숨기고 끝내지 않는다', async () => {
    const fake = await started();
    fake.dialog.showMessageBox.mockResolvedValueOnce({
      response: 0,
      checkboxChecked: false,
    });
    await quitWith(fake, { android: null, bots: 3 });
    expect(
      (fake.dialog.showMessageBox.mock.calls[0]![0] as { message: string })
        .message
    ).toBe('봇 3개가 실행 중입니다.');
    expect(fake.win.hide).toHaveBeenCalledTimes(1);
    expect(shutdowns(fake)).toEqual([]);
    expect(fake.notices).toHaveLength(1);
  });

  it('끝낼 때 "모두 중지하고 종료": 창에 진행 띠를 보이고 안드로이드까지 중지한 뒤 끝난다 (늦으면 90초 뒤 강제)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const fake = fakeElectron();
      startMain(fake.electron, configWith());
      const ready = fake.ready();
      await vi.advanceTimersByTimeAsync(0);
      await ready;
      fake.loaded();
      fake.dialog.showMessageBox.mockResolvedValueOnce({
        response: 1,
        checkboxChecked: false,
      });
      fake.appListeners['before-quit']!({ preventDefault: vi.fn() } as never);
      report(fake, { android: 'booting', bots: 0 });
      await vi.advanceTimersByTimeAsync(0);
      expect(shutdowns(fake)).toEqual([
        { type: 'shutdown', stopAndroid: true },
      ]);
      expect(fake.win.show).toHaveBeenCalledTimes(1);
      expect(fake.contents.send).toHaveBeenLastCalledWith(
        'iris-box:backend-state',
        { state: 'stopping', secretProtection: 'os' }
      );
      expect(fake.menu()[2]).toMatchObject({
        label: '모두 중지하고 종료하는 중…',
      });
      expect(fake.menu()[4]).toMatchObject({ enabled: false });
      expect(fake.menu().at(-1)).toMatchObject({ enabled: false });
      // 끝내는 중에 다시 끝내라고 해도 한 번만
      fake.appListeners['before-quit']!({ preventDefault: vi.fn() } as never);
      expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(89_000);
      expect(fake.child().kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(fake.child().kill).toHaveBeenCalledTimes(1);
      expect(fake.log.at(-1)).toBe('quit');
    } finally {
      vi.useRealTimers();
    }
  });

  it('"다시 묻지 않기": 고른 답을 설정에 남기고 다음부터 묻지 않는다', async () => {
    const { files, store } = memoryFiles();
    const background = await started({ files });
    background.dialog.showMessageBox.mockResolvedValueOnce({
      response: 0,
      checkboxChecked: true,
    });
    await quitWith(background, BUSY);
    expect(store.get(join(environment.homeDir, 'quit.json'))).toBe(
      '{"behavior":"background"}\n'
    );
    await quitWith(background, BUSY);
    expect(background.dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(background.win.hide).toHaveBeenCalledTimes(2);
    expect(shutdowns(background)).toEqual([]);

    // 다음 실행은 파일에서 읽는다. 실행 중인 것이 없으면 설정과 상관없이 그냥 끝낸다
    const next = await started({ files });
    await quitWith(next, IDLE);
    expect(shutdowns(next)).toEqual([{ type: 'shutdown' }]);

    const stop = await started({ files: memoryFiles().files });
    stop.dialog.showMessageBox.mockResolvedValueOnce({
      response: 1,
      checkboxChecked: true,
    });
    await quitWith(stop, { android: 'error', bots: 0 });
    expect(shutdowns(stop)).toEqual([{ type: 'shutdown', stopAndroid: true }]);

    const again = await started({
      files: memoryFiles({
        [join(environment.homeDir, 'quit.json')]: '{"behavior":"stop"}',
      }).files,
    });
    await quitWith(again, BUSY);
    expect(again.dialog.showMessageBox).not.toHaveBeenCalled();
    expect(shutdowns(again)).toEqual([{ type: 'shutdown', stopAndroid: true }]);
  });

  it('끝낼 때 백엔드가 답하지 않으면 3초 뒤 마지막으로 받은 값으로 정한다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const fake = fakeElectron();
      startMain(fake.electron, configWith());
      const ready = fake.ready();
      await vi.advanceTimersByTimeAsync(0);
      await ready;
      report(fake, BUSY);
      fake.appListeners['before-quit']!({ preventDefault: vi.fn() } as never);
      await vi.advanceTimersByTimeAsync(2_999);
      expect(fake.dialog.showMessageBox).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('운영체제 종료(macOS·Linux): 묻지 않고 창도 띄우지 않고 모두 중지를 10초까지만 기다린다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const fake = fakeElectron();
      startMain(fake.electron, configWith());
      const ready = fake.ready();
      await vi.advanceTimersByTimeAsync(0);
      await ready;
      report(fake, BUSY);
      const event = { preventDefault: vi.fn() };
      fake.powerListeners.shutdown!(event as never);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(fake.log.at(-1)).toBe('quit');
      const posted = fake.child().postMessage.mock.calls.length;
      fake.appListeners['before-quit']!({ preventDefault: vi.fn() } as never);
      await vi.advanceTimersByTimeAsync(0);
      // 새로 묻지 않는다
      expect(fake.child().postMessage.mock.calls[posted]).toEqual([
        { type: 'shutdown', stopAndroid: true },
      ]);
      expect(fake.dialog.showMessageBox).not.toHaveBeenCalled();
      expect(fake.win.show).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(fake.child().kill).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('세션 종료(Windows): 운영체제 종료와 같다', async () => {
    const fake = await started();
    report(fake, BUSY);
    fake.windowListeners['session-end']!();
    expect(fake.log.at(-1)).toBe('quit');
    fake.appListeners['before-quit']!({ preventDefault: vi.fn() } as never);
    await settle();
    expect(shutdowns(fake)).toEqual([{ type: 'shutdown', stopAndroid: true }]);
  });

  it('실행 중인 것이 있는 동안만 30초마다 다시 묻는다', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    try {
      const fake = fakeElectron();
      startMain(fake.electron, configWith());
      const ready = fake.ready();
      await vi.advanceTimersByTimeAsync(0);
      await ready;
      const asks = () =>
        fake
          .child()
          .postMessage.mock.calls.filter(
            ([message]) => (message as { type: string }).type === 'activity'
          ).length;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(asks()).toBe(0);
      report(fake, BUSY);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(asks()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('설정: 끝낼 때 어떻게 할지 읽고 바꾼다 (보낸 쪽과 값을 확인한다)', async () => {
    const { files, store } = memoryFiles();
    const fake = await started({ files });
    await expect(
      fake.invoke('iris-box:quit-behavior', fake.trusted)
    ).resolves.toBe('ask');
    await expect(
      fake.invoke('iris-box:quit-behavior', fake.trusted, {
        behavior: 'stop',
      })
    ).resolves.toBe('stop');
    expect(store.get(join(environment.homeDir, 'quit.json'))).toBe(
      '{"behavior":"stop"}\n'
    );
    for (const bad of [
      null,
      'stop',
      { behavior: 'never' },
      { behavior: 'stop', extra: 1 },
    ]) {
      await expect(
        fake.invoke('iris-box:quit-behavior', fake.trusted, bad)
      ).rejects.toThrow(REFUSED);
    }
    await expect(
      fake.invoke(
        'iris-box:quit-behavior',
        { sender: {}, senderFrame: { url: 'app://iris-box/' } },
        { behavior: 'ask' }
      )
    ).rejects.toThrow(REFUSED);

    // 쓰지 못해도 이번 실행에는 바꾼 값으로
    const failing = await started({
      files: {
        read: async () => '{"behavior":"background"}',
        write: () => Promise.reject(new Error('EACCES')),
      },
    });
    await expect(
      failing.invoke('iris-box:quit-behavior', failing.trusted)
    ).resolves.toBe('background');
    await expect(
      failing.invoke('iris-box:quit-behavior', failing.trusted, {
        behavior: 'ask',
      })
    ).resolves.toBe('ask');
  });

  it('트레이 그림은 16×16 불투명 잉크색이다', () => {
    const bitmap = trayBitmap();
    expect(bitmap).toHaveLength(16 * 16 * 4);
    expect([...bitmap.subarray(0, 4)]).toEqual([0x1a, 0x1d, 0x1f, 0xff]);
  });
});

describe('진입 파일 (main/main.ts)', () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock('electron');
    delete (process as { resourcesPath?: string }).resourcesPath;
  });

  it('진짜 Electron과 빌드 결과의 경로로 startMain을 부른다', async () => {
    const fake = fakeElectron();
    (process as { resourcesPath?: string }).resourcesPath =
      '/opt/app/resources';
    const setPath = vi.fn();
    vi.doMock('electron', () => ({
      ...fake.raw,
      app: {
        ...fake.raw.app,
        getVersion: () => '4.5.6',
        isPackaged: false,
        getPath: (name: string) => `/nonexistent/.config/${name}`,
        setPath,
        commandLine: { hasSwitch: () => false },
      },
    }));
    await import('../src/main/main.ts');
    await fake.ready();

    const [modulePath] = fake.raw.utilityProcess.fork.mock
      .calls[0] as unknown as [string];
    expect(modulePath.endsWith(`${sep}backend-host${sep}main.js`)).toBe(true);
    expect(fake.child().postMessage).toHaveBeenCalledWith({
      type: 'init',
      environment: {
        version: '4.5.6',
        // 설정 폴더는 <appData>/Iris-Box (user-data.ts) — 앱이 준비되기 전에 Electron 에도 알린다
        homeDir: join('/nonexistent/.config/appData', 'Iris-Box'),
        resourcesDir: '/opt/app/resources',
        platform: process.platform,
        arch: process.arch,
      },
    });
    expect(setPath).toHaveBeenCalledWith(
      'userData',
      join('/nonexistent/.config/appData', 'Iris-Box')
    );
    // 창 위치 파일을 진짜 파일 시스템에서 찾아본 뒤에 창을 만든다
    await vi.waitFor(() => expect(fake.windowOptions).toHaveLength(1));
    const [options] = fake.windowOptions;
    expect(
      options!.webPreferences.preload.endsWith(`${sep}preload${sep}preload.cjs`)
    ).toBe(true);
  });
});
