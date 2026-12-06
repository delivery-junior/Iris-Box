// F008: 키워드 정규식의 모양만 본다. 정규식을 실행하지 않는다(어떤 글에도 대어 보지 않는다).
// - 문법: RegExp 를 만들어 보기만 한다(u 플래그 — 런타임도 u 로 만든다, ignoreCase 이면 i 를 더한다).
// - 길이: 200자를 넘으면 안 된다.
// - 겹친 반복: 횟수가 정해지지 않은 반복(*, +, ?, {n,}, {n,m})을 품은 묶음이 다시 반복되는 모양 —
//   (a+)+, (\w*)*, (a|b+){2,}, ((a)+)* … (\d{3})+ 처럼 안쪽 횟수가 정해진 것은 괜찮다.
//   이런 모양은 맞지 않는 글에서 시간이 거듭제곱으로 늘 수 있다(ReDoS).
import { REASONS } from './messages.ts';

export const MAX_REGEX_LENGTH = 200;

interface Quantifier {
  length: number;
  /** 횟수가 정해져 있지 않다: *, +, {n,}, {n,m}(m>n) */
  variable: boolean;
  /** 두 번 이상 반복할 수 있다: *, +, {n,}, {n,m}(m>1), {n}(n>1) */
  repeats: boolean;
}

/** pattern[at] 에서 시작하는 수량자. 수량자가 아니면 null */
function readQuantifier(pattern: string, at: number): Quantifier | null {
  const ch = pattern[at];
  if (ch === '*' || ch === '+')
    return { length: 1, variable: true, repeats: true };
  if (ch === '?') return { length: 1, variable: true, repeats: false };
  const match = /^\{([0-9]+)(,([0-9]*))?\}/.exec(pattern.slice(at));
  if (match === null) return null;
  const low = Number(match[1]);
  const high =
    match[2] === undefined
      ? low
      : match[3] === ''
        ? Infinity
        : Number(match[3]);
  return {
    length: (match[0] as string).length,
    variable: high > low,
    repeats: high > 1,
  };
}

/** 겹친 반복이 있는지 (문법이 맞는 패턴에만 부른다) */
export function hasNestedRepetition(pattern: string): boolean {
  // 열린 묶음마다 "안에 횟수가 정해지지 않은 반복이 있는지"
  const stack: boolean[] = [];
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') {
      inClass = true;
    } else if (ch === '(') {
      stack.push(false);
      // (?: (?= (?! (?<= (?<! (?<이름> 의 머리는 수량자가 아니다
      if (pattern[i + 1] === '?')
        i =
          pattern[i + 2] === '<' && !'=!'.includes(pattern[i + 3] as string)
            ? pattern.indexOf('>', i)
            : i + (pattern[i + 2] === '<' ? 3 : 2);
    } else if (ch === ')') {
      const inner = stack.pop() as boolean;
      const quantifier = readQuantifier(pattern, i + 1);
      if (inner && quantifier?.repeats) return true;
      // 바깥 묶음에게: 안에 정해지지 않은 반복이 있거나 이 묶음 자체가 그렇게 반복되면 바깥도 그렇다
      if (stack.length > 0 && (inner || quantifier?.variable))
        stack[stack.length - 1] = true;
      if (quantifier !== null) i += quantifier.length;
    } else {
      const quantifier = readQuantifier(pattern, i);
      if (quantifier?.variable && stack.length > 0)
        stack[stack.length - 1] = true;
    }
  }
  return false;
}

/** 쓸 수 없는 이유. 문제가 없으면 null */
export function regexProblem(pattern: string): string | null {
  if (Array.from(pattern).length > MAX_REGEX_LENGTH)
    return REASONS.regexLength(MAX_REGEX_LENGTH);
  try {
    new RegExp(pattern, 'u');
  } catch {
    return REASONS.regexSyntax;
  }
  return hasNestedRepetition(pattern) ? REASONS.regexNested : null;
}
