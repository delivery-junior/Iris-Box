import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BlockRow,
  DiffView,
  HandEditedCard,
  VariableChip,
} from '@iris-box/ui/components';

afterEach(cleanup);

describe('BlockRow', () => {
  it('번호(모노) · 제목 · 단추 · 본문, 고칠 곳 표시', () => {
    render(
      <BlockRow
        index={1}
        title="이 방에 답하기"
        actions={<button type="button">지우기</button>}
        invalid
      >
        <p>본문</p>
      </BlockRow>
    );
    const block = screen.getByRole('region', { name: '이 방에 답하기' });
    expect(block.className).toBe('dj-card dj-block');
    expect(block.getAttribute('data-invalid')).toBe('true');
    expect(screen.getByText('1').className).toBe('dj-num dj-block-index');
    expect(screen.getByText('본문').parentElement?.className).toBe(
      'dj-block-body'
    );
  });

  it('번호 · 단추 · 본문 없이', () => {
    render(<BlockRow title="끝내기" />);
    const block = screen.getByRole('region', { name: '끝내기' });
    expect(block.hasAttribute('data-invalid')).toBe(false);
    expect(
      block.querySelector('.dj-block-index, .dj-block-actions, .dj-block-body')
    ).toBeNull();
  });
});

describe('VariableChip', () => {
  it('누르면 {이름} 을 넘긴다', () => {
    const onInsert = vi.fn();
    render(<VariableChip name="nickname" onInsert={onInsert} />);
    const chip = screen.getByRole('button', { name: '{nickname} 넣기' });
    expect(chip.className).toBe('dj-chip');
    fireEvent.click(chip);
    expect(onInsert).toHaveBeenCalledWith('{nickname}');
    cleanup();
    render(<VariableChip name="room" onInsert={onInsert} disabled />);
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
  });
});

describe('DiffView', () => {
  it('줄 번호 · 부호 · 읽기 도구용 "더한 줄/지운 줄" (바탕은 칠하지 않는다)', () => {
    const { container } = render(
      <DiffView
        label="a.ts"
        lines={[
          { kind: 'same', text: 'a', oldNo: 1, newNo: 1 },
          { kind: 'del', text: 'b', oldNo: 2 },
          { kind: 'add', text: 'c', newNo: 2 },
        ]}
      />
    );
    const region = screen.getByRole('region', { name: 'a.ts' });
    expect(region.tabIndex).toBe(0);
    const lines = container.querySelectorAll('.dj-diff-line');
    expect([...lines].map((l) => l.className)).toEqual([
      'dj-diff-line',
      'dj-diff-line dj-diff-del',
      'dj-diff-line dj-diff-add',
    ]);
    expect(lines[1]?.textContent).toBe('2-지운 줄: b');
    expect(lines[2]?.textContent).toBe('2+더한 줄: c');
    expect(lines[0]?.querySelector('.dj-sr-only')).toBeNull();
  });

  it('바뀐 곳이 없을 때', () => {
    render(<DiffView label="a" lines={[]} />);
    expect(screen.getByText('바뀐 곳이 없습니다.')).toBeTruthy();
    cleanup();
    render(<DiffView label="a" lines={[]} emptyText="같습니다" />);
    expect(screen.getByText('같습니다')).toBeTruthy();
  });
});

describe('HandEditedCard', () => {
  it('"직접 수정됨" 태그는 warn (주황이 아니다), 파일은 모노', () => {
    render(
      <HandEditedCard
        file="src/a.ts"
        actions={<button type="button">편집기로 열기</button>}
      />
    );
    const card = screen.getByRole('region', {
      name: '이 코드는 GUI 로 읽을 수 없습니다',
    });
    expect(card.className).toBe('dj-card-muted dj-handedit');
    expect(screen.getByText('직접 수정됨').className).toBe(
      'dj-tag dj-tag-warn'
    );
    expect(screen.getByText('src/a.ts').tagName).toBe('CODE');
    expect(card.textContent).toContain(
      'Studio 는 이 파일을 덮어쓰지 않습니다.'
    );
    expect(screen.getByRole('button').parentElement?.className).toBe(
      'dj-handedit-actions'
    );
  });

  it('글을 바꿀 수 있고 단추가 없으면 그 줄이 없다', () => {
    render(
      <HandEditedCard file="b.ts" title="다른 제목" tag="손수정">
        설명
      </HandEditedCard>
    );
    expect(
      screen.getByRole('region', { name: '다른 제목' }).textContent
    ).toContain('설명');
    expect(screen.getByText('손수정').className).toBe('dj-tag dj-tag-warn');
    expect(document.querySelector('.dj-handedit-actions')).toBeNull();
  });
});
