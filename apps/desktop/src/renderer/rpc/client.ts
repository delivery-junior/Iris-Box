// 화면 쪽 호출 객체: 계약의 봉투를 포트로 주고받는다. 포트가 무엇인지는 모른다 (브라우저 MessagePort 모양이면 된다).
import {
  PROTOCOL_VERSION,
  type ClientFrame,
  type EventName,
  type EventParams,
  type EventPayload,
  type HelloFrame,
  type MethodInput,
  type MethodName,
  type MethodOutput,
  type RpcClient,
  type RpcError,
  type ServerFrame,
} from '@iris-box/contract';

export interface ClientPort {
  postMessage(message: ClientFrame): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  /** 반대쪽(백엔드)이 사라졌을 때 */
  onclose: (() => void) | null;
  start(): void;
  close(): void;
}

/** 백엔드가 오류로 답했을 때. code 로 화면이 분기한다 */
export class RpcCallError extends Error {
  readonly code: RpcError['code'];

  constructor(error: RpcError) {
    super(error.message);
    this.name = 'RpcCallError';
    this.code = error.code;
  }
}

export interface ConnectedClient extends RpcClient {
  /** 백엔드의 인사. 프로토콜 버전이 다르면 reject */
  readonly ready: Promise<HelloFrame>;
  /** 걸려 있는 호출을 오류로 끝내고 포트를 닫는다 */
  close(): void;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/**
 * @param onLost 백엔드 쪽에서 연결이 끊겼을 때 (우리가 close() 한 경우에는 부르지 않는다)
 */
export function createRpcClient(
  port: ClientPort,
  onLost: () => void = () => {}
): ConnectedClient {
  let nextId = 1;
  const calls = new Map<number, Pending>();
  const listeners = new Map<number, (payload: unknown) => void>();
  let hello!: Pending;
  const ready = new Promise<HelloFrame>((resolve, reject) => {
    hello = { resolve: resolve as (value: unknown) => void, reject };
  });
  // close() 가 인사 전에 불려도 처리되지 않은 거절로 남지 않게
  ready.catch(() => {});

  port.onmessage = (event) => {
    const frame = event.data as ServerFrame | HelloFrame;
    if (frame.t === 'hello') {
      if (frame.protocol === PROTOCOL_VERSION) hello.resolve(frame);
      else
        hello.reject(
          new Error(
            '앱과 백엔드의 버전이 일치하지 않습니다. 앱을 다시 시작해 주세요.'
          )
        );
    } else if (frame.t === 'res') {
      const call = calls.get(frame.id);
      calls.delete(frame.id);
      if (frame.ok) call?.resolve(frame.result);
      else call?.reject(new RpcCallError(frame.error));
    } else if (frame.t === 'evt') {
      listeners.get(frame.id)?.(frame.payload);
    } else {
      listeners.delete(frame.id);
    }
  };
  /** 걸려 있는 호출을 오류로 끝낸다 */
  const abandon = () => {
    const gone = new Error('백엔드 연결이 끊어졌습니다.');
    for (const call of calls.values()) call.reject(gone);
    calls.clear();
    listeners.clear();
    hello.reject(gone);
  };
  port.onclose = () => {
    abandon();
    onLost();
  };
  port.start();

  return {
    ready,
    call<M extends MethodName>(method: M, params: MethodInput<M>) {
      const id = nextId++;
      return new Promise<MethodOutput<M>>((resolve, reject) => {
        calls.set(id, { resolve: resolve as (value: unknown) => void, reject });
        port.postMessage({ t: 'req', id, method, params });
      });
    },
    subscribe<E extends EventName>(
      event: E,
      params: EventParams<E>,
      onPayload: (payload: EventPayload<E>) => void
    ) {
      const id = nextId++;
      listeners.set(id, onPayload as (payload: unknown) => void);
      port.postMessage({ t: 'sub', id, event, params });
      return () => {
        if (listeners.delete(id)) port.postMessage({ t: 'unsub', id });
      };
    },
    close() {
      port.onclose = null;
      abandon();
      port.close();
    },
  };
}
