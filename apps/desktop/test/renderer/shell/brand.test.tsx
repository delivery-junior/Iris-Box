import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BrandMark,
  readMark,
  SidebarBrand,
} from '../../../src/renderer/shell/Brand.tsx';
import { APP_VERSION } from '../../../src/renderer/shell/version.ts';

afterEach(cleanup);

const ICON_SVG = readFileSync(
  join(import.meta.dirname, '../../../build/icon.svg'),
  'utf8'
);

describe('readMark — 앱 아이콘 원본(build/icon.svg)의 네모', () => {
  it('원본의 네모를 모두, 색은 토큰으로 읽는다', () => {
    const rects = readMark(ICON_SVG);
    expect(rects.map((r) => r.role)).toEqual([
      'tile',
      'lid',
      'body-top',
      'body-bottom',
      'body-left',
      'body-right',
      'label',
    ]);
    expect(rects[0]).toEqual({
      role: 'tile',
      fill: 'var(--app-ink)',
      x: 0,
      y: 0,
      width: 32,
      height: 32,
    });
    expect(rects[1]?.fill).toBe('var(--app-ink-contrast)');
    expect(rects[6]?.fill).toBe('var(--app-accent)');
    // 원본에 적힌 고정 색(#…)은 쓰지 않는다 — 어두운 테마에서도 토큰을 따른다
    expect(rects.some((r) => r.fill.startsWith('#'))).toBe(false);
  });

  it('모르는 색 이름이나 빠진 속성은 글자색·빈 값으로 둔다', () => {
    expect(readMark('<svg><rect data-color="other" x="2"/></svg>')).toEqual([
      { role: '', fill: 'currentColor', x: 2, y: 0, width: 0, height: 0 },
    ]);
  });
});

describe('SidebarBrand — 사이드바 머리', () => {
  it('아이콘(장식) + 대소문자 그대로의 이름 + 그 아래 앱 판', () => {
    const { container } = render(<SidebarBrand version="1.2.3-rc.4" />);
    const svg = container.querySelector('svg.dj-brand-mark');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('width')).toBe('28');
    expect(svg?.querySelectorAll('rect')).toHaveLength(7);
    expect(screen.getByText('Iris-Box').className).toBe('dj-brand-name');
    expect(screen.getByTestId('app-version').textContent).toBe('v1.2.3-rc.4');
  });

  it('판을 모르면 이름만', () => {
    render(<SidebarBrand />);
    expect(screen.getByText('Iris-Box')).toBeTruthy();
    expect(screen.queryByTestId('app-version')).toBeNull();
  });

  it('BrandMark 는 크기를 받는다', () => {
    const { container } = render(<BrandMark size={24} />);
    expect(container.querySelector('svg')?.getAttribute('height')).toBe('24');
  });
});

describe('APP_VERSION', () => {
  it('빌드 때 넣은 값 (테스트에서는 vitest.config.ts 의 고정 값)', () => {
    expect(APP_VERSION).toBe('0.0.0-test');
  });
});
