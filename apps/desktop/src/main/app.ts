// main 프로세스의 몸통. Electron 을 인자로 받는다 — 진입 파일(main.ts)만 실제 Electron 을 넘긴다.
// 하는 일: 앱 하나만 띄우기, 창 하나(보안 설정, app:// 주소, 위치 기억), 백엔드 프로세스 띄우고 지켜보기(backend-supervisor.ts),
// 둘을 잇는 MessagePort, 화면 ↔ main 채널 다섯(ipc.ts), 비밀값(secrets.ts), 트레이, 끝낼 때 순서.
// 창 닫기·끝내기·트레이의 실행 상태는 background.ts 의 판단을 따른다: 안드로이드나 봇이 실행 중이면 창만 숨기고(백그라운드),
// 끝낼 때는 묻는다(백그라운드에서 계속 / 모두 중지하고 종료 / 취소). 운영체제가 끝날 때는 묻지 않고 모두 중지를 짧게 시도한다.
// 갱신은 "새 버전 있음" 알림만(update/, WP-14) — 트레이 메뉴와 운영체제 알림으로 보여 주고 릴리스 페이지를 연다.
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BackendEnvironment } from '@iris-box/backend';
import {
  ACTIVITY_POLL_MS,
  ActivityTracker,
  QUIT_ANSWERS,
  QUIT_COPY,
  STOP_ALL_TIMEOUT_MS,
  SYSTEM_STOP_TIMEOUT_MS,
  activityLines,
  androidRunning,
  backgroundNotice,
  irisUpdateLine,
  isBusy,
  loadQuitBehavior,
  planClose,
  planQuit,
  quitDetail,
  quitMessage,
  saveQuitBehavior,
  trayToolTip,
  type Activity,
  type QuitAnswer,
  type QuitBehavior,
} from './background.ts';
import {
  BackendSupervisor,
  SHUTDOWN_TIMEOUT_MS,
  type UtilityProcessLike,
} from './backend-supervisor.ts';
import { nodeFiles, type SmallFiles } from './files.ts';
import {
  CHANNEL_BACKEND_STATE,
  CHANNEL_PICK,
  CHANNEL_PORT,
  CHANNEL_QUIT_BEHAVIOR,
  CHANNEL_WINDOW,
  GrantTable,
  MAX_PICKED,
  PICK_DIALOGS,
  isPickKind,
  isTrustedSender,
  parseQuitBehaviorRequest,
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
  /** Windows: 로그오프·종료로 세션이 끝난다 */
  on(event: 'session-end', listener: () => void): void;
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
  enabled?: boolean;
  click?: () => void;
}

/** 끝내기 묻기 창 (Electron dialog.showMessageBox 의 옵션) */
export interface MessageBoxOptions {
  type: 'question';
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  checkboxLabel: string;
  checkboxChecked: boolean;
  noLink: boolean;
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
    /** macOS: Dock 아이콘을 눌렀다 */
    on(event: 'activate', listener: () => void): void;
    on(
      event: 'before-quit',
      listener: (event: { preventDefault(): void }) => void
    ): void;
    quit(): void;
    focus(options: { steal: boolean }): void;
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
    showMessageBox(
      options: MessageBoxOptions
    ): Promise<{ response: number; checkboxChecked: boolean }>;
  };
  /** macOS·Linux: 운영체제가 종료·다시 시작한다 */
  powerMonitor: {
    on(
      event: 'shutdown',
      listener: (event: { preventDefault(): void }) => void
    ): void;
  };
  nativeTheme: { themeSource: 'light' | 'dark' | 'system' };
  screen: { getAllDisplays(): { workArea: Rect }[] };
  safeStorage: SafeStorageLike;
  Tray: new (icon: unknown) => TrayLike;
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

interface TrayLike {
  setToolTip(text: string): void;
  setContextMenu(menu: unknown): void;
  on(event: 'click', listener: () => void): void;
  destroy(): void;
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
  const platform = config.environment.platform;
  const grants = new GrantTable();
  const secrets = new SafeStorageSecrets(homeDir, electron.safeStorage, files);
  let protection: SecretProtection = 'unavailable';
  let window: WindowLike | undefined;
  let loaded = false;
  let tray: TrayLike | undefined;
  /** no → deciding(묻는 중) → stopping(백엔드를 기다림) → done. deciding 에서 "백그라운드"·"취소"면 no 로 돌아간다 */
  let quitting: 'no' | 'deciding' | 'stopping' | 'done' = 'no';
  /** 안드로이드까지 중지하고 끝내는 중 (화면의 띠, 트레이 상태 줄) */
  let stoppingAll = false;
  /** 트레이의 "안드로이드 중지"를 누른 뒤 다음 보고까지 */
  let stoppingAndroid = false;
  /** 운영체제가 종료·로그아웃 중 (묻지 않는다) */
  let systemEnding = false;
  /** 백그라운드 알림은 실행마다 한 번 */
  let noticeShown = false;
  let quitBehavior: QuitBehavior = 'ask';
  const behaviorLoaded = loadQuitBehavior(homeDir, files).then((value) => {
    quitBehavior = value;
  });
  const setQuitBehavior = async (value: QuitBehavior) => {
    quitBehavior = value;
    // 쓰지 못해도 이번 실행에는 바꾼 값으로 (다음 실행은 예전 값)
    await saveQuitBehavior(homeDir, files, value).catch(() => {});
  };

  const sendState = () => {
    if (!window || !loaded) return;
    const payload: BackendStatePayload = {
      state: stoppingAll ? 'stopping' : supervisor.state,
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
    onActivity: (activity) => tracker.update(activity),
  });

  /** 백엔드가 알려 준 실행 중인 것. 바뀌면 트레이를 다시 그린다 */
  const tracker = new ActivityTracker({
    request: () => supervisor.post({ type: 'activity' }),
    onChange: () => {
      stoppingAndroid = false;
      refreshTray();
    },
  });
  // 실행 중인 것이 있는 동안만 가끔 다시 묻는다 (VM 이 밖에서 끝났으면 트레이를 맞춘다). 이 타이머 때문에 끝나지 못하는 일은 없다
  const poll = setInterval(() => {
    if (isBusy(tracker.last)) supervisor.post({ type: 'activity' });
  }, ACTIVITY_POLL_MS);
  poll.unref();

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
  const stopAndroid = () => {
    stoppingAndroid = true;
    refreshTray();
    supervisor.post({ type: 'stop-android' });
  };
  /**
   * 트레이 메뉴: 열기 · 상태 두 줄(안드로이드, 봇) · 안드로이드 중지 · (새 버전이 있으면) 다운로드 · 새 버전 확인 켜고 끄기 · 종료.
   * 상태 줄은 누를 수 없다. 끝내는 중에는 종료·중지를 누를 수 없다
   */
  const refreshTray = () => {
    if (!tray) return;
    const latest = updates.latest();
    const activity: Activity = tracker.last;
    const ending = quitting === 'stopping';
    const [androidLine, botLine] = activityLines(activity);
    const updateItems: MenuItem[] = [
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
    ];
    tray.setToolTip(trayToolTip(activity, latest?.version));
    tray.setContextMenu(
      electron.Menu.buildFromTemplate([
        { label: QUIT_COPY.open, click: showWindow },
        { type: 'separator' },
        {
          label: ending && stoppingAll ? QUIT_COPY.quitting : androidLine,
          enabled: false,
        },
        { label: botLine, enabled: false },
        // Iris-EX 새 판이 있으면 한 줄 — 누르면 창을 연다 (업데이트는 홈 화면에서 확인을 받고 한다)
        ...(activity.irisExUpdate
          ? [
              {
                label: irisUpdateLine(activity.irisExUpdate),
                click: showWindow,
              },
            ]
          : []),
        {
          label: stoppingAndroid
            ? QUIT_COPY.stoppingAndroid
            : QUIT_COPY.stopAndroid,
          enabled:
            !ending &&
            !stoppingAndroid &&
            androidRunning(activity) &&
            activity.android !== 'stopping',
          click: stopAndroid,
        },
        { type: 'separator' },
        ...(updateItems.length > 0
          ? [...updateItems, { type: 'separator' as const }]
          : []),
        { label: QUIT_COPY.quit, enabled: !ending, click: () => app.quit() },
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

  /** 창만 숨기고 백그라운드에서 계속 실행한다. 이 실행에서 처음이면 운영체제 알림으로 알린다 */
  const hideToBackground = () => {
    window?.hide();
    if (noticeShown || !electron.Notification.isSupported()) return;
    noticeShown = true;
    const notice = new electron.Notification({
      title: QUIT_COPY.backgroundTitle,
      body: backgroundNotice(platform),
    });
    notice.on('click', showWindow);
    notice.show();
  };

  /**
   * 백엔드를 끝내고 기다린 뒤 main 이 끝난다. 백엔드는 봇 → scrcpy → (stopAndroid 면) 안드로이드 순으로 정리한다.
   * timeoutMs 안에 끝나지 않으면 백엔드를 강제로 끝낸다
   */
  const finish = (timeoutMs: number, stopAndroidToo: boolean) => {
    quitting = 'stopping';
    stoppingAll = stopAndroidToo;
    updates.stop();
    clearInterval(poll);
    // 창 위치는 끝나기 전에 다 쓴다 (창의 close 에서 시작한 쓰기는 프로세스가 먼저 끝나면 사라진다)
    saveState();
    if (stopAndroidToo) {
      // 사용자가 고른 것이면 창에 진행 띠를 보인다 (운영체제가 끝나는 중이면 창을 띄우지 않는다)
      if (!systemEnding) showWindow();
      sendState();
    }
    refreshTray();
    void Promise.all([
      saving,
      supervisor.stop(timeoutMs, { stopAndroid: stopAndroidToo }),
    ]).then(() => {
      quitting = 'done';
      tray?.destroy();
      app.quit();
    });
  };

  /** 실행 중인 것이 있으면 묻는다. "다시 묻지 않기"를 골랐으면 그 답을 설정에 남긴다 */
  const ask = async (activity: Activity): Promise<QuitAnswer> => {
    // 트레이에서 종료를 누르면 앱이 앞에 없을 수 있다 (macOS) — 묻기 창이 다른 창 뒤에 숨지 않게
    app.focus({ steal: true });
    const answer = await electron.dialog
      .showMessageBox({
        type: 'question',
        title: QUIT_COPY.title,
        message: quitMessage(activity),
        detail: quitDetail(platform),
        buttons: [...QUIT_COPY.buttons],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: QUIT_COPY.remember,
        checkboxChecked: false,
        noLink: true,
      })
      .catch(() => ({ response: 2, checkboxChecked: false }));
    const chosen = QUIT_ANSWERS[answer.response] ?? 'cancel';
    if (answer.checkboxChecked && chosen !== 'cancel') {
      await setQuitBehavior(chosen === 'background' ? 'background' : 'stop');
    }
    return chosen;
  };

  const decideQuit = async () => {
    const reason = systemEnding ? 'system' : 'user';
    // 운영체제가 끝나는 중이면 기다리지 않는다. 아니면 백엔드에 새로 묻는다 (예전 실행이 남긴 VM 도 찾게)
    const activity = reason === 'system' ? tracker.last : await tracker.fresh();
    await behaviorLoaded;
    const plan = planQuit(activity, quitBehavior, reason);
    const decided = plan === 'ask' ? await ask(activity) : plan;
    if (decided === 'quit') return finish(SHUTDOWN_TIMEOUT_MS, false);
    if (decided === 'stop-all') {
      return finish(
        systemEnding ? SYSTEM_STOP_TIMEOUT_MS : STOP_ALL_TIMEOUT_MS,
        true
      );
    }
    quitting = 'no';
    if (decided === 'background') hideToBackground();
  };

  /** 운영체제가 종료·로그아웃 중이다. 묻지 않고 끝낸다 (모두 중지를 짧게 시도) */
  const systemEnds = () => {
    systemEnding = true;
    app.quit();
  };

  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => app.quit());
  // 끝낼 때: 무엇이 실행 중인지 보고 그냥 끝내거나, 묻거나, 설정대로 한다 (decideQuit). 정하는 동안과 정리하는 동안은 끝나지 않는다
  app.on('before-quit', (event) => {
    if (quitting === 'done') return;
    event.preventDefault();
    if (quitting !== 'no') return;
    quitting = 'deciding';
    void decideQuit();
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
    electron.ipcMain.handle(CHANNEL_QUIT_BEHAVIOR, async (event, raw) => {
      trusted(event);
      const request = parseQuitBehaviorRequest(raw);
      if (!request) throw new Error(REFUSED);
      await behaviorLoaded;
      if (request.action === 'set') await setQuitBehavior(request.behavior);
      return quitBehavior;
    });
    electron.ipcMain.handle(CHANNEL_WINDOW, (event, raw) => {
      const owner = trusted(event);
      const request = parseWindowRequest(raw);
      if (!request) throw new Error(REFUSED);
      if (request.action === 'minimize') owner.minimize();
      else if (request.action === 'close') owner.close();
      else electron.nativeTheme.themeSource = request.theme;
    });

    electron.powerMonitor.on('shutdown', (event) => {
      // Electron 이 운영체제 종료를 잠깐 미룬다. 그동안 짧게 정리하고 끝낸다
      event.preventDefault();
      systemEnds();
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
    // 창 닫기(빨간 단추, Cmd+W, Alt+F4, 화면의 닫기): 실행 중인 것이 있으면 숨기고, 없으면 앱을 끝낸다.
    // 끝내기는 before-quit 의 판단을 거친다 — 창은 그때까지 남겨 둔다 (묻기 창에서 "백그라운드"를 고르면 숨길 창이 있어야 한다)
    created.on('close', (event) => {
      saveState();
      if (quitting === 'stopping' || quitting === 'done') return;
      event.preventDefault();
      if (quitting === 'deciding') return;
      if (planClose(tracker.last) === 'hide') hideToBackground();
      else app.quit();
    });
    created.on('session-end', systemEnds);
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
    // Windows 는 아이콘을 왼쪽 클릭하면 창을 연다 (메뉴는 오른쪽 클릭). macOS·Linux 는 클릭하면 메뉴가 열린다
    if (platform === 'win32') tray.on('click', showWindow);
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
