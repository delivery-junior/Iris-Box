// 화면이 백엔드를 부르는 작은 도우미. 상태는 불러오는 중 · 정상 · 오류 셋뿐이다 (docs/STUDIO.md 7장 "상태").
import type {
  EventName,
  EventParams,
  EventPayload,
  MethodInput,
  MethodName,
  MethodOutput,
  RpcClient,
} from '@iris-box/contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { COMMON } from './copy.ts';

export type Load<T> =
  | { state: 'loading' }
  | { state: 'ok'; data: T }
  | { state: 'error'; message: string; notImplemented: boolean };

/** 오류를 화면에 보일 한 줄로. 백엔드의 문구는 이미 한국어 한 줄이다 (계약의 RpcError.message) */
export function errorText(error: unknown): string {
  if (isNotImplemented(error)) return COMMON.notImplemented;
  return error instanceof Error && error.message
    ? error.message
    : COMMON.unknownError;
}

/** 오류 객체가 "이 판의 백엔드에 아직 없는 기능"인지 */
export function isNotImplemented(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'not-implemented'
  );
}

export interface CallState<T> {
  load: Load<T>;
  /** 다시 부른다 */
  reload: () => void;
  /** 이벤트로 받은 새 값을 넣는다 */
  set: (data: T) => void;
}

/**
 * 메서드 하나를 부르고 결과를 쥔다. client 가 없거나(백엔드와 연결 전) params 가 null 이면 부르지 않고 불러오는 중으로 둔다.
 * params 는 값으로 비교한다 (매번 새 객체를 넘겨도 다시 부르지 않는다).
 */
export function useCall<M extends MethodName>(
  client: RpcClient | undefined,
  method: M,
  params: MethodInput<M> | null
): CallState<MethodOutput<M>> {
  const [load, setLoad] = useState<Load<MethodOutput<M>>>({
    state: 'loading',
  });
  const [round, setRound] = useState(0);
  // set() 으로 더 새 값(이벤트)이 들어오면 그 전에 나간 호출의 답은 버린다
  const generation = useRef(0);
  const key = params === null ? null : JSON.stringify(params);

  useEffect(() => {
    setLoad({ state: 'loading' });
    if (!client || key === null) return;
    let current = true;
    generation.current += 1;
    const ticket = generation.current;
    const fresh = () => current && generation.current === ticket;
    client.call(method, JSON.parse(key) as MethodInput<M>).then(
      (data) => {
        if (fresh()) setLoad({ state: 'ok', data });
      },
      (error: unknown) => {
        if (fresh()) {
          setLoad({
            state: 'error',
            message: errorText(error),
            notImplemented: isNotImplemented(error),
          });
        }
      }
    );
    return () => {
      current = false;
    };
  }, [client, method, key, round]);

  const reload = useCallback(() => setRound((n) => n + 1), []);
  const set = useCallback((data: MethodOutput<M>) => {
    generation.current += 1;
    setLoad({ state: 'ok', data });
  }, []);
  return { load, reload, set };
}

/** 이벤트를 듣는다. params 가 null 이면 듣지 않는다. 받을 때 부를 함수는 매번 새로 넘겨도 다시 구독하지 않는다 */
export function useEvent<E extends EventName>(
  client: RpcClient | undefined,
  event: E,
  params: EventParams<E> | null,
  onPayload: (payload: EventPayload<E>) => void
): void {
  const handler = useRef(onPayload);
  useEffect(() => {
    handler.current = onPayload;
  });
  const key = params === null ? null : JSON.stringify(params);
  useEffect(() => {
    if (!client || key === null) return;
    return client.subscribe(event, JSON.parse(key) as EventParams<E>, (p) =>
      handler.current(p)
    );
  }, [client, event, key]);
}

export interface Action {
  busy: boolean;
  error: string | null;
  /** fn 을 부른다. 실패하면 error 에 한 줄을 넣고 undefined 를 돌려준다 */
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  setError: (message: string | null) => void;
}

/** 단추 하나의 호출 — 누르는 동안 busy, 실패하면 그 자리에 한 줄 */
export function useAction(): Action {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T>(fn: () => Promise<T>) => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (caught) {
      setError(errorText(caught));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}
