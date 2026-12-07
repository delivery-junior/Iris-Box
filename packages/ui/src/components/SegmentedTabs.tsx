// 구획 탭 — kochat-web AdminSegmentedTabs 의 모양(테두리 막대 안의 단추, 고른 것은 잉크 채움).
// 접근성: role="tablist" / role="tab" + aria-selected, 고른 탭만 Tab 으로 들어가고 좌우 화살표 · Home · End 로 옮긴다.
// 탭 이름 옆 오류 점(invalid)은 상태 점(bad) 이고, 글자로도 "수정할 항목 있음" 을 알린다.
import type { ReactNode } from 'react';
import { cx, handleRovingKey } from './util.ts';

export interface SegmentedTabItem<T extends string> {
  value: T;
  label: ReactNode;
  /** 이 구획에 고칠 곳이 있으면 탭에 빨간 점 */
  invalid?: boolean;
  /** 이 탭이 보여 주는 판의 id (aria-controls) */
  panelId?: string;
}

export interface SegmentedTabsProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  items: readonly SegmentedTabItem<T>[];
  /** 탭 묶음 이름 (화면 낭독기) */
  label: string;
  className?: string;
}

export function SegmentedTabs<T extends string>({
  value,
  onChange,
  items,
  label,
  className,
}: SegmentedTabsProps<T>) {
  const values = items.map((item) => item.value);
  const current = values.indexOf(value);
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cx('dj-tab-bar', className)}
      onKeyDown={(event) => handleRovingKey(event, values, current, onChange)}
    >
      {items.map((item, index) => {
        const active = index === current;
        // 고른 것이 없으면 첫 탭으로 들어온다
        const reachable = active || (current === -1 && index === 0);
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            data-roving=""
            aria-selected={active}
            aria-controls={item.panelId}
            tabIndex={reachable ? 0 : -1}
            onClick={() => onChange(item.value)}
            className="dj-tab"
          >
            <span>{item.label}</span>
            {item.invalid ? (
              <>
                <span className="dj-live dj-live-bad" aria-hidden="true" />
                <span className="dj-sr-only">수정할 항목 있음</span>
              </>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
