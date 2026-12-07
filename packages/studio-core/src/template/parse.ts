// 문구 문법 읽기 (docs/STUDIO.md 2.2). 식 언어가 아니다 — 변수 꺼내기와 정해진 서식만.
//
//   글자 그대로 … {이름} … {이름.안.0|서식} … {이름|서식:"인자"|서식:1} … {{ 와 }} 는 중괄호 자체
//
// 잘못된 곳은 오류로 모으고, 그 부분은 글자 그대로 둔다(render 가 던지지 않도록).
import {
  FILTERS,
  type FilterName,
  type TemplateError,
  type TemplatePart,
} from '../api/template.ts';

/** 오류 문구 (화면에 "문구 `키` 의 N번째 글자: …" 의 뒷부분으로 나온다). 테스트가 글자를 확인한다 */
export const TEMPLATE_MESSAGES = {
  unclosed: '닫는 중괄호가 없습니다.',
  unopened: '여는 중괄호가 없습니다.',
  emptyName: '변수 이름이 없습니다.',
  badName: (name: string) => `변수 \`${name}\`의 이름이 올바르지 않습니다.`,
  emptyFilter: '서식 이름이 없습니다.',
  unknownFilter: (name: string) => `알 수 없는 서식 \`${name}\`입니다.`,
  noArgAllowed: (name: string) =>
    `서식 \`${name}\`에는 인자를 사용하지 않습니다.`,
  argRequired: (name: string) => `서식 \`${name}\`에는 인자가 있어야 합니다.`,
  badArg: (name: string) => `서식 \`${name}\`의 인자가 올바르지 않습니다.`,
} as const;

/** percent 의 소수 자릿수 상한 */
export const MAX_PERCENT_DIGITS = 20;

const NO_ARG: readonly FilterName[] = ['number', 'mask', 'ago', 'length'];
/** 변수 이름의 한 마디에 쓸 수 없는 글자 */
const BAD_SEGMENT = /[\s"':|{}]/u;

type VarPart = Extract<TemplatePart, { kind: 'var' }>;
type Filter = VarPart['filters'][number];

/** 따옴표 밖의 구분자로 나눈다. 따옴표 안의 `\"` 는 글자다 */
function splitOutsideQuotes(text: string, separator: string): string[] {
  const pieces: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted && ch === '\\') {
      current += text.slice(i, i + 2);
      i++;
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === separator) {
      pieces.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  pieces.push(current);
  return pieces;
}

const QUOTED_ARG = /^"((?:[^"\\]|\\["\\])*)"$/;

/** `"…"` 를 풀거나(`\"` `\\`), 따옴표 없는 글자를 그대로. 모양이 틀리면 null */
function readArg(raw: string): string | null {
  if (!raw.startsWith('"')) return raw === '' || raw.includes('"') ? null : raw;
  const match = QUOTED_ARG.exec(raw);
  return match === null
    ? null
    : (match[1] as string).replace(/\\(["\\])/g, '$1');
}

function checkFilter(name: FilterName, arg: string | undefined): string | null {
  if (NO_ARG.includes(name))
    return arg === undefined ? null : TEMPLATE_MESSAGES.noArgAllowed(name);
  if (name === 'default')
    return arg === undefined ? TEMPLATE_MESSAGES.argRequired(name) : null;
  if (name === 'percent' && arg !== undefined) {
    const ok = /^[0-9]{1,2}$/.test(arg) && Number(arg) <= MAX_PERCENT_DIGITS;
    return ok ? null : TEMPLATE_MESSAGES.badArg(name);
  }
  return null;
}

/** 중괄호 안쪽 글자 → 경로와 서식. 틀리면 오류 문구 */
function parseInner(
  inner: string
): { path: string[]; filters: Filter[] } | string {
  const [head, ...rest] = splitOutsideQuotes(inner, '|') as [
    string,
    ...string[],
  ];
  const name = head.trim();
  if (name === '') return TEMPLATE_MESSAGES.emptyName;
  const path = name.split('.');
  if (path.some((segment) => segment === '' || BAD_SEGMENT.test(segment)))
    return TEMPLATE_MESSAGES.badName(name);

  const filters: Filter[] = [];
  for (const piece of rest) {
    const [rawName, ...argPieces] = splitOutsideQuotes(piece, ':') as [
      string,
      ...string[],
    ];
    const filterName = rawName.trim();
    if (filterName === '') return TEMPLATE_MESSAGES.emptyFilter;
    if (!(FILTERS as readonly string[]).includes(filterName))
      return TEMPLATE_MESSAGES.unknownFilter(filterName);
    const known = filterName as FilterName;
    let arg: string | undefined;
    if (argPieces.length > 0) {
      const read = readArg(argPieces.join(':').trim());
      if (read === null) return TEMPLATE_MESSAGES.badArg(known);
      arg = read;
    }
    const problem = checkFilter(known, arg);
    if (problem !== null) return problem;
    filters.push(arg === undefined ? { name: known } : { name: known, arg });
  }
  return { path, filters };
}

/** 여는 중괄호(start)에서 짝이 되는 닫는 중괄호의 위치. 없으면 -1 (따옴표 안의 중괄호는 글자다) */
function findClose(text: string, start: number): number {
  let quoted = false;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '\\') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === '}') {
      return i;
    } else if (ch === '{') {
      return -1;
    }
  }
  return -1;
}

export function parseTemplate(text: string): {
  parts: TemplatePart[];
  errors: TemplateError[];
} {
  const parts: TemplatePart[] = [];
  const errors: TemplateError[] = [];
  let buffer = '';
  const flush = () => {
    if (buffer !== '') parts.push({ kind: 'text', text: buffer });
    buffer = '';
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    const next = text[i + 1];
    if ((ch === '{' || ch === '}') && next === ch) {
      buffer += ch;
      i += 2;
    } else if (ch === '}') {
      errors.push({
        start: i,
        end: i + 1,
        message: TEMPLATE_MESSAGES.unopened,
      });
      buffer += ch;
      i++;
    } else if (ch === '{') {
      const close = findClose(text, i);
      if (close < 0) {
        // 다음 여는 중괄호(또는 끝)까지를 글자로 두고 거기서 다시 읽는다
        const resume = text.indexOf('{', i + 1);
        const end = resume < 0 ? text.length : resume;
        errors.push({ start: i, end, message: TEMPLATE_MESSAGES.unclosed });
        buffer += text.slice(i, end);
        i = end;
        continue;
      }
      const parsed = parseInner(text.slice(i + 1, close));
      if (typeof parsed === 'string') {
        errors.push({ start: i, end: close + 1, message: parsed });
        buffer += text.slice(i, close + 1);
      } else {
        flush();
        parts.push({ kind: 'var', ...parsed, start: i, end: close + 1 });
      }
      i = close + 1;
    } else {
      buffer += ch;
      i++;
    }
  }
  flush();
  return { parts, errors };
}

/** 오류 위치(UTF-16)를 사람이 세는 글자 번호(1부터, 코드 포인트)로 */
export function characterNumber(text: string, offset: number): number {
  return Array.from(text.slice(0, offset)).length + 1;
}
