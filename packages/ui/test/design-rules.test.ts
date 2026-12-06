// 디자인 규칙 판정 — 규칙마다 "걸리는 예"와 "통과하는 예".
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OPTIONS,
  DESIGN_RULE_ROOTS,
  RULE_IDS,
  RULE_TEXT,
  checkCss,
  checkFiles,
  checkScript,
  contrastRatio,
  definedTokens,
  formatViolation,
  lineAt,
  luminance,
  parseCss,
  parseHex,
  stripCssComments,
  stripScriptComments,
  type RuleId,
  type SourceFile,
} from '../src/design-rules.ts';

const TOKENS = new Set([
  '--app-text',
  '--app-accent',
  '--app-good',
  '--font-sans',
  '--font-mono',
]);
const css = (text: string, isToken = false) =>
  checkCss({ path: 'packages/ui/src/x.css', text }, TOKENS, isToken).map(
    (v) => v.rule
  );
const tsx = (text: string) =>
  checkScript({ path: 'apps/desktop/src/renderer/x.tsx', text }, TOKENS).map(
    (v) => v.rule
  );

describe('규칙 목록', () => {
  it('규칙마다 설명이 있다', () => {
    for (const id of RULE_IDS) expect(RULE_TEXT[id].length).toBeGreaterThan(5);
    expect(DESIGN_RULE_ROOTS).toContain('apps/desktop/src/renderer');
  });
});

describe('주석 지우기 · 줄 번호', () => {
  it('CSS 주석을 같은 길이의 빈칸으로 바꿔 줄 번호를 지킨다', () => {
    const out = stripCssComments('a {}\n/* x\n y */\nb { color: red; }');
    expect(out).not.toContain('x');
    expect(lineAt(out, out.indexOf('b {'))).toBe(4);
  });

  it('TS 주석은 지우고 문자열 안의 // 와 /* 는 그대로 둔다', () => {
    const out = stripScriptComments(
      'const a = \'http://x\'; // #fff\nconst b = "/* no */"; /* #000 */\nconst c = `//t`;'
    );
    expect(out).toContain("'http://x'");
    expect(out).toContain('"/* no */"');
    expect(out).toContain('`//t`');
    expect(out).not.toContain('#fff');
    expect(out).not.toContain('#000');
    expect(out.split('\n')).toHaveLength(3);
  });
});

describe('parseCss', () => {
  it('선언마다 속성·값·줄·선택자·바깥 @ 규칙을 낸다', () => {
    const decls = parseCss(
      "@import './a.css';\n@media (min-width: 1px) {\n  .a,\n  .b {\n    color:  var(--app-text) ;\n  }\n}\n@font-face { font-family: 'X'; }"
    );
    expect(decls).toEqual([
      {
        property: 'color',
        value: 'var(--app-text)',
        line: 5,
        selector: '.a, .b',
        atRules: ['@media (min-width: 1px)'],
      },
      {
        property: 'font-family',
        value: "'X'",
        line: 8,
        selector: '@font-face',
        atRules: ['@font-face'],
      },
    ]);
  });

  it('따옴표 안의 { ; 는 구분자가 아니고, 닫히지 않은 따옴표는 끝까지 간다', () => {
    expect(parseCss(".a::before { content: '{;}'; color: red }")).toHaveLength(
      2
    );
    expect(parseCss(".a { content: 'abc")).toEqual([]);
  });

  it('속성 이름이 아닌 것은 건너뛴다', () => {
    expect(parseCss('.a { 1x: y; }')).toEqual([]);
    expect(parseCss('.a { }')).toEqual([]);
  });

  it('사용자 속성 정의를 모은다', () => {
    expect([
      ...definedTokens([':root { --a: 1; /* --b: 2; */ }', '.x { --c-d: 0 }']),
    ]).toEqual(['--a', '--c-d']);
  });
});

describe('CSS 규칙 — 걸리는 예', () => {
  it('raw-color: 색 값 직접 쓰기 (#, rgb(), hsl(), 이름 색)', () => {
    expect(css('.a { color: #fff; }')).toEqual(['raw-color']);
    expect(css('.a { background: rgba(0, 0, 0, 0.5); }')).toEqual([
      'raw-color',
    ]);
    expect(css('.a { border-color: hsl(0 0% 0%); }')).toEqual(['raw-color']);
    expect(css('.a { color: white; }')).toEqual(['raw-color']);
    // 토큰 파일 안에서는 된다
    expect(css(':root { --x: #fff; --y: rgba(0,0,0,.5) }', true)).toEqual([]);
    // 색이 아닌 속성의 낱말은 색이 아니다
    expect(css('.a { white-space: nowrap; }')).toEqual([]);
  });

  it('radius: 0 이 아닌 모서리. 상태 점의 999px 만 예외', () => {
    expect(css('.a { border-radius: 4px; }')).toEqual(['radius']);
    expect(css('.a { border-top-left-radius: 2px; }')).toEqual(['radius']);
    expect(css('.a { border-radius: 999px; }')).toEqual(['radius']);
    expect(css('.dj-live { border-radius: 50%; }')).toEqual(['radius']);
    expect(css('.dj-live::after { border-radius: 999px; }')).toEqual([]);
    expect(css('.a { border-radius: 0; } .b { border-radius: 0px }')).toEqual(
      []
    );
  });

  it('box-shadow: 허용 목록 밖의 그림자', () => {
    expect(css('.a { box-shadow: 0 8px 24px var(--app-text); }')).toEqual([
      'box-shadow',
    ]);
    expect(css('.a { box-shadow: inset 3px 0 0 var(--app-accent); }')).toEqual(
      []
    );
    expect(
      css('.a:focus { box-shadow: 0 0 0 1px var(--app-accent); }')
    ).toEqual([]);
    expect(css('.a { box-shadow: none; }')).toEqual([]);
  });

  it('accent-status: 상태를 뜻하는 선택자에 주황', () => {
    expect(css('.tone-maint { --tone: var(--app-accent); }')).toEqual([
      'accent-status',
    ]);
    expect(css('.dj-tag-warn { color: var(--app-accent); }')).toEqual([
      'accent-status',
    ]);
    expect(
      css(".x[data-state='error'] { border-color: var(--app-accent); }")
    ).toEqual(['accent-status']);
    expect(
      css('.dj-kicker::before { background: var(--app-accent); }')
    ).toEqual([]);
    expect(css('.dj-tag-good { color: var(--app-good); }')).toEqual([]);
  });

  it('unknown-token: 정의되지 않은 var(--…)', () => {
    expect(css('.a { color: var(--app-texxt); }')).toEqual(['unknown-token']);
    expect(css('.a { color: var(--app-text); }')).toEqual([]);
  });

  it('raw-font: 토큰이 아닌 글꼴 이름 (@font-face 안은 된다)', () => {
    expect(css(".a { font-family: 'Inter', sans-serif; }")).toEqual([
      'raw-font',
    ]);
    expect(css('.a { font: 12px serif; }')).toEqual(['raw-font']);
    expect(
      css(
        '.a { font: inherit; font-family: var(--font-mono), var(--font-sans); }'
      )
    ).toEqual([]);
    expect(
      css(
        ".a { font-family: inherit }  @font-face { font-family: 'Pretendard'; }"
      )
    ).toEqual([]);
  });

  it('remote-url: 바깥 주소에서 글꼴·스타일 받기', () => {
    expect(
      css('@font-face { src: url(https://cdn.example.com/a.woff2); }')
    ).toEqual(['remote-url']);
    expect(
      css(
        "@import url('https://cdn.jsdelivr.net/x.css');\n.a { color: var(--app-text) }"
      )
    ).toEqual(['remote-url']);
    expect(css("@import './tokens.css';")).toEqual([]);
  });
});

describe('TS/TSX 규칙 — 걸리는 예', () => {
  it('raw-color', () => {
    expect(tsx("const c = '#d63f0a';")).toEqual(['raw-color']);
    expect(tsx('<path fill="rgb(0,0,0)" />')).toEqual(['raw-color']);
    // 주석 속의 색은 보지 않는다
    expect(tsx('// #fff\nconst a = 1;')).toEqual([]);
  });

  it('inline-style: style={{…}} 의 색·글꼴·모서리·그림자', () => {
    expect(tsx('<div style={{ color: "red" }} />')).toEqual(['inline-style']);
    expect(tsx("<div style={{ fontFamily: 'X', width: 1 }} />")).toEqual([
      'inline-style',
    ]);
    expect(tsx('<div style={{\n  borderRadius: 0,\n}} />')).toEqual([
      'inline-style',
    ]);
    expect(tsx('<div style={{ width: `${p}%`, height: 2 }} />')).toEqual([]);
    // 닫히지 않은 객체도 끝까지 본다
    expect(tsx('<div style={{ background: x')).toEqual(['inline-style']);
  });

  it('radius · box-shadow · unknown-token · css-location', () => {
    expect(tsx("const s = { borderRadius: '6px' };")).toEqual(['radius']);
    expect(tsx("const s = 'border-radius: 0';")).toEqual([]);
    expect(tsx("const s = { boxShadow: 'none' };")).toEqual(['box-shadow']);
    expect(tsx("const s = 'var(--nope)';")).toEqual(['unknown-token']);
    expect(tsx("const s = 'var(--app-text)';")).toEqual([]);
    expect(tsx('return <style>{css}</style>;')).toEqual(['css-location']);
  });

  it('accent-status: 상태 자리에 accent', () => {
    expect(tsx('<Tag tone="accent">x</Tag>')).toEqual(['accent-status']);
    expect(tsx("const t = { level: 'accent' };")).toEqual(['accent-status']);
    expect(tsx('<div data-level="accent" />')).toEqual(['accent-status']);
    expect(tsx('<span className="dj-tag dj-tag-accent" />')).toEqual([
      'accent-status',
    ]);
    expect(tsx('<Button variant="accent" />')).toEqual([]);
  });

  it('remote-url: 바깥 글꼴·CSS', () => {
    expect(tsx("import 'https://cdn.example.com/a.css';")).toEqual([
      'remote-url',
    ]);
    expect(tsx("const docs = 'https://github.com/x/y';")).toEqual([]);
  });
});

describe('checkFiles', () => {
  const files: SourceFile[] = [
    { path: 'packages/ui/src/tokens.css', text: ':root { --app-text: #111; }' },
    {
      path: 'packages/ui/src/base.css',
      text: '.a { color: var(--app-text); }',
    },
    { path: 'apps/desktop/src/renderer/x.css', text: '.a {}' },
    {
      path: 'apps/desktop/src/renderer/A.tsx',
      text: '<p className="a" style={{ color: x }} />',
    },
    { path: 'packages/ui/src/design-rules.ts', text: "'box-shadow'" },
    { path: 'packages/ui/src/fonts/a.woff2', text: '#fff' },
  ];

  it('토큰 파일 · CSS 위치 · 스크립트 · 건너뛸 파일을 나눠 본다', () => {
    const found = checkFiles(files);
    expect(found.map((v) => `${v.path}:${v.rule}`)).toEqual([
      'apps/desktop/src/renderer/x.css:css-location',
      'apps/desktop/src/renderer/A.tsx:inline-style',
    ]);
    expect(DEFAULT_OPTIONS.tokenFile).toBe('packages/ui/src/tokens.css');
  });

  it('토큰은 cssRoot 안의 CSS 만 정의할 수 있다', () => {
    const found = checkFiles([
      { path: 'apps/x.css', text: ':root { --mine: 1 }' },
      { path: 'apps/A.tsx', text: "const a = 'var(--mine)';" },
    ]);
    expect(found.map((v) => v.rule)).toEqual(['css-location', 'unknown-token']);
  });

  it('사람이 읽는 한 줄', () => {
    const [v] = checkFiles([{ path: 'a.tsx', text: "\nconst c = '#fff';" }]);
    expect(formatViolation(v as never)).toBe(
      `a.tsx:2 [raw-color] ${RULE_TEXT['raw-color' as RuleId]}\n    const c = '#fff';`
    );
  });
});

describe('글자 대비', () => {
  it('#rgb · #rrggbb 를 읽고 그 밖은 오류', () => {
    expect(parseHex('#fff')).toEqual([255, 255, 255]);
    expect(parseHex(' #D63F0A ')).toEqual([214, 63, 10]);
    expect(() => parseHex('rgba(0,0,0,1)')).toThrow('#rgb');
  });

  it('WCAG 휘도와 대비', () => {
    expect(luminance('#000')).toBe(0);
    expect(luminance('#fff')).toBe(1);
    expect(luminance('#010101')).toBeCloseTo(0.0003, 4); // 어두운 끝의 직선 구간
    expect(contrastRatio('#000', '#fff')).toBe(21);
    expect(contrastRatio('#fff', '#000')).toBe(21);
  });
});
