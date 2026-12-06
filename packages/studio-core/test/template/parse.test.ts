import { describe, expect, it } from 'vitest';
import {
  TEMPLATE_MESSAGES,
  characterNumber,
  parseTemplate,
} from '@iris-box/studio-core/template';

const errorsOf = (text: string) => parseTemplate(text).errors;
const messagesOf = (text: string) => errorsOf(text).map((e) => e.message);

describe('parseTemplate — 맞는 문구', () => {
  it('글자만 있으면 글자 조각 하나, 빈 문구는 조각 없음', () => {
    expect(parseTemplate('안녕하세요')).toEqual({
      parts: [{ kind: 'text', text: '안녕하세요' }],
      errors: [],
    });
    expect(parseTemplate('')).toEqual({ parts: [], errors: [] });
  });

  it('STUDIO.md 2.2 의 예: 변수, 점 경로, 서식, 인자', () => {
    const text =
      '{nickname}님 점수: {result.items.0.score|number}점 ({now|date:"YYYY년 M월 D일 H시"} 기준)';
    const { parts, errors } = parseTemplate(text);
    expect(errors).toEqual([]);
    expect(parts).toEqual([
      { kind: 'var', path: ['nickname'], filters: [], start: 0, end: 10 },
      { kind: 'text', text: '님 점수: ' },
      {
        kind: 'var',
        path: ['result', 'items', '0', 'score'],
        filters: [{ name: 'number' }],
        start: 16,
        end: 45,
      },
      { kind: 'text', text: '점 (' },
      {
        kind: 'var',
        path: ['now'],
        filters: [{ name: 'date', arg: 'YYYY년 M월 D일 H시' }],
        start: 48,
        end: 75,
      },
      { kind: 'text', text: ' 기준)' },
    ]);
  });

  it('서식을 여러 개 잇는다. 인자는 따옴표가 있어도 없어도 된다', () => {
    const [part] = parseTemplate('{x|default:"0"|number|percent:1}').parts;
    expect(part).toMatchObject({
      filters: [
        { name: 'default', arg: '0' },
        { name: 'number' },
        { name: 'percent', arg: '1' },
      ],
    });
    expect(parseTemplate('{args|default:없음}').parts[0]).toMatchObject({
      filters: [{ name: 'default', arg: '없음' }],
    });
  });

  it('중괄호 안의 앞뒤 공백은 무시한다', () => {
    expect(parseTemplate('{ nickname | mask }').parts[0]).toMatchObject({
      path: ['nickname'],
      filters: [{ name: 'mask' }],
    });
  });

  it('따옴표 안의 | : } { 와 \\" \\\\ 는 글자다', () => {
    const [part] = parseTemplate(
      '{x|default:"a|b:c}{"|date:"H:mm \\"시\\" \\\\"}'
    ).parts;
    expect(part).toMatchObject({
      filters: [
        { name: 'default', arg: 'a|b:c}{' },
        { name: 'date', arg: 'H:mm "시" \\' },
      ],
    });
  });

  it('따옴표 없는 인자에 콜론이 있어도 된다', () => {
    expect(parseTemplate('{x|default:a:b}').parts[0]).toMatchObject({
      filters: [{ name: 'default', arg: 'a:b' }],
    });
  });

  it('{{ 와 }} 는 중괄호 글자 하나', () => {
    expect(parseTemplate('{{nickname}} {{{x}}}')).toEqual({
      parts: [
        { kind: 'text', text: '{nickname} {' },
        { kind: 'var', path: ['x'], filters: [], start: 15, end: 18 },
        { kind: 'text', text: '}' },
      ],
      errors: [],
    });
  });

  it('한국어 변수 이름 (전체보기, config.이름)', () => {
    expect(parseTemplate('{전체보기}{config.가격}').parts).toMatchObject([
      { path: ['전체보기'] },
      { path: ['config', '가격'] },
    ]);
  });

  it('percent 의 자릿수는 0~20, date 와 percent 는 인자가 없어도 된다', () => {
    expect(errorsOf('{x|percent:20}{x|percent:0}{x|percent}{x|date}')).toEqual(
      []
    );
  });
});

describe('parseTemplate — 잘못된 문구 (오류 문구는 글자 그대로)', () => {
  it('닫는 중괄호가 없음 — 끝까지', () => {
    expect(parseTemplate('안녕 {nickname')).toEqual({
      parts: [{ kind: 'text', text: '안녕 {nickname' }],
      errors: [{ start: 3, end: 12, message: '닫는 중괄호가 없습니다.' }],
    });
  });

  it('닫는 중괄호가 없음 — 다음 여는 중괄호에서 다시 읽는다', () => {
    const { parts, errors } = parseTemplate('{a {b}');
    expect(errors).toEqual([
      { start: 0, end: 3, message: TEMPLATE_MESSAGES.unclosed },
    ]);
    expect(parts).toEqual([
      { kind: 'text', text: '{a ' },
      { kind: 'var', path: ['b'], filters: [], start: 3, end: 6 },
    ]);
  });

  it('따옴표 안에서 끝나면 닫히지 않은 것이다 (\\ 뒤의 } 도 글자)', () => {
    expect(messagesOf('{x|default:"}')).toEqual(['닫는 중괄호가 없습니다.']);
    expect(messagesOf('{x|default:"a\\}')).toEqual(['닫는 중괄호가 없습니다.']);
  });

  it('여는 중괄호가 없는 }', () => {
    expect(parseTemplate('a } b')).toEqual({
      parts: [{ kind: 'text', text: 'a } b' }],
      errors: [{ start: 2, end: 3, message: '여는 중괄호가 없습니다.' }],
    });
  });

  it('변수 이름이 없음', () => {
    for (const text of ['{}', '{ }', '{|number}'])
      expect(messagesOf(text)).toEqual(['변수 이름이 없습니다.']);
  });

  it('변수 이름이 올바르지 않음', () => {
    expect(messagesOf('{a..b}')).toEqual([
      '변수 `a..b` 의 이름이 올바르지 않습니다.',
    ]);
    expect(messagesOf('{a b}')).toEqual([
      '변수 `a b` 의 이름이 올바르지 않습니다.',
    ]);
    expect(messagesOf('{a:b}')).toEqual([
      '변수 `a:b` 의 이름이 올바르지 않습니다.',
    ]);
    expect(messagesOf('{.a}')).toEqual([
      '변수 `.a` 의 이름이 올바르지 않습니다.',
    ]);
  });

  it('서식 이름이 없음 / 모르는 서식', () => {
    expect(messagesOf('{x|}')).toEqual(['서식 이름이 없습니다.']);
    expect(messagesOf('{x|upper}')).toEqual(['모르는 서식 `upper` 입니다.']);
  });

  it('인자를 받지 않는 서식', () => {
    for (const name of ['number', 'mask', 'ago', 'length'])
      expect(messagesOf(`{x|${name}:"1"}`)).toEqual([
        `서식 \`${name}\` 에는 인자를 쓰지 않습니다.`,
      ]);
  });

  it('default 에는 인자가 있어야 한다 (빈 글자는 된다)', () => {
    expect(messagesOf('{x|default}')).toEqual([
      '서식 `default` 에는 인자가 있어야 합니다.',
    ]);
    expect(messagesOf('{x|default:""}')).toEqual([]);
  });

  it('인자의 모양이 틀림', () => {
    const bad = '서식 `default` 의 인자가 올바르지 않습니다.';
    expect(messagesOf('{x|default:}')).toEqual([bad]);
    expect(messagesOf('{x|default:a"b"}')).toEqual([bad]);
    expect(messagesOf('{x|default:"a"b}')).toEqual([bad]);
    expect(messagesOf('{x|default:"a":"b"}')).toEqual([bad]);
    expect(messagesOf('{x|default:"a\\q"}')).toEqual([bad]);
  });

  it('percent 의 인자는 0~20 의 정수', () => {
    for (const arg of ['x', '21', '1.5', '-1', '123'])
      expect(messagesOf(`{x|percent:${arg}}`)).toEqual([
        '서식 `percent` 의 인자가 올바르지 않습니다.',
      ]);
  });

  it('잘못된 곳은 글자로 남기고 나머지는 계속 읽는다', () => {
    const { parts, errors } = parseTemplate('a {b|zz} {c} }');
    expect(errors.map((e) => [e.start, e.end])).toEqual([
      [2, 8],
      [13, 14],
    ]);
    expect(parts).toEqual([
      { kind: 'text', text: 'a {b|zz} ' },
      { kind: 'var', path: ['c'], filters: [], start: 9, end: 12 },
      { kind: 'text', text: ' }' },
    ]);
  });
});

describe('characterNumber', () => {
  it('1부터 세고, 이모지는 한 글자로 센다', () => {
    expect(characterNumber('{x', 0)).toBe(1);
    expect(characterNumber('안녕 {x', 3)).toBe(4);
    expect(characterNumber('😀 {x', 3)).toBe(3);
  });
});
