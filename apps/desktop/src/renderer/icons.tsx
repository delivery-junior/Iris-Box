// 화면의 선 아이콘 (lucide-react). 아이콘은 하나씩 이름으로 가져온다 — 묶음 전체를 가져오지 않아야 빌드가 쓰는 것만 싣는다.
// 모양은 "배차 전표" 규칙에 맞춘다: 글자 높이(16px), 선 굵기 1.75 하나, 끝은 각지게. 색은 늘 currentColor 라서
// 상태색은 감싼 dj-icon-good / warn / bad 가 정한다 (packages/ui/src/base.css).
import { Tag, type Tone } from '@iris-box/ui';
import type { HTMLAttributes } from 'react';
import {
  CircleCheck,
  CircleDot,
  CircleX,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';

export const ICON_SIZE = 16;
export const ICON_STROKE = 1.75;

/** 장식 아이콘 — 옆에 같은 뜻의 글자가 있을 때 (화면 낭독기는 읽지 않는다) */
export function Glyph({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <Icon
      size={ICON_SIZE}
      strokeWidth={ICON_STROKE}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      focusable="false"
    />
  );
}

/** 상태색 하나에 아이콘 하나. neutral 은 지금 단계(가운데 점) */
export const TONE_ICON: Record<Tone, LucideIcon> = {
  good: CircleCheck,
  warn: TriangleAlert,
  bad: CircleX,
  neutral: CircleDot,
};

/**
 * 글자 대신 아이콘만 두는 상태 표시. 뜻은 화면 낭독기 이름(role="img" + aria-label)과 툴팁(title)으로 남긴다 —
 * 색만으로 알리지 않고, 테스트도 같은 이름으로 찾는다
 */
export function StatusIcon({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span
      className={`dj-icon dj-icon-${tone}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <Glyph icon={TONE_ICON[tone]} />
    </span>
  );
}

/**
 * 상태 자체가 핵심 정보인 태그 (실행 중 · 중지됨 · 통과 · 막힘 …): 아이콘 + 짧은 글자. 아이콘은 장식이고 뜻은 글자가 맡는다.
 * 중립(neutral)에는 아이콘을 붙이지 않는다
 */
export function ToneTag({
  tone,
  text,
  ...rest
}: { tone: Tone; text: string } & Omit<
  HTMLAttributes<HTMLSpanElement>,
  'children'
>) {
  return (
    <Tag tone={tone} {...rest}>
      {tone === 'neutral' ? null : <Glyph icon={TONE_ICON[tone]} />}
      {text}
    </Tag>
  );
}
