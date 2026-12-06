// 백엔드 프로세스(utilityProcess)의 몸통. Electron 의 process.parentPort 와 MessagePortMain 을 좁은 모양으로만 본다
// — 테스트에서 가짜로 바꿀 수 있게, 그리고 이 파일이 Electron 을 import 하지 않게.
import type {
  Backend,
  BackendEnvironment,
  BackendPort,
} from '@iris-box/backend';

/** Electron MessagePortMain 가운데 쓰는 부분 */
export interface PortLike {
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  on(event: 'close', listener: () => void): void;
  postMessage(message: unknown): void;
  start(): void;
}

/** process.parentPort 가운데 쓰는 부분 */
export interface ParentPortLike {
  on(
    event: 'message',
    listener: (event: { data: unknown; ports: PortLike[] }) => void
  ): void;
  postMessage(message: unknown): void;
}

/** main → 백엔드 프로세스 */
export type HostMessage =
  | { type: 'init'; environment: BackendEnvironment }
  /** 함께 온 포트 하나를 새 연결로 붙인다 */
  | { type: 'attach' }
  | { type: 'shutdown' };

export function toBackendPort(port: PortLike): BackendPort {
  return {
    post: (frame) => port.postMessage(frame),
    onFrame: (listener) => {
      port.on('message', (event) => listener(event.data));
      port.start();
    },
    onClose: (listener) => port.on('close', listener),
  };
}

/**
 * main 이 보내는 메시지를 받아 백엔드를 띄우고 포트를 붙인다.
 * 백엔드가 뜨기 전에 온 포트는 모아 두었다가 뜬 뒤에 붙인다.
 */
export function startBackendHost(
  parent: ParentPortLike,
  create: (environment: BackendEnvironment) => Promise<Backend>,
  exit: (code: number) => void
): void {
  let backend: Backend | undefined;
  const waiting: PortLike[] = [];

  parent.on('message', (event) => {
    const message = event.data as HostMessage | { type?: undefined } | null;
    if (message?.type === 'init') {
      void create(message.environment).then(
        (created) => {
          backend = created;
          for (const port of waiting.splice(0)) {
            created.attach(toBackendPort(port));
          }
          parent.postMessage({ type: 'ready' });
        },
        () => exit(1)
      );
    } else if (message?.type === 'attach') {
      const [port] = event.ports;
      if (!port) return;
      if (backend) backend.attach(toBackendPort(port));
      else waiting.push(port);
    } else if (message?.type === 'shutdown') {
      void (backend?.close() ?? Promise.resolve()).then(() => exit(0));
    }
    // 그 밖의 값은 버린다
  });
}
