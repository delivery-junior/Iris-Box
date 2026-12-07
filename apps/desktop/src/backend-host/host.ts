// 백엔드 프로세스(utilityProcess)의 몸통. Electron 의 process.parentPort 와 MessagePortMain 을 좁은 모양으로만 본다
// — 테스트에서 가짜로 바꿀 수 있게, 그리고 이 파일이 Electron 을 import 하지 않게.
import { IrisBoxError } from '@iris-box/core';
import type {
  Backend,
  BackendEnvironment,
  BackendPort,
} from '@iris-box/backend';
import {
  GRANT_LIMIT,
  type HostMessage,
  type HostReport,
  type PickKind,
  type SecretRequest,
} from './protocol.ts';

export type { HostMessage, HostReport } from './protocol.ts';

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
  postMessage(message: HostReport): void;
}

/** main 과의 제어 통로로 받는 것. 백엔드를 만들 때 넘긴다 */
export interface HostServices {
  /**
   * main 의 safeStorage 에 비밀값을 묻는다. 답의 모양 검사는 @iris-box/backend 의 channelSecretStore 가 한다.
   * 값은 이 통로(main ↔ 백엔드)로만 오가고 화면에는 가지 않는다.
   */
  requestSecret(request: SecretRequest): Promise<unknown>;
  /** 화면이 받은 표(grant)를 main 이 알려 준 경로로 바꾼다. 모르는 표이거나 종류가 다르면 undefined */
  resolveGrant(grant: string, kind: PickKind): string | undefined;
  /** 쓴 표를 잊는다 (같은 표로 두 번 설치하지 않게). 모르는 표면 아무 일도 하지 않는다 */
  consumeGrant(grant: string): void;
}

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

interface PendingSecret {
  resolve(answer: unknown): void;
  reject(error: Error): void;
}

/**
 * main 이 보내는 메시지를 받아 백엔드를 띄우고 포트를 붙인다.
 * 백엔드가 뜨기 전에 온 포트는 모아 두었다가 뜬 뒤에 붙인다.
 */
export function startBackendHost(
  parent: ParentPortLike,
  create: (
    environment: BackendEnvironment,
    services: HostServices
  ) => Promise<Backend>,
  exit: (code: number) => void
): void {
  let backend: Backend | undefined;
  let started = false;
  const waiting: PortLike[] = [];
  const grants = new Map<string, { kind: PickKind; path: string }>();
  const secrets = new Map<number, PendingSecret>();
  let nextSecret = 1;

  const services: HostServices = {
    requestSecret: (request) =>
      new Promise((resolve, reject) => {
        const id = nextSecret++;
        secrets.set(id, { resolve, reject });
        parent.postMessage({ type: 'secret', id, request });
      }),
    resolveGrant: (grant, kind) => {
      const entry = grants.get(grant);
      return entry?.kind === kind ? entry.path : undefined;
    },
    consumeGrant: (grant) => void grants.delete(grant),
  };

  parent.on('message', (event) => {
    const message = event.data as HostMessage | { type?: undefined } | null;
    if (message?.type === 'init') {
      if (started) return;
      started = true;
      void create(message.environment, services).then(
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
    } else if (message?.type === 'grant') {
      grants.set(message.grant, { kind: message.kind, path: message.path });
      for (const oldest of grants.keys()) {
        if (grants.size <= GRANT_LIMIT) break;
        grants.delete(oldest);
      }
    } else if (message?.type === 'secret-answer') {
      const pending = secrets.get(message.id);
      secrets.delete(message.id);
      // main 의 오류는 값이 들어 있지 않은 정해진 한 문장이다 — 화면에 그대로 보여 줄 수 있게 config 오류로
      if ('error' in message)
        pending?.reject(new IrisBoxError('config', message.error));
      else pending?.resolve(message.answer);
    } else if (message?.type === 'shutdown') {
      void (backend?.close() ?? Promise.resolve()).then(() => exit(0));
    }
    // 그 밖의 값은 버린다
  });
}
