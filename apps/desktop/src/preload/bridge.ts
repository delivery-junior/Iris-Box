// preload 의 몸통. main 이 준 MessagePort 를 화면(격리된 바깥 세계)에 넘기는 일만 한다.
// 화면에 내놓는 것은 window.irisBox.connect() 하나다 — Node 도 Electron 도 넘기지 않는다.

/** main → preload 채널 이름 (main/app.ts 의 CHANNEL_PORT 와 같은 값) */
export const CHANNEL_PORT = 'iris-box:port';
/** preload → 화면으로 포트를 넘길 때 쓰는 표식 */
export const PORT_MESSAGE = 'iris-box:port';

export interface IpcLike {
  on(channel: string, listener: (event: { ports: unknown[] }) => void): void;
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

/** 화면이 보는 API */
export interface IrisBoxBridge {
  /** 백엔드와 이어진 포트를 달라고 한다. 포트는 window 의 message 이벤트로 온다 (백엔드가 다시 뜨면 또 온다) */
  connect(): void;
}

export function installBridge(
  ipc: IpcLike,
  bridge: BridgeLike,
  target: PostWindowLike
): void {
  let pending: unknown;
  let wanted = false;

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

  const api: IrisBoxBridge = {
    connect: () => {
      wanted = true;
      flush();
    },
  };
  bridge.exposeInMainWorld('irisBox', { ...api });
}
