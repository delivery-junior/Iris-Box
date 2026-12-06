import { describe, expect, it } from 'vitest';
import {
  formatAgo,
  formatNumber,
  formatPercent,
  isMissing,
  lengthOf,
  maskName,
  toDate,
} from '@iris-box/studio-core/template';

describe('formatNumber (number)', () => {
  it.each([
    [12345, '12,345'],
    [0, '0'],
    [-1234567.5, '-1,234,567.5'],
    [999, '999'],
    ['12345', '12,345'],
    [' 1,234 ', '1,234'],
    [12345678901234567890n, '12,345,678,901,234,567,890'],
    // 2^53 을 넘는 정수 글자도 끝자리까지
    ['18400000000000001', '18,400,000,000,000,001'],
    ['-9007199254740993', '-9,007,199,254,740,993'],
    ['1234567890123456.5', '1,234,567,890,123,456.5'],
  ])('%s → %s', (value, expected) => {
    expect(formatNumber(value)).toBe(expected);
  });

  it('숫자가 아니면 그대로 둔다', () => {
    expect(formatNumber('abc')).toBe('abc');
    expect(formatNumber('')).toBe('');
    expect(formatNumber(Number.NaN)).toBeNaN();
    expect(formatNumber(Infinity)).toBe(Infinity);
    const object = { a: 1 };
    expect(formatNumber(object)).toBe(object);
  });
});

describe('formatPercent (percent:N)', () => {
  it('서식 표의 예: 0.153|percent:1 → 15.3%', () => {
    expect(formatPercent(0.153, 1)).toBe('15.3%');
  });
  it('자릿수 기본 0, 반올림, 천 단위', () => {
    expect(formatPercent(0.5)).toBe('50%');
    expect(formatPercent(0.1567, 0)).toBe('16%');
    expect(formatPercent(0.1, 2)).toBe('10.00%');
    expect(formatPercent('12.5')).toBe('1,250%');
  });
  it('숫자가 아니면 그대로', () => {
    expect(formatPercent('높음', 1)).toBe('높음');
  });
});

describe('maskName (mask)', () => {
  it.each([
    // 서식 표의 네 가지
    ['홍길동', '홍*동'],
    ['홍길', '홍*'],
    ['남궁민수', '남*수'],
    ['Martin Kim', 'M*n K*m'],
    // 받침·글자 수·띄어쓰기
    ['김', '김*'],
    ['선우은숙', '선*숙'],
    ['독고영재자', '독*자'],
    ['홍 길동', '홍* 길*'],
    ['  홍길동  ', '  홍*동  '],
    ['MIN DASONG', 'M*N D*G'],
    // 뒤의 숫자·괄호 표기는 그대로
    ['홍길동(25)', '홍*동(25)'],
    ['홍길동 (서울)', '홍*동 (서울)'],
    ['홍길동[매니저]', '홍*동[매니저]'],
    ['홍길동【운영】', '홍*동【운영】'],
    ['홍길동92', '홍*동92'],
    ['홍길동 92', '홍*동 92'],
    ['김철수2 (분당) 3', '김*수2 (분당) 3'],
    // 이모지·자모 결합은 보이는 글자 하나로
    ['👨‍👩‍👧가나다', '👨‍👩‍👧*다'],
  ])('%s → %s', (value, expected) => {
    expect(maskName(value)).toBe(expected);
  });

  it('숫자로만 된 이름은 첫 글자만 이름으로 본다', () => {
    expect(maskName('1004')).toBe('1*004');
  });

  it('빈 값·글자가 아닌 값은 그대로', () => {
    expect(maskName('')).toBe('');
    expect(maskName('   ')).toBe('   ');
    expect(maskName(42)).toBe(42);
    expect(maskName(null)).toBe(null);
  });
});

describe('toDate', () => {
  it('Date · 밀리초 · 날짜 글자', () => {
    const date = new Date('2026-12-07T04:00:00Z');
    expect(toDate(date)).toBe(date);
    expect(toDate(date.getTime())).toEqual(date);
    expect(toDate('2026-12-07T13:00:00+09:00')).toEqual(date);
  });
  it('읽을 수 없으면 null', () => {
    expect(toDate(new Date(Number.NaN))).toBeNull();
    expect(toDate('어제')).toBeNull();
    expect(toDate({})).toBeNull();
    expect(toDate(true)).toBeNull();
  });
});

describe('formatAgo (ago)', () => {
  const now = new Date('2026-12-07T04:00:00Z');
  const before = (ms: number) => new Date(now.getTime() - ms);
  it.each([
    [0, '방금 전'],
    [59_999, '방금 전'],
    [-30_000, '방금 전'],
    [60_000, '1분 전'],
    [3 * 60_000, '3분 전'],
    [59 * 60_000 + 59_000, '59분 전'],
    [2 * 3_600_000, '2시간 전'],
    [23 * 3_600_000, '23시간 전'],
    [5 * 86_400_000, '5일 전'],
    [400 * 86_400_000, '400일 전'],
    [-3 * 60_000, '3분 뒤'],
    [-2 * 3_600_000, '2시간 뒤'],
    [-86_400_000, '1일 뒤'],
  ])('%d ms 전 → %s', (ms, expected) => {
    expect(formatAgo(before(ms), now)).toBe(expected);
  });
});

describe('lengthOf (length)', () => {
  it('목록의 개수, 글자의 보이는 글자 수', () => {
    expect(lengthOf([1, 2, 3])).toBe(3);
    expect(lengthOf([])).toBe(0);
    expect(lengthOf('홍길동')).toBe(3);
    expect(lengthOf('👨‍👩‍👧')).toBe(1);
    expect(lengthOf('')).toBe(0);
  });
  it('값이 없으면 0, 셀 수 없는 값은 없음(undefined)', () => {
    expect(lengthOf(undefined)).toBe(0);
    expect(lengthOf(null)).toBe(0);
    expect(lengthOf({ a: 1 })).toBeUndefined();
    expect(lengthOf(12)).toBeUndefined();
  });
});

describe('isMissing', () => {
  it('undefined · null · 빈 글자만 없는 값이다', () => {
    expect([undefined, null, ''].every(isMissing)).toBe(true);
    expect([0, false, ' ', [], {}].some(isMissing)).toBe(false);
  });
});
