// 숫자 띠 · 진행 막대 · 긴 작업 — kochat-web 의 .dj-kpi-grid · .dj-meter · LongJobProgress.
import type { ReactNode } from 'react';
import { cx, kpiColumns } from './util.ts';

/** 숫자 띠: 칸 사이는 1px 선(칸 뒤 테두리 색이 비친다). 칸 수만큼 같은 폭 */
export function KpiGrid({
  columns,
  label,
  children,
}: {
  columns: number;
  /** 띠 이름 (화면 낭독기) */
  label?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="dj-kpi-grid"
      role={label ? 'group' : undefined}
      aria-label={label}
      style={kpiColumns(columns)}
    >
      {children}
    </div>
  );
}

/** 숫자 띠의 한 칸: 이름(12px 흐림) · 값(모노 큰 글자) · 아래 한 줄 */
export function Kpi({
  label,
  value,
  sub,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
}) {
  return (
    <div className="dj-kpi">
      <p className="dj-kpi-label">{label}</p>
      <p className="dj-kpi-value">{value}</p>
      {sub ? <p className="dj-kpi-sub">{sub}</p> : null}
    </div>
  );
}

export type MeterLevel = 'normal' | 'warn' | 'bad';

/**
 * 진행 막대 (6px). 평소는 잉크, 주의·위험이면 상태색.
 * value 를 주지 않으면 얼마나 남았는지 모르는 막대 — 숫자 없이 짧은 띠가 오가며 일하고 있음만 보인다 (0% 로 그리지 않는다)
 */
export function Meter({
  value,
  max = 100,
  label,
  level = 'normal',
  className,
}: {
  value?: number;
  max?: number;
  /** 화면 낭독기 이름 */
  label: string;
  level?: MeterLevel;
  className?: string;
}) {
  const safeMax = Math.max(1, max);
  const dataLevel = level === 'normal' ? undefined : level;
  if (value === undefined)
    return (
      <div
        className={cx('dj-meter', className)}
        role="progressbar"
        aria-label={label}
        data-level={dataLevel}
        data-indeterminate=""
      >
        <span />
      </div>
    );
  const clamped = Math.min(Math.max(value, 0), safeMax);
  const percent = Math.round((clamped / safeMax) * 100);
  return (
    <div
      className={cx('dj-meter', className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={clamped}
      data-level={dataLevel}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}

/** 긴 작업: 단계 이름 + 진행 막대 + 숫자 + (되는 작업만) 취소 */
export function LongJobProgress({
  label,
  done,
  total,
  unit = '',
  current,
  note,
  onCancel,
  cancelLabel = '취소',
}: {
  label: ReactNode;
  done: number;
  total: number;
  /** 숫자 뒤 단위 (MB, 개 …) */
  unit?: string;
  /** 지금 처리 중인 것 (파일 이름 등, 모노) */
  current?: string;
  note?: ReactNode;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const percent = Math.round(
    (Math.min(Math.max(done, 0), Math.max(1, total)) / Math.max(1, total)) * 100
  );
  return (
    <div className="dj-card dj-job" aria-live="polite">
      <div className="dj-job-head">
        <span className="dj-job-label">{label}</span>
        <span className="dj-num dj-job-count">
          {done} / {total}
          {unit} · {percent}%
        </span>
      </div>
      <Meter value={done} max={total} label="진행" />
      {current || note || onCancel ? (
        <div className="dj-job-foot">
          <p className="dj-job-note">
            {current ? <span className="dj-num">{current}</span> : null}
            {current && note ? ' · ' : null}
            {note}
          </p>
          {onCancel ? (
            <button
              type="button"
              className="dj-btn dj-btn-line dj-btn-sm"
              onClick={onCancel}
            >
              {cancelLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
