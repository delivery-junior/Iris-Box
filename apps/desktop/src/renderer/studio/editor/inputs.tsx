// 기능 편집에서 여러 번 쓰는 작은 입력: 칩 목록, 숫자 칸, 문구 고르기, 고칠 곳 목록.
// 모양은 @iris-box/ui 의 부품과 dj-* 클래스만 쓴다.
import { Button } from '@iris-box/ui';
import { SelectField, TextField } from '@iris-box/ui/components';
import { useId, useState, type ReactNode } from 'react';
import { COMMON, STEP } from '../copy.ts';
import type { Issue } from './draft.ts';

/** 글자 칩 목록 + 추가 칸. Enter 로 더하고, 칩을 누르면 뺀다 */
export function ChipsInput({
  label,
  values,
  onChange,
  addLabel,
  hint,
  error,
  disabled = false,
}: {
  label: string;
  values: readonly string[];
  onChange: (values: string[]) => void;
  addLabel: string;
  hint?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const listId = useId();
  const add = () => {
    const value = text.trim();
    if (value === '' || values.includes(value)) return;
    onChange([...values, value]);
    setText('');
  };
  return (
    <div className="dj-stack">
      <ul className="dj-chips dj-block-list" aria-label={label} id={listId}>
        {values.map((value) => (
          <li key={value}>
            <button
              type="button"
              className="dj-chip"
              disabled={disabled}
              aria-label={`${value} 삭제`}
              onClick={() => onChange(values.filter((v) => v !== value))}
            >
              {value} ×
            </button>
          </li>
        ))}
      </ul>
      <div className="dj-row">
        <TextField
          label={addLabel}
          hideLabel
          value={text}
          disabled={disabled}
          placeholder={`${addLabel}…`}
          hint={hint}
          error={error}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <Button onClick={add} disabled={disabled}>
          <span>{addLabel}</span>
        </Button>
      </div>
    </div>
  );
}

/** 정수 칸. 비우면 0 이 아니라 NaN 대신 그대로 둔다 → 검증이 "정수여야 합니다" 로 알려 준다 */
export function NumberField({
  label,
  value,
  onChange,
  error,
  hint,
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  error?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <TextField
      label={label}
      type="number"
      inputMode="numeric"
      mono
      value={Number.isFinite(value) ? String(value) : ''}
      disabled={disabled}
      error={error}
      hint={hint}
      onChange={(event) => onChange(Number.parseInt(event.target.value, 10))}
    />
  );
}

/** 문구 키 고르기. allowNone 이면 "없음"(빈 값)을 고를 수 있다 */
export function TemplateSelect({
  label,
  value,
  keys,
  onChange,
  allowNone = false,
  error,
  hint,
  disabled = false,
}: {
  label: string;
  value: string | undefined;
  keys: readonly string[];
  onChange: (key: string | undefined) => void;
  allowNone?: boolean;
  error?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const options = keys.map((key) => ({ value: key, label: key }));
  if (allowNone || value === undefined || value === '')
    options.unshift({ value: '', label: COMMON.none });
  if (value !== undefined && value !== '' && !keys.includes(value))
    options.push({ value, label: `${value} (없음)` });
  return (
    <SelectField
      label={label}
      mono
      value={value ?? ''}
      options={options}
      error={error}
      hint={hint}
      disabled={disabled}
      onChange={(event) =>
        onChange(event.target.value === '' ? undefined : event.target.value)
      }
    />
  );
}

/** 고칠 곳 목록 (오류는 bad 글자). 없으면 그리지 않는다 */
export function IssueList({
  issues,
  label,
}: {
  issues: readonly Issue[];
  label?: string;
}) {
  if (issues.length === 0) return null;
  return (
    <ul className="dj-block-list" aria-label={label}>
      {issues.map((issue) => (
        <li
          key={`${issue.code}${issue.path}${issue.message}`}
          className={issue.severity === 'error' ? 'dj-error' : 'dj-hint'}
        >
          <span className="dj-mono">{issue.code}</span> {issue.message}
        </li>
      ))}
    </ul>
  );
}

/** 이름 ↔ 값 표 한 줄씩 (카드 인자, 쿼리). 값은 글자 */
export function PairsEditor({
  what,
  pairs,
  onChange,
  nameLabel = STEP.rowName,
  valueLabel = STEP.rowValue,
  disabled = false,
}: {
  what: string;
  pairs: Readonly<Record<string, string>>;
  onChange: (pairs: Record<string, string>) => void;
  nameLabel?: string;
  valueLabel?: string;
  disabled?: boolean;
}) {
  const entries = Object.entries(pairs);
  const rename = (from: string, to: string) =>
    onChange(
      Object.fromEntries(
        entries.map(([name, value]) => [name === from ? to : name, value])
      )
    );
  return (
    <div className="dj-stack">
      {entries.map(([name, value], index) => (
        <div key={index} className="dj-row">
          <TextField
            label={`${what} ${index + 1} ${nameLabel}`}
            mono
            value={name}
            disabled={disabled}
            onChange={(event) => rename(name, event.target.value)}
          />
          <TextField
            label={`${what} ${index + 1} ${valueLabel}`}
            value={value}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...pairs, [name]: event.target.value })
            }
          />
          <Button
            disabled={disabled}
            aria-label={STEP.rowRemove(what, name)}
            onClick={() =>
              onChange(Object.fromEntries(entries.filter(([n]) => n !== name)))
            }
          >
            <span>×</span>
          </Button>
        </div>
      ))}
      <div className="dj-row">
        <Button
          disabled={disabled}
          onClick={() => {
            let n = entries.length + 1;
            while (`name${n}` in pairs) n += 1;
            onChange({ ...pairs, [`name${n}`]: '' });
          }}
        >
          <span>{STEP.rowAdd(what)}</span>
        </Button>
      </div>
    </div>
  );
}
