// preload 가 넘겨 주는 MessagePort 를 받는다.
import type { ClientPort } from './client.ts';

/** preload 의 PORT_MESSAGE 와 같은 값 */
const PORT_MESSAGE = 'iris-box:port';

type PortListener = (event: {
  source: unknown;
  data: unknown;
  ports: readonly unknown[];
}) => void;

/** main 이 알려 주는 백엔드 상태 (preload 의 BackendStatePayload 와 같은 모양) */
export interface BackendStatus {
  /** stopping: 모두 중지하고 종료하는 중 */
  state: 'starting' | 'ready' | 'restarting' | 'failed' | 'stopping';
  /** 비밀값이 어떻게 지켜지는지. 값·이름은 오지 않는다 */
  secretProtection: 'os' | 'weak' | 'unavailable';
}

export type ThemeChoice = 'light' | 'dark' | 'system';

/** 끝낼 때 실행 중인 것이 있으면: 묻기 / 백그라운드에서 계속 / 모두 중지 (preload 의 QuitBehavior) */
export type QuitBehavior = 'ask' | 'background' | 'stop';

/** 고르기 창의 종류 (preload 의 PickKind) */
export type PickKind = 'apk' | 'project-dir' | 'backup-file';
/** 고르기 창의 결과 — 경로가 아니라 표(grant) */
export type PickResult = { grants: string[] } | { canceled: true };

/** preload 가 내놓는 window.irisBox (preload/bridge.ts 의 IrisBoxBridge 와 같은 모양) */
export interface IrisBoxApi {
  connect(): void;
  onBackendState(listener: (status: BackendStatus) => void): () => void;
  /** 고르기 창. 돌려받는 것은 경로가 아니라 표(grant) */
  pick(kind: PickKind): Promise<PickResult>;
  windowControl(request: {
    action: 'theme';
    theme: ThemeChoice;
  }): Promise<void>;
  quitBehavior(): Promise<QuitBehavior>;
  setQuitBehavior(behavior: QuitBehavior): Promise<QuitBehavior>;
}

export interface BridgedWindow {
  irisBox?: IrisBoxApi;
  addEventListener(type: 'message', listener: PortListener): void;
  removeEventListener(type: 'message', listener: PortListener): void;
}

/**
 * 포트가 올 때마다 onPort 를 부른다 (처음 한 번, 그리고 백엔드가 다시 떴을 때).
 * 우리 창 자신이 보낸 메시지만 받는다.
 * @returns 듣기를 그만두는 함수. preload 가 없으면(브라우저에서 화면만 연 경우) null
 */
export function listenForPort(
  target: BridgedWindow,
  onPort: (port: ClientPort) => void
): (() => void) | null {
  if (!target.irisBox) return null;
  const listener: PortListener = (event) => {
    if (event.source !== target || event.data !== PORT_MESSAGE) return;
    const [port] = event.ports;
    if (port) onPort(port as ClientPort);
  };
  target.addEventListener('message', listener);
  target.irisBox.connect();
  return () => target.removeEventListener('message', listener);
}
