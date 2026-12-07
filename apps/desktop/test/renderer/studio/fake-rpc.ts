// 가짜 RpcClient — 계약(packages/contract)의 스키마로 입력과 출력을 검사한다.
// 화면이 계약에 없는 모양을 보내거나, 테스트의 가짜 응답이 계약과 어긋나면 그 호출이 실패한다 (WP-12 의 위험 메모).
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
import { Value } from 'typebox/value';

export type Handlers = {
  [M in MethodName]?: (
    params: MethodInput<M>
  ) => MethodOutput<M> | Promise<MethodOutput<M>>;
};

export interface FakeRpc extends RpcClient {
  /** 받은 호출 (순서대로) */
  calls: { method: MethodName; params: unknown }[];
  /** 그 메서드로 받은 입력들 */
  paramsOf<M extends MethodName>(method: M): MethodInput<M>[];
  /** 구독한 사람에게 이벤트를 보낸다 (계약으로 검사) */
  emit<E extends EventName>(event: E, payload: EventPayload<E>): void;
  /** 지금 구독 중인 수 */
  listeners(event: EventName): number;
  handlers: Handlers;
}

export function createFakeRpc(handlers: Handlers = {}): FakeRpc {
  const calls: FakeRpc['calls'] = [];
  const subs = new Map<EventName, Set<(payload: unknown) => void>>();
  const fake: FakeRpc = {
    calls,
    handlers,
    paramsOf: (method) =>
      calls.filter((c) => c.method === method).map((c) => c.params) as never,
    async call(method, params) {
      calls.push({ method, params });
      const def = METHODS[method];
      if (!Value.Check(def.input, params))
        throw new Error(
          `계약에 맞지 않는 입력: ${method} ${JSON.stringify(params)}`
        );
      const handler = fake.handlers[method] as
        ((p: unknown) => unknown) | undefined;
      if (handler === undefined) throw new Error(`가짜에 없는 호출: ${method}`);
      const result = await handler(params);
      if (!Value.Check(def.output, result))
        throw new Error(
          `계약에 맞지 않는 가짜 응답: ${method} ${JSON.stringify(result)}`
        );
      return result as never;
    },
    subscribe<E extends EventName>(
      event: E,
      params: EventParams<E>,
      onPayload: (payload: EventPayload<E>) => void
    ) {
      if (!Value.Check(EVENTS[event].params, params))
        throw new Error(`계약에 맞지 않는 구독: ${event}`);
      const set = subs.get(event) ?? new Set();
      subs.set(event, set);
      const listener = onPayload as (payload: unknown) => void;
      set.add(listener);
      return () => set.delete(listener);
    },
    emit(event, payload) {
      if (!Value.Check(EVENTS[event].payload, payload))
        throw new Error(`계약에 맞지 않는 이벤트: ${event}`);
      for (const listener of subs.get(event) ?? []) listener(payload);
    },
    listeners: (event) => subs.get(event)?.size ?? 0,
  };
  return fake;
}
