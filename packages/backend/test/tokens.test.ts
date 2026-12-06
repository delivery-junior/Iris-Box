import { describe, expect, it } from 'vitest';
import { TOKENS } from '@iris-box/backend';

describe('주입 토큰', () => {
  it('서로 다른 심볼이다', () => {
    const values = Object.values(TOKENS);
    expect(new Set(values).size).toBe(values.length);
    for (const token of values) expect(typeof token).toBe('symbol');
  });
});
