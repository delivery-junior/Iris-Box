// 설정 폼 부품 — kochat-web settings/SettingRow.tsx 와 같은 틀과 이름.
// SettingSection: 카드 + 머리(이름 14px, 설명 12px) + 헤어라인으로 나뉜 행.
// SettingRow: 한 행(제목 13px, 설명 12px, 오른쪽 또는 아래 컨트롤 — 높이 36px 에 맞춘다).
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons.tsx';
import { cx, handleRovingKey } from './util.ts';

export interface SettingSectionProps {
  title: ReactNode;
  description?: ReactNode;
  /** 이름 옆 뱃지 (Tag) */
  meta?: ReactNode;
  /** 머리 오른쪽 동작 */
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** 머리를 눌러 본문을 접고 펼 수 있게 */
  collapsible?: boolean;
  defaultOpen?: boolean;
}

export function SettingSection({
  title,
  description,
  meta,
  action,
  children,
  className,
  collapsible = false,
  defaultOpen = true,
}: SettingSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = useId();
  const titleId = useId();
  const showBody = !collapsible || open;

  const titles = (
    <div>
      <div className="dj-setsec-titles">
        <h3 className="dj-setsec-title" id={titleId}>
          {title}
        </h3>
        {meta}
      </div>
      {description ? <p className="dj-setsec-desc">{description}</p> : null}
    </div>
  );

  return (
    <section className={cx('dj-card', className)} aria-labelledby={titleId}>
      <div className="dj-setsec-head">
        {collapsible ? (
          <button
            type="button"
            className="dj-setsec-heading"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={bodyId}
          >
            <Icon name={open ? 'chevron-down' : 'chevron-right'} />
            {titles}
          </button>
        ) : (
          <div className="dj-setsec-heading">{titles}</div>
        )}
        {action ? <div className="dj-setsec-action">{action}</div> : null}
      </div>
      {children && showBody ? (
        <div id={bodyId} className="dj-setsec-body">
          {children}
        </div>
      ) : null}
    </section>
  );
}

export interface SettingRowProps {
  title: ReactNode;
  description?: ReactNode;
  /** 긴 안내 — 제목 옆 물음표의 말풍선으로 */
  more?: ReactNode;
  children?: ReactNode;
  /**
   * inline: 제목 왼쪽 / 컨트롤 오른쪽 (토글·버튼)
   * stack: 좁으면 위아래, 640px 부터 오른쪽 20rem (입력·고르기)
   * block: 늘 제목 위 / 컨트롤 아래 전체 폭 (여러 줄 입력·목록)
   */
  layout?: 'inline' | 'stack' | 'block';
  /** 행 아래에 붙는 부가 내용 (칩 목록 등) */
  extra?: ReactNode;
  /** 꺼진 항목처럼 흐리게 */
  dim?: boolean;
  className?: string;
}

/** 설정 폼의 한 행. 행 사이 선은 SettingSection 이 그린다 */
export function SettingRow({
  title,
  description,
  more,
  children,
  layout = 'inline',
  extra,
  dim = false,
  className,
}: SettingRowProps) {
  return (
    <div
      className={cx(
        'dj-setrow',
        `dj-setrow-${layout}`,
        dim && 'dj-setrow-dim',
        className
      )}
    >
      <div className="dj-setrow-line">
        <div className="dj-setrow-label">
          <div className="dj-setrow-title">
            <span>{title}</span>
            {more ? <SettingHelp>{more}</SettingHelp> : null}
          </div>
          {description ? <p className="dj-setrow-desc">{description}</p> : null}
        </div>
        {children !== undefined && children !== null ? (
          <div className="dj-setrow-control">{children}</div>
        ) : null}
      </div>
      {extra ? <div className="dj-setrow-extra">{extra}</div> : null}
    </div>
  );
}

/** 묶음 안의 작은 소제목 줄 */
export function SettingSubhead({
  children,
  meta,
}: {
  children: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <div className="dj-setsub">
      <span>{children}</span>
      {meta}
    </div>
  );
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: ReactNode;
  /** 숫자 (모노) */
  count?: number;
}

/** 짧은 고르기(2~5개) — 탭 막대 모양의 radiogroup. 화살표로 옮긴다 */
export function SettingSegment<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly ChoiceOption<T>[];
  label: string;
}) {
  const values = options.map((o) => o.value);
  const current = values.indexOf(value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="dj-tab-bar"
      onKeyDown={(event) => handleRovingKey(event, values, current, onChange)}
    >
      {options.map((option, index) => {
        const active = index === current;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            data-roving=""
            aria-checked={active}
            tabIndex={active || (current === -1 && index === 0) ? 0 : -1}
            onClick={() => onChange(option.value)}
            className="dj-tab"
          >
            {option.label}
            {option.count !== undefined ? (
              <span className="dj-num dj-tab-count">{option.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface ChoiceListOption<T extends string> {
  value: T;
  label: ReactNode;
  /** 오른쪽 작은 모노 글자 */
  meta?: ReactNode;
  /** 흐린 글자 (기본값·없음 같은 것) */
  muted?: boolean;
}

/**
 * 여러 개 중 하나 고르기(목록형). 짧으면 SettingSegment, 사람·방처럼 길면 이것.
 * 고른 줄은 바탕색·굵은 글자·오른쪽 체크. 동그란 라디오를 쓰지 않는다
 */
export function SettingChoiceList<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly ChoiceListOption<T>[];
  label: string;
  className?: string;
}) {
  const values = options.map((o) => o.value);
  const current = values.indexOf(value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx('dj-choices', className)}
      onKeyDown={(event) => handleRovingKey(event, values, current, onChange)}
    >
      {options.map((option, index) => {
        const active = index === current;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            data-roving=""
            aria-checked={active}
            tabIndex={active || (current === -1 && index === 0) ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cx('dj-choice', option.muted && 'dj-choice-muted')}
          >
            <span className="dj-choice-label">{option.label}</span>
            {option.meta !== undefined ? (
              <span className="dj-num dj-choice-meta">{option.meta}</span>
            ) : null}
            <Icon name="check" />
          </button>
        );
      })}
    </div>
  );
}

/** 목록 위 찾기 칸 (돋보기 + search 입력) */
export function SettingSearchInput({
  value,
  onChange,
  placeholder,
  label = '검색',
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label?: string;
  className?: string;
}) {
  return (
    <span className={cx('dj-search', className)}>
      <Icon name="search" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="dj-input"
      />
    </span>
  );
}

/** 빈 상태 · 찾은 것 없음 (가운데 짧은 글 + 다음에 할 일 버튼 하나) */
export function SettingEmpty({
  title,
  description,
  action,
  compact = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={cx('dj-empty', compact && 'dj-empty-compact')}>
      <p className="dj-empty-title">{title}</p>
      {description ? <p className="dj-empty-desc">{description}</p> : null}
      {action ? <div className="dj-empty-action">{action}</div> : null}
    </div>
  );
}

/**
 * 제목 옆 물음표 — 누르면 긴 안내를 작은 말풍선으로. Esc 나 바깥을 누르면 닫힌다.
 * 동그라미 아이콘은 이 디자인과 어울리지 않아 네모 테두리로 그린다
 */
export function SettingHelp({
  children,
  label = '도움말',
}: {
  children: ReactNode;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const tipId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!(wrapRef.current as HTMLSpanElement).contains(event.target as Node))
        setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // 말풍선만 닫고, 이 행이 든 모달까지 닫히지 않게
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <span className="dj-help" ref={wrapRef}>
      <button
        type="button"
        className="dj-help-btn"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="dj-help-mark" aria-hidden="true">
          ?
        </span>
      </button>
      {open ? (
        <span role="tooltip" id={tipId} className="dj-tip">
          {children}
        </span>
      ) : null}
    </span>
  );
}
