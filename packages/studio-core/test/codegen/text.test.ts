// 사람이 쓴 글을 코드에 넣는 방법(text.ts)과 코드 함수 ref·틀(hooks.ts).
import * as prettier from 'prettier';
import { describe, expect, it } from 'vitest';
import {
  CodegenError,
  commentText,
  hookStub,
  parseHookRef,
  stringLiteral,
  width,
} from '@iris-box/studio-core/codegen';
import { PLAIN_RANGES } from '../../src/codegen/text.ts';
import { random, randomText } from './support.ts';

/** 생성된 리터럴을 원래 값으로 되읽는다 (eval 없이: 우리가 쓰는 이스케이프는 \\ \" \' \uXXXX 뿐) */
function read(literal: string): string {
  const quote = literal[0];
  expect([`"`, `'`]).toContain(quote);
  expect(literal.at(-1)).toBe(quote);
  return literal
    .slice(1, -1)
    .replace(/\\(u[0-9a-f]{4}|.)/g, (_m, escaped: string) =>
      escaped.length === 5
        ? String.fromCharCode(parseInt(escaped.slice(1), 16))
        : escaped
    );
}

describe('stringLiteral', () => {
  it('Prettier 와 같은 따옴표: 큰따옴표, 안에 큰따옴표가 더 많으면 작은따옴표', () => {
    expect(stringLiteral('a')).toBe('"a"');
    expect(stringLiteral(`it's`)).toBe(`"it's"`);
    expect(stringLiteral(`"x"`)).toBe(`'"x"'`);
    expect(stringLiteral(`'"`)).toBe(`"'\\""`);
    expect(stringLiteral('a\\b')).toBe('"a\\\\b"');
  });

  it('줄바꿈·제어·양방향·채움 글자·서러게이트·이모지는 \\uXXXX', () => {
    expect(stringLiteral('\n\r\t\u0000 ‮ㅤ\ud800😀é')).toBe(
      '"\\u000a\\u000d\\u0009\\u0000\\u2028\\u202e\\u3164\\ud800\\ud83d\\ude00\\u00e9"'
    );
    expect(stringLiteral('한글 ㅎ — 漢 「」 Ａ')).toBe(
      '"한글 ㅎ — 漢 「」 Ａ"'
    );
  });

  it('난수 글자: 되읽으면 원래 값이고, Prettier 가 고치지 않는다', async () => {
    const next = random(11);
    for (let i = 0; i < 300; i++) {
      const value = randomText(next, 40, 0);
      const literal = stringLiteral(value);
      expect(read(literal)).toBe(value);
      expect(literal).toMatch(/^[\x20-\x7e·–-※、-ヺㄱ-ㆎ一-鿿가-힣！-｠]*$/);
      // 줄을 나누는지는 상관없이, 따옴표와 이스케이프를 그대로 두는지만 본다
      const formatted = await prettier.format(`f(${literal});\n`, {
        parser: 'typescript',
      });
      expect(formatted).toContain(literal);
    }
  });
});

describe('width', () => {
  it('그대로 두는 글자마다 Prettier 의 폭과 같다', () => {
    for (const [from, to, size] of PLAIN_RANGES) {
      for (let code = from; code <= to; code++) {
        const char = String.fromCharCode(code);
        expect([code, width(char)]).toEqual([
          code,
          prettier.util.getStringWidth(char),
        ]);
        expect(size).toBe(width(char));
      }
    }
  });

  it('그 밖의 글자는 1 로 센다 (생성 코드에는 나오지 않는다 — 이스케이프되므로)', () => {
    expect(width('é😀')).toBe(3);
  });
});

describe('commentText', () => {
  it('보이지 않는 글자와 줄바꿈을 공백으로, 공백을 하나로, 앞뒤를 뗀다', () => {
    expect(commentText('  a\n\nb c​dᅟeᅠfﾠg  ')).toBe('a b c d e f g');
    expect(commentText('‮')).toBe('');
  });
});

describe('코드 함수 ref', () => {
  it('파일·import 경로·이름으로 나눈다', () => {
    expect(parseHookRef('src/hooks/score.ts#calc')).toEqual({
      file: 'src/hooks/score.ts',
      importPath: '../../hooks/score',
      name: 'calc',
    });
    expect(parseHookRef('src/hooks/a/b-c/d_e.ts#_x1').importPath).toBe(
      '../../hooks/a/b-c/d_e'
    );
  });

  it.each([
    'src/hooks/a.ts',
    'src/hooks/a.ts#',
    'src/hooks/.ts#a',
    'src/hooks//a.ts#a',
    'src/hooks/a/.ts#a',
    'src/hooks/../a.ts#a',
    'src/hooks/a.js#a',
    'src/other/a.ts#a',
    '/src/hooks/a.ts#a',
    'src/hooks/a.ts#a#b',
    'src/hooks/a.ts#1a',
    'src/hooks/a b.ts#a',
  ])('%j 는 한국어 오류', (ref) => {
    expect(() => parseHookRef(ref)).toThrow(CodegenError);
    expect(() => parseHookRef(ref)).toThrow(/코드 함수 위치/);
  });
});

describe('코드 함수 틀', () => {
  it('보통 이름은 export const, 예약어는 export { … as 이름 }', async () => {
    const plain = hookStub('src/hooks/score.ts#calc');
    expect(plain.path).toBe('src/hooks/score.ts');
    expect(plain.text).toContain(
      'import type { CodeHook } from "@iris-box/studio-runtime";'
    );
    expect(plain.text).toContain(
      'export const calc: CodeHook = async ({ context, vars, secret }) => {'
    );
    expect(await prettier.format(plain.text, { parser: 'typescript' })).toBe(
      plain.text
    );

    for (const name of ['default', 'class', 'delete']) {
      const reserved = hookStub(`src/hooks/a.ts#${name}`);
      expect(reserved.text).toContain(`const hook_${name}: CodeHook =`);
      expect(reserved.text).toContain(`export { hook_${name} as ${name} };`);
      expect(
        await prettier.format(reserved.text, { parser: 'typescript' })
      ).toBe(reserved.text);
    }
    expect(() => hookStub('src/hooks/../x.ts#a')).toThrow(CodegenError);
  });
});
