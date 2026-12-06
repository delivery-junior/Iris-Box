// Iris-EX 의 JSON 을 읽는 방법. 64비트 ID 를 잃지 않는다.

/** JSON.parse 의 reviver 셋째 인자 (Node 22 의 V8 이 주는 원문). lib 형에는 아직 없다 */
interface ReviverContext {
  source?: string;
}
type LosslessReviver = (
  key: string,
  value: unknown,
  ctx: ReviverContext
) => unknown;

const reviver: LosslessReviver = (_key, value, ctx) =>
  typeof value === 'number' &&
  !Number.isSafeInteger(value) &&
  /^-?\d+$/.test(ctx.source as string)
    ? ctx.source
    : value;

/**
 * JSON 을 읽되, Number 로 정확히 담을 수 없는 정수(64비트 ID)는 원문 문자열로 바꾼다.
 * Iris-EX 는 /search 의 id, 멤버의 user_id 같은 64비트 값을 JSON 숫자로 보낸다.
 */
export function parseJsonLossless(text: string): unknown {
  return JSON.parse(
    text,
    reviver as unknown as (key: string, value: unknown) => unknown
  );
}
