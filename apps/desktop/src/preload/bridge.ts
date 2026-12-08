// preload 의 몸통. main 과 화면(격리된 바깥 세계) 사이에서 정해진 다섯 채널만 잇는다 (docs/ARCHITECTURE.md "preload 가 내놓는 것").
// 화면에 내놓는 것은 window.irisBox 의 여섯 함수뿐이다 — Node 도 Electron 도, ipcRenderer 자체도 넘기지 않는다.

/** main 의 채널 이름 (main/ipc.ts 와 같은 값) */
export const CHANNEL_PORT = 'iris-box:port';
export const CHANNEL_BACKEND_STATE = 'iris-box:backend-state';
export const CHANNEL_PICK = 'iris-box:pick';
export const CHANNEL_WINDOW = 'iris-box:window';
export const CHANNEL_QUIT_BEHAVIOR = 'iris-box:quit-behavior';
/** preload → 화면으로 포트를 넘길 때 쓰는 표식 */
export const PORT_MESSAGE = 'iris-box:port';

export interface IpcLike {
  on(
    channel: string,
    listener: (event: { ports: unknown[] }, payload?: unknown) => void
  ): void;
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
}

export interface BridgeLike {
  exposeInMainWorld(key: string, api: Record<string, unknown>): void;
}

export interface PostWindowLike {
  postMessage(
    message: unknown,
    targetOrigin: string,
    transfer: unknown[]
  ): void;
}

/** stopping: 모두 중지하고 종료하는 중 (main 이 정한다) */
export type BackendState =
  'starting' | 'ready' | 'restarting' | 'failed' | 'stopping';
export type SecretProtection = 'os' | 'weak' | 'unavailable';
export interface BackendStatePayload {
  state: BackendState;
  secretProtection: SecretProtection;
}
export type PickKind = 'apk' | 'project-dir' | 'backup-file';
export type PickResult = { grants: string[] } | { canceled: true };
export type WindowRequest =
  | { action: 'minimize' }
  | { action: 'close' }
  | { action: 'theme'; theme: 'light' | 'dark' | 'system' };
/** 끝낼 때 실행 중인 것이 있으면: 묻기 / 백그라운드에서 계속 / 모두 중지 */
export type QuitBehavior = 'ask' | 'background' | 'stop';

/** 화면이 보는 API (window.irisBox) */
export interface IrisBoxBridge {
  /** 백엔드와 이어진 포트를 달라고 한다. 포트는 window 의 message 이벤트로 온다 (백엔드가 다시 뜨면 또 온다) */
  connect(): void;
  /** 백엔드 상태를 듣는다. 이미 받은 상태가 있으면 곧바로 한 번 부른다. 돌려준 함수로 그만 듣는다 */
  onBackendState(listener: (payload: BackendStatePayload) => void): () => void;
  /** 고르기 창. 돌려받는 것은 경로가 아니라 표(grant) */
  pick(kind: PickKind): Promise<PickResult>;
  /** 창 최소화·닫기·테마 */
  windowControl(request: WindowRequest): Promise<void>;
  /** 끝낼 때 실행 중인 것이 있으면 어떻게 할지 (설정) */
  quitBehavior(): Promise<QuitBehavior>;
  /** 바꾸고, 바뀐 값을 돌려받는다 */
  setQuitBehavior(behavior: QuitBehavior): Promise<QuitBehavior>;
}

export function installBridge(
  ipc: IpcLike,
  bridge: BridgeLike,
  target: PostWindowLike
): void {
  let pending: unknown;
  let wanted = false;
  let lastState: BackendStatePayload | undefined;
  const stateListeners = new Set<(payload: BackendStatePayload) => void>();

  const flush = () => {
    if (!wanted || pending === undefined) return;
    const port = pending;
    pending = undefined;
    target.postMessage(PORT_MESSAGE, '*', [port]);
  };

  ipc.on(CHANNEL_PORT, (event) => {
    pending = event.ports[0];
    flush();
  });
  ipc.on(CHANNEL_BACKEND_STATE, (_event, payload) => {
    lastState = payload as BackendStatePayload;
    for (const listener of stateListeners) listener(lastState);
  });

  const api: IrisBoxBridge = {
    connect: () => {
      wanted = true;
      flush();
    },
    onBackendState: (listener) => {
      stateListeners.add(listener);
      if (lastState) listener(lastState);
      return () => void stateListeners.delete(listener);
    },
    // 인자는 main 이 다시 검사한다. 여기서는 정해진 채널로만 보낸다
    pick: (kind) => ipc.invoke(CHANNEL_PICK, kind) as Promise<PickResult>,
    windowControl: async (request) => {
      await ipc.invoke(CHANNEL_WINDOW, request);
    },
    quitBehavior: () =>
      ipc.invoke(CHANNEL_QUIT_BEHAVIOR) as Promise<QuitBehavior>,
    setQuitBehavior: (behavior) =>
      ipc.invoke(CHANNEL_QUIT_BEHAVIOR, { behavior }) as Promise<QuitBehavior>,
  };
  bridge.exposeInMainWorld('irisBox', { ...api });
}
