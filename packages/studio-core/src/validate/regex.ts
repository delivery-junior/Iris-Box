// F008: 키워드 정규식의 모양만 본다. 정규식을 실행하지 않는다(어떤 글에도 대어 보지 않는다).
// - 문법: RegExp 를 만들어 보기만 한다(u 플래그 — 런타임도 u 로 만든다, ignoreCase 이면 i 를 더한다).
// - 길이: 200자를 넘으면 안 된다.
// - 겹친 반복: 횟수가 정해지지 않은 반복(*, +, ?, {n,}, {n,m})을 품은 묶음이 다시 반복되는 모양 —
//   (a+)+, (\w*)*, (a|b+){2,}, ((a)+)* … (\d{3})+ 처럼 안쪽 횟수가 정해진 것은 괜찮다.
//   갈래가 같은 글자로 시작할 수 있는 묶음이 횟수 없이 반복되는 모양도 — (a|aa)+, (a|a)*.
//   이런 모양은 맞지 않는 글에서 시간이 거듭제곱으로 늘 수 있다(ReDoS). 어림 검사이므로 런타임의 시간 제한이 따로 있어야 한다.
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

/** 열린 묶음 하나의 상태 */
interface Group {
  /** 안에 횟수가 정해지지 않은 반복이 있다 */
  inner: boolean;
  /** 갈래(|)마다 첫 조각. 대소문자는 가리지 않는다. 아무 글자나 될 수 있으면 ANY */
  firsts: string[];
  /** 지금 갈래의 첫 조각을 아직 못 봤다 */
  expectFirst: boolean;
}

const ANY = '\u0000any';

/** 두 갈래 이상이 같은 글자로 시작할 수 있다 */
function overlaps(firsts: readonly string[]): boolean {
  if (firsts.length < 2) return false;
  return firsts.includes(ANY) || new Set(firsts).size < firsts.length;
}

/**
 * 겹친 반복이 있는지 (문법이 맞는 패턴에만 부른다). 다시 반복되는 묶음이
 * - 안에 횟수가 정해지지 않은 반복을 품었거나: (a+)+
 * - 횟수 없이 반복되는데 갈래들이 같은 글자로 시작할 수 있으면: (a|aa)+, (a|a)*, (.|x)+
 * 걸린다. 모양만 보는 어림 검사라 모든 느린 정규식을 잡지는 못한다 — 런타임이 따로 시간을 제한해야 한다.
 */
export function hasNestedRepetition(pattern: string): boolean {
  const stack: Group[] = [];
  let classStart = -1;
  const record = (atom: string) => {
    const group = stack[stack.length - 1];
    if (group?.expectFirst) {
      group.firsts.push(atom);
      group.expectFirst = false;
    }
  };
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] as string;
    if (classStart >= 0) {
      if (ch === '\\') i++;
      else if (ch === ']') {
        record(pattern.slice(classStart, i + 1).toLowerCase());
        classStart = -1;
      }
      continue;
    }
    if (ch === '\\') {
      record(pattern.slice(i, i + 2).toLowerCase());
      i++;
    } else if (ch === '[') {
      classStart = i;
    } else if (ch === '(') {
      record(ANY);
      stack.push({ inner: false, firsts: [], expectFirst: true });
      // (?: (?= (?! (?<= (?<! (?<이름> 의 머리는 수량자가 아니다
      if (pattern[i + 1] === '?')
        i =
          pattern[i + 2] === '<' && !'=!'.includes(pattern[i + 3] as string)
            ? pattern.indexOf('>', i)
            : i + (pattern[i + 2] === '<' ? 3 : 2);
    } else if (ch === '|') {
      const group = stack[stack.length - 1];
      if (group !== undefined) group.expectFirst = true;
    } else if (ch === ')') {
      const group = stack.pop() as Group;
      const quantifier = readQuantifier(pattern, i + 1);
      if (quantifier?.repeats && group.inner) return true;
      if (quantifier?.repeats && quantifier.variable && overlaps(group.firsts))
        return true;
      // 바깥 묶음에게: 안에 정해지지 않은 반복이 있거나 이 묶음 자체가 그렇게 반복되면 바깥도 그렇다
      if (stack.length > 0 && (group.inner || quantifier?.variable))
        (stack[stack.length - 1] as Group).inner = true;
      if (quantifier !== null) i += quantifier.length;
    } else if (ch === '.') {
      record(ANY);
    } else if (ch !== '^' && ch !== '$') {
      const quantifier = readQuantifier(pattern, i);
      if (quantifier === null) record(ch.toLowerCase());
      else if (quantifier.variable && stack.length > 0)
        (stack[stack.length - 1] as Group).inner = true;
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
