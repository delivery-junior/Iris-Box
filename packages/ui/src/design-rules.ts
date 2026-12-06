// "배차 전표" 디자인 규칙 판정 — scripts/check-design-rules.mjs 가 파일을 읽어 여기에 넘긴다.
// 규칙의 원천: docs/ARCHITECTURE.md "디자인 규칙 지키기", docs/STUDIO.md 7장.
// 파일 시스템을 모르는 순수 함수만 둔다(화면에서도 돌 수 있게, 그리고 커버리지 대상이 되게).
//
// 글자를 찾는 단순한 검사다. 주석은 빼고 보지만, 값을 변수에 담아 넘기면(style={s}) 따라가지 못한다 —
// 실수로 들어오는 것을 막는 문이지 검토를 대신하지 않는다.

export const RULE_IDS = [
  'raw-color',
  'inline-style',
  'radius',
  'box-shadow',
  'unknown-token',
  'accent-status',
  'raw-font',
  'remote-url',
  'css-location',
] as const;
export type RuleId = (typeof RULE_IDS)[number];

/** 규칙마다 한 줄 설명 (검사 결과에 함께 나온다) */
export const RULE_TEXT: Record<RuleId, string> = {
  'raw-color':
    '색 값을 직접 쓰지 않습니다. tokens.css 의 var(--app-…) 를 씁니다',
  'inline-style':
    'style={{…}} 에 색·글꼴·모서리·그림자를 넣지 않습니다. dj-* 클래스를 씁니다',
  radius:
    '모서리는 각지게(0). 둥근 것은 상태 점(.dj-live)의 999px 하나뿐입니다',
  'box-shadow':
    '그림자 대신 1px 헤어라인을 씁니다 (허용: 입력 칸 포커스 테두리, 지금 위치 막대)',
  'unknown-token': '토큰에 없는 var(--…) 입니다',
  'accent-status':
    '주황(--app-accent)은 상태색이 아닙니다. 상태는 good / warn / bad 뿐입니다',
  'raw-font':
    '글꼴은 var(--font-sans) / var(--font-mono) 로만 씁니다 (@font-face 밖)',
  'remote-url': '글꼴·스타일을 바깥 주소(CDN)에서 받지 않습니다. 앱에 넣습니다',
  'css-location':
    'CSS 는 packages/ui/src 에만 둡니다 (화면 폴더에 .css · <style> 금지)',
};

export interface SourceFile {
  /** 저장소 기준 경로, / 로 나눔 */
  path: string;
  text: string;
}

export interface Violation {
  rule: RuleId;
  path: string;
  line: number;
  detail: string;
}

/** 둥근 모서리를 쓸 수 있는 선택자 (상태 점) */
export const ROUND_SELECTOR = /\.dj-live\b/;
/** 그 선택자에서 쓸 수 있는 둥근 값 */
export const ROUND_VALUES = ['999px'];
/** box-shadow 로 쓸 수 있는 값: 없음, 입력 칸 포커스 1px 테두리(kochat-web auth-input), 지금 위치 3px 막대 */
export const SHADOW_ALLOWED = [
  'none',
  '0 0 0 1px var(--app-accent)',
  'inset 3px 0 0 var(--app-accent)',
];

const HEX =
  /(?:^|[\s,(:='"`])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/;
const COLOR_FN = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i;
const NAMED_COLOR =
  /\b(?:white|black|red|green|blue|orange|yellow|gray|grey|purple|pink)\b/i;
const COLOR_PROP = /color|background|border|outline|fill|stroke|shadow/i;
const VAR_REF = /var\(\s*(--[\w-]+)/g;
const ZERO = /^0(?:px|rem|em|%)?$/;
const REMOTE = /(?:https?:)?\/\/[\w.-]+\.[a-z]{2,}\/[^\s'")]*/i;
const ACCENT = /var\(\s*--app-accent/;
/** 상태를 뜻하는 선택자 낱말 */
const STATUS_WORD =
  /(?:^|[-_.\s[='"])(?:good|warn|warning|bad|ok|error|danger|success|fail|failed|status|tone|state|level)(?=$|[-_\s\]'":.,)>+~])/i;
const FONT_VALUE =
  /^(?:inherit|var\(--font-[a-z]+\)(?:\s*,\s*var\(--font-[a-z]+\))*)$/;

/** 0 부터가 아니라 1 부터 센 줄 번호 */
export function lineAt(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

/** 지운 글자를 같은 길이의 빈칸으로 (줄 번호가 그대로 남게) */
function blank(match: string): string {
  return match.replace(/[^\n]/g, ' ');
}

/** CSS 주석을 지운다 */
export function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, blank);
}

/** TS/TSX 주석을 지운다 (한 줄 안의 문자열은 건드리지 않는다) */
export function stripScriptComments(code: string): string {
  return code.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match: string, str: string | undefined) => (str ? match : blank(match))
  );
}

/** CSS 에서 정의한 사용자 속성(--이름) */
export function definedTokens(cssTexts: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const css of cssTexts) {
    for (const m of stripCssComments(css).matchAll(/(--[\w-]+)\s*:/g)) {
      names.add(m[1] as string);
    }
  }
  return names;
}

export interface CssDeclaration {
  property: string;
  value: string;
  line: number;
  /** 가장 가까운 규칙 선택자 (@ 규칙 바로 안이면 그 @ 줄) */
  selector: string;
  /** 바깥 @ 규칙들 (@media …, @font-face) */
  atRules: string[];
}

/** 아주 작은 CSS 읽기: 선언마다 속성·값·줄·선택자 */
export function parseCss(css: string): CssDeclaration[] {
  const text = stripCssComments(css);
  const out: CssDeclaration[] = [];
  const stack: string[] = [];
  let start = 0;

  const declaration = (end: number) => {
    const raw = text.slice(start, end);
    const colon = raw.indexOf(':');
    if (stack.length === 0 || colon === -1) return;
    const property = raw.slice(0, colon).trim().toLowerCase();
    if (!/^-{0,2}[a-z][\w-]*$/.test(property)) return;
    const offset = start + raw.length - raw.trimStart().length;
    const rules = stack.filter((p) => !p.startsWith('@'));
    out.push({
      property,
      value: raw
        .slice(colon + 1)
        .trim()
        .replace(/\s+/g, ' '),
      line: lineAt(text, offset),
      selector: rules[rules.length - 1] ?? (stack[stack.length - 1] as string),
      atRules: stack.filter((p) => p.startsWith('@')),
    });
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const close = text.indexOf(ch, i + 1);
      i = close === -1 ? text.length : close;
    } else if (ch === '{') {
      stack.push(text.slice(start, i).trim().replace(/\s+/g, ' '));
      start = i + 1;
    } else if (ch === '}') {
      declaration(i);
      stack.pop();
      start = i + 1;
    } else if (ch === ';') {
      declaration(i);
      start = i + 1;
    }
  }
  return out;
}

function violation(
  rule: RuleId,
  path: string,
  line: number,
  detail: string
): Violation {
  return { rule, path, line, detail };
}

/** CSS 한 파일. 색 값은 토큰 파일 안에서만 쓸 수 있다 */
export function checkCss(
  file: SourceFile,
  tokens: ReadonlySet<string>,
  isTokenFile: boolean
): Violation[] {
  const found: Violation[] = [];
  const add = (rule: RuleId, d: CssDeclaration) =>
    found.push(
      violation(
        rule,
        file.path,
        d.line,
        `${d.selector} { ${d.property}: ${d.value} }`
      )
    );

  for (const d of parseCss(file.text)) {
    const { property, value, selector } = d;
    const inFontFace = d.atRules.some((a) => a.startsWith('@font-face'));
    if (
      !isTokenFile &&
      (HEX.test(value) ||
        COLOR_FN.test(value) ||
        (COLOR_PROP.test(property) && NAMED_COLOR.test(value)))
    ) {
      add('raw-color', d);
    }
    if (/^border(?:-(?:top|bottom)-(?:left|right))?-radius$/.test(property)) {
      const round =
        ROUND_VALUES.includes(value) && ROUND_SELECTOR.test(selector);
      if (!ZERO.test(value) && !round) add('radius', d);
    }
    if (property === 'box-shadow' && !SHADOW_ALLOWED.includes(value)) {
      add('box-shadow', d);
    }
    if (ACCENT.test(value) && STATUS_WORD.test(selector)) {
      add('accent-status', d);
    }
    for (const m of value.matchAll(VAR_REF)) {
      if (!tokens.has(m[1] as string)) add('unknown-token', d);
    }
    if (
      !inFontFace &&
      ((property === 'font-family' && !FONT_VALUE.test(value)) ||
        (property === 'font' && value !== 'inherit'))
    ) {
      add('raw-font', d);
    }
    if (REMOTE.test(value)) add('remote-url', d);
  }
  // @import url(https://…) 처럼 선언 밖에 있는 바깥 주소
  const text = stripCssComments(file.text);
  for (const m of text.matchAll(/@import[^;]*;/g)) {
    if (REMOTE.test(m[0])) {
      found.push(
        violation(
          'remote-url',
          file.path,
          lineAt(text, m.index as number),
          m[0]
        )
      );
    }
  }
  return found;
}

/** style={{ … }} 안에 쓰면 안 되는 키 (색·글꼴·모서리·그림자) */
const STYLE_KEYS =
  /(?:^|[{,\s])['"]?(color|background(?:Color|Image)?|border(?:Top|Right|Bottom|Left)?(?:Color)?|outline(?:Color)?|fill|stroke|caretColor|accentColor|font(?:Family|Size|Weight)?|borderRadius|boxShadow|textShadow)['"]?\s*:/g;

/** 여는 중괄호 위치부터 짝이 맞는 닫는 중괄호까지 */
function balancedObject(code: string, open: number): string {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) return code.slice(open, i + 1);
  }
  return code.slice(open);
}

/** TS / TSX 한 파일 (화면 코드와 부품) */
export function checkScript(
  file: SourceFile,
  tokens: ReadonlySet<string>
): Violation[] {
  const found: Violation[] = [];
  const code = stripScriptComments(file.text);
  const lines = code.split('\n');
  const add = (rule: RuleId, line: number, detail: string) =>
    found.push(violation(rule, file.path, line, detail.trim()));

  lines.forEach((text, i) => {
    const line = i + 1;
    if (HEX.test(text) || COLOR_FN.test(text)) add('raw-color', line, text);
    const radius = /border-?radius['"]?\s*:\s*['"]?([^,;}'"\s]+)/i.exec(text);
    if (radius && !ZERO.test(radius[1] as string)) add('radius', line, text);
    if (/box-?shadow/i.test(text)) add('box-shadow', line, text);
    for (const m of text.matchAll(VAR_REF)) {
      if (!tokens.has(m[1] as string)) add('unknown-token', line, text);
    }
    if (
      /\b(?:tone|level)\s*[=:]\s*\{?\s*['"`]accent['"`]/.test(text) ||
      /data-level\s*=\s*['"]accent['"]/.test(text) ||
      /\bdj-(?:tag|toast|meter|live|kpi)-accent\b/.test(text)
    ) {
      add('accent-status', line, text);
    }
    if (/\.(?:woff2?|ttf|otf|css)\b/.test(text) && REMOTE.test(text)) {
      add('remote-url', line, text);
    }
    if (/<style[\s>]/.test(text)) add('css-location', line, text);
  });

  for (const m of code.matchAll(/style=\{\{/g)) {
    const at = (m.index as number) + 'style={'.length;
    const object = balancedObject(code, at);
    for (const key of object.matchAll(STYLE_KEYS)) {
      add(
        'inline-style',
        lineAt(code, at + (key.index as number)),
        `style 의 ${key[1] as string}`
      );
    }
  }
  return found;
}

export interface CheckOptions {
  /** 색 값을 직접 쓸 수 있는 유일한 파일 */
  tokenFile: string;
  /** CSS 를 둘 수 있는 유일한 폴더 (끝에 /) */
  cssRoot: string;
  /** 보지 않는 파일. 이 판정 파일 자신뿐이다 — 규칙의 글자(box-shadow, var(--…))를 정의하느라 담고 있다 */
  skip: readonly string[];
}

/** 검사하는 폴더 (저장소 기준). 화면 폴더에 CSS 가 있으면 css-location 으로 걸린다 */
export const DESIGN_RULE_ROOTS = [
  'packages/ui/src',
  'packages/ui/test/gallery',
  'apps/desktop/src/renderer',
] as const;

export const DEFAULT_OPTIONS: CheckOptions = {
  tokenFile: 'packages/ui/src/tokens.css',
  cssRoot: 'packages/ui/src/',
  skip: ['packages/ui/src/design-rules.ts'],
};

const STYLESHEET = /\.(?:css|scss|sass|less)$/;
const SCRIPT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs)$/;

/** 여러 파일을 한 번에. 토큰은 cssRoot 안의 모든 CSS 가 정의한 것 */
export function checkFiles(
  files: readonly SourceFile[],
  options: CheckOptions = DEFAULT_OPTIONS
): Violation[] {
  const tokens = definedTokens(
    files
      .filter(
        (f) => STYLESHEET.test(f.path) && f.path.startsWith(options.cssRoot)
      )
      .map((f) => f.text)
  );
  const found: Violation[] = [];
  for (const file of files) {
    if (options.skip.includes(file.path)) continue;
    if (STYLESHEET.test(file.path)) {
      if (!file.path.startsWith(options.cssRoot)) {
        found.push(
          violation('css-location', file.path, 1, '이 폴더에 CSS 파일')
        );
      } else {
        found.push(...checkCss(file, tokens, file.path === options.tokenFile));
      }
    } else if (SCRIPT.test(file.path)) {
      found.push(...checkScript(file, tokens));
    }
  }
  return found;
}

/** 사람이 읽는 한 줄 */
export function formatViolation(v: Violation): string {
  return `${v.path}:${v.line} [${v.rule}] ${RULE_TEXT[v.rule]}\n    ${v.detail}`;
}

// ── 글자 대비 (WCAG 2.x) ──

/** #rgb / #rrggbb → [r, g, b] (0~255). 그 밖의 값은 오류 */
export function parseHex(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`#rgb 나 #rrggbb 가 아닙니다: ${hex}`);
  const h =
    (m[1] as string).length === 3
      ? (m[1] as string).replace(/./g, (c) => c + c)
      : (m[1] as string);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

/** 상대 휘도 */
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 두 색의 대비 (1 ~ 21) */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
