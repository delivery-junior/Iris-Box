// 탭 머리 카드 — kochat-web TabHeader 와 같은 틀.
// 카드(dj-card, 16/20px 여백) · 제목 h2 20px 굵게 · 오른쪽 뱃지(dj-tag) · 아래 12px 흐린 설명 · 오른쪽 버튼 묶음 ·
// 실선 아래 줄(footer). 1024px 부터 제목 줄과 버튼이 한 줄, 그보다 좁으면 위아래.
// 버튼은 Button(높이 36px)을 쓰고, 주 버튼(ink)은 탭마다 하나. 버튼 글자는 <span> 으로 감싼다.
import type { ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { cx } from './util.ts';

export interface TabHeaderProps {
  title: ReactNode;
  /** 제목에 마우스를 올리면 보이는 설명 */
  titleHint?: string;
  /** 제목 오른쪽 뱃지들 (Tag) */
  badges?: ReactNode;
  /** 제목 아래 한 줄 설명(12px 흐린 글자). 갱신 시각도 여기 */
  description?: ReactNode;
  /** 오른쪽 버튼들 */
  actions?: ReactNode;
  /** 구분선 아래 줄(동작 줄·요약·구획 전환) */
  footer?: ReactNode;
  className?: string;
}

export function TabHeader({
  title,
  titleHint,
  badges,
  description,
  actions,
  footer,
  className,
}: TabHeaderProps) {
  return (
    <header className={cx('dj-card', 'dj-tabhead', className)}>
      <div className="dj-tabhead-row">
        <div>
          <div className="dj-tabhead-titles">
            <h2 className="dj-tabhead-title" title={titleHint}>
              {title}
            </h2>
            {badges}
          </div>
          {description ? (
            <div className="dj-tabhead-desc">{description}</div>
          ) : null}
        </div>
        {actions ? <div className="dj-tabhead-actions">{actions}</div> : null}
      </div>
      {footer ? <div className="dj-tabhead-foot">{footer}</div> : null}
    </header>
  );
}

export interface TabHeaderRefreshButtonProps {
  onClick: () => void;
  /** 도는 아이콘 + 잠깐 누를 수 없게 */
  spinning?: boolean;
  disabled?: boolean;
  /** 화면 낭독기와 툴팁 이름. 기본 "새로고침" */
  label?: string;
}

/** 머리 카드 오른쪽 새로고침 — 36×36 네모, 아이콘만. 모든 화면이 이것 하나를 쓴다 */
export function TabHeaderRefreshButton({
  onClick,
  spinning = false,
  disabled = false,
  label = '새로고침',
}: TabHeaderRefreshButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || spinning}
      aria-label={label}
      title={label}
      aria-busy={spinning || undefined}
      className="dj-btn dj-btn-line dj-btn-icon"
    >
      <Icon name="refresh" className={spinning ? 'dj-spin' : undefined} />
    </button>
  );
}
