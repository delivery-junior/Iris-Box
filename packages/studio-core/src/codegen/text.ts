// 생성 코드에 사람이 쓴 글(이름·설명·명령 이름·접두사)을 넣는 방법.
// 두 가지를 지킨다:
// 1. 무엇을 넣어도 코드의 모양이 바뀌지 않는다 — 줄바꿈·따옴표·역슬래시·보이지 않는 글자를 모두 이스케이프한다.
// 2. Prettier 3 기본값이 줄을 나누는 자리를 정확히 계산할 수 있다 — Prettier 는 한글을 2칸으로 센다. 폭을 확실히
//    아는 글자(ASCII, 한글, 자주 쓰는 문장 부호 몇 가지)만 그대로 두고 나머지는 \uXXXX 로 적는다. 뜻은 같다.

/** Prettier 의 printWidth 기본값 */
export const PRINT_WIDTH = 80;

/**
 * 그대로 적어도 되는 글자와 Prettier 가 세는 폭: [처음, 끝, 폭]. 테스트가 모든 글자를 prettier.util.getStringWidth 와
 * 비교한다. 이모지로 읽힐 수 있는 글자(©, ↔ 등)와 보이지 않는 글자(U+3164 한글 채움 등)는 넣지 않는다.
 */
export const PLAIN_RANGES: ReadonlyArray<readonly [number, number, number]> = [
  [0x20, 0x7e, 1], // ASCII
  [0xb7, 0xb7, 1], // · 가운뎃점
  [0x2013, 0x2014, 1], // – —
  [0x2018, 0x2019, 1], // ‘ ’
  [0x201c, 0x201d, 1], // “ ”
  [0x2022, 0x2022, 1], // •
  [0x2026, 0x2026, 1], // …
  [0x203b, 0x203b, 1], // ※
  [0x3001, 0x3003, 2], // 、。〃
  [0x3008, 0x3011, 2], // 〈〉《》「」『』【】
  [0x3041, 0x3096, 2], // 히라가나
  [0x30a1, 0x30fa, 2], // 가타카나
  [0x3131, 0x3163, 2], // 한글 호환 자모 (U+3164 채움 글자 앞까지)
  [0x3165, 0x318e, 2],
  [0x4e00, 0x9fff, 2], // 한자
  [0xac00, 0xd7a3, 2], // 한글 음절
  [0xff01, 0xff60, 2], // 전각 글자
];

/** 그대로 적어도 되는 글자 하나(UTF-16 단위)의 폭. 이스케이프해야 하면 0 */
function plainWidth(code: number): number {
  for (const [from, to, size] of PLAIN_RANGES) {
    if (code >= from && code <= to) return size;
  }
  return 0;
}

/** Prettier 가 세는 폭. 생성 코드의 한 줄(PLAIN_RANGES 의 글자만 든)에 쓴다 */
export function width(line: string): number {
  let total = 0;
  for (let i = 0; i < line.length; i++) {
    total += plainWidth(line.charCodeAt(i)) || 1;
  }
  return total;
}

function count(value: string, quote: string): number {
  return value.split(quote).length - 1;
}

/**
 * TypeScript 문자열 리터럴. Prettier 와 같은 따옴표를 고른다(큰따옴표, 단 안에 큰따옴표가 더 많으면 작은따옴표).
 * 폭을 모르는 글자와 제어 글자는 \uXXXX(UTF-16 단위, 소문자)로 적으므로 짝 없는 서러게이트도 그대로 보존된다.
 */
export function stringLiteral(value: string): string {
  const quote = count(value, '"') > count(value, "'") ? "'" : '"';
  let out = quote;
  for (let i = 0; i < value.length; i++) {
    const char = value.charAt(i);
    const code = value.charCodeAt(i);
    if (char === '\\' || char === quote) {
      out += `\\${char}`;
    } else if (plainWidth(code) > 0) {
      out += char;
    } else {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    }
  }
  return out + quote;
}

/**
 * 한 줄 주석에 넣을 글. 주석은 이스케이프할 수 없으므로 줄바꿈·제어·서식(양방향 글자 등)·보이지 않는 채움 글자를
 * 공백으로 바꾸고, 공백을 하나로 줄이고 앞뒤를 뗀다. 주석은 줄을 나누지 않으므로 폭은 상관없다.
 */
export function commentText(value: string): string {
  return value
    .replace(/[\p{C}\p{Z}ᅟᅠㅤﾠ]/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}
