// 본문의 정규화 해시 (docs/STUDIO.md 4.3 "본문의 정규화 해시 — 정확한 정의").
// 여기서 하는 일은 글자를 덩어리(토큰)로 나누는 것뿐이다. 코드를 해석하지 않는다.
import jsTokens, { type Token } from 'js-tokens';
import { sha256Text } from './sha256.ts';

/** 생성 파일 맨 위 주석 줄은 모두 이 글자로 시작한다 (HEADER 의 네 값의 공통 앞부분) */
export const HEADER_LINE_PREFIX = '// @studio-';

const BOM = '\uFEFF';

/**
 * 바로 **뒤**에서 줄을 바꾸면 뜻이 달라질 수 있는 낱말.
 * JavaScript 의 세미콜론 자동 삽입(return … async)과, 다음 토큰과 같은 줄에 있어야만 꾸밈말로 읽히는 TypeScript 낱말.
 * 넓게 잡을수록 "직접 수정됨" 으로 더 자주 떨어질 뿐(안전한 쪽) 사람의 글을 지우는 일은 없다.
 */
export const BREAK_AFTER: ReadonlySet<string> = new Set([
  'return',
  'throw',
  'break',
  'continue',
  'yield',
  'async',
  'await',
  'let',
  'using',
  'abstract',
  'accessor',
  'declare',
  'override',
  'private',
  'protected',
  'public',
  'readonly',
  'static',
  'type',
  'interface',
  'namespace',
  'module',
  'global',
  'asserts',
]);

/**
 * 바로 **앞**에서 줄을 바꾸면 뜻이 달라질 수 있는 토큰.
 * 뒤에 붙는 ++ · --, 화살표, TypeScript 의 as · satisfies · 뒤에 붙는 ! · 형 인자 < · 조건형의 extends.
 */
export const BREAK_BEFORE: ReadonlySet<string> = new Set([
  '++',
  '--',
  '=>',
  '!',
  '<',
  'as',
  'satisfies',
  'extends',
]);

/** 식이 여기서 끝날 수 있는 구두점. 이 뒤에서만 BREAK_BEFORE 의 줄바꿈이 뜻을 바꾼다 (`a &&\n!b` 는 같다) */
const EXPRESSION_END: ReadonlySet<string> = new Set([')', ']', '}', '>']);

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;
const CLOSERS: ReadonlySet<string> = new Set([')', ']', '}']);
const NOT_AFTER: ReadonlySet<string> = new Set([',', '(', '[', '{']);

/** 정규화한 조각 하나: 토큰 종류 이름과 해시에 들어갈 글자 */
export interface Piece {
  type: Token['type'];
  text: string;
}

/**
 * BOM 과 머리 줄을 뗀다.
 * 머리 줄 = 맨 위에서부터 `// @studio-` 로 시작하는 연속된 줄. 줄 끝은 LF 와 CRLF 를 받는다.
 * 줄 수와 모양이 맞는지는 여기서 보지 않는다 (readHeader 가 본다).
 */
export function splitHeader(text: string): {
  headerLines: string[];
  body: string;
} {
  let rest = text.startsWith(BOM) ? text.slice(1) : text;
  const headerLines: string[] = [];
  while (rest.startsWith(HEADER_LINE_PREFIX)) {
    const end = rest.indexOf('\n');
    const line = end === -1 ? rest : rest.slice(0, end);
    headerLines.push(line.endsWith('\r') ? line.slice(0, -1) : line);
    rest = end === -1 ? '' : rest.slice(end + 1);
  }
  return { headerLines, body: rest };
}

function isComment(token: Token): boolean {
  return (
    token.type === 'SingleLineComment' ||
    token.type === 'MultiLineComment' ||
    token.type === 'HashbangComment'
  );
}

function isPunctuator(token: Token | undefined, values: ReadonlySet<string>) {
  return (
    token !== undefined &&
    token.type === 'Punctuator' &&
    values.has(token.value)
  );
}

/** 주석: 줄마다 앞뒤 공백을 떼어 \n 으로 잇는다 (들여쓰기만 바뀐 것은 같게) */
function commentText(value: string): string {
  return value
    .split(LINE_BREAK)
    .map((line) => line.trim())
    .join('\n');
}

/** 문자열: 안에 따옴표와 역슬래시가 없으면 안의 글자만 (따옴표 종류 무시). 있으면 글자 그대로 */
function stringText(token: { value: string; closed: boolean }): string {
  if (!token.closed) return token.value;
  const inner = token.value.slice(1, -1);
  return /['"\\]/.test(inner) ? token.value : inner;
}

/**
 * 본문(머리 줄을 뗀 글자)을 정규화한 조각으로 나눈다.
 * 버리는 것은 셋뿐이다: 공백·줄바꿈 토큰(뜻이 달라질 수 있는 줄바꿈 제외), 따옴표 한 쌍, 닫는 괄호 앞의 끝 쉼표 하나.
 */
export function normalizedPieces(body: string): Piece[] {
  const tokens = Array.from(jsTokens(body));
  // 의미 있는 토큰(공백·줄바꿈·주석이 아닌 것)만. 끝 쉼표 판단에 앞뒤를 봐야 한다
  const significant = tokens.filter(
    (token) =>
      token.type !== 'WhiteSpace' &&
      token.type !== 'LineTerminatorSequence' &&
      !isComment(token)
  );

  const pieces: Piece[] = [];
  /** 앞의 의미 있는 토큰 뒤로 줄바꿈(주석 안의 줄바꿈 포함)이 있었다 */
  let lineBreak = false;
  let order = 0;
  for (const token of tokens) {
    if (token.type === 'WhiteSpace') continue;
    if (token.type === 'LineTerminatorSequence') {
      lineBreak = true;
      continue;
    }
    if (isComment(token)) {
      pieces.push({ type: token.type, text: commentText(token.value) });
      if (LINE_BREAK.test(token.value)) lineBreak = true;
      continue;
    }

    const previous = significant[order - 1];
    const next = significant[order + 1];
    order++;
    if (
      lineBreak &&
      previous !== undefined &&
      (BREAK_AFTER.has(previous.value) ||
        (BREAK_BEFORE.has(token.value) &&
          (previous.type !== 'Punctuator' ||
            EXPRESSION_END.has(previous.value))))
    ) {
      pieces.push({ type: 'LineTerminatorSequence', text: '\n' });
    }
    lineBreak = false;

    if (token.type === 'StringLiteral') {
      pieces.push({ type: token.type, text: stringText(token) });
    } else if (
      token.type === 'Punctuator' &&
      token.value === ',' &&
      isPunctuator(next, CLOSERS) &&
      !isPunctuator(previous, NOT_AFTER)
    ) {
      // 끝 쉼표: 버린다
    } else {
      pieces.push({ type: token.type, text: token.value });
    }
  }
  return pieces;
}

/** 조각마다 `종류 이름 + U+0000 + 조각 + U+0001` 을 이어 붙여 SHA-256 */
export function hashPieces(pieces: readonly Piece[]): string {
  let joined = '';
  for (const piece of pieces) joined += `${piece.type}\0${piece.text}\x01`;
  return sha256Text(joined);
}

/** 파일 글자(머리 포함)의 본문 정규화 해시. 소문자 16진수 64자 */
export function bodyHash(text: string): string {
  return hashPieces(normalizedPieces(splitHeader(text).body));
}
