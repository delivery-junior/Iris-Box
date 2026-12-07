// 상태를 보여 주는 작은 부품: 상태 점(LiveDot), 저장 상태 태그(SaveStateTag).
// 상태색은 good / warn / bad 뿐이다. 주황은 "저장 전" 표시 하나에만 (상태가 아니라 주의를 끄는 표시).
import { Tag, type Tone } from '../primitives.tsx';
import { cx } from './util.ts';

export interface LiveDotProps {
  tone?: Tone;
  /** 살아 있다는 뜻의 퍼지는 고리 (움직임 줄이기 설정이면 멈춘다) */
  pulse?: boolean;
  /**
   * 화면 낭독기 이름. 옆에 같은 뜻의 글자가 있으면 넣지 않는다(장식) —
   * 상태를 색만으로 알리지 않는다
   */
  label?: string;
}

/** 상태 점 — 이 디자인에서 둥근 것은 이것 하나 */
export function LiveDot({
  tone = 'neutral',
  pulse = false,
  label,
}: LiveDotProps) {
  return (
    <span
      className={cx(
        'dj-live',
        tone !== 'neutral' && `dj-live-${tone}`,
        pulse && 'dj-live-pulse'
      )}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

export type SaveState = 'saved' | 'dirty' | 'saving' | 'failed';

const SAVE_TEXT: Record<SaveState, string> = {
  saved: '저장됨',
  dirty: '저장 안 됨',
  saving: '저장 중',
  failed: '저장 실패',
};

/**
 * 저장 상태: 저장됨(good) · 저장 전(주황 채움) · 저장 중(중립) · 저장 실패(bad).
 * savedAt 이 있으면 "저장됨 14:02" 처럼 시각을 모노로 붙인다 (24시간제)
 */
export function SaveStateTag({
  state,
  savedAt,
}: {
  state: SaveState;
  savedAt?: Date;
}) {
  const text = SAVE_TEXT[state];
  const time =
    state === 'saved' && savedAt
      ? `${String(savedAt.getHours()).padStart(2, '0')}:${String(savedAt.getMinutes()).padStart(2, '0')}`
      : null;
  if (state === 'dirty') {
    return (
      <span className="dj-tag dj-tag-dirty" role="status">
        {text}
      </span>
    );
  }
  const tone: Tone =
    state === 'saved' ? 'good' : state === 'failed' ? 'bad' : 'neutral';
  return (
    <Tag tone={tone} role="status">
      {text}
      {time ? <span className="dj-num">{time}</span> : null}
    </Tag>
  );
}
