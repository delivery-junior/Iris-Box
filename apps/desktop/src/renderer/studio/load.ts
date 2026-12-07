// 불러오기 상태 하나 (불러오는 중 / 됨 / 오류) 와 다시 불러오기. 화면마다 같은 모양으로 쓴다.
import { useCallback, useEffect, useRef, useState } from 'react';

export type Loaded<T> =
  | { state: 'loading' }
  | { state: 'ok'; data: T }
  | { state: 'error'; message: string };

/** 오류를 한 문장으로. 백엔드가 준 글을 그대로 쓰되(이미 한국어), 없으면 기본 문장 */
export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * load 를 부르고 결과를 상태로 둔다. key 가 바뀌거나 reload 를 부르면 다시 부른다.
 * 늦게 온 옛 응답은 버리고, key 가 바뀐 직후에는 옛 결과 대신 "불러오는 중"을 돌려준다.
 */
export function useLoad<T>(
  load: (() => Promise<T>) | null,
  key: string,
  fallback: string
): { loaded: Loaded<T>; reload: () => void } {
  const [result, setResult] = useState<{ key: string; loaded: Loaded<T> }>({
    key,
    loaded: { state: 'loading' },
  });
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const ready = load !== null;

  useEffect(() => {
    const run = loadRef.current;
    if (run === null) return;
    let current = true;
    setResult({ key, loaded: { state: 'loading' } });
    run().then(
      (data) => {
        if (current) setResult({ key, loaded: { state: 'ok', data } });
      },
      (error: unknown) => {
        if (current)
          setResult({
            key,
            loaded: { state: 'error', message: errorText(error, fallback) },
          });
      }
    );
    return () => {
      current = false;
    };
  }, [key, tick, ready, fallback]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return {
    loaded: result.key === key ? result.loaded : { state: 'loading' },
    reload,
  };
}
