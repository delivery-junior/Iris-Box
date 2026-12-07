import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Value } from 'typebox/value';
import {
  CONDITION_OPS,
  Feature,
  GUARD_TYPES,
  KAKAO_ROLES,
  KEYWORD_MATCHES,
  LIMIT_KEYS,
  PATTERNS,
  PROJECT_SCHEMA_VERSION,
  Project,
  Rooms,
  SCHEMA_FILES,
  SCHEMA_VERSION,
  STEP_TYPES,
  TRIGGER_TYPES,
  renderSchemaFile,
} from '@iris-box/studio-core';
import { features, hello, lookupScore, project, rooms } from './fixtures.ts';

type Json = Record<string, unknown>;
const names = Object.keys(SCHEMA_FILES) as (keyof typeof SCHEMA_FILES)[];
const committed = (name: string) =>
  readFileSync(new URL(`../schema/${name}`, import.meta.url), 'utf8');

/** 스키마의 anyOf 가지마다 type(또는 다른 구분 필드)의 const 값을 모은다 */
function discriminators(union: unknown, key = 'type'): string[] {
  return ((union as Json).anyOf as Json[]).map(
    (branch) => ((branch.properties as Json)[key] as Json).const as string
  );
}

describe('커밋된 JSON Schema', () => {
  it.each(names)(
    '%s는 원본(src/api/model.ts)에서 만든 것과 글자까지 같다',
    (name) => {
      // 다르면 `npm run schema:write` 로 다시 만든다
      expect(committed(name)).toBe(renderSchemaFile(name));
    }
  );

  it('공개 주소($id)와 draft 2020-12를 가진다', () => {
    for (const name of names) {
      const schema = JSON.parse(committed(name)) as Json;
      expect(schema.$schema).toBe(
        'https://json-schema.org/draft/2020-12/schema'
      );
      expect(schema.$id).toBe(
        `https://raw.githubusercontent.com/delivery-junior/Iris-Box/main/packages/studio-core/schema/${name}`
      );
      expect(schema.additionalProperties).toBe(false);
    }
  });

  it('블록 목록 상수와 스키마의 가지가 같다', () => {
    const schema = JSON.parse(committed('feature-v1.schema.json')) as Json;
    const props = schema.properties as Json;
    expect(discriminators(props.trigger)).toEqual([...TRIGGER_TYPES]);
    expect(discriminators((props.guards as Json).items)).toEqual([
      ...GUARD_TYPES,
    ]);
    expect(discriminators((props.steps as Json).items)).toEqual([
      ...STEP_TYPES,
    ]);
    expect(SCHEMA_VERSION).toBe(1);
    expect(PROJECT_SCHEMA_VERSION).toBe(2);
    expect(KAKAO_ROLES).toEqual(['HOST', 'MANAGER', 'NORMAL']);
    expect(KEYWORD_MATCHES).toHaveLength(4);
    expect(LIMIT_KEYS).toEqual(['user', 'room', 'roomUser']);
    expect(CONDITION_OPS).toContain('notEmpty');
  });
});

describe('기능 모델 v1', () => {
  it.each(features.map((f) => [f.id, f] as const))(
    '예제 %s는 스키마에 맞는다',
    (_id, feature) => {
      expect([...Value.Errors(Feature, feature)]).toEqual([]);
    }
  );

  it('프로젝트와 방별 설정 예제도 맞는다', () => {
    expect(Value.Check(Project, project)).toBe(true);
    expect(Value.Check(Rooms, rooms)).toBe(true);
  });

  const broken: [string, (f: Record<string, unknown>) => void][] = [
    ['알 수 없는 항목', (f) => (f.extra = 1)],
    ['더 높은 schemaVersion', (f) => (f.schemaVersion = 2)],
    ['대문자가 든 기능 ID', (f) => (f.id = 'Hello')],
    ['빈 단계', (f) => (f.steps = [])],
    ['알 수 없는 트리거', (f) => (f.trigger = { type: 'nickname' })],
    ['공백이 든 문구 키', (f) => (f.templates = { 'bad key': 'x' })],
    [
      '폴백 없는 카드',
      (f) => (f.steps = [{ type: 'kakaolink', templateId: 1, args: {} }]),
    ],
    [
      '값으로 적은 비밀값 이름',
      (f) =>
        (f.steps = [
          {
            type: 'http',
            method: 'GET',
            url: 'https://example.com',
            headers: { Authorization: { secret: 'not a name' } },
            timeoutMs: 1000,
            output: 'r',
            onError: 'error',
          },
        ]),
    ],
    [
      '분기 안의 분기',
      (f) =>
        (f.steps = [
          {
            type: 'branch',
            cases: [
              {
                when: { left: '{x}', op: 'empty' },
                do: [{ type: 'branch', cases: [] }],
              },
            ],
          },
        ]),
    ],
    [
      'src/hooks 밖의 코드 참조',
      (f) =>
        (f.steps = [
          { type: 'code', ref: '../secret.ts#run', onError: 'error' },
        ]),
    ],
  ];
  it.each(broken)('%s은(는) 거절한다', (_label, mutate) => {
    const copy = structuredClone(hello) as unknown as Record<string, unknown>;
    mutate(copy);
    expect(Value.Check(Feature, copy)).toBe(false);
  });

  it('방·사람 ID는 문자열 숫자만 받는다', () => {
    const copy = structuredClone(lookupScore);
    copy.scope = { rooms: 'list', roomIds: ['room-1'] };
    expect(Value.Check(Feature, copy)).toBe(false);
    expect(new RegExp(PATTERNS.kakaoId).test('18400000000000001')).toBe(true);
    expect(
      Value.Check(Rooms, { schemaVersion: 1, rooms: { abc: { features: {} } } })
    ).toBe(false);
  });

  it('허용 주소 목록(v2)의 모양', () => {
    const withHosts = (allowedHosts: unknown[]) => ({
      ...project,
      network: { allowedHosts },
    });
    expect(
      Value.Check(
        Project,
        withHosts([
          { host: 'nas.home.arpa', ports: [5000], note: '집 NAS' },
          { host: '192.168.0.0/24' },
          { host: 'fd00::10' },
        ])
      )
    ).toBe(true);
    for (const bad of [
      { host: '*.example.com' },
      { host: 'NAS.local' },
      { host: '[fd00::1]' },
      { host: 'nas', ports: [] },
      { host: 'nas', ports: [0] },
      { host: 'nas', ports: [80, 80] },
      { host: 'nas', url: 'http://nas' },
    ])
      expect(Value.Check(Project, withHosts([bad]))).toBe(false);
    expect(
      Value.Check(
        Project,
        withHosts(Array.from({ length: 21 }, () => ({ host: 'nas' })))
      )
    ).toBe(false);
  });

  it('프로젝트 파일에는 주소·토큰을 적을 자리가 없다', () => {
    const copy = structuredClone(project) as unknown as Record<string, unknown>;
    copy.connection = { profile: 'local', token: 'secret' };
    expect(Value.Check(Project, copy)).toBe(false);
  });
});
