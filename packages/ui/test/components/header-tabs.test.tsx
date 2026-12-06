import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SegmentedTabs,
  TabHeader,
  TabHeaderRefreshButton,
  type SegmentedTabItem,
} from '@iris-box/ui/components';
import { arrowTarget, cx } from '../../src/components/util.ts';

afterEach(cleanup);

describe('TabHeader', () => {
  it('제목 · 뱃지 · 설명 · 버튼 · 아래 줄', () => {
    render(
      <TabHeader
        title="기능"
        titleHint="Studio 기능"
        badges={<span>기능 5개</span>}
        description="설명"
        actions={<button type="button">기능 만들기</button>}
        footer={<p>아래 줄</p>}
        className="x"
      />
    );
    const heading = screen.getByRole('heading', { level: 2, name: '기능' });
    expect(heading.getAttribute('title')).toBe('Studio 기능');
    expect(heading.closest('header')?.className).toBe('dj-card dj-tabhead x');
    expect(screen.getByText('설명').className).toBe('dj-tabhead-desc');
    expect(
      screen.getByRole('button', { name: '기능 만들기' }).parentElement
        ?.className
    ).toBe('dj-tabhead-actions');
    expect(screen.getByText('아래 줄').parentElement?.className).toBe(
      'dj-tabhead-foot'
    );
  });

  it('제목만 있으면 나머지 자리를 그리지 않는다', () => {
    const { container } = render(<TabHeader title="홈" />);
    expect(
      container.querySelector(
        '.dj-tabhead-desc, .dj-tabhead-actions, .dj-tabhead-foot'
      )
    ).toBeNull();
  });
});

describe('TabHeaderRefreshButton', () => {
  it('아이콘만 있는 36px 네모, 이름은 "새로고침"', () => {
    const onClick = vi.fn();
    render(<TabHeaderRefreshButton onClick={onClick} />);
    const button = screen.getByRole('button', { name: '새로고침' });
    expect(button.className).toBe('dj-btn dj-btn-line dj-btn-icon');
    expect(button.getAttribute('title')).toBe('새로고침');
    expect(button.hasAttribute('aria-busy')).toBe(false);
    expect(button.querySelector('svg')?.getAttribute('class')).toBeNull();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('도는 동안은 누를 수 없다', () => {
    render(
      <TabHeaderRefreshButton
        onClick={() => undefined}
        spinning
        label="다시 읽기"
      />
    );
    const button = screen.getByRole('button', { name: '다시 읽기' });
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.querySelector('svg')?.getAttribute('class')).toBe('dj-spin');
    cleanup();
    render(<TabHeaderRefreshButton onClick={() => undefined} disabled />);
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
  });
});

const ITEMS: SegmentedTabItem<'a' | 'b' | 'c'>[] = [
  { value: 'a', label: '언제', panelId: 'p-a' },
  { value: 'b', label: '조건', invalid: true },
  { value: 'c', label: '동작' },
];

function Tabs({ initial }: { initial: 'a' | 'b' | 'c' | 'z' }) {
  const [value, setValue] = useState(initial);
  return (
    <SegmentedTabs
      label="구획"
      value={value as 'a'}
      onChange={setValue}
      items={ITEMS}
      className="x"
    />
  );
}

describe('SegmentedTabs', () => {
  it('tablist / tab + aria-selected, 고른 탭만 Tab 으로 들어간다', () => {
    render(<Tabs initial="a" />);
    const list = screen.getByRole('tablist', { name: '구획' });
    expect(list.className).toBe('dj-tab-bar x');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    expect(tabs[0]?.getAttribute('aria-controls')).toBe('p-a');
  });

  it('고칠 곳이 있는 탭은 점과 글자로 알린다', () => {
    render(<Tabs initial="a" />);
    const tab = screen.getByRole('tab', { name: /조건/ });
    expect(tab.textContent).toBe('조건고칠 곳 있음');
    expect(
      tab.querySelector('.dj-live.dj-live-bad')?.getAttribute('aria-hidden')
    ).toBe('true');
  });

  it('누르거나 화살표 · Home · End 로 옮기고 포커스도 따라간다', () => {
    render(<Tabs initial="a" />);
    const tabs = () => screen.getAllByRole('tab');
    fireEvent.click(tabs()[1] as HTMLElement);
    expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs()[1] as HTMLElement, { key: 'ArrowRight' });
    expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[2]);
    fireEvent.keyDown(tabs()[2] as HTMLElement, { key: 'ArrowRight' });
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs()[0] as HTMLElement, { key: 'ArrowLeft' });
    expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs()[2] as HTMLElement, { key: 'Home' });
    expect(tabs()[0]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs()[0] as HTMLElement, { key: 'End' });
    expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs()[2] as HTMLElement, { key: 'a' });
    expect(tabs()[2]?.getAttribute('aria-selected')).toBe('true');
  });

  it('고른 값이 목록에 없으면 첫 탭으로 들어온다', () => {
    render(<Tabs initial="z" />);
    expect(screen.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([
      0, -1, -1,
    ]);
  });
});

describe('util', () => {
  it('arrowTarget 은 위아래 화살표도 받는다', () => {
    expect(arrowTarget('ArrowDown', 0, 3)).toBe(1);
    expect(arrowTarget('ArrowUp', 0, 3)).toBe(2);
    expect(arrowTarget('Enter', 0, 3)).toBeNull();
    expect(cx('a', false, null, undefined, 'b')).toBe('a b');
  });
});
