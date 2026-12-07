// runtime · iris 영역 시험의 공통 도구: 영역을 꽂은 백엔드를 메모리 포트로 띄우고, 요청·구독을 주고받는다.
// 진짜 홈 폴더를 건드리지 않는다 (memoryFiles). 비밀값은 메모리 저장소.
import type { ServerFrame } from '@iris-box/contract';
import {
  createBackend,
  type BackendOptions,
  type RunningBackend,
} from '@iris-box/backend';
import type { LogRecord } from '../../src/logging/index.ts';
import { MemorySecretStore } from '../../src/secrets/index.ts';
import { environment, memoryFiles, memoryPort } from '../memory-port.ts';

export interface Harness {
  backend: RunningBackend;
  client: ReturnType<typeof memoryPort>;
  records: LogRecord[];
  written: Map<string, string>;
  secrets: MemorySecretStore;
  call(method: string, params?: unknown): Promise<ServerFrame>;
  /** 구독을 걸고(전송 계층이 원천에 붙을 때까지 잠깐 기다린 뒤) 그 id 를 돌려준다 */
  subscribe(event: string, params?: unknown): Promise<number>;
  unsubscribe(id: number): void;
  /** id 에 온 evt 의 payload 들 */
  events(id: number): unknown[];
  /** id 의 end 봉투 */
  ended(id: number): ServerFrame | undefined;
  /** 조건이 맞을 때까지 기다린다 (포트로 무엇이 올 때마다, 그리고 잠깐씩 다시 본다) */
  until(check: () => boolean): Promise<void>;
}

export async function startArea(
  options: BackendOptions & { secretValues?: Record<string, string> } = {}
): Promise<Harness> {
  const records: LogRecord[] = [];
  const { files, written } = memoryFiles();
  const secrets = new MemorySecretStore(options.secretValues);
  const backend = await createBackend(environment, {
    clock: () => Date.UTC(2026, 11, 7, 1, 2, 3),
    files,
    secrets,
    logSinks: [{ write: (record) => void records.push(record) }],
    checkOutput: true,
    ...options,
  });
  const client = memoryPort();
  backend.attach(client.port);
  let next = 1;
  const until = async (check: () => boolean) => {
    while (!check()) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  return {
    backend,
    client,
    records,
    written,
    secrets,
    async call(method, params = {}) {
      const id = next++;
      client.send({ t: 'req', id, method, params } as never);
      await until(() => client.byId(id) !== undefined);
      return client.byId(id) as ServerFrame;
    },
    async subscribe(event, params = {}) {
      const id = next++;
      client.send({ t: 'sub', id, event, params } as never);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return id;
    },
    unsubscribe(id) {
      client.send({ t: 'unsub', id });
    },
    events(id) {
      return client.sent
        .filter((f) => f.t === 'evt' && f.id === id)
        .map((f) => (f as { payload: unknown }).payload);
    },
    ended(id) {
      return client.sent.find((f) => f.t === 'end' && f.id === id) as
        ServerFrame | undefined;
    },
    until,
  };
}

/** 응답의 result (ok 가 아니면 실패) */
export function resultOf(frame: ServerFrame): unknown {
  if (frame.t !== 'res' || !frame.ok) {
    throw new Error(`실패한 응답: ${JSON.stringify(frame)}`);
  }
  return frame.result;
}

/** 응답의 error */
export function errorOf(frame: ServerFrame): { code: string; message: string } {
  if (frame.t !== 'res' || frame.ok) {
    throw new Error(`성공한 응답: ${JSON.stringify(frame)}`);
  }
  return frame.error;
}
