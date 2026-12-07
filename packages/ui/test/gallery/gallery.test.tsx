// 부품 모음이 jsdom 에서 오류 없이 그려지고, 서랍 · 저장 전 확인 · 토스트가 이어서 돈다.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Gallery } from './Gallery.tsx';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('부품 모음', () => {
  it('모든 구획을 그린다', () => {
    render(<Gallery />);
    expect(
      screen.getByRole('heading', { level: 2, name: '기능' })
    ).toBeTruthy();
    expect(screen.getByRole('table', { name: '기능 목록' })).toBeTruthy();
    expect(screen.getByRole('group', { name: '실행 상태' })).toBeTruthy();
    expect(screen.getAllByRole('switch').length).toBeGreaterThan(1);
    expect(
      screen.getByRole('region', { name: '이 코드는 GUI로 읽을 수 없습니다' })
    ).toBeTruthy();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(1);
  });

  it('서랍: 바꾸면 "저장 안 됨", 닫으려 하면 묻는다', () => {
    render(<Gallery showToasts={false} />);
    fireEvent.click(
      screen.getAllByRole('button', { name: '기능 만들기' })[0] as HTMLElement
    );
    const drawer = screen.getByRole('dialog', { name: /인사/ });
    fireEvent.click(within(drawer).getByRole('radio', { name: '명령' }));
    expect(within(drawer).getByText('저장 안 됨')).toBeTruthy();
    fireEvent.click(within(drawer).getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: '저장하지 않고 닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('처음부터 창을 연 채로 (화면 찍기용)', () => {
    render(<Gallery initialOpen="modal" />);
    expect(screen.getByRole('dialog', { name: '되돌리기' })).toBeTruthy();
  });
});
