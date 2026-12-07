// 영역 시험용: createBackend 로 띄운 백엔드에 메모리 포트를 붙이고 계약의 이름으로 부른다.
import type { ServerFrame } from '@iris-box/contract';
import {
  createBackend,
  type BackendOptions,
  type RunningBackend,
} from '../../src/index.ts';
import type { LogRecord } from '../../src/logging/index.ts';
import { environment, memoryFiles, memoryPort } from '../memory-port.ts';

export interface AreaClient {
  backend: RunningBackend;
  records: LogRecord[];
  written: Map<string, string>;
  /** 요청 하나. 성공이면 result, 실패면 { error } */
  call(method: string, params?: unknown): Promise<ServerFrame>;
  /** 성공한 결과만 (실패면 던진다) */
  ok<T = unknown>(method: string, params?: unknown): Promise<T>;
  /** 구독. 받은 payload 를 쌓는다 */
  subscribe(event: string, params: unknown): { got: unknown[]; stop(): void };
}

export async function startArea(
  options: BackendOptions,
  home = environment.homeDir
): Promise<AreaClient> {
  const records: LogRecord[] = [];
  const { files, written } = memoryFiles();
  const backend = await createBackend(
    { ...environment, homeDir: home },
    {
      clock: () => 5_000,
      files,
      logToFile: false,
      logSinks: [{ write: (record) => void records.push(record) }],
      checkOutput: true,
      ...options,
    }
  );
  const client = memoryPort();
  backend.attach(client.port);
  let next = 1;
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    client.send({ t: 'req', id, method, params } as never);
    while (client.byId(id) === undefined) {
      await client.until(client.sent.length + 1);
    }
    return client.byId(id) as ServerFrame;
  };
  return {
    backend,
    records,
    written,
    call,
    async ok<T>(method: string, params?: unknown) {
      const frame = await call(method, params);
      if (frame.t !== 'res' || !frame.ok) {
        throw new Error(`${method} 실패: ${JSON.stringify(frame)}`);
      }
      return frame.result as T;
    },
    subscribe(event, params) {
      const id = next++;
      client.send({ t: 'sub', id, event, params } as never);
      return {
        get got() {
          return client.sent
            .filter((f) => f.t === 'evt' && f.id === id)
            .map((f) => (f as { payload: unknown }).payload);
        },
        stop: () => client.send({ t: 'unsub', id } as never),
      };
    },
  };
}
