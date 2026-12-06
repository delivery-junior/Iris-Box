// 토글 · 체크 상자 · 입력 칸 · 고르기 상자.
// kochat-web 과 같은 모양: 각진 토글(켜짐 잉크), 네모 체크 상자(켜짐 잉크 + 체크), 높이 36px · 글자 13px · 좌우 12px 입력 칸.
// 포커스는 주황 2px. 입력 칸은 주황 테두리 + 1px 안쪽 선(kochat-web auth-input:focus).
import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Icon } from './icons.tsx';
import { cx } from './util.ts';

/**
 * kochat-web field-classes.ts 의 이름. 직접 <input> · <select> 를 그릴 때 붙인다 (높이 36px, 글자 13px, 좌우 12px).
 * 고르기 상자는 화살표 자리를 위해 <span className="dj-select"> 로 감싸고 아이콘을 넣는다 — 보통은 SelectField 를 쓴다
 */
export const FIELD_INPUT = 'dj-input';
export const FIELD_SELECT = 'dj-input';

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** 화면 낭독기 이름. 보이는 이름표가 따로 있으면 labelledBy 로 */
  label?: string;
  labelledBy?: string;
  disabled?: boolean;
}

/** 각진 토글 (role="switch"). 행 높이 36px 에 맞춘다 */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  labelledBy,
  disabled = false,
}: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="dj-switch"
    >
      <span className="dj-switch-track" aria-hidden="true">
        <span className="dj-switch-knob" />
      </span>
    </button>
  );
}

export interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'onChange' | 'checked'
> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}

/** 네모 체크 상자 + 이름표. 진짜 checkbox 를 쓰고 모양만 바꾼다 */
export function Checkbox({
  checked,
  onChange,
  children,
  className,
  ...rest
}: CheckboxProps) {
  return (
    <label className={cx('dj-check', className)}>
      <input
        {...rest}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="dj-check-box" aria-hidden="true">
        <Icon name="check" />
      </span>
      <span>{children}</span>
    </label>
  );
}

interface FieldFrameProps {
  label: ReactNode;
  /** 이름표를 눈에는 숨기고 화면 낭독기에만 */
  hideLabel?: boolean;
  /** 아래 작은 안내 */
  hint?: ReactNode;
  /** 오류 — 빨간 글자로 칸 바로 아래. 있으면 aria-invalid */
  error?: ReactNode;
  /** 숫자·ID·코드 칸이면 모노 */
  mono?: boolean;
}

function useFieldIds(hint: ReactNode, error: ReactNode) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return { id, hintId, errorId, describedBy };
}

function FieldFrame({
  id,
  label,
  hideLabel,
  hint,
  hintId,
  error,
  errorId,
  className,
  children,
}: FieldFrameProps & {
  id: string;
  hintId: string | undefined;
  errorId: string | undefined;
  className: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className={cx('dj-field', className)}>
      <label htmlFor={id} className={hideLabel ? 'dj-sr-only' : 'dj-label'}>
        {label}
      </label>
      {children}
      {error ? (
        <p id={errorId} className="dj-error">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="dj-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export type TextFieldProps = FieldFrameProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, 'id'>;

/** 글 입력 칸 (FIELD_INPUT) */
export function TextField({
  label,
  hideLabel,
  hint,
  error,
  mono,
  className,
  type = 'text',
  ...rest
}: TextFieldProps) {
  const ids = useFieldIds(hint, error);
  return (
    <FieldFrame
      {...ids}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      className={className}
    >
      <input
        {...rest}
        id={ids.id}
        type={type}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        className={cx('dj-input', mono && 'dj-input-mono')}
      />
    </FieldFrame>
  );
}

export type TextAreaFieldProps = FieldFrameProps &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'>;

/** 여러 줄 입력 */
export function TextAreaField({
  label,
  hideLabel,
  hint,
  error,
  mono,
  className,
  ...rest
}: TextAreaFieldProps) {
  const ids = useFieldIds(hint, error);
  return (
    <FieldFrame
      {...ids}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      className={className}
    >
      <textarea
        {...rest}
        id={ids.id}
        aria-invalid={error ? true : undefined}
        aria-describedby={ids.describedBy}
        className={cx('dj-input', mono && 'dj-input-mono')}
      />
    </FieldFrame>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export type SelectFieldProps = FieldFrameProps &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'children'> & {
    options: readonly SelectOption[];
  };

/** 고르기 상자 (FIELD_SELECT) — 오른쪽 화살표는 글자색 선 아이콘 */
export function SelectField({
  label,
  hideLabel,
  hint,
  error,
  mono,
  className,
  options,
  ...rest
}: SelectFieldProps) {
  const ids = useFieldIds(hint, error);
  return (
    <FieldFrame
      {...ids}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      className={className}
    >
      <span className="dj-select">
        <select
          {...rest}
          id={ids.id}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          className={cx('dj-input', mono && 'dj-input-mono')}
        >
          {options.map((option) => (
            <option
              key={option.value}
              value={option.value}
              disabled={option.disabled}
            >
              {option.label}
            </option>
          ))}
        </select>
        <Icon name="chevron-down" />
      </span>
    </FieldFrame>
  );
}
