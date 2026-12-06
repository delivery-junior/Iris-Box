// 불러오는 중 — kochat-web Skeleton.tsx 와 같은 원칙.
// 1. 실제 화면과 같은 틀(카드·숫자 띠·표)을 같은 높이로 먼저 그린다 → 데이터가 와도 화면이 밀리지 않는다.
// 2. 색은 옅은 면 한 가지, 움직임은 느린 숨쉬기 하나 (빙글빙글 도는 표시 없음).
// 3. 0.3초 안에 끝나면 보이지 않는다 (SkelGroup 이 늦게 나타난다).
import type { ReactNode } from 'react';
import { cx, kpiColumns } from './util.ts';

/** 가장 작은 단위: 옅은 막대. 크기는 CSS 길이 */
export function Skel({
  width,
  height = '0.875rem',
  className,
}: {
  width?: string;
  height?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cx('dj-skel', className)}
      style={{ width, height }}
    />
  );
}

/** 묶음. 화면 낭독기에는 "불러오는 중" 한 번만 읽힌다 */
export function SkelGroup({
  label = '불러오는 중',
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      className={cx('dj-skel-screen', className)}
    >
      <span className="dj-sr-only">{label}</span>
      {children}
    </div>
  );
}

/** 숫자 띠 (KpiGrid 와 같은 높이) */
export function SkelKpiStrip({
  cells,
  withSub = true,
}: {
  cells: number;
  withSub?: boolean;
}) {
  return (
    <div className="dj-kpi-grid" style={kpiColumns(cells)}>
      {Array.from({ length: cells }, (_, i) => (
        <div key={i} className="dj-kpi">
          <Skel width="3rem" height="0.75rem" />
          <Skel width="4rem" height="1.375rem" className="dj-skel-gap" />
          {withSub ? (
            <Skel width="5rem" height="0.75rem" className="dj-skel-gap" />
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** 카드 한 장 (제목 줄 + 본문 줄 몇 개) */
export function SkelCard({ lines = 2 }: { lines?: number }) {
  return (
    <div className="dj-card dj-pad">
      <Skel width="7rem" />
      {Array.from({ length: lines }, (_, i) => (
        <Skel key={i} width={`${88 - i * 14}%`} height="0.75rem" />
      ))}
    </div>
  );
}

/** 표: 머리 줄 + 행 */
export function SkelTable({
  rows = 6,
  columns = 4,
}: {
  rows?: number;
  columns?: number;
}) {
  const line = (r: number, head: boolean) => (
    <div key={r} className={cx('dj-skel-row', head && 'dj-skel-head')}>
      {Array.from({ length: columns }, (_, c) => (
        <Skel
          key={c}
          width={c === 0 ? `${3.25 + ((r * 7) % 3) * 0.75}rem` : '2.5rem'}
          height={head ? '0.75rem' : '0.875rem'}
        />
      ))}
    </div>
  );
  return (
    <div className="dj-card">
      {line(0, true)}
      {Array.from({ length: rows }, (_, r) => line(r + 1, false))}
    </div>
  );
}
