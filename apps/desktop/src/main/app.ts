// main 프로세스의 몸통. Electron 을 인자로 받는다 — 진입 파일(main.ts)만 실제 Electron 을 넘긴다.
// 하는 일: 앱 하나만 띄우기, 창 하나(보안 설정, app:// 주소, 위치 기억), 백엔드 프로세스 띄우고 지켜보기(backend-supervisor.ts),
// 둘을 잇는 MessagePort, 화면 ↔ main 채널 넷(ipc.ts), 비밀값(secrets.ts), 트레이, 끝낼 때 순서.
// 갱신은 "새 버전 있음" 알림만(update/, WP-14) — 트레이 메뉴와 운영체제 알림으로 보여 주고 릴리스 페이지를 연다.
// 남은 것: "봇·안드로이드가 돌고 있으면 트레이에 남기"의 판단(백엔드가 그 상태를 알려 줄 때 — WP-08·09).
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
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
  RELEASE_PAGE,
  createUpdateNotifier,
  type AvailableRelease,
} from './update/index.ts';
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
  type?: 'separator' | 'checkbox';
  checked?: boolean;
  click?: () => void;
}

interface NotificationLike {
  on(event: 'click', listener: () => void): void;
  show(): void;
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
  net: {
    fetch(
      url: string,
      init?: { headers?: Record<string, string>; signal?: AbortSignal }
    ): Promise<Response>;
  };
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
    createFromPath(path: string): { isEmpty(): boolean };
  };
  Notification: (new (options: {
    title: string;
    body: string;
  }) => NotificationLike) & { isSupported(): boolean };
  shell: { openExternal(url: string): Promise<void> };
}

/** "새 버전 있음" 확인 (update/UpdateNotifier 의 쓰는 부분) */
export interface UpdatesLike {
  start(): Promise<void>;
  isEnabled(): boolean;
  setEnabled(enabled: boolean): Promise<void>;
  latest(): AvailableRelease | undefined;
  stop(): void;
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
  /** 트레이 그림 폴더 (포장한 앱의 resources/tray). 없거나 그림을 못 읽으면 trayBitmap() */
  trayDir?: string;
  /**
   * 새 버전을 확인할지. main.ts 는 포장한 앱에서만 켠다 (개발·e2e 실행의 판 번호는 릴리스와 무관하고, 바깥에 묻지 않게).
   * 끄면 트레이 메뉴에 "새 버전 확인"도 없다. 기본 켬
   */
  checkForUpdates?: boolean;
  /** 새 버전 확인을 만든다. 기본은 GitHub Releases 를 net.fetch 로 묻는 update/createUpdateNotifier */
  updates?: (onAvailable: (release: AvailableRelease) => void) => UpdatesLike;
  /**
   * 봇 프로젝트 폴더 고르기 창이 처음 여는 곳 (main.ts 는 문서/Iris-Box). 없으면 만든다 — 만들 수 없으면(권한 등) 그 위 폴더를 연다.
   * 주지 않으면 운영체제의 기본 위치
   */
  projectsDir?: string;
}

/** 폴더가 있게 한다. 만들 수 없으면 그 위 폴더 (고르기 창은 거기서 연다) */
export async function ensureDir(dir: string): Promise<string> {
  try {
    await mkdir(dir, { recursive: true });
    return dir;
  } catch {
    return dirname(dir);
  }
}

/** 운영체제별 트레이 그림 파일. macOS 는 메뉴 막대가 색을 입히는 템플릿 그림(이름이 …Template 으로 끝나야 함) */
export function trayIconFile(platform: string): string {
  return platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
}

/** 열어도 되는 주소: 우리 저장소의 릴리스 페이지뿐 */
export const isReleasePage = (url: string): boolean =>
  url.startsWith(RELEASE_PAGE) && !/[\s?#]/.test(url);

/** 거절할 때 화면에 가는 한 문장. 무엇이 틀렸는지 자세히 말하지 않는다 */
export const REFUSED = '허용되지 않은 요청입니다.';

/** 트레이 그림을 읽지 못할 때(포장 전 실행)의 대체 그림: 16×16 잉크색 네모 (BGRA). 정식 그림은 resources/tray (build/icons.mjs) */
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
  let tray:
    | {
        destroy(): void;
        setToolTip(text: string): void;
        setContextMenu(menu: unknown): void;
      }
    | undefined;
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

  const openRelease = (release: AvailableRelease) => {
    if (isReleasePage(release.url))
      void electron.shell.openExternal(release.url);
  };
  /** 트레이 메뉴: 창 열기 · (새 버전이 있으면) 내려받기 · 새 버전 확인 켜고 끄기 · 끝내기 */
  const refreshTray = () => {
    if (!tray) return;
    const latest = updates.latest();
    tray.setToolTip(
      latest ? `Iris-Box — 새 버전 ${latest.version}` : 'Iris-Box'
    );
    tray.setContextMenu(
      electron.Menu.buildFromTemplate([
        { label: '창 열기', click: showWindow },
        { type: 'separator' },
        ...(latest
          ? [
              {
                label: `새 버전 ${latest.version} 다운로드…`,
                click: () => {
                  openRelease(latest);
                },
              },
            ]
          : []),
        ...(checkForUpdates
          ? [
              {
                label: '새 버전 확인',
                type: 'checkbox' as const,
                checked: updates.isEnabled(),
                click: () => {
                  void updates
                    .setEnabled(!updates.isEnabled())
                    .catch(() => {})
                    .then(refreshTray);
                },
              },
            ]
          : []),
        { type: 'separator' },
        { label: '종료', click: () => app.quit() },
      ])
    );
  };
  const checkForUpdates = config.checkForUpdates ?? true;
  const updates = (
    config.updates ??
    ((onAvailable) =>
      createUpdateNotifier({
        homeDir,
        files,
        version: config.environment.version,
        fetch: (url, init) => electron.net.fetch(url, init),
        onAvailable,
      }))
  )((release) => {
    refreshTray();
    if (!electron.Notification.isSupported()) return;
    const notice = new electron.Notification({
      title: `Iris-Box 새 버전 ${release.version}`,
      body: '클릭하면 릴리스 페이지가 열립니다. 설치 파일을 다운로드해 직접 설치해 주세요.',
    });
    notice.on('click', () => {
      openRelease(release);
    });
    notice.show();
  });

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
    updates.stop();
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
          kind === 'project-dir' && config.projectsDir !== undefined
            ? {
                ...PICK_DIALOGS[kind],
                defaultPath: await ensureDir(config.projectsDir),
              }
            : PICK_DIALOGS[kind]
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

    const picture =
      config.trayDir === undefined
        ? undefined
        : electron.nativeImage.createFromPath(
            join(config.trayDir, trayIconFile(config.environment.platform))
          );
    tray = new electron.Tray(
      picture && !picture.isEmpty()
        ? picture
        : electron.nativeImage.createFromBitmap(trayBitmap(), {
            width: 16,
            height: 16,
          })
    );
    refreshTray();
    // 확인이 실패해도 앱은 그대로 (결과는 알림으로만 쓴다)
    // 저장된 설정(끔)을 읽은 뒤 메뉴의 체크를 맞춘다
    if (checkForUpdates) {
      void updates
        .start()
        .catch(() => {})
        .then(refreshTray);
    }

    void created.loadURL(APP_ENTRY);
  });
  return true;
}
