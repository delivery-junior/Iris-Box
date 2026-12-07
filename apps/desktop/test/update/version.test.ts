import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  formatVersion,
  parseVersion,
} from '../../src/main/update/version.ts';

const v = (text: string) => {
  const parsed = parseVersion(text);
  if (!parsed) throw new Error(`판 번호가 아님: ${text}`);
  return parsed;
};

describe('parseVersion', () => {
  it('정식판과 시험판을 읽는다', () => {
    expect(parseVersion('1.2.3')).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      pre: [],
    });
    expect(parseVersion('0.1.0-rc.1')).toEqual({
      major: 0,
      minor: 1,
      patch: 0,
      pre: ['rc', '1'],
    });
    expect(formatVersion(v('0.1.0-rc.1'))).toBe('0.1.0-rc.1');
    expect(formatVersion(v('10.20.30'))).toBe('10.20.30');
  });

  it('모양이 다르면 받지 않는다', () => {
    for (const text of [
      '',
      '1.2',
      'v1.2.3',
      '01.2.3',
      '1.2.3-rc.01',
      '1.2.3+build',
      '1.2.3-',
      '1.2.3-rc..1',
      '1234567890.0.0',
      ' 1.2.3',
    ]) {
      expect(parseVersion(text), text).toBeUndefined();
    }
  });
});

describe('compareVersions', () => {
  it('SemVer 순서를 따른다', () => {
    const order = [
      '0.9.9',
      '1.0.0-alpha',
      '1.0.0-alpha.1',
      '1.0.0-alpha.beta',
      '1.0.0-beta',
      '1.0.0-beta.2',
      '1.0.0-beta.11',
      '1.0.0-rc.1',
      '1.0.0',
      '1.0.1',
      '1.1.0',
      '2.0.0',
    ];
    order.forEach((left, i) => {
      order.forEach((right, j) => {
        const result = Math.sign(compareVersions(v(left), v(right)));
        expect(result, `${left} vs ${right}`).toBe(Math.sign(i - j));
      });
    });
  });
});
