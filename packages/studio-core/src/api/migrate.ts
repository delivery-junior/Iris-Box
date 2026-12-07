// 옛 버전 파일을 지금 버전으로 올리는 순수 함수 (docs/STUDIO.md 2.5). 버전마다 하나씩 두고 지우지 않는다.
// 읽는 쪽(백엔드·런타임·검증기)은 파일을 읽은 값에 `upgradeProject` 를 먼저 부르고, 그 결과를 검증한다.
import {
  PROJECT_SCHEMA_ID,
  PROJECT_SCHEMA_VERSION,
  type Project,
  type ProjectV1,
} from './model.ts';

/** v1 → v2: 더한 항목(`network`)은 선택이라 값은 그대로, 버전과 `$schema` 주소만 바꾼다 */
export function migrateProject1to2(project: ProjectV1): Project {
  const { $schema, ...rest } = project;
  return {
    ...($schema === undefined ? {} : { $schema: PROJECT_SCHEMA_ID }),
    ...rest,
    schemaVersion: PROJECT_SCHEMA_VERSION,
  };
}

/**
 * 파일에서 읽은 값(모양을 아직 모름)을 지금 버전으로 올린다. `schemaVersion` 이 1 인 객체만 바꾸고, 그 밖의 값은 그대로
 * 돌려준다. 모양은 보지 않는다 — 검증기 `project()` 가 v1 값은 v1 스키마로 먼저 본다(v1 에 없는 `network` 를 적은
 * v1 파일을 올려서 받아 주지 않도록). 검증 없이 이 함수의 결과를 믿지 않는다.
 */
export function upgradeProject(input: unknown): unknown {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input) ||
    (input as { schemaVersion?: unknown }).schemaVersion !== 1
  )
    return input;
  return migrateProject1to2(input as ProjectV1);
}
