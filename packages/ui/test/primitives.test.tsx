import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BUTTON_VARIANTS,
  Button,
  Card,
  Kicker,
  TONES,
  Tag,
} from '@iris-box/ui';

afterEach(cleanup);

describe('Tag', () => {
  it('기본은 중립이고 상태색은 good / warn / bad 뿐이다', () => {
    render(<Tag>대기</Tag>);
    expect(screen.getByText('대기').className).toBe('dj-tag');
    expect(TONES).toEqual(['neutral', 'good', 'warn', 'bad']);
    // 주황(accent)은 상태색이 아니다
    expect((TONES as readonly string[]).includes('accent')).toBe(false);
  });

  it('상태에 따라 클래스를 붙이고 받은 속성을 넘긴다', () => {
    render(
      <Tag tone="warn" className="extra" title="직접 수정됨">
        직접 수정됨
      </Tag>
    );
    const tag = screen.getByTitle('직접 수정됨');
    expect(tag.className).toBe('dj-tag dj-tag-warn extra');
  });
});

describe('Kicker', () => {
  it('구획 머리글 클래스를 쓴다', () => {
    render(<Kicker className="x">Runtime</Kicker>);
    expect(screen.getByText('Runtime').className).toBe('dj-kicker x');
    cleanup();
    render(<Kicker>Studio</Kicker>);
    expect(screen.getByText('Studio').className).toBe('dj-kicker');
  });
});

describe('Button', () => {
  it('기본은 선 버튼이고 type 은 button 이다 (폼을 실수로 보내지 않게)', () => {
    render(<Button>새로고침</Button>);
    const button = screen.getByRole('button', { name: '새로고침' });
    expect(button.className).toBe('dj-btn dj-btn-line');
    expect(button.getAttribute('type')).toBe('button');
  });

  it('종류와 속성을 받는다', () => {
    render(
      <Button variant="ink" type="submit" disabled className="wide">
        <span>저장</span>
      </Button>
    );
    const button = screen.getByRole('button', { name: '저장' });
    expect(button.className).toBe('dj-btn dj-btn-ink wide');
    expect(button.getAttribute('type')).toBe('submit');
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(BUTTON_VARIANTS).toEqual(['ink', 'line', 'accent']);
  });

  it('작은 단추(32px)', () => {
    render(<Button size="sm">닫기</Button>);
    expect(screen.getByRole('button', { name: '닫기' }).className).toBe(
      'dj-btn dj-btn-line dj-btn-sm'
    );
  });
});

describe('Card', () => {
  it('흰 면과 흐린 면 두 가지다', () => {
    render(
      <>
        <Card data-testid="a">내용</Card>
        <Card muted className="pad" data-testid="b">
          내용
        </Card>
      </>
    );
    expect(screen.getByTestId('a').className).toBe('dj-card');
    expect(screen.getByTestId('b').className).toBe('dj-card-muted pad');
  });
});
