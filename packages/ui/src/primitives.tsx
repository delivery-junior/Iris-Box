// "배차 전표" 기본 부품. 모양은 base.css 의 dj-* 규칙이 정하고, 여기서는 고를 수 있는 값을 좁힌다
// (예: 상태색에 주황이 없다 — 형으로 막는다).
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

/** 상태를 나타내는 색. 주황(accent)은 상태색이 아니라서 여기에 없다 */
export const TONES = ['neutral', 'good', 'warn', 'bad'] as const;
export type Tone = (typeof TONES)[number];

/** ink: 주 버튼(잉크), line: 보조(선), accent: 주황 채움 — 화면당 하나 이하 */
export const BUTTON_VARIANTS = ['ink', 'line', 'accent'] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

function join(...names: (string | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

export interface TagProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  children: ReactNode;
}

/** 상태 태그: 흐린 테두리 + 글자색, 채우지 않는다 */
export function Tag({
  tone = 'neutral',
  className,
  children,
  ...rest
}: TagProps) {
  return (
    <span
      {...rest}
      className={join(
        'dj-tag',
        tone === 'neutral' ? undefined : `dj-tag-${tone}`,
        className
      )}
    >
      {children}
    </span>
  );
}

export interface KickerProps extends HTMLAttributes<HTMLSpanElement> {
  children: ReactNode;
}

/** 구획 머리글: 모노 11px, 넓은 자간, 앞에 주황 짧은 선 */
export function Kicker({ className, children, ...rest }: KickerProps) {
  return (
    <span {...rest} className={join('dj-kicker', className)}>
      {children}
    </span>
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** md: 높이 36px (기본), sm: 32px (창 머리의 "닫기" 같은 작은 단추) */
  size?: 'md' | 'sm';
  children: ReactNode;
}

/** 아이콘과 글자를 함께 넣을 때 글자는 <span> 으로 감싼다. 아이콘만이면 aria-label 과 className="dj-btn-icon" */
export function Button({
  variant = 'line',
  size = 'md',
  type = 'button',
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={join(
        'dj-btn',
        `dj-btn-${variant}`,
        size === 'sm' ? 'dj-btn-sm' : undefined,
        className
      )}
    >
      {children}
    </button>
  );
}

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  muted?: boolean;
  children: ReactNode;
}

export function Card({
  muted = false,
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      {...rest}
      className={join(muted ? 'dj-card-muted' : 'dj-card', className)}
    >
      {children}
    </div>
  );
}
