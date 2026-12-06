import { describe, expect, it } from 'vitest';
import {
  COMMAND_VARS,
  COMMON_VARS,
  FILTERS,
  SENDER_VARS,
} from '@iris-box/studio-core';
import {
  DEFAULT_DATE_FORMAT,
  FOLD_TEXT,
  createTemplateEngine,
  lookup,
} from '@iris-box/studio-core/template';

const seoul = createTemplateEngine({ timeZone: 'Asia/Seoul' });
/** 2026-12-07(월) 13:05:09 서울 */
const NOW = new Date('2026-12-07T04:05:09Z');
const render = (text: string, vars: Record<string, unknown> = {}) =>
  seoul.render(text, vars, NOW);

describe('render — STUDIO.md 2.2 의 예', () => {
  it('문구 예 한 줄', () => {
    expect(
      render(
        '{nickname}님 점수: {result.items.0.score|number}점 ({now|date:"YYYY년 M월 D일 H시"} 기준)',
        { nickname: '홍길동', result: { items: [{ score: 12345 }] } }
      )
    ).toBe('홍길동님 점수: 12,345점 (2026년 12월 7일 13시 기준)');
  });

  it.each([
    ['{n|number}', { n: 12345 }, '12,345'],
    ['{p|percent:1}', { p: 0.153 }, '15.3%'],
    ['{p|percent}', { p: 0.153 }, '15%'],
    ['{nickname|mask}', { nickname: '홍길동' }, '홍*동'],
    ['{nickname|mask}', { nickname: '홍길' }, '홍*'],
    ['{nickname|mask}', { nickname: '남궁민수' }, '남*수'],
    ['{nickname|mask}', { nickname: 'Martin Kim' }, 'M*n K*m'],
    ['{now|date:"YYYY년 M월 D일 H시"}', {}, '2026년 12월 7일 13시'],
    ['{now|date}', {}, '2026년 12월 7일 13시'],
    [
      '{joinedAt|ago}',
      { joinedAt: new Date(NOW.getTime() - 3 * 60_000) },
      '3분 전',
    ],
    ['{result.items|length}', { result: { items: [1, 2] } }, '2'],
    ['{args|default:"없음"}', {}, '없음'],
    ['{x|default:"0"|number}', {}, '0'],
  ])('서식 표: %s', (text, vars, expected) => {
    expect(render(text, vars)).toBe(expected);
  });

  it('인자 없는 date 의 기본 모양은 연도를 포함한다', () => {
    expect(DEFAULT_DATE_FORMAT).toBe('YYYY년 M월 D일 H시');
  });

  it('api/template.ts 의 서식·변수 목록과 문서가 같다', () => {
    expect([...FILTERS]).toEqual([
      'number',
      'percent',
      'mask',
      'date',
      'ago',
      'length',
      'default',
    ]);
    expect([...COMMON_VARS, ...SENDER_VARS, ...COMMAND_VARS]).toEqual([
      'room',
      'now',
      '전체보기',
      'config',
      'nickname',
      'nickname_masked',
      'command',
      'args',
    ]);
  });
});

describe('render — date 의 모든 글자와 시간대', () => {
  it('서울', () => {
    expect(
      render('{now|date:"YYYY YY M MM D DD H HH m mm s ss ddd dddd"}')
    ).toBe('2026 26 12 12 7 07 13 13 5 05 9 09 월 월요일');
  });

  it('같은 순간이 시간대마다 다른 날짜가 된다 (자정 무렵)', () => {
    const instant = new Date('2026-12-31T15:30:00Z');
    const text = '{now|date:"YYYY-MM-DD HH:mm dddd"}';
    expect(
      createTemplateEngine({ timeZone: 'Asia/Seoul' }).render(text, {}, instant)
    ).toBe('2027-01-01 00:30 금요일');
    expect(
      createTemplateEngine({ timeZone: 'UTC' }).render(text, {}, instant)
    ).toBe('2026-12-31 15:30 목요일');
  });

  it('서머타임이 있는 시간대 (뉴욕 7월은 UTC-4)', () => {
    const ny = createTemplateEngine({ timeZone: 'America/New_York' });
    expect(
      ny.render('{now|date:"M/D H:mm"}', {}, new Date('2026-07-01T12:00:00Z'))
    ).toBe('7/1 8:00');
  });

  it('자정은 0시, 오전은 앞에 0 없이', () => {
    expect(
      seoul.render(
        '{now|date:"H시 HH시"}',
        {},
        new Date('2026-12-06T15:00:00Z')
      )
    ).toBe('0시 00시');
  });

  it('날짜 값: Date · 밀리초 · ISO 글자, 읽을 수 없으면 빈 칸', () => {
    const t = NOW.getTime();
    expect(render('{t|date:"M.D"}', { t })).toBe('12.7');
    expect(render('{t|date:"M.D"}', { t: '2026-01-02T00:00:00Z' })).toBe('1.2');
    expect(render('[{t|date}]', { t: '언젠가' })).toBe('[]');
    expect(render('[{t|ago}]', { t: '언젠가' })).toBe('[]');
    expect(render('[{t|date|default:"모름"}]', { t: '언젠가' })).toBe('[모름]');
  });

  it('틀린 시간대로는 만들 수 없다 (검증이 먼저 거른다)', () => {
    expect(() => createTemplateEngine({ timeZone: 'Mars/Phobos' })).toThrow(
      RangeError
    );
  });
});

describe('render — 값 넣기', () => {
  it('값에 든 중괄호를 다시 해석하지 않는다', () => {
    expect(render('{args}', { args: '{now}' })).toBe('{now}');
    expect(
      render('[{args}] [{nickname|mask}]', {
        args: '{{x}} {전체보기}',
        nickname: '{now}',
      })
    ).toBe('[{{x}} {전체보기}] [{*}]');
  });

  it('없는 값은 빈 글자, 서식은 건너뛰고 default 만 채운다', () => {
    expect(render('[{x}][{x.y.z}][{x|number}][{x|mask}][{x|percent:1}]')).toBe(
      '[][][][][]'
    );
    expect(render('[{x|number|default:"-"}]', { x: null })).toBe('[-]');
    expect(render('[{x|default:"-"}]', { x: '' })).toBe('[-]');
    expect(render('[{x|default:"-"}]', { x: 0 })).toBe('[0]');
  });

  it('length: 없는 목록은 0, 셀 수 없는 값은 빈 칸', () => {
    expect(render('{items|length}')).toBe('0');
    expect(render('[{o|length}]', { o: { a: 1 } })).toBe('[]');
    expect(render('{s|length}', { s: '홍길동' })).toBe('3');
  });

  it('값의 종류마다 글자로 바꾸는 법', () => {
    expect(render('{a}|{b}|{c}|{d}', { a: 1.5, b: true, c: 10n, d: 'x' })).toBe(
      '1.5|true|10|x'
    );
    expect(render('{d}', { d: new Date('2026-01-02T03:00:00Z') })).toBe(
      '2026년 1월 2일 12시'
    );
    expect(render('[{d}]', { d: new Date(Number.NaN) })).toBe('[]');
    expect(
      render('{list}', {
        list: [1, '가', { a: 1 }, null, [2], new Date('2026-01-02T03:00:00Z')],
      })
    ).toBe('1, 가, 2026년 1월 2일 12시');
    expect(render('[{o}]', { o: { a: 1 } })).toBe('[]');
    expect(render('[{f}]', { f: () => 1 })).toBe('[]');
  });

  it('now: 변수로 주면 그것, 아니면 render 의 now', () => {
    expect(render('{now|date:"D일"}')).toBe('7일');
    expect(
      render('{now|date:"D일"}', { now: new Date('2026-12-25T03:00:00Z') })
    ).toBe('25일');
    expect(render('{now}')).toBe('2026년 12월 7일 13시');
    expect(render('{now|ago}')).toBe('방금 전');
  });

  it('전체보기: 보이지 않는 글자 500개', () => {
    expect(FOLD_TEXT).toBe('​'.repeat(500));
    expect(render('요약{전체보기}본문')).toBe(`요약${FOLD_TEXT}본문`);
    expect(render('{전체보기}', { 전체보기: 'x' })).toBe(FOLD_TEXT);
  });

  it('config 상수', () => {
    expect(
      render('{config.apiBase}/score', {
        config: { apiBase: 'https://api.example.com' },
      })
    ).toBe('https://api.example.com/score');
  });

  it('상속된 값(__proto__, constructor, toString)은 꺼내지 않는다', () => {
    expect(
      render(
        '[{x.__proto__}][{x.constructor}][{toString}][{x.hasOwnProperty}]',
        {
          x: {},
        }
      )
    ).toBe('[][][][]');
    expect(render('[{a.length}][{s.0}]', { a: [1], s: 'abc' })).toBe('[][]');
  });

  it('프로토타입 없는 객체도 받는다', () => {
    const vars = Object.create(null) as Record<string, unknown>;
    vars.nickname = '홍길동';
    expect(render('{nickname}', vars)).toBe('홍길동');
  });

  it('잘못된 문구도 던지지 않고 잘못된 곳을 글자 그대로 둔다', () => {
    expect(render('a {b|zz} {nickname} } {c', { nickname: '홍' })).toBe(
      'a {b|zz} 홍 } {c'
    );
    expect(render('{{리터럴}}')).toBe('{리터럴}');
  });
});

describe('lookup', () => {
  const data = { items: [{ score: 1 }, { score: 2 }], name: '방' };
  it('점 경로', () => {
    expect(lookup(data, ['items', '1', 'score'])).toBe(2);
    expect(lookup(data, [])).toBe(data);
  });
  it('목록은 0 이상의 정수 번호만', () => {
    expect(lookup(data, ['items', '01'])).toBeUndefined();
    expect(lookup(data, ['items', '-1'])).toBeUndefined();
    expect(lookup(data, ['items', 'length'])).toBeUndefined();
    expect(lookup(data, ['items', '5', 'score'])).toBeUndefined();
  });
  it('null · 글자 안으로는 들어가지 않는다', () => {
    expect(lookup({ a: null }, ['a', 'b'])).toBeUndefined();
    expect(lookup(data, ['name', '0'])).toBeUndefined();
  });
});
