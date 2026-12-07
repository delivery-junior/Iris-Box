import { describe, expect, it } from 'vitest';
import {
  BRIDGE_MESSAGES,
  engineFactoryFrom,
  loadEngineFactory,
  loadValidator,
  validatorFrom,
} from '../src/core-bridge.ts';
import { fakeEngine, fakeValidator } from './fakes.ts';
import { hello, project, rooms } from '../../studio-core/test/fixtures.ts';

describe('studio-core 와의 연결 (인터페이스만 안다)', () => {
  it('createTemplateEngine({ timeZone }) 으로 시간대마다 엔진을 만든다', () => {
    const seen: unknown[] = [];
    const factory = engineFactoryFrom({
      createTemplateEngine: (options: { timeZone: string }) => {
        seen.push(options);
        return fakeEngine(options.timeZone);
      },
    });
    expect(factory('Asia/Seoul').render('{a}', { a: 1 }, new Date(0))).toBe(
      '1'
    );
    expect(seen).toEqual([{ timeZone: 'Asia/Seoul' }]);
  });

  it('createValidator() 로 검증기를 만든다', () => {
    const validator = fakeValidator();
    expect(validatorFrom({ createValidator: () => validator })).toBe(validator);
  });

  it('없으면 무엇이 없는지 알려 준다', () => {
    expect(() => engineFactoryFrom({ createTemplateEngine: 1 })).toThrow(
      BRIDGE_MESSAGES.missing('문구 엔진')
    );
    expect(() => validatorFrom({})).toThrow(BRIDGE_MESSAGES.missing('검증기'));
  });

  it('실제 문구 엔진(WP-04)을 하위 경로에서 찾아 시간대마다 만든다', async () => {
    const factory = await loadEngineFactory();
    const now = new Date(Date.UTC(2026, 11, 6, 15, 30));
    expect(
      factory('Asia/Seoul').render(
        '{nickname|mask} {now|date:"YYYY년 M월 D일 H시"}',
        { nickname: '홍길동', now },
        now
      )
    ).toBe('홍*동 2026년 12월 7일 0시');
    expect(factory('UTC').render('{now|date:"D일 H시"}', { now }, now)).toBe(
      '6일 15시'
    );
  });

  it('실제 검증기(WP-04)를 찾는다: 예제는 통과, 틀린 기능은 문제 코드와 함께 막는다', async () => {
    const validator = await loadValidator();
    expect(validator.project(project)).toMatchObject({ ok: true });
    const snapshot = {
      project,
      rooms,
      features: [hello],
      codeCommandNames: [],
    };
    expect(validator.feature(hello, snapshot)).toMatchObject({ ok: true });
    const broken = validator.feature({ ...hello, name: 3 }, snapshot);
    expect(broken.ok).toBe(false);
    expect(broken.issues.map((issue) => issue.code)).toContain('S001');
  });
});
