// docs/STUDIO.md 2.5 — 옛 버전 파일을 올리는 순수 함수. 옛 예제 파일(test/examples/*-v1.json)은 지우지 않는다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Value } from 'typebox/value';
import {
  PROJECT_SCHEMA_ID,
  PROJECT_SCHEMA_VERSION,
  PROJECT_V1_SCHEMA_ID,
  Project,
  ProjectV1,
  migrateProject1to2,
  upgradeProject,
  type ProjectV1 as ProjectV1Value,
} from '@iris-box/studio-core';
import { project } from './fixtures.ts';

const example = JSON.parse(
  readFileSync(new URL('./examples/project-v1.json', import.meta.url), 'utf8')
) as ProjectV1Value;

describe('프로젝트 v1 → v2', () => {
  it('옛 예제 파일은 v1 스키마에 맞고 v2 스키마에는 맞지 않는다', () => {
    expect(example.$schema).toBe(PROJECT_V1_SCHEMA_ID);
    expect([...Value.Errors(ProjectV1, example)]).toEqual([]);
    expect(Value.Check(Project, example)).toBe(false);
  });

  it('올리면 v2 스키마에 맞고, 버전과 $schema 주소만 바뀐다', () => {
    const upgraded = migrateProject1to2(example);
    expect([...Value.Errors(Project, upgraded)]).toEqual([]);
    expect(PROJECT_SCHEMA_VERSION).toBe(2);
    expect(upgraded).toEqual({
      ...example,
      $schema: PROJECT_SCHEMA_ID,
      schemaVersion: 2,
    });
    // 더한 항목(network)을 지어내지 않는다 — 없으면 사설망은 한 곳도 열리지 않는다
    expect('network' in upgraded).toBe(false);
    // 원본을 바꾸지 않는다
    expect(example.schemaVersion).toBe(1);
  });

  it('$schema 가 없으면 만들지 않는다', () => {
    const plain: ProjectV1Value = { ...example };
    delete plain.$schema;
    expect(migrateProject1to2(plain)).toEqual({ ...plain, schemaVersion: 2 });
    expect('$schema' in migrateProject1to2(plain)).toBe(false);
  });

  it('upgradeProject 는 schemaVersion 1 인 객체만 바꾼다', () => {
    expect(upgradeProject(example)).toEqual(migrateProject1to2(example));
    for (const other of [
      project,
      { ...project, schemaVersion: 3 },
      { schemaVersion: '1' },
      [1],
      null,
      'x',
      7,
      undefined,
    ])
      expect(upgradeProject(other)).toBe(other);
  });
});
