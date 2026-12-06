import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SettingChoiceList,
  SettingEmpty,
  SettingHelp,
  SettingRow,
  SettingSearchInput,
  SettingSection,
  SettingSegment,
  SettingSubhead,
} from '@iris-box/ui/components';

afterEach(cleanup);

describe('SettingSection', () => {
  it('카드 + 머리(이름 · 뱃지 · 설명 · 동작) + 헤어라인 본문', () => {
    render(
      <SettingSection
        title="연결"
        description="설명"
        meta={<span>저장됨</span>}
        action={<button type="button">확인</button>}
        className="x"
      >
        <p>행</p>
      </SettingSection>
    );
    const section = screen.getByRole('region', { name: '연결' });
    expect(section.className).toBe('dj-card x');
    expect(screen.getByText('설명').className).toBe('dj-setsec-desc');
    expect(
      screen.getByRole('button', { name: '확인' }).parentElement?.className
    ).toBe('dj-setsec-action');
    expect(screen.getByText('행').parentElement?.className).toBe(
      'dj-setsec-body'
    );
  });

  it('본문 없이 이름만', () => {
    const { container } = render(<SettingSection title="빈" />);
    expect(
      container.querySelector(
        '.dj-setsec-body, .dj-setsec-desc, .dj-setsec-action'
      )
    ).toBeNull();
    expect(container.querySelector('button')).toBeNull();
  });

  it('접을 수 있는 묶음: aria-expanded 와 aria-controls', () => {
    render(
      <SettingSection title="방" collapsible defaultOpen={false}>
        <p>행</p>
      </SettingSection>
    );
    const toggle = screen.getByRole('button', { name: '방' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('행')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('행').parentElement?.id).toBe(
      toggle.getAttribute('aria-controls')
    );
  });
});

describe('SettingRow', () => {
  it('제목 · 설명 · 도움말 · 컨트롤 · 아래 내용 · 흐리게', () => {
    render(
      <SettingRow
        title="봇 관리자만"
        description="설명"
        more="긴 안내"
        layout="stack"
        extra={<p>칩</p>}
        dim
        className="x"
      >
        <input aria-label="값" />
      </SettingRow>
    );
    const row = screen
      .getByText('봇 관리자만')
      .closest('.dj-setrow') as HTMLElement;
    expect(row.className).toBe('dj-setrow dj-setrow-stack dj-setrow-dim x');
    expect(screen.getByText('설명').className).toBe('dj-setrow-desc');
    expect(screen.getByRole('button', { name: '도움말' })).toBeTruthy();
    expect(screen.getByLabelText('값').parentElement?.className).toBe(
      'dj-setrow-control'
    );
    expect(screen.getByText('칩').parentElement?.className).toBe(
      'dj-setrow-extra'
    );
  });

  it('컨트롤이 없으면 그 자리를 그리지 않는다 (undefined · null)', () => {
    const { container } = render(
      <>
        <SettingRow title="a" />
        <SettingRow title="b">{null}</SettingRow>
      </>
    );
    expect(
      container.querySelector(
        '.dj-setrow-control, .dj-setrow-desc, .dj-setrow-extra, .dj-help'
      )
    ).toBeNull();
    expect(container.querySelector('.dj-setrow')?.className).toBe(
      'dj-setrow dj-setrow-inline'
    );
  });

  it('소제목 줄', () => {
    render(<SettingSubhead meta={<span>3</span>}>멤버</SettingSubhead>);
    expect(screen.getByText('멤버').parentElement?.className).toBe('dj-setsub');
    expect(screen.getByText('3')).toBeTruthy();
  });
});

function Segment({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <SettingSegment
      label="종류"
      value={value}
      onChange={setValue}
      options={[
        { value: 'cmd', label: '명령', count: 2 },
        { value: 'kw', label: '키워드' },
      ]}
    />
  );
}

describe('SettingSegment', () => {
  it('radiogroup / radio + aria-checked, 숫자는 모노, 화살표로 옮긴다', () => {
    render(<Segment initial="cmd" />);
    expect(screen.getByRole('radiogroup', { name: '종류' }).className).toBe(
      'dj-tab-bar'
    );
    const radios = () => screen.getAllByRole('radio');
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
    ]);
    expect(screen.getByText('2').className).toBe('dj-num dj-tab-count');
    fireEvent.keyDown(radios()[0] as HTMLElement, { key: 'ArrowRight' });
    expect(radios()[1]?.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radios()[1]);
    fireEvent.click(radios()[0] as HTMLElement);
    expect(radios()[0]?.getAttribute('aria-checked')).toBe('true');
  });

  it('고른 값이 없으면 첫 단추로 들어온다', () => {
    render(<Segment initial="?" />);
    expect(screen.getAllByRole('radio').map((r) => r.tabIndex)).toEqual([
      0, -1,
    ]);
  });
});

function Choices({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return (
    <SettingChoiceList
      label="시험 방"
      value={value}
      onChange={setValue}
      className="x"
      options={[
        { value: 'main', label: '본방', meta: '1820' },
        { value: '', label: '정하지 않음', muted: true },
      ]}
    />
  );
}

describe('SettingChoiceList', () => {
  it('줄 목록 radiogroup — 고른 줄에 체크, 흐린 줄, 모노 메타', () => {
    render(<Choices initial="main" />);
    expect(screen.getByRole('radiogroup', { name: '시험 방' }).className).toBe(
      'dj-choices x'
    );
    const radios = screen.getAllByRole('radio');
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    expect(radios[1]?.className).toBe('dj-choice dj-choice-muted');
    expect(screen.getByText('1820').className).toBe('dj-num dj-choice-meta');
    expect(radios[1]?.querySelector('.dj-choice-meta')).toBeNull();
    fireEvent.keyDown(radios[0] as HTMLElement, { key: 'ArrowDown' });
    expect(screen.getAllByRole('radio')[1]?.getAttribute('aria-checked')).toBe(
      'true'
    );
    fireEvent.click(screen.getAllByRole('radio')[0] as HTMLElement);
    expect(screen.getAllByRole('radio')[0]?.getAttribute('aria-checked')).toBe(
      'true'
    );
  });

  it('고른 값이 없으면 첫 줄로 들어온다', () => {
    render(<Choices initial="nope" />);
    expect(screen.getAllByRole('radio').map((r) => r.tabIndex)).toEqual([
      0, -1,
    ]);
  });
});

describe('SettingSearchInput', () => {
  it('search 입력, 이름은 label', () => {
    const onChange = vi.fn();
    render(
      <SettingSearchInput
        value=""
        onChange={onChange}
        placeholder="방 이름"
        className="x"
      />
    );
    const input = screen.getByRole('searchbox', { name: '찾기' });
    expect(input.parentElement?.className).toBe('dj-search x');
    fireEvent.change(input, { target: { value: '본' } });
    expect(onChange).toHaveBeenCalledWith('본');
  });
});

describe('SettingEmpty', () => {
  it('한 문장 + 설명 + 다음에 할 일', () => {
    render(
      <SettingEmpty
        title="없습니다"
        description="설명"
        action={<button type="button">만들기</button>}
        compact
      />
    );
    expect(screen.getByText('없습니다').parentElement?.className).toBe(
      'dj-empty dj-empty-compact'
    );
    expect(screen.getByText('설명').className).toBe('dj-empty-desc');
    expect(
      screen.getByRole('button', { name: '만들기' }).parentElement?.className
    ).toBe('dj-empty-action');
  });

  it('제목만', () => {
    const { container } = render(<SettingEmpty title="없음" />);
    expect(container.firstElementChild?.className).toBe('dj-empty');
    expect(
      container.querySelector('.dj-empty-desc, .dj-empty-action')
    ).toBeNull();
  });
});

describe('SettingHelp', () => {
  it('누르면 말풍선, 다시 누르면 닫힌다', () => {
    render(<SettingHelp label="자세히">긴 안내</SettingHelp>);
    const button = screen.getByRole('button', { name: '자세히' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toBe('긴 안내');
    expect(button.getAttribute('aria-describedby')).toBe(tip.id);
    fireEvent.click(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('Esc 는 말풍선만 닫고 위로 퍼지지 않는다, 다른 키는 그대로', () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    render(<SettingHelp>안내</SettingHelp>);
    fireEvent.click(screen.getByRole('button', { name: '도움말' }));
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(screen.getByRole('tooltip')).toBeTruthy();
    expect(outer).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(outer).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', outer);
  });

  it('바깥을 누르면 닫히고 안을 누르면 남는다', () => {
    render(
      <>
        <SettingHelp>안내</SettingHelp>
        <p>바깥</p>
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: '도움말' }));
    fireEvent.pointerDown(screen.getByRole('tooltip'));
    expect(screen.getByRole('tooltip')).toBeTruthy();
    fireEvent.pointerDown(screen.getByText('바깥'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
