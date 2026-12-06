// 토스트 — 일이 끝났음을 알리는 한 줄 (저장했습니다 · 코드 3개를 만들었습니다 …).
// kochat-web 의 자리(오른쪽 아래)와 내용(제목 + 한 줄 + 닫기)을 따르되, 그림자·색 면 대신 이 디자인의 말로:
// 헤어라인 상자 + 왼쪽 3px 상태 막대(good/warn/bad, 중립은 흐린 색). 주황은 쓰지 않는다.
// 접근성: 자리 전체가 aria-live="polite" 이고 오류(bad)는 role="alert" 로 바로 읽힌다.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Tone } from '../primitives.tsx';
import { Icon } from './icons.tsx';
import { cx } from './util.ts';

export interface ToastItem {
  id: string;
  tone: Tone;
  title: string;
  message?: string;
  /** 저절로 사라지기까지(ms). 0 이면 닫기를 누를 때까지. 기본 5초, 오류는 0 */
  duration?: number;
}

export type ToastInput = Omit<ToastItem, 'id'>;

function ToastView({
  item,
  onDismiss,
}: {
  item: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const duration = item.duration ?? (item.tone === 'bad' ? 0 : 5000);
  useEffect(() => {
    if (duration === 0) return;
    const timer = setTimeout(() => onDismiss(item.id), duration);
    return () => clearTimeout(timer);
  }, [item.id, duration, onDismiss]);

  return (
    <li
      className={cx(
        'dj-toast',
        item.tone !== 'neutral' && `dj-toast-${item.tone}`
      )}
    >
      {/* 오류는 바로 읽히게. role 을 <li> 에 두면 목록 항목이라는 뜻이 사라져서 안쪽에 둔다 */}
      <div
        className="dj-toast-text"
        role={item.tone === 'bad' ? 'alert' : undefined}
      >
        <p className="dj-toast-title">{item.title}</p>
        {item.message ? (
          <p className="dj-toast-message">{item.message}</p>
        ) : null}
      </div>
      <button
        type="button"
        className="dj-btn dj-btn-icon dj-btn-sm"
        aria-label="알림 닫기"
        onClick={() => onDismiss(item.id)}
      >
        <Icon name="close" />
      </button>
    </li>
  );
}

/** 토스트 자리. 화면 틀에 하나만 둔다 */
export function ToastRegion({
  toasts,
  onDismiss,
}: {
  toasts: readonly ToastItem[];
  onDismiss: (id: string) => void;
}) {
  return (
    <ol
      className="dj-toasts"
      aria-label="알림"
      aria-live="polite"
      aria-relevant="additions"
    >
      {toasts.map((item) => (
        <ToastView key={item.id} item={item} onDismiss={onDismiss} />
      ))}
    </ol>
  );
}

/** 토스트 목록 상태. push 가 돌려준 id 로 dismiss 할 수 있다 */
export function useToasts(): {
  toasts: ToastItem[];
  push: (toast: ToastInput) => string;
  dismiss: (id: string) => void;
} {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const push = useCallback((toast: ToastInput) => {
    counter.current += 1;
    const id = `toast-${counter.current}`;
    setToasts((list) => [...list, { ...toast, id }]);
    return id;
  }, []);
  const dismiss = useCallback((id: string) => {
    setToasts((list) => list.filter((item) => item.id !== id));
  }, []);
  return { toasts, push, dismiss };
}
