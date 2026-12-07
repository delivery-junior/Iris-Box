// 정규식 시간 제한: 실제로 느린 식을 실제로 돌려 끊기는지 본다 (제한이 짧아 테스트도 짧다).
import { describe, expect, it } from 'vitest';
import { REGEX_TIME_LIMIT_MS, testWithin } from '../src/regex.ts';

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
