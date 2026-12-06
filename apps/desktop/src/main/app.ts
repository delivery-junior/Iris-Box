// main 프로세스의 몸통. Electron 을 인자로 받는다 — 진입 파일(main.ts)만 실제 Electron 을 넘긴다.
// 지금 있는 것: 창 하나, 백엔드 프로세스 하나, 둘을 잇는 MessagePort, 앱 안 파일을 주는 app:// 주소.
// 남은 것(docs/WORK-BREAKDOWN.md WP-11): 백엔드가 죽었을 때 다시 띄우기, 트레이, 비밀값(safeStorage), 파일 고르기 창, 갱신.
import { pathToFileURL } from 'node:url';
import type { BackendEnvironment } from '@iris-box/backend';
import type { HostMessage } from '../backend-host/host.ts';
import {
  APP_ENTRY,
  APP_SCHEME,
  CONTENT_SECURITY_POLICY,
  WINDOW_SECURITY,
  isAppUrl,
  resolveAppFile,
} from './security.ts';

/** preload 로 가는 채널. 이 밖의 채널은 없다 */
export const CHANNEL_PORT = 'iris-box:port';

interface WebContentsLike {
  setWindowOpenHandler(handler: () => { action: 'deny' }): void;
  on(
    event: 'will-navigate',
    listener: (event: { preventDefault(): void }, url: string) => void
  ): void;
  on(event: 'did-finish-load', listener: () => void): void;
  postMessage(channel: string, message: unknown, transfer: unknown[]): void;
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

interface WindowLike {
  webContents: WebContentsLike;
  loadURL(url: string): Promise<void>;
  on(event: 'closed', listener: () => void): void;
}

interface UtilityProcessLike {
  postMessage(message: HostMessage, transfer?: unknown[]): void;
}

/** Electron 가운데 쓰는 부분 */
export interface ElectronLike {
  app: {
    whenReady(): Promise<unknown>;
    on(event: 'window-all-closed', listener: () => void): void;
    quit(): void;
  };
  BrowserWindow: new (options: {
    width: number;
    height: number;
    minWidth: number;
    minHeight: number;
    title: string;
    backgroundColor: string;
    webPreferences: typeof WINDOW_SECURITY & { preload: string };
  }) => WindowLike;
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
}

export interface MainConfig {
  /** 빌드한 화면(index.html 이 있는 폴더) */
  rendererDir: string;
  preloadFile: string;
  backendEntry: string;
  environment: BackendEnvironment;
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

export function startMain(electron: ElectronLike, config: MainConfig): void {
  const { app, protocol } = electron;
  // 창이 살아 있는 동안 참조를 쥐고 있다가 닫히면 놓는다
  const windows = new Set<WindowLike>();

  // 앱이 준비되기 전에 해야 한다
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ]);

  void app.whenReady().then(() => {
    protocol.handle(
      APP_SCHEME,
      createAppProtocolHandler(config.rendererDir, (url) =>
        electron.net.fetch(url)
      )
    );

    const backend = electron.utilityProcess.fork(config.backendEntry, [], {
      serviceName: 'iris-box-backend',
    });
    backend.postMessage({ type: 'init', environment: config.environment });

    const window = new electron.BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 960,
      minHeight: 600,
      title: 'Iris-Box',
      backgroundColor: '#f9f7f3',
      webPreferences: { ...WINDOW_SECURITY, preload: config.preloadFile },
    });
    windows.add(window);
    window.on('closed', () => windows.delete(window));
    const contents = window.webContents;

    // 새 창을 열지 않고, 우리 화면 밖으로 이동하지 않고, 권한 요청은 모두 거절한다
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault();
    });
    contents.session.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false)
    );

    // 화면이 읽힐 때마다(다시 읽기 포함) 백엔드와 잇는 포트를 새로 만들어 한쪽씩 넘긴다
    contents.on('did-finish-load', () => {
      const { port1, port2 } = new electron.MessageChannelMain();
      backend.postMessage({ type: 'attach' }, [port1]);
      contents.postMessage(CHANNEL_PORT, null, [port2]);
    });

    app.on('window-all-closed', () => {
      backend.postMessage({ type: 'shutdown' });
      app.quit();
    });

    void window.loadURL(APP_ENTRY);
  });
}
