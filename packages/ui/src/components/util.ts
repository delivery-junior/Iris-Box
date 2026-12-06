// 부품끼리 함께 쓰는 작은 도움 함수.
import type { CSSProperties, KeyboardEvent } from 'react';

/** 빈 값을 빼고 클래스 이름을 잇는다 */
export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

/** 숫자 띠의 칸 수. 좁은 화면(640px 미만)에서는 base.css 가 두 칸으로 접는다 */
export function kpiColumns(count: number): CSSProperties {
  return { '--dj-kpi-cols': String(count) } as CSSProperties;
}

/**
 * 탭·고르기 단추 묶음의 화살표 이동(WAI-ARIA 의 roving tabindex).
 * 좌우(또는 위아래) 화살표는 끝에서 처음으로 돌고, Home · End 는 처음 · 끝. 해당 없는 키면 null.
 */
export function arrowTarget(
  key: string,
  index: number,
  count: number
): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (index + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** 화살표로 옮긴 뒤 그 단추에 포커스를 주고 값을 바꾼다. 묶음 안의 단추는 [data-roving] 으로 찾는다 */
export function handleRovingKey<T>(
  event: KeyboardEvent<HTMLElement>,
  values: readonly T[],
  current: number,
  onChange: (value: T) => void
): void {
  const target = arrowTarget(event.key, current, values.length);
  if (target === null) return;
  event.preventDefault();
  const buttons =
    event.currentTarget.querySelectorAll<HTMLElement>('[data-roving]');
  (buttons[target] as HTMLElement).focus();
  onChange(values[target] as T);
}
