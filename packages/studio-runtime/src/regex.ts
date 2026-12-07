// 키워드 정규식을 시간 제한 안에서 돌린다.
// 검증기(F008)와 compileKeyword 의 겹친 반복 거르기는 모양만 보는 어림 검사라 느린 식을 모두 잡지 못한다
// (예: (a|a)*b). 그래서 실행할 때 시간을 따로 제한한다. 정규식 실행은 같은 스레드에서 끊을 수 없으므로
// node:vm 의 timeout(지켜보는 스레드가 실행을 끊는다)을 쓴다. vm 은 보안 경계로 쓰는 것이 아니다 —
// 안에서 도는 것은 우리가 만든 RegExp 와 글뿐이다.
import { Script, createContext } from 'node:vm';

/** 받은 메시지 하나에 정규식(모든 기능·모든 식을 합쳐)으로 쓰는 최대 시간 */
export const REGEX_TIME_LIMIT_MS = 50;

const EMPTY = /(?:)/u;
const script = new Script('pattern.test(input)');
const slot: { pattern: RegExp; input: string } = { pattern: EMPTY, input: '' };
const context = createContext(slot);

/** 맞으면 true, 아니면 false, 시간 안에 끝나지 않으면 null */
export function testWithin(
  pattern: RegExp,
  input: string,
  timeoutMs: number = REGEX_TIME_LIMIT_MS
): boolean | null {
  slot.pattern = pattern;
  slot.input = input;
  try {
    return script.runInContext(context, { timeout: timeoutMs }) === true;
  } catch {
    return null;
  } finally {
    slot.pattern = EMPTY;
    slot.input = '';
  }
}

/** 메시지(컨텍스트 객체)마다 남은 시간. 메시지가 사라지면 함께 사라진다 */
const budgets = new WeakMap<object, number>();

/**
 * 메시지 하나의 시간 예산 안에서 식 하나를 돌린다. 같은 메시지로 부른 모든 식이 REGEX_TIME_LIMIT_MS 를 나눠 쓴다
 * (느린 식이 여럿이어도 메시지 하나가 이벤트 루프를 막는 시간은 그만큼까지). 예산을 다 썼거나 시간 안에 끝나지 않으면 null.
 */
export function testInBudget(
  message: object,
  pattern: RegExp,
  input: string
): boolean | null {
  const left = budgets.get(message) ?? REGEX_TIME_LIMIT_MS;
  if (left <= 0) return null;
  const started = performance.now();
  const matched = testWithin(pattern, input, Math.ceil(left));
  // 끊겼으면 예산을 다 쓴 것이다 (재는 시계와 vm 의 시계가 조금 달라도 남은 것으로 보지 않는다)
  budgets.set(
    message,
    matched === null ? 0 : left - (performance.now() - started)
  );
  return matched;
}
