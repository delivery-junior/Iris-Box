// 검증 테스트의 공통 도구: 예제에서 출발해 한 곳만 바꾼 기능을 만든다.
import type {
  Feature,
  ProjectSnapshot,
  ValidationIssue,
} from '@iris-box/studio-core';
import { validator } from '@iris-box/studio-core/validate';
import { features, project, rooms } from '../fixtures.ts';

export const snapshot = (
  over: Partial<ProjectSnapshot> = {}
): ProjectSnapshot => ({
  project: structuredClone(project),
  rooms: structuredClone(rooms),
  features: structuredClone(features),
  codeCommandNames: [],
  ...over,
});

/** 예제 기능을 복사해 고친다 */
export function edit<T extends Feature>(base: T, change: (f: T) => void): T {
  const copy = structuredClone(base);
  change(copy);
  return copy;
}

export const issuesOf = (
  feature: unknown,
  context: ProjectSnapshot = snapshot()
): ValidationIssue[] => validator.feature(feature, context).issues;

/** 한 번호의 문제만 [path, message] 로 */
export const only = (
  code: ValidationIssue['code'],
  feature: unknown,
  context?: ProjectSnapshot
) =>
  issuesOf(feature, context)
    .filter((i) => i.code === code)
    .map((i) => [i.path, i.message]);
