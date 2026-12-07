// 기능 목록 한 줄의 상태 태그 (docs/STUDIO.md 화면 4 의 표). 상태색은 good / warn / bad 뿐 — 주황은 없다.
import type { MethodOutput } from '@iris-box/contract';
import type { Tone } from '@iris-box/ui';
import { STATE_TAG } from './copy.ts';

export interface StateTag {
  tone: Tone;
  text: string;
}

type Row = Pick<
  MethodOutput<'studio.features'>['features'][number],
  'origin' | 'managed' | 'issues'
>;

/** 직접 고친 기능인지 (줄을 누르면 화면 7 의 카드가 맨 위에) */
export function isHandEdited(row: Row): boolean {
  return row.managed === 'modified' || row.managed === 'unmarked';
}

/** 코드를 다시 만들어야 반영되는지 */
export function needsRegenerate(row: Row): boolean {
  return row.managed === 'stale' || row.managed === 'missing';
}

/**
 * 한 줄에 보일 태그들. 관리 상태 태그 하나 + 검증 오류가 있으면 "고칠 곳 N".
 * 정상(managed)인데 오류가 있으면 "정상" 은 빼고 "고칠 곳 N" 만.
 */
export function stateTags(row: Row): StateTag[] {
  if (row.origin === 'code') return [{ tone: 'neutral', text: STATE_TAG.code }];
  const errors = row.issues.filter(
    (issue) => issue.severity === 'error'
  ).length;
  const tags: StateTag[] = [];
  if (row.managed === 'unsupported')
    tags.push({ tone: 'neutral', text: STATE_TAG.unsupported });
  else if (isHandEdited(row))
    tags.push({ tone: 'warn', text: STATE_TAG.handEdited });
  else if (needsRegenerate(row))
    tags.push({ tone: 'neutral', text: STATE_TAG.stale });
  else if (errors === 0) tags.push({ tone: 'good', text: STATE_TAG.managed });
  if (errors > 0) tags.push({ tone: 'bad', text: STATE_TAG.issues(errors) });
  return tags;
}
