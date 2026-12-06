import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Checkbox,
  FIELD_INPUT,
  FIELD_SELECT,
  SelectField,
  TextAreaField,
  TextField,
  ToggleSwitch,
} from '@iris-box/ui/components';

afterEach(cleanup);

describe('ToggleSwitch', () => {
  it('role="switch" + aria-checked, 누르면 반대 값', () => {
    const onChange = vi.fn();
    render(
      <ToggleSwitch checked={false} onChange={onChange} label="봇 시작" />
    );
    const sw = screen.getByRole('switch', { name: '봇 시작' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.className).toBe('dj-switch');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('보이는 이름표로 이름을 받고, 끌 수 있다', () => {
    const onChange = vi.fn();
    render(
      <>
        <span id="l">관리자만</span>
        <ToggleSwitch checked onChange={onChange} labelledBy="l" disabled />
      </>
    );
    const sw = screen.getByRole('switch', { name: '관리자만' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(sw.hasAttribute('disabled')).toBe(true);
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Checkbox', () => {
  it('진짜 checkbox 에 네모 모양만 입힌다', () => {
    const onChange = vi.fn();
    render(
      <Checkbox checked={false} onChange={onChange} className="x" name="role">
        방장
      </Checkbox>
    );
    const box = screen.getByRole('checkbox', { name: '방장' });
    expect(box.getAttribute('name')).toBe('role');
    expect(box.closest('label')?.className).toBe('dj-check x');
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('입력 칸', () => {
  it('FIELD_INPUT · FIELD_SELECT 는 같은 dj-input 이다 (높이 36px)', () => {
    expect(FIELD_INPUT).toBe('dj-input');
    expect(FIELD_SELECT).toBe('dj-input');
  });

  it('TextField: 이름표 · 안내 · 오류(aria-invalid, aria-describedby) · 모노', () => {
    render(
      <TextField
        label="주소"
        hint="예: 127.0.0.1:3000"
        error="주소를 넣어 주세요"
        mono
        className="x"
      />
    );
    const input = screen.getByRole('textbox', { name: '주소' });
    expect(input.getAttribute('type')).toBe('text');
    expect(input.className).toBe('dj-input dj-input-mono');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const ids = (input.getAttribute('aria-describedby') as string).split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual([
      '주소를 넣어 주세요',
      '예: 127.0.0.1:3000',
    ]);
    expect(input.closest('.dj-field')?.className).toBe('dj-field x');
    expect(screen.getByText('주소').className).toBe('dj-label');
  });

  it('TextField: 아무것도 없으면 설명 연결도 없다, 이름표를 숨길 수 있다', () => {
    render(<TextField label="찾기" hideLabel type="search" />);
    const input = screen.getByRole('searchbox', { name: '찾기' });
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.className).toBe('dj-input');
    expect(screen.getByText('찾기').className).toBe('dj-sr-only');
  });

  it('TextAreaField', () => {
    const onChange = vi.fn();
    render(
      <TextAreaField label="문구" hint="안내" value="a" onChange={onChange} />
    );
    const area = screen.getByRole('textbox', { name: '문구' });
    expect(area.tagName).toBe('TEXTAREA');
    expect(area.hasAttribute('aria-invalid')).toBe(false);
    fireEvent.change(area, { target: { value: 'b' } });
    expect(onChange).toHaveBeenCalled();
    cleanup();
    render(<TextAreaField label="문구" error="비었습니다" mono />);
    expect(screen.getByRole('textbox').getAttribute('aria-invalid')).toBe(
      'true'
    );
    expect(screen.getByRole('textbox').className).toBe(
      'dj-input dj-input-mono'
    );
  });

  it('SelectField', () => {
    render(
      <SelectField
        label="문구"
        error="골라 주세요"
        mono
        defaultValue="b"
        options={[
          { value: 'a', label: 'reply' },
          { value: 'b', label: 'blocked', disabled: false },
          { value: 'c', label: 'off', disabled: true },
        ]}
      />
    );
    const select = screen.getByRole('combobox', {
      name: '문구',
    }) as HTMLSelectElement;
    expect(select.value).toBe('b');
    expect(select.className).toBe('dj-input dj-input-mono');
    expect(select.parentElement?.className).toBe('dj-select');
    expect(
      (screen.getByRole('option', { name: 'off' }) as HTMLOptionElement)
        .disabled
    ).toBe(true);
    cleanup();
    render(<SelectField label="문구" options={[{ value: 'a', label: 'a' }]} />);
    expect(screen.getByRole('combobox').hasAttribute('aria-invalid')).toBe(
      false
    );
  });
});
