import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  THEMES,
  THEME_STORAGE_KEY,
  ThemeToggle,
  applyTheme,
  isTheme,
  nextTheme,
  useTheme,
  type ThemeStore,
} from '@iris-box/ui/components';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

function memoryStore(
  initial: Record<string, string> = {}
): ThemeStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => void (data[k] = v),
  };
}

describe('테마', () => {
  it('시스템 → 밝게 → 어둡게 → 시스템', () => {
    expect(THEMES).toEqual(['system', 'light', 'dark']);
    expect(
      ['system', 'light', 'dark'].map((t) => nextTheme(t as 'system'))
    ).toEqual(['light', 'dark', 'system']);
    expect(isTheme('dark')).toBe(true);
    expect(isTheme('blue')).toBe(false);
  });

  it('applyTheme: 시스템이면 속성을 지운다', () => {
    const root = document.createElement('html');
    applyTheme('dark', root);
    expect(root.getAttribute('data-theme')).toBe('dark');
    applyTheme('system', root);
    expect(root.hasAttribute('data-theme')).toBe(false);
  });

  it('useTheme: 저장된 값을 읽고, 바꾸면 저장하고 뿌리에 건다', () => {
    const store = memoryStore({ [THEME_STORAGE_KEY]: 'light' });
    const root = document.createElement('html');
    const { result } = renderHook(() => useTheme(store, root));
    expect(result.current[0]).toBe('light');
    expect(root.getAttribute('data-theme')).toBe('light');
    act(() => result.current[1]('dark'));
    expect(result.current[0]).toBe('dark');
    expect(store.data[THEME_STORAGE_KEY]).toBe('dark');
    expect(root.getAttribute('data-theme')).toBe('dark');
  });

  it('useTheme: 기본은 localStorage 와 <html>, 이상한 값이면 시스템', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'neon');
    document.documentElement.setAttribute('data-theme', 'dark');
    const { result } = renderHook(() => useTheme());
    expect(result.current[0]).toBe('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    act(() => result.current[1]('light'));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('ThemeToggle: 지금 것과 다음 것을 이름으로 알리고 아이콘이 바뀐다', () => {
    const seen: string[] = [];
    for (const theme of THEMES) {
      render(<ThemeToggle theme={theme} onChange={(t) => seen.push(t)} />);
      const button = screen.getByRole('button');
      expect(button.className).toBe('dj-theme');
      seen.push(button.getAttribute('aria-label') as string);
      seen.push(
        [...button.querySelectorAll('svg *')].map((e) => e.tagName).join()
      );
      fireEvent.click(button);
      cleanup();
    }
    expect(seen.filter((_, i) => i % 3 === 0)).toEqual([
      '화면 테마: 시스템 (누르면 밝게)',
      '화면 테마: 밝게 (누르면 어둡게)',
      '화면 테마: 어둡게 (누르면 시스템)',
    ]);
    expect(seen.filter((_, i) => i % 3 === 2)).toEqual([
      'light',
      'dark',
      'system',
    ]);
    expect(new Set(seen.filter((_, i) => i % 3 === 1)).size).toBe(3);
  });
});
