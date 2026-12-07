// 기다리기에 시간 제한을 둔다. 끝나면 타이머를 지워 프로세스를 붙잡지 않는다.

export const TIMED_OUT: unique symbol = Symbol('timed-out');

export async function withTimeout<T>(
  work: Promise<T>,
  ms: number
): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      resolve(TIMED_OUT);
    }, ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}
