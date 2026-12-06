// 한국어 서식 (docs/STUDIO.md 2.2 의 서식 표). 화면과 런타임이 같은 함수를 쓴다.
// 값이 "없다"는 것은 undefined · null · 빈 글자다 — 그때는 서식을 건너뛰고 default 만 값을 채운다.

/** 인자 없는 date 의 모양 (연도 포함) */
export const DEFAULT_DATE_FORMAT = 'YYYY년 M월 D일 H시';

/** `{전체보기}`: 카카오톡이 긴 글을 "전체보기"로 접게 만드는 보이지 않는 글자(U+200B) 500개 */
export const FOLD_TEXT = '​'.repeat(500);

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function isMissing(value: unknown): value is undefined | null | '' {
  return value === undefined || value === null || value === '';
}

const graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' });
function splitGraphemes(text: string): string[] {
  return Array.from(graphemes.segment(text), (s) => s.segment);
}

/** 숫자나 숫자 모양 글자 → number (긴 정수 글자는 bigint). 아니면 null */
function toNumber(value: unknown): number | bigint | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const text = value.trim().replaceAll(',', '');
    // 2^53 을 넘는 정수 글자(64비트 ID, 큰 합계)는 Number 로 바꾸면 끝자리가 틀어진다
    if (/^-?[0-9]{16,}$/.test(text)) return BigInt(text);
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 });

/** 천 단위 구분: 12345 → "12,345". 숫자가 아니면 그대로 */
export function formatNumber(value: unknown): unknown {
  const n = toNumber(value);
  return n === null ? value : grouped.format(n);
}

/** 백분율: (0.153, 1) → "15.3%". 숫자가 아니면 그대로 */
export function formatPercent(value: unknown, digits = 0): unknown {
  const n = toNumber(value);
  if (n === null) return value;
  return new Intl.NumberFormat('en-US', {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);
}

const OPEN_BRACKETS = '([{（［｛〔【〈《<';

function maskWord(word: string): string {
  const chars = splitGraphemes(word);
  if (chars.length <= 2) return `${chars[0]}*`;
  return `${chars[0]}*${chars[chars.length - 1]}`;
}

/**
 * 이름 가리기: 홍길동 → 홍*동, 홍길 → 홍*, 남궁민수 → 남*수, Martin Kim → M*n K*m.
 * 띄어 쓴 마디마다 첫 글자와 끝 글자만 남긴다(가운데는 별 하나). 이름 뒤의 숫자·괄호 표기는 그대로 둔다:
 * 홍길동(25) → 홍*동(25), 홍길동92 → 홍*동92.
 */
export function maskName(value: unknown): unknown {
  if (typeof value !== 'string' || value.trim() === '') return value;
  const chars = splitGraphemes(value);
  // 이름 뒤의 꼬리: 첫 글자 뒤의 첫 여는 괄호부터. 그 앞에 붙은 숫자·공백도 꼬리다
  let cut = chars.findIndex((ch, i) => i > 0 && OPEN_BRACKETS.includes(ch));
  if (cut < 0) cut = chars.length;
  while (cut > 1 && /^[0-9\s]$/u.test(chars[cut - 1] as string)) cut--;
  const name = chars.slice(0, cut).join('');
  const tail = chars.slice(cut).join('');
  return name.replace(/\S+/gu, maskWord) + tail;
}

/** Date · 밀리초 숫자 · 날짜 글자 → Date. 읽을 수 없으면 null */
export function toDate(value: unknown): Date | null {
  let date: Date;
  if (value instanceof Date) date = value;
  else if (typeof value === 'number' || typeof value === 'string')
    date = new Date(value);
  else return null;
  return Number.isNaN(date.getTime()) ? null : date;
}

interface DateFields {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

/** 한 시간대의 날짜 칸 계산기 */
export function dateFieldsIn(timeZone: string): (date: Date) => DateFields {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    weekday: 'short',
  });
  return (date) => {
    const parts: Record<string, string> = {};
    for (const part of format.formatToParts(date))
      parts[part.type] = part.value;
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      hour: Number(parts.hour),
      minute: Number(parts.minute),
      second: Number(parts.second),
      weekday: EN_WEEKDAYS.indexOf(parts.weekday as string),
    };
  };
}

const DATE_TOKENS = /YYYY|YY|MM|M|DD|D|HH|H|mm|m|ss|s|dddd|ddd/g;
const pad = (n: number) => String(n).padStart(2, '0');

/** 날짜 모양 글자: YYYY YY M MM D DD H HH m mm s ss ddd(월) dddd(월요일). 다른 글자는 그대로 */
export function formatDateFields(fields: DateFields, pattern: string): string {
  const weekday = WEEKDAYS[fields.weekday] as string;
  const values: Record<string, string> = {
    YYYY: String(fields.year),
    YY: pad(fields.year % 100),
    M: String(fields.month),
    MM: pad(fields.month),
    D: String(fields.day),
    DD: pad(fields.day),
    H: String(fields.hour),
    HH: pad(fields.hour),
    m: String(fields.minute),
    mm: pad(fields.minute),
    s: String(fields.second),
    ss: pad(fields.second),
    ddd: weekday,
    dddd: `${weekday}요일`,
  };
  return pattern.replace(DATE_TOKENS, (token) => values[token] as string);
}

/** 지난 시간: 방금 전 / 3분 전 / 2시간 전 / 5일 전. 앞으로의 시각은 "3분 뒤" 처럼 */
export function formatAgo(date: Date, now: Date): string {
  const diff = now.getTime() - date.getTime();
  const seconds = Math.floor(Math.abs(diff) / 1000);
  if (seconds < 60) return '방금 전';
  const suffix = diff > 0 ? '전' : '뒤';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분 ${suffix}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 ${suffix}`;
  return `${Math.floor(hours / 24)}일 ${suffix}`;
}

/** 목록의 개수, 글자의 글자 수(보이는 글자 단위). 값이 없으면 0 */
export function lengthOf(value: unknown): unknown {
  if (value === undefined || value === null) return 0;
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'string') return splitGraphemes(value).length;
  return undefined;
}
