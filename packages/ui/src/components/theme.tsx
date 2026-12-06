// 테마 세 가지: 시스템(기본) → 밝게 → 어둡게. status.jr.delivery 의 테마 버튼과 같은 순서·모양.
// <html data-theme="light|dark"> 가 있으면 시스템 설정보다 앞선다(tokens.css). "시스템" 은 속성을 지운다.
import { useCallback, useEffect, useState } from 'react';
import { Icon } from './icons.tsx';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABEL: Record<Theme, string> = {
  system: '시스템',
  light: '밝게',
  dark: '어둡게',
};

/** 테마 버튼을 누를 때 다음 것 */
export function nextTheme(theme: Theme): Theme {
  return THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] as Theme;
}

/** 문서 뿌리에 테마를 건다 */
export function applyTheme(theme: Theme, root: HTMLElement): void {
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
}

export function isTheme(value: unknown): value is Theme {
  return (THEMES as readonly unknown[]).includes(value);
}

export const THEME_STORAGE_KEY = 'iris-box.theme';

export interface ThemeStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * 고른 테마를 저장하고 문서에 건다. 저장소·뿌리는 주입할 수 있다(기본은 localStorage 와 <html>).
 * 저장된 값이 이상하면 "시스템".
 */
export function useTheme(
  store: ThemeStore = window.localStorage,
  root: HTMLElement = document.documentElement
): [Theme, (theme: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => {
    const saved = store.getItem(THEME_STORAGE_KEY);
    return isTheme(saved) ? saved : 'system';
  });
  useEffect(() => {
    applyTheme(theme, root);
  }, [theme, root]);
  const setTheme = useCallback(
    (next: Theme) => {
      store.setItem(THEME_STORAGE_KEY, next);
      setThemeState(next);
    },
    [store]
  );
  return [theme, setTheme];
}

/** 위 막대의 테마 버튼 — 누를 때마다 시스템 → 밝게 → 어둡게 */
export function ThemeToggle({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (theme: Theme) => void;
}) {
  const icon =
    theme === 'system' ? 'system' : theme === 'light' ? 'sun' : 'moon';
  return (
    <button
      type="button"
      className="dj-theme"
      onClick={() => onChange(nextTheme(theme))}
      aria-label={`화면 테마: ${THEME_LABEL[theme]} (누르면 ${THEME_LABEL[nextTheme(theme)]})`}
    >
      <Icon name={icon} />
      <span aria-hidden="true">{THEME_LABEL[theme]}</span>
    </button>
  );
}
