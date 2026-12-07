// 본문의 정규화 해시 (docs/STUDIO.md 4.3): 같다고 봐야 하는 차이와 다르다고 봐야 하는 차이, 그리고 속성 기반 확인.
import { createHash } from 'node:crypto';
import * as prettier from 'prettier';
import { describe, expect, it } from 'vitest';
import { WRITABLE_STATES } from '@iris-box/studio-core';
import { createCodeGenerator } from '@iris-box/studio-core/codegen';
import {
  bodyHash,
  hashPieces,
  inspect,
  normalizedPieces,
  sha256Hex,
  sha256Text,
  splitHeader,
  utf8Bytes,
} from '@iris-box/studio-core/managed';
import {
  everyShape,
  examples,
  project,
  random,
  randomFeature,
} from '../codegen/support.ts';

const generator = createCodeGenerator();
const same = (a: string, b: string) => expect(bodyHash(a)).toBe(bodyHash(b));
const differ = (a: string, b: string) =>
  expect(bodyHash(a)).not.toBe(bodyHash(b));

describe('SHA-256 (직접 계산 — 브라우저에서도 동기로 돌아야 해서)', () => {
  it('node:crypto 와 같다 (빈 글자, 블록 경계 근처 길이, 긴 글자)', () => {
    const next = random(1);
    for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100_000]) {
      const bytes = Uint8Array.from({ length }, () => Math.floor(next() * 256));
      expect(sha256Hex(bytes)).toBe(
        createHash('sha256').update(bytes).digest('hex')
      );
    }
    expect(sha256Text('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('UTF-8 은 TextEncoder 와 같고, 짝 없는 서러게이트는 U+FFFD 로 뭉개지 않는다', () => {
    const text = 'aé가😀\u{10ffff}';
    expect(utf8Bytes(text)).toEqual(new TextEncoder().encode(text));
    expect(utf8Bytes('\ud800')).toEqual(Uint8Array.from([0xed, 0xa0, 0x80]));
    expect(utf8Bytes('\udc00a')).toEqual(
      Uint8Array.from([0xed, 0xb0, 0x80, 0x61])
    );
    expect(utf8Bytes('\ud800a')).toEqual(
      Uint8Array.from([0xed, 0xa0, 0x80, 0x61])
    );
    expect(sha256Text('\ud800')).not.toBe(sha256Text('\ufffd'));
    expect(sha256Text('\ud800')).not.toBe(sha256Text('\udbff'));
  });
});

describe('같다고 봐야 하는 차이 (IGNORED_DIFFERENCES 셋)', () => {
  const base = 'const a = f("x", [1, 2]);\nreturn a;\n';

  it('공백·들여쓰기·탭·줄바꿈 위치(뜻이 같은 곳)·NBSP', () => {
    same(base, 'const  a=f( "x" ,[ 1,2 ] ) ;\n\n\n  return a;');
    same(base, '\tconst a =\n  f(\n"x",\n[1,\n2]);return a;');
    same(base, 'const\u00a0a = f("x", [1, 2]);\nreturn a;\n');
  });

  it('CRLF · CR · LS · 끝 줄바꿈 있음/없음', () => {
    same(base, base.replace(/\n/g, '\r\n'));
    same(base, base.replace(/\n/g, '\r'));
    same(base, base.replace(/\n/g, '\u2028'));
    same(base, base.trimEnd());
    same(base, `${base}\n\n`);
  });

  it('맨 앞의 BOM', () => {
    same(base, `\ufeff${base}`);
  });

  it('따옴표 종류 (안에 따옴표·역슬래시가 없는 문자열만)', () => {
    same(base, base.replace('"x"', "'x'"));
    same('import a from "b";', "import a from 'b';");
  });

  it('닫는 괄호 앞의 끝 쉼표 하나', () => {
    same(base, 'const a = f("x", [1, 2,],);\nreturn a;\n');
    same('const o = { a: 1 };', 'const o = { a: 1, };');
  });

  it('주석의 들여쓰기만 바뀐 것', () => {
    same('/* a\n   b */ x', '/* a\n b */ x');
    same('  // c\nx', '// c\nx');
  });
});

describe('다르다고 봐야 하는 차이', () => {
  it('return · throw · yield · async · break · continue 바로 뒤의 줄바꿈 (세미콜론 자동 삽입)', () => {
    differ('function f() { return a; }', 'function f() { return\na; }');
    differ('return a', 'return /*\n*/ a');
    differ('return a', 'return // c\na');
    differ('async function f() {}', 'async\nfunction f() {}');
    differ('l: for (;;) { break l; }', 'l: for (;;) { break\nl; }');
    differ('l: for (;;) { continue l; }', 'l: for (;;) { continue\nl; }');
    differ('function* g() { yield a; }', 'function* g() { yield\na; }');
    differ('throw e;', 'throw\ne;');
  });

  it('TypeScript: 꾸밈말 뒤, as · satisfies · 뒤에 붙는 ! · ++ 앞의 줄바꿈', () => {
    differ('class A { readonly x = 1; }', 'class A { readonly\nx = 1; }');
    differ('class A { private x = 1; }', 'class A { private\nx = 1; }');
    differ('type X = 1;', 'type\nX = 1;');
    differ('declare const x: 1;', 'declare\nconst x: 1;');
    differ('const a = b as C;', 'const a = b\nas C;');
    differ('const a = b satisfies C;', 'const a = b\nsatisfies C;');
    differ('a!.b', 'a\n!.b');
    differ('a++; b', 'a\n++b');
    differ('f<T>(x)', 'f\n<T>(x)');
    differ('const f = (a) => a;', 'const f = (a)\n=> a;');
    differ(
      'type C<T> = T extends U ? 1 : 2;',
      'type C<T> = T\nextends U ? 1 : 2;'
    );
  });

  it('식이 끝나지 않은 곳의 ! · ++ 앞 줄바꿈은 같다 (Prettier 가 연산자 뒤에서 줄을 바꾼 모양)', () => {
    same('a && !b', 'a &&\n!b');
    same('x = ++y', 'x =\n++y');
  });

  it('주석 한 글자, 주석을 더하거나 뺌, 주석 종류', () => {
    differ('// 인사\nx', '// 인사!\nx');
    differ('x', '// 새 주석\nx');
    differ('/* a */ x', '// a\nx');
    differ('/* a */ x', '/*a*/ x');
  });

  it('문자열 안의 공백·글자, 따옴표·역슬래시가 든 문자열의 따옴표 종류', () => {
    differ('f("a b")', 'f("a  b")');
    differ('f("a")', 'f("b")');
    differ('f("it\'s")', "f('it\\'s')");
    differ('f("\\x41")', 'f("A")');
  });

  it('세미콜론, 괄호, 연산자, 숫자 표기, 식별자', () => {
    differ('a;\nb', 'a\nb');
    differ('a = (b)', 'a = b');
    differ('a + +b', 'a ++b');
    differ('20_000', '20000');
    differ('ab', 'a b');
    differ('x', 'y');
  });

  it('[a,,] 처럼 앞이 쉼표인 쉼표, 템플릿 안의 공백, 정규식', () => {
    differ('[a,,]', '[a,]');
    differ('f(,)', 'f()');
    differ('`a ${b}`', '`a  ${b}`');
    differ('/a/g', '/a/');
  });
});

describe('토큰 나누기 (js-tokens)', () => {
  it('생성 결과에는 Invalid 토큰이 @ 말고 없다', () => {
    for (const feature of everyShape) {
      const { body } = splitHeader(generator.feature(feature, project).text);
      const invalid = normalizedPieces(body).filter(
        (p) => p.type === 'Invalid'
      );
      expect(invalid.every((p) => p.text === '@')).toBe(true);
      expect(invalid.length).toBeGreaterThan(0);
    }
  });

  it('버리는 것은 공백 토큰·문자열의 따옴표 한 쌍·끝 쉼표뿐이다: 조각을 이으면 공백을 뺀 원래 글자가 된다', () => {
    // 아래의 간단한 정규식으로 기대값을 만들 수 있는 파일만 (escapes 는 이스케이프한 따옴표가 있어 뺀다)
    for (const feature of everyShape.filter((f) => f.id !== 'escapes')) {
      const { body } = splitHeader(generator.feature(feature, project).text);
      const joined = normalizedPieces(body)
        .map((p) => p.text)
        .join('');
      const squashed = body
        .split('\n')
        .map((line) =>
          line.trimStart().startsWith('//')
            ? line
            : line.replace(/("[^"\\']*"|'[^"\\']*')/g, (s) => s.slice(1, -1))
        )
        .join('\n')
        .replace(/,(\s*[)\]}])/g, '$1')
        .replace(/\s+/g, '');
      expect(joined.replace(/\s+/g, '')).toBe(squashed);
    }
  });

  it('조각의 경계는 종류 이름과 U+0000·U+0001 로 나뉜다', () => {
    expect(hashPieces([{ type: 'IdentifierName', text: 'ab' }])).not.toBe(
      hashPieces([
        { type: 'IdentifierName', text: 'a' },
        { type: 'IdentifierName', text: 'b' },
      ])
    );
    expect(hashPieces([{ type: 'StringLiteral', text: 'a' }])).not.toBe(
      hashPieces([{ type: 'IdentifierName', text: 'a' }])
    );
  });
});

/** 생성 결과 (예제 + 블록 종류 전부 + 난수 기능) */
function samples(count: number) {
  const next = random(42);
  return [
    ...everyShape.map((feature) => generator.feature(feature, project)),
    ...Array.from({ length: count }, (_, i) =>
      generator.feature(randomFeature(next, `p${String(i)}`), project)
    ),
  ];
}

describe('속성: 서식만 바꾼 생성 파일은 여전히 managed', () => {
  it('들여쓰기·공백 늘리기·CRLF·끝 줄바꿈·BOM 을 섞어도 managed', () => {
    const next = random(3);
    for (const file of samples(40)) {
      const [header, body] = [
        file.text.split('\n').slice(0, 4).join('\n'),
        file.text.split('\n').slice(4).join('\n'),
      ];
      let changed = body
        .split('\n')
        .map((line) => {
          // 주석 안의 공백은 주석의 글자다 (바꾸면 modified 가 맞다)
          if (line.trimStart().startsWith('//')) return line;
          const indent = line.match(/^ */)?.[0].length ?? 0;
          const rest = line
            .slice(indent)
            .replace(/ (?=[^"'`]*$)/g, () => (next() < 0.3 ? ' \t ' : ' '));
          return (
            (next() < 0.5 ? '\t'.repeat(indent / 2) : ' '.repeat(indent * 2)) +
            rest
          );
        })
        .join(next() < 0.5 ? '\r\n' : '\n');
      if (next() < 0.5) changed = changed.trimEnd();
      const text = `${next() < 0.5 ? '\ufeff' : ''}${header}\n${changed}`;
      expect(inspect(file.featureId, text, file.sourceHash).state).toBe(
        'managed'
      );
    }
  });

  it('Prettier 로 다른 폭·작은따옴표·끝 쉼표 없음으로 다시 써도 managed (예제 네 개)', async () => {
    for (const feature of examples) {
      const file = generator.feature(feature, project);
      for (const options of [
        { printWidth: 40 },
        { printWidth: 120 },
        { singleQuote: true },
        { trailingComma: 'none' as const },
        { tabWidth: 4, useTabs: true },
        { endOfLine: 'crlf' as const },
      ]) {
        const text = await prettier.format(file.text, {
          parser: 'typescript',
          ...options,
        });
        expect(inspect(file.featureId, text, file.sourceHash).state).toBe(
          'managed'
        );
      }
    }
  });
});

describe('속성: 의미 있는 글자 하나를 넣거나 빼면 항상 덮어쓸 수 없는 상태', () => {
  const MEANINGFUL = [
    ...'aZ0_$;:.=+-*/%!?&|^~<>()[]{}"\'`\\@#',
    '가',
    '\u0000',
    '\u0001',
  ];
  const writable = new Set<string>(WRITABLE_STATES);

  it('아무 자리에 넣기 (끝 쉼표가 되는 쉼표는 무시하는 차이라 넣지 않는다)', () => {
    const next = random(5);
    for (const file of samples(20)) {
      for (let i = 0; i < 60; i++) {
        const at = Math.floor(next() * (file.text.length + 1));
        const char = MEANINGFUL[
          Math.floor(next() * MEANINGFUL.length)
        ] as string;
        const text = file.text.slice(0, at) + char + file.text.slice(at);
        const state = inspect(file.featureId, text, file.sourceHash).state;
        expect([at, char, writable.has(state)]).toEqual([at, char, false]);
      }
    }
  });

  it('공백·쉼표가 아닌 글자 하나 빼기', () => {
    const next = random(6);
    for (const file of samples(20)) {
      // UTF-16 단위로 센다 (slice 와 같은 단위)
      const positions = file.text
        .split('')
        .flatMap((char, i) => (/[\s,]/.test(char) ? [] : [i]));
      for (let i = 0; i < 60; i++) {
        const at = positions[Math.floor(next() * positions.length)] as number;
        const text = file.text.slice(0, at) + file.text.slice(at + 1);
        const state = inspect(file.featureId, text, file.sourceHash).state;
        expect([at, writable.has(state)]).toEqual([at, false]);
      }
    }
  });

  it('파일을 중간에서 자르면(버려진 쪽에 공백 아닌 글자가 있으면) 덮어쓸 수 없다', () => {
    const next = random(8);
    for (const file of samples(20)) {
      for (let i = 0; i < 20; i++) {
        const at = Math.floor(next() * file.text.length);
        const text = file.text.slice(0, at);
        const state = inspect(file.featureId, text, file.sourceHash).state;
        if (/\S/.test(file.text.slice(at))) {
          expect([at, writable.has(state)]).toEqual([at, false]);
        }
      }
    }
  });
});
