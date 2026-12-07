// 정규식 시간 제한: 실제로 느린 식을 실제로 돌려 끊기는지 본다 (제한이 짧아 테스트도 짧다).
import { describe, expect, it } from 'vitest';
import { REGEX_TIME_LIMIT_MS, testInBudget, testWithin } from '../src/regex.ts';

// 겹친 반복이 아니라 compileKeyword 의 모양 검사를 지나가지만, 맞지 않는 긴 글에서 시간이 거듭제곱으로 는다
const SLOW = new RegExp('^(a|a)*b$', 'u');
const SLOW_INPUT = `${'a'.repeat(40)}!`;

describe('testWithin', () => {
  it('보통 식은 그대로 맞고 안 맞는다 (같은 식을 여러 번 써도 상태가 남지 않는다)', () => {
    expect(testWithin(/^\d+$/u, '123')).toBe(true);
    expect(testWithin(/^\d+$/u, '12a')).toBe(false);
    expect(testWithin(/^\d+$/u, '123')).toBe(true);
    expect(REGEX_TIME_LIMIT_MS).toBe(50);
  });

  it('시간 안에 끝나지 않으면 null 이고, 그 뒤에도 계속 쓸 수 있다', () => {
    const started = performance.now();
    expect(testWithin(SLOW, SLOW_INPUT, 20)).toBeNull();
    expect(performance.now() - started).toBeLessThan(2000);
    expect(testWithin(SLOW, 'aab', 20)).toBe(true);
  });
});

describe('testInBudget — 메시지 하나의 정규식 시간을 모든 식이 나눠 쓴다', () => {
  it('느린 식이 예산을 다 쓰면 같은 메시지의 다음 식은 돌리지 않는다. 다른 메시지는 새 예산', () => {
    const message = {};
    expect(testInBudget(message, /^\d+$/u, '123')).toBe(true);
    expect(testInBudget(message, SLOW, SLOW_INPUT)).toBeNull();
    const started = performance.now();
    expect(testInBudget(message, /^\d+$/u, '123')).toBeNull();
    expect(performance.now() - started).toBeLessThan(REGEX_TIME_LIMIT_MS);
    expect(testInBudget({}, /^\d+$/u, '123')).toBe(true);
  });
});
