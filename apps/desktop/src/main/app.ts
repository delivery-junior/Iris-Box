// main 프로세스의 몸통. Electron 을 인자로 받는다 — 진입 파일(main.ts)만 실제 Electron 을 넘긴다.
// 하는 일: 앱 하나만 띄우기, 창 하나(보안 설정, app:// 주소, 위치 기억), 백엔드 프로세스 띄우고 지켜보기(backend-supervisor.ts),
// 둘을 잇는 MessagePort, 화면 ↔ main 채널 넷(ipc.ts), 비밀값(secrets.ts), 트레이, 끝낼 때 순서.
// 남은 것: 갱신(WP-14, main/update/), "봇·안드로이드가 돌고 있으면 트레이에 남기"의 판단(백엔드가 그 상태를 알려 줄 때 — WP-08·09).
import { pathToFileURL } from 'node:url';
import type { BackendEnvironment } from '@iris-box/backend';
import {
  BackendSupervisor,
  type UtilityProcessLike,
} from './backend-supervisor.ts';
import { nodeFiles, type SmallFiles } from './files.ts';
import {
  CHANNEL_BACKEND_STATE,
  CHANNEL_PICK,
  CHANNEL_PORT,
  CHANNEL_WINDOW,
  GrantTable,
  MAX_PICKED,
  PICK_DIALOGS,
  isPickKind,
  isTrustedSender,
  parseWindowRequest,
  type BackendStatePayload,
  type InvokeEventLike,
  type OpenDialogOptions,
  type PickResult,
} from './ipc.ts';
import {
  SafeStorageSecrets,
  secretProtection,
  type SafeStorageLike,
  type SecretProtection,
} from './secrets.ts';
import {
  APP_ENTRY,
  APP_SCHEME,
  CONTENT_SECURITY_POLICY,
  WINDOW_SECURITY,
  isAppUrl,
  resolveAppFile,
} from './security.ts';
import {
  MIN_SIZE,
  loadWindowState,
  saveWindowState,
  type Rect,
} from './window-state.ts';

export { CHANNEL_PORT } from './ipc.ts';

interface WebContentsLike {
  mainFrame: unknown;
  setWindowOpenHandler(handler: () => { action: 'deny' }): void;
  on(
    event: 'will-navigate',
    listener: (event: { preventDefault(): void }, url: string) => void
  ): void;
  on(event: 'did-finish-load', listener: () => void): void;
  postMessage(channel: string, message: unknown, transfer: unknown[]): void;
  send(channel: string, payload: unknown): void;
  session: {
    setPermissionRequestHandler(
      handler: (
        webContents: unknown,
        permission: string,
        callback: (granted: boolean) => void
      ) => void
    ): void;
  };
}

export interface WindowLike {
  webContents: WebContentsLike;
  loadURL(url: string): Promise<void>;
  on(
    event: 'close',
    listener: (event: { preventDefault(): void }) => void
  ): void;
  on(event: 'closed', listener: () => void): void;
  getNormalBounds(): Rect;
  isMaximized(): boolean;
  isMinimized(): boolean;
  maximize(): void;
  minimize(): void;
  restore(): void;
  show(): void;
  hide(): void;
  focus(): void;
  close(): void;
}

export interface WindowOptions {
  width: number;
  height: number;
  x?: number;
  y?: number;
  minWidth: number;
  minHeight: number;
  title: string;
  backgroundColor: string;
  webPreferences: typeof WINDOW_SECURITY & { preload: string };
}

interface MenuItem {
  label?: string;
  type?: 'separator';
  click?: () => void;
}

/** Electron 가운데 쓰는 부분 */
export interface ElectronLike {
  app: {
    whenReady(): Promise<unknown>;
    requestSingleInstanceLock(): boolean;
    on(event: 'window-all-closed', listener: () => void): void;
    on(event: 'second-instance', listener: () => void): void;
    on(
      event: 'before-quit',
      listener: (event: { preventDefault(): void }) => void
    ): void;
    quit(): void;
  };
  BrowserWindow: new (options: WindowOptions) => WindowLike;
  MessageChannelMain: new () => { port1: unknown; port2: unknown };
  utilityProcess: {
    fork(
      modulePath: string,
      args: string[],
      options: { serviceName: string }
    ): UtilityProcessLike;
  };
  protocol: {
    registerSchemesAsPrivileged(
      schemes: {
        scheme: string;
        privileges: { standard: true; secure: true; supportFetchAPI: true };
      }[]
    ): void;
    handle(
      scheme: string,
      handler: (request: { url: string }) => Promise<Response>
    ): void;
  };
  net: { fetch(url: string): Promise<Response> };
  ipcMain: {
    handle(
      channel: string,
      handler: (event: InvokeEventLike, ...args: unknown[]) => unknown
    ): void;
  };
  dialog: {
    showOpenDialog(
      window: WindowLike,
      options: OpenDialogOptions
    ): Promise<{ canceled: boolean; filePaths: string[] }>;
  };
  nativeTheme: { themeSource: 'light' | 'dark' | 'system' };
  screen: { getAllDisplays(): { workArea: Rect }[] };
  safeStorage: SafeStorageLike;
  Tray: new (icon: unknown) => {
    setToolTip(text: string): void;
    setContextMenu(menu: unknown): void;
    destroy(): void;
  };
  Menu: { buildFromTemplate(items: MenuItem[]): unknown };
  nativeImage: {
    createFromBitmap(
      buffer: Buffer,
      options: { width: number; height: number }
    ): unknown;
  };
}

export interface MainConfig {
  /** 빌드한 화면(index.html 이 있는 폴더) */
  rendererDir: string;
  preloadFile: string;
  backendEntry: string;
  environment: BackendEnvironment;
  /** 설정 폴더의 작은 파일(비밀값, 창 위치). 기본은 진짜 파일 시스템 */
  files?: SmallFiles;
  /** 창을 닫을 때 트레이에 남을지 (봇·안드로이드가 돌고 있을 때). 그 상태를 아직 아무도 알려 주지 않으므로 기본은 남지 않음 */
  stayInTray?: () => boolean;
}

/** 거절할 때 화면에 가는 한 문장. 무엇이 틀렸는지 자세히 말하지 않는다 */
export const REFUSED = '허용되지 않은 요청입니다.';

/** 트레이 그림: 16×16 잉크색 네모 (BGRA). 정식 아이콘은 포장 단계(WP-14)의 build/ 에서 */
export function trayBitmap(): Buffer {
  const pixels = Buffer.alloc(16 * 16 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 0x1a;
    pixels[i + 1] = 0x1d;
    pixels[i + 2] = 0x1f;
    pixels[i + 3] = 0xff;
  }
  return pixels;
}

/** app:// 요청에 화면 폴더 안의 파일로 답한다. 응답마다 CSP 를 붙인다 */
export function createAppProtocolHandler(
  rendererDir: string,
  fetchFile: (fileUrl: string) => Promise<Response>
) {
  return async (request: { url: string }): Promise<Response> => {
    const file = resolveAppFile(rendererDir, request.url);
    if (file === null) return new Response('not found', { status: 404 });
    const response = await fetchFile(pathToFileURL(file).toString());
    const headers = new Headers({
      'content-security-policy': CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    });
    const type = response.headers.get('content-type');
    if (type) headers.set('content-type', type);
    return new Response(response.body, { status: response.status, headers });
  };
}

/** @returns 앱을 띄웠으면 true. 이미 떠 있는 앱이 있으면 그 창을 앞으로 부르고 false */
export function startMain(electron: ElectronLike, config: MainConfig): boolean {
  const { app, protocol } = electron;
  // 앱은 하나만. 두 번째 실행은 첫 번째 창을 앞으로 부르고 끝난다 (second-instance)
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }

  // 앱이 준비되기 전에 해야 한다
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ]);

  const files = config.files ?? nodeFiles;
  const homeDir = config.environment.homeDir;
  const stayInTray = config.stayInTray ?? (() => false);
  const grants = new GrantTable();
  const secrets = new SafeStorageSecrets(homeDir, electron.safeStorage, files);
  let protection: SecretProtection = 'unavailable';
  let window: WindowLike | undefined;
  let loaded = false;
  let tray: { destroy(): void } | undefined;
  let quitting: 'no' | 'stopping' | 'done' = 'no';

  const sendState = () => {
    if (!window || !loaded) return;
    const payload: BackendStatePayload = {
      state: supervisor.state,
      secretProtection: protection,
    };
    window.webContents.send(CHANNEL_BACKEND_STATE, payload);
  };

  /** 창과 백엔드 사이에 포트 한 쌍을 새로 만들어 하나씩 넘긴다 */
  const connect = () => {
    if (!window || !loaded) return;
    const { port1, port2 } = new electron.MessageChannelMain();
    if (!supervisor.post({ type: 'attach' }, [port1])) return;
    window.webContents.postMessage(CHANNEL_PORT, null, [port2]);
  };

  const supervisor = new BackendSupervisor({
    fork: () =>
      electron.utilityProcess.fork(config.backendEntry, [], {
        serviceName: 'iris-box-backend',
      }),
    environment: config.environment,
    onState: sendState,
    onSpawn: () => {
      for (const entry of grants.all()) {
        supervisor.post({ type: 'grant', ...entry });
      }
      connect();
    },
    answerSecret: (request) => secrets.answer(request),
  });

  /** 창 위치·크기를 남긴다. 끝낼 때 기다릴 수 있게 마지막 쓰기를 쥐고 있다 */
  let saving: Promise<void> = Promise.resolve();
  const saveState = () => {
    if (!window) return;
    saving = saveWindowState(
      homeDir,
      files,
      window.getNormalBounds(),
      window.isMaximized()
    ).catch(() => {});
  };

  const showWindow = () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  };

  app.on('second-instance', showWindow);
  app.on('window-all-closed', () => app.quit());
  // 끝낼 때: 백엔드가 봇 → scrcpy → VM 순으로 정리하고 끝날 때까지 기다린 뒤 main 이 끝난다
  app.on('before-quit', (event) => {
    if (quitting === 'done') return;
    event.preventDefault();
    if (quitting === 'stopping') return;
    quitting = 'stopping';
    // 창 위치는 끝나기 전에 다 쓴다 (창의 close 에서 시작한 쓰기는 프로세스가 먼저 끝나면 사라진다)
    saveState();
    void Promise.all([saving, supervisor.stop()]).then(() => {
      quitting = 'done';
      tray?.destroy();
      app.quit();
    });
  });

  const trusted = (event: InvokeEventLike) => {
    if (!isTrustedSender(event, window)) throw new Error(REFUSED);
    return window!;
  };

  void app.whenReady().then(async () => {
    protocol.handle(
      APP_SCHEME,
      createAppProtocolHandler(config.rendererDir, (url) =>
        electron.net.fetch(url)
      )
    );
    protection = secretProtection(electron.safeStorage);

    electron.ipcMain.handle(
      CHANNEL_PICK,
      async (event, kind): Promise<PickResult> => {
        const owner = trusted(event);
        if (!isPickKind(kind)) throw new Error(REFUSED);
        const picked = await electron.dialog.showOpenDialog(
          owner,
          PICK_DIALOGS[kind]
        );
        if (picked.canceled || picked.filePaths.length === 0) {
          return { canceled: true };
        }
        const entries = picked.filePaths
          .slice(0, MAX_PICKED)
          .map((path) => grants.add(kind, path));
        for (const entry of entries) {
          supervisor.post({ type: 'grant', ...entry });
        }
        return { grants: entries.map((entry) => entry.grant) };
      }
    );
    electron.ipcMain.handle(CHANNEL_WINDOW, (event, raw) => {
      const owner = trusted(event);
      const request = parseWindowRequest(raw);
      if (!request) throw new Error(REFUSED);
      if (request.action === 'minimize') owner.minimize();
      else if (request.action === 'close') owner.close();
      else electron.nativeTheme.themeSource = request.theme;
    });

    supervisor.start();

    const state = await loadWindowState(
      homeDir,
      files,
      electron.screen.getAllDisplays().map((display) => display.workArea)
    );
    const created = new electron.BrowserWindow({
      width: state.width,
      height: state.height,
      ...(state.x === undefined ? {} : { x: state.x, y: state.y }),
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      title: 'Iris-Box',
      backgroundColor: '#f9f7f3',
      webPreferences: { ...WINDOW_SECURITY, preload: config.preloadFile },
    });
    window = created;
    if (state.maximized) created.maximize();
    created.on('close', (event) => {
      saveState();
      if (quitting === 'no' && stayInTray()) {
        event.preventDefault();
        created.hide();
      }
    });
    created.on('closed', () => {
      window = undefined;
      loaded = false;
    });
    const contents = created.webContents;

    // 새 창을 열지 않고, 우리 화면 밖으로 이동하지 않고, 권한 요청은 모두 거절한다
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault();
    });
    contents.session.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false)
    );

    // 화면이 읽힐 때마다(다시 읽기 포함) 상태를 알리고 포트를 새로 잇는다
    contents.on('did-finish-load', () => {
      loaded = true;
      sendState();
      connect();
    });

    const trayIcon = new electron.Tray(
      electron.nativeImage.createFromBitmap(trayBitmap(), {
        width: 16,
        height: 16,
      })
    );
    trayIcon.setToolTip('Iris-Box');
    trayIcon.setContextMenu(
      electron.Menu.buildFromTemplate([
        { label: '창 열기', click: showWindow },
        { type: 'separator' },
        { label: '끝내기', click: () => app.quit() },
      ])
    );
    tray = trayIcon;

    void created.loadURL(APP_ENTRY);
  });
  return true;
}
