// 실행 화면 테스트용 가짜 RpcClient. 백엔드(WP-08·09)가 아직 없어도 화면을 만들 수 있게 하되, 실제 응답과 어긋나지 않도록
// 들어가는 값·나오는 값·이벤트를 모두 계약(packages/contract)의 스키마로 검사한다 — 어긋나면 테스트가 실패한다.
// 처리기가 없는 메서드는 실제 백엔드의 자리 표시 영역처럼 not-implemented 로 거절한다.
import {
  EVENTS,
  METHODS,
  type EventName,
  type EventParams,
  type EventPayload,
  type MethodInput,
  type MethodName,
  type MethodOutput,
  type RpcClient,
} from '@iris-box/contract';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';

export type Handlers = {
  [M in MethodName]?: (
    params: MethodInput<M>
  ) => MethodOutput<M> | Promise<MethodOutput<M>>;
};

export class FakeRpcError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

interface Subscription {
  event: EventName;
  params: unknown;
  listener: (payload: never) => void;
}

export interface FakeClient extends RpcClient {
  calls: { method: MethodName; params: unknown }[];
  /** 이 메서드를 부른 횟수 */
  count(method: MethodName): number;
  /** 구독 중인 곳에 이벤트를 보낸다 (계약의 모양인지 먼저 검사) */
  emit<E extends EventName>(event: E, payload: EventPayload<E>): void;
  /** 지금 구독 중인 수 */
  subscribers(event: EventName): number;
  handlers: Handlers;
}

function check(kind: string, schema: TSchema, value: unknown) {
  if (!Value.Check(schema, value)) {
    const first = [...Value.Errors(schema, value)][0];
    throw new Error(
      `${kind}가 계약과 다릅니다: ${JSON.stringify(value)} — ${JSON.stringify(first)}`
    );
  }
}

export function fakeClient(handlers: Handlers = {}): FakeClient {
  const calls: FakeClient['calls'] = [];
  const subs = new Set<Subscription>();
  const client: FakeClient = {
    handlers,
    calls,
    count: (method) => calls.filter((c) => c.method === method).length,
    call<M extends MethodName>(method: M, params: MethodInput<M>) {
      calls.push({ method, params });
      check(`${method}의 입력`, METHODS[method].input, params);
      const handler = client.handlers[method] as
        | ((p: MethodInput<M>) => MethodOutput<M> | Promise<MethodOutput<M>>)
        | undefined;
      if (!handler) {
        return Promise.reject(
          new FakeRpcError('not-implemented', `${method}는 아직 없습니다`)
        );
      }
      return Promise.resolve()
        .then(() => handler(params))
        .then((result) => {
          check(`${method}의 출력`, METHODS[method].output, result);
          return result;
        });
    },
    subscribe<E extends EventName>(
      event: E,
      params: EventParams<E>,
      onPayload: (payload: EventPayload<E>) => void
    ) {
      check(`${event}의 구독 값`, EVENTS[event].params, params);
      const sub: Subscription = {
        event,
        params,
        listener: onPayload as (payload: never) => void,
      };
      subs.add(sub);
      return () => void subs.delete(sub);
    },
    emit(event, payload) {
      check(`${event}의 이벤트`, EVENTS[event].payload, payload);
      for (const sub of [...subs]) {
        if (sub.event === event) sub.listener(payload as never);
      }
    },
    subscribers: (event) => [...subs].filter((s) => s.event === event).length,
  };
  return client;
}

type Status = MethodOutput<'runtime.status'>;

/** 기본 상태: 준비가 끝나 켜져 있고, 카카오톡 로그인, Iris-EX 응답 */
export function status(over: Partial<Status> = {}): Status {
  return {
    driver: 'vm',
    phase: 'ready',
    android: { booted: true },
    kakaoTalk: { installed: true, version: '26.10.0', loggedIn: true },
    irisEx: { reachable: true, version: '0.1.0', realtimeMode: 'inotify' },
    ...over,
  };
}

/** 아직 아무것도 하지 않은 컴퓨터 */
export function absentStatus(): Status {
  return status({
    phase: 'absent',
    android: { booted: false },
    kakaoTalk: { installed: false, loggedIn: false },
    irisEx: { reachable: false },
  });
}

export const PROBE: MethodOutput<'runtime.probe'> = {
  selected: 'vm',
  probes: [
    {
      driver: 'direct',
      usable: false,
      checks: [
        {
          level: 'fail',
          title: 'binder 없음',
          detail: 'binder_linux 모듈이 없습니다',
        },
      ],
    },
    {
      driver: 'vm',
      usable: true,
      accelerator: 'kvm',
      checks: [
        { level: 'ok', title: '가상화 가속 (KVM)' },
        {
          level: 'warn',
          title: '화면 인코더',
          detail: '/dev/dma_heap/system 없음 — 화면 보기가 안 될 수 있습니다',
        },
      ],
    },
  ],
};

export const ARTIFACTS: MethodOutput<'runtime.artifacts'> = {
  artifacts: [
    {
      id: 'qemu',
      version: '미정',
      bytes: 0,
      license: 'GPL-2.0-only',
      sourceUrl: '미정',
      notice: 'QEMU(GPL-2.0) 고지',
      installed: false,
    },
    {
      id: 'scrcpy',
      version: '5.0.1',
      bytes: 17_883_742,
      license: 'Apache-2.0',
      sourceUrl: 'https://github.com/Genymobile/scrcpy/tree/v5.0.1',
      notice: 'scrcpy(Apache-2.0) 고지',
      installed: false,
    },
    {
      id: 'iris-ex-apk',
      version: '0.1.0',
      bytes: 20_000_000,
      license: 'MIT',
      sourceUrl: 'https://github.com/delivery-junior/Iris-EX',
      notice: 'Iris-EX(MIT) 고지',
      installed: true,
    },
  ],
};

export const CONNECTIONS: MethodOutput<'iris.connections'> = {
  connections: [
    {
      profileId: 'local',
      name: '이 컴퓨터',
      kind: 'local',
      origin: '127.0.0.1:3000',
      state: 'connected',
      botId: '400000001',
    },
    {
      profileId: 'far',
      name: '사무실',
      kind: 'remote',
      origin: 'iris.example.test:3443',
      state: 'tls-mismatch',
    },
  ],
};

/** 모든 것이 되는 백엔드 */
type KakaoPlan = MethodOutput<'runtime.inspectKakaoTalk'>;

/** 고른 카카오톡 설치 파일의 계획 (runtime.inspectKakaoTalk) */
export function kakaoPlan(over: Partial<KakaoPlan> = {}): KakaoPlan {
  return {
    format: 'split',
    file: { versionName: '26.10.0', versionCode: 2610000 },
    installed: null,
    change: 'install',
    parts: ['base.apk', 'split_config.arm64_v8a.apk'],
    skipped: [],
    ...over,
  };
}

/** runtime.installKakaoTalk 의 답 */
export function kakaoInstalled(
  next: Status,
  result: 'installed' | 'reinstalled' | 'needsReinstall' = 'installed',
  over: Partial<MethodOutput<'runtime.installKakaoTalk'>> = {}
): MethodOutput<'runtime.installKakaoTalk'> {
  return { status: next, result, plan: kakaoPlan(), ...over };
}

export function happyHandlers(over: Handlers = {}): Handlers {
  return {
    'runtime.status': () => status(),
    'runtime.probe': () => PROBE,
    'runtime.artifacts': () => ARTIFACTS,
    'iris.connections': () => CONNECTIONS,
    'app.ping': ({ nonce }) => ({
      nonce,
      backendVersion: '0.0.1',
      uptimeMs: 5,
    }),
    'studio.projects': () => ({
      projects: [{ id: 'p1', name: '막내봇', dir: '/home/me/bot' }],
    }),
    'bot.status': () => ({ state: 'running', restartPending: false, pid: 42 }),
    'bot.runner': () => ({
      selected: 'bundled',
      system: { path: '/usr/local/bin/node', version: 'v24.1.0', usable: true },
    }),
    'app.editors': () => ({
      editors: [
        { id: 'vscode', name: 'Visual Studio Code' },
        { id: 'zed', name: 'Zed' },
      ],
    }),
    ...over,
  };
}

/** 끝나지 않는 약속과 그것을 끝내는 함수 */
export function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Project = MethodOutput<'studio.project'>['project'];

/** 프로젝트 v2 (packages/studio-core/test/examples/project-v1.json 을 올린 모양) */
export function project(over: Partial<Project> = {}): Project {
  return {
    schemaVersion: 2,
    id: 'my-bot',
    name: '우리 방 봇',
    bot: {
      name: '막내봇',
      prefix: '/',
      timezone: 'Asia/Seoul',
      admins: ['400000001'],
      testRoomIds: ['18400000000000009'],
    },
    connection: { profile: 'local' },
    secrets: [],
    generator: { version: '1.0.0' },
    ...over,
  };
}
