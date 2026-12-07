// 실행 방식(direct/vm) 고르기. 고른 값은 이 화면 쪽(localStorage)에 두고 runtime.up 마다 넘긴다 —
// 백엔드는 떠 있는 동안만 기억하므로(다시 뜨면 자동) 화면이 원천이다. "자동"이면 아무것도 넘기지 않는다.
import type { MethodInput, MethodOutput } from '@iris-box/contract';

type Probe = MethodOutput<'runtime.probe'>;
export type DriverId = Probe['probes'][number]['driver'];
export type DriverChoice = 'auto' | DriverId;
export type ChoiceStore = Pick<Storage, 'getItem' | 'setItem'>;

export const DRIVER_STORAGE_KEY = 'iris-box.driver';

export function readDriverChoice(
  store: ChoiceStore = window.localStorage
): DriverChoice {
  const value = store.getItem(DRIVER_STORAGE_KEY);
  return value === 'direct' || value === 'vm' ? value : 'auto';
}

export function writeDriverChoice(
  choice: DriverChoice,
  store: ChoiceStore = window.localStorage
): void {
  store.setItem(DRIVER_STORAGE_KEY, choice);
}

/** runtime.up 에 넘길 값 */
export function upParams(choice: DriverChoice): MethodInput<'runtime.up'> {
  return choice === 'auto' ? {} : { driver: choice };
}

/** 실제로 쓸 방식: 자동이면 점검이 고른 것, 직접 골랐으면 그 방식을 쓸 수 있을 때만 */
export function effectiveDriver(
  choice: DriverChoice,
  probe: Probe
): DriverId | null {
  if (choice === 'auto') return probe.selected;
  const wanted = probe.probes.find((p) => p.driver === choice);
  return wanted?.usable ? choice : null;
}
