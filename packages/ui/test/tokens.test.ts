// 토큰 값이 kochat-web(= 뼈대)의 값에서 바뀌지 않았는지, 그리고 글자 대비가 두 테마 모두 WCAG AA 인지.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, parseCss } from '../src/design-rules.ts';

const tokensCss = readFileSync(
  join(import.meta.dirname, '../src/tokens.css'),
  'utf8'
);

function block(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of parseCss(tokensCss)) {
    if (d.selector === selector && d.property.startsWith('--'))
      out[d.property] = d.value;
  }
  return out;
}

const light = block(':root');
const darkSystem = block(":root:not([data-theme='light'])");
const darkChosen = block(":root[data-theme='dark']");

// kochat-web src/app/globals.css 의 :root / .dark 값 (2026-12-07 에 옮겨 적음). 이 표를 고치는 PR 은 따로 검토한다.
const KOCHAT_LIGHT = {
  '--app-bg': '#f9f7f3',
  '--app-surface': '#ffffff',
  '--app-surface-muted': '#fbfaf7',
  '--app-border': '#e7e3dc',
  '--app-border-strong': '#d3cdc3',
  '--app-text': '#1a1815',
  '--app-text-muted': '#6b665e',
  '--app-accent': '#d63f0a',
  '--app-accent-hover': '#b93407',
  '--app-accent-soft': '#fdeee6',
  '--app-grid': 'rgba(26, 24, 21, 0.035)',
  '--app-ink': '#1a1815',
  '--app-ink-contrast': '#f6f3ee',
  '--app-good': '#0f7a4d',
  '--app-warn': '#a15c00',
  '--app-bad': '#c81e1e',
};
const KOCHAT_DARK = {
  '--app-bg': '#1c1b19',
  '--app-surface': '#262422',
  '--app-surface-muted': '#2e2c29',
  '--app-border': '#45413c',
  '--app-border-strong': '#5c5751',
  '--app-text': '#ebe7e0',
  '--app-text-muted': '#b3ada5',
  '--app-accent': '#ea5413',
  '--app-accent-hover': '#f56a2c',
  '--app-accent-soft': 'rgba(234, 84, 19, 0.14)',
  '--app-grid': 'rgba(255, 255, 255, 0.04)',
  '--app-ink': '#ebe7e0',
  '--app-ink-contrast': '#1a1815',
  '--app-good': '#3ecf8e',
  '--app-warn': '#f0a63a',
  '--app-bad': '#f87171',
};

describe('토큰 값', () => {
  it('kochat-web 의 값 그대로다 (밝은 · 어두운)', () => {
    expect(light).toMatchObject(KOCHAT_LIGHT);
    expect(darkSystem).toMatchObject(KOCHAT_DARK);
  });

  it('시스템 어두움과 고른 어두움은 같은 값이다', () => {
    expect(darkChosen).toEqual(darkSystem);
  });

  it('이 저장소가 더한 토큰은 주황 위 글자 · 덮개 · 글꼴뿐이다', () => {
    const added = Object.keys(light).filter((k) => !(k in KOCHAT_LIGHT));
    expect(added).toEqual([
      '--app-on-accent',
      '--app-scrim',
      '--font-sans',
      '--font-mono',
    ]);
    expect(Object.keys(darkSystem).filter((k) => !(k in KOCHAT_DARK))).toEqual([
      '--app-on-accent',
    ]);
    expect(light['--font-sans']?.startsWith("'Pretendard'")).toBe(true);
    expect(light['--font-mono']?.startsWith("'JetBrains Mono'")).toBe(true);
  });
});

describe('글자 대비 (WCAG AA: 글자 4.5:1, 글자 아닌 표시 3:1)', () => {
  const themes = { 밝은: light, 어두운: darkSystem };
  const TEXT_PAIRS: [string, string][] = [
    ['--app-text', '--app-bg'],
    ['--app-text', '--app-surface'],
    ['--app-text', '--app-surface-muted'],
    ['--app-text-muted', '--app-bg'],
    ['--app-text-muted', '--app-surface'],
    ['--app-text-muted', '--app-surface-muted'],
    ['--app-good', '--app-surface'],
    ['--app-good', '--app-bg'],
    ['--app-warn', '--app-surface'],
    ['--app-warn', '--app-bg'],
    ['--app-warn', '--app-surface-muted'],
    ['--app-bad', '--app-surface'],
    ['--app-bad', '--app-bg'],
    ['--app-ink-contrast', '--app-ink'],
    ['--app-on-accent', '--app-accent'],
  ];
  // 포커스 고리 · 구획 머리 선 · 지금 위치 막대 (글자가 아니다)
  const MARK_PAIRS: [string, string][] = [
    ['--app-accent', '--app-bg'],
    ['--app-accent', '--app-surface'],
    ['--app-ink', '--app-bg'],
  ];

  for (const [name, t] of Object.entries(themes)) {
    it(`${name} 테마`, () => {
      const low: string[] = [];
      for (const [fg, bg] of TEXT_PAIRS) {
        const r = contrastRatio(t[fg] as string, t[bg] as string);
        if (r < 4.5) low.push(`${fg} / ${bg} = ${r.toFixed(2)}`);
      }
      for (const [fg, bg] of MARK_PAIRS) {
        const r = contrastRatio(t[fg] as string, t[bg] as string);
        if (r < 3) low.push(`${fg} / ${bg} = ${r.toFixed(2)}`);
      }
      expect(low).toEqual([]);
    });
  }

  it('어두운 테마에서 주황 위 흰 글자는 모자라서 잉크색을 쓴다 (kochat-web 과 다른 한 곳)', () => {
    expect(contrastRatio('#ffffff', KOCHAT_DARK['--app-accent'])).toBeLessThan(
      4.5
    );
    expect(darkSystem['--app-on-accent']).toBe('#1a1815');
  });
});
