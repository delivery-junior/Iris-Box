// 실행 기록의 "어디서"(trace 의 at: 'trigger', 'scope', 'guard:throttle', 'step:2:http' …)를 화면 말로.
import type { GuardType, StepType } from '@iris-box/studio-core';
import { GUARD_LABELS } from '@iris-box/studio-core/validate';
import { SECTION, STEP_LABEL } from './copy.ts';

export function traceLabel(at: string): string {
  const [head, a, b] = at.split(':');
  if (head === 'trigger') return SECTION.when;
  if (head === 'scope') return SECTION.rooms;
  if (head === 'guard' && a !== undefined && a in GUARD_LABELS)
    return GUARD_LABELS[a as GuardType];
  if (head === 'step' && b !== undefined && b in STEP_LABEL)
    return `${a} ${STEP_LABEL[b as StepType]}`;
  return at;
}
