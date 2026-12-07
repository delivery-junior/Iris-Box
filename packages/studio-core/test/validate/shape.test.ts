// S001 · S002 — 모양 검사. 문구는 docs/STUDIO.md 2.4 의 표와 글자가 같다.
import { describe, expect, it } from 'vitest';
import { Value } from 'typebox/value';
import { Feature, Project, Rooms } from '@iris-box/studio-core';
import { SCHEMA_DETAILS, validator } from '@iris-box/studio-core/validate';
import { features, hello, lookupScore, project, rooms } from '../fixtures.ts';
import { edit, issuesOf, snapshot } from './helpers.ts';

const s001 = (input: unknown) =>
  issuesOf(input).map((i) => {
    expect(i.code).toBe('S001');
    expect(i.severity).toBe('error');
    return [i.path, i.message];
  });

/** 한 곳만 바꾼 hello */
const helloWith = (change: (f: Record<string, unknown>) => void) =>
  edit(hello, (f) => change(f as unknown as Record<string, unknown>));

describe('예제는 오류 0', () => {
  it.each(features.map((f) => [f.id, f]))('기능 %s', (_id, feature) => {
    expect(validator.feature(feature, snapshot())).toEqual({
      ok: true,
      issues: [],
    });
  });
  it('프로젝트와 방별 설정', () => {
    expect(validator.project(project)).toEqual({ ok: true, issues: [] });
    expect(
      validator.rooms(rooms, { featureIds: features.map((f) => f.id) })
    ).toEqual({ ok: true, issues: [] });
  });
});

describe('S001 — 표의 네 가지 세부', () => {
  it('꼭 있어야 합니다', () => {
    expect(s001(helloWith((f) => delete f.name))).toEqual([
      ['/name', '`name` 의 값이 올바르지 않습니다. 꼭 있어야 합니다.'],
    ]);
  });
  it('글자여야 합니다', () => {
    expect(s001(helloWith((f) => (f.name = 3)))).toEqual([
      ['/name', '`name` 의 값이 올바르지 않습니다. 글자여야 합니다.'],
    ]);
  });
  it('{n}자 이하여야 합니다 (글자 수는 코드 포인트로 센다)', () => {
    expect(s001(helloWith((f) => (f.name = '가'.repeat(41))))).toEqual([
      ['/name', '`name` 의 값이 올바르지 않습니다. 40자 이하여야 합니다.'],
    ]);
    expect(s001(helloWith((f) => (f.name = '😀'.repeat(40))))).toEqual([]);
  });
  it('모르는 항목입니다', () => {
    expect(s001(helloWith((f) => (f.color = 'red')))).toEqual([
      ['/color', '`color` 의 값이 올바르지 않습니다. 모르는 항목입니다.'],
    ]);
  });
  it('걸리지 않는 가장 가까운 예: 40자, 있어도 되는 항목', () => {
    expect(s001(helloWith((f) => (f.name = '가'.repeat(40))))).toEqual([]);
    expect(s001(helloWith((f) => (f.description = '설명')))).toEqual([]);
  });
});

describe('S001 — 그 밖의 세부와 세부 없는 문장', () => {
  const cases: [
    string,
    (f: Record<string, unknown>) => void,
    string,
    string,
  ][] = [
    [
      '파일 전체가 객체가 아님',
      () => {},
      '',
      '`(전체)` 의 값이 올바르지 않습니다.',
    ],
    [
      '글자 수 하한',
      (f) => (f.name = ''),
      '/name',
      '`name` 의 값이 올바르지 않습니다. 1자 이상이어야 합니다.',
    ],
    [
      '정수',
      (f) => ((f.guards as Record<string, unknown>[])[0]!.max = 1.5),
      '/guards/0/max',
      '`guards.0.max` 의 값이 올바르지 않습니다. 정수여야 합니다.',
    ],
    [
      '하한',
      (f) => ((f.guards as Record<string, unknown>[])[0]!.max = 0),
      '/guards/0/max',
      '`guards.0.max` 의 값이 올바르지 않습니다. 1 이상이어야 합니다.',
    ],
    [
      '상한',
      (f) => ((f.guards as Record<string, unknown>[])[0]!.max = 1001),
      '/guards/0/max',
      '`guards.0.max` 의 값이 올바르지 않습니다. 1000 이하여야 합니다.',
    ],
    [
      '목록 하한',
      (f) => (f.steps = []),
      '/steps',
      '`steps` 의 값이 올바르지 않습니다. 1개 이상 있어야 합니다.',
    ],
    [
      '목록 상한',
      (f) =>
        (f.steps = Array.from({ length: 31 }, () => ({
          type: 'reply',
          template: 'reply',
        }))),
      '/steps',
      '`steps` 의 값이 올바르지 않습니다. 30개 이하여야 합니다.',
    ],
    [
      '같은 값 두 번',
      (f) =>
        ((f.trigger as Record<string, unknown>).patterns = ['안녕', '안녕']),
      '/trigger/patterns',
      '`trigger.patterns` 의 값이 올바르지 않습니다. 같은 값이 두 번 있습니다.',
    ],
    [
      '정해진 값 (enum)',
      (f) => ((f.trigger as Record<string, unknown>).match = 'fuzzy'),
      '/trigger/match',
      '`trigger.match` 의 값이 올바르지 않습니다. 정해진 값 가운데 하나여야 합니다.',
    ],
    [
      '정해진 값 (모르는 종류)',
      (f) => ((f.steps as unknown[])[0] = { type: 'dance' }),
      '/steps/0/type',
      '`steps.0.type` 의 값이 올바르지 않습니다. 정해진 값 가운데 하나여야 합니다.',
    ],
    [
      '종류 없음',
      (f) => ((f.steps as unknown[])[0] = { template: 'reply' }),
      '/steps/0/type',
      '`steps.0.type` 의 값이 올바르지 않습니다. 꼭 있어야 합니다.',
    ],
    [
      '종류가 있는 묶음인데 객체가 아님',
      (f) => (f.trigger = 'keyword'),
      '/trigger',
      '`trigger` 의 값이 올바르지 않습니다.',
    ],
    [
      '모양(pattern)',
      (f) => (f.id = 'Hello'),
      '/id',
      '`id` 의 값이 올바르지 않습니다.',
    ],
    [
      '목록이 아님',
      (f) => (f.guards = {}),
      '/guards',
      '`guards` 의 값이 올바르지 않습니다.',
    ],
    [
      '객체가 아님',
      (f) => (f.scope = ['enabled']),
      '/scope',
      '`scope` 의 값이 올바르지 않습니다.',
    ],
    [
      '참·거짓이 아님',
      (f) => (f.enabledByDefault = 'no'),
      '/enabledByDefault',
      '`enabledByDefault` 의 값이 올바르지 않습니다.',
    ],
    [
      '문구 키의 모양',
      (f) => ((f.templates as Record<string, string>).Reply = 'x'),
      '/templates/Reply',
      '`templates.Reply` 의 값이 올바르지 않습니다.',
    ],
  ];
  it.each(cases)('%s', (_name, change, path, message) => {
    const input = path === '' ? 'not an object' : helloWith(change);
    expect(s001(input)).toEqual([[path, message]]);
  });

  it('schemaVersion 이 정수가 아니거나 낮으면 S001', () => {
    for (const v of [0, 1.5, '1'])
      expect(s001(helloWith((f) => (f.schemaVersion = v)))).toEqual([
        [
          '/schemaVersion',
          '`schemaVersion` 의 값이 올바르지 않습니다. 정해진 값 가운데 하나여야 합니다.',
        ],
      ]);
  });

  it('null 과 목록도 파일 전체 오류', () => {
    expect(s001(null)).toEqual([['', '`(전체)` 의 값이 올바르지 않습니다.']]);
    expect(s001([])).toEqual([['', '`(전체)` 의 값이 올바르지 않습니다.']]);
  });

  it('종류 없는 묶음(조건의 right: 글자 또는 숫자, 헤더: 글자 또는 비밀값)', () => {
    const withRight = (right: unknown) =>
      edit(lookupScore, (f) => {
        const branch = f.steps[1] as { cases: { when: { right?: unknown } }[] };
        branch.cases[0]!.when.right = right;
      });
    expect(s001(withRight('가'.repeat(200)))).toEqual([]);
    expect(s001(withRight(1.5))).toEqual([]);
    expect(s001(withRight('가'.repeat(201)))).toEqual([
      [
        '/steps/1/cases/0/when/right',
        '`steps.1.cases.0.when.right` 의 값이 올바르지 않습니다. 200자 이하여야 합니다.',
      ],
    ]);
    expect(s001(withRight(Infinity))).toEqual([
      [
        '/steps/1/cases/0/when/right',
        '`steps.1.cases.0.when.right` 의 값이 올바르지 않습니다. 숫자여야 합니다.',
      ],
    ]);
    expect(s001(withRight(true))).toEqual([
      [
        '/steps/1/cases/0/when/right',
        '`steps.1.cases.0.when.right` 의 값이 올바르지 않습니다.',
      ],
    ]);

    const withHeader = (name: string, value: unknown) =>
      edit(lookupScore, (f) => {
        const http = f.steps[0] as { headers: Record<string, unknown> };
        http.headers[name] = value;
      });
    expect(s001(withHeader('a/b~c', { secret: 'lower' }))).toEqual([
      [
        '/steps/0/headers/a~1b~0c/secret',
        '`steps.0.headers.a/b~c.secret` 의 값이 올바르지 않습니다.',
      ],
    ]);
    expect(s001(withHeader('X', 3))).toEqual([
      ['/steps/0/headers/X', '`steps.0.headers.X` 의 값이 올바르지 않습니다.'],
    ]);
    expect(s001(withHeader('X', ['a']))).toEqual([
      ['/steps/0/headers/X', '`steps.0.headers.X` 의 값이 올바르지 않습니다.'],
    ]);
    expect(s001(withRight(null))).toEqual([
      [
        '/steps/1/cases/0/when/right',
        '`steps.1.cases.0.when.right` 의 값이 올바르지 않습니다.',
      ],
    ]);
  });

  it('여러 곳이 틀리면 모두 (순서는 파일 순서)', () => {
    const input = helloWith((f) => {
      f.name = 3;
      f.extra = 1;
      delete f.scope;
    });
    expect(s001(input).map(([path]) => path)).toEqual([
      '/scope',
      '/name',
      '/extra',
    ]);
  });

  it('모양이 틀리면 뜻 규칙(F…)은 보지 않는다', () => {
    const input = helloWith((f) => {
      f.name = 3;
      (f.steps as { template: string }[])[0]!.template = 'nope';
    });
    expect(issuesOf(input).map((i) => i.code)).toEqual(['S001']);
  });

  it('세부 문구 목록', () => {
    expect(SCHEMA_DETAILS.required).toBe('꼭 있어야 합니다.');
    expect(SCHEMA_DETAILS.string).toBe('글자여야 합니다.');
    expect(SCHEMA_DETAILS.maxLength(40)).toBe('40자 이하여야 합니다.');
    expect(SCHEMA_DETAILS.unknown).toBe('모르는 항목입니다.');
  });
});

describe('S002 — 더 새로운 schemaVersion', () => {
  const newer = { schemaVersion: 2, anything: true };
  it('기능 · 프로젝트 · 방별 설정', () => {
    expect(validator.feature(newer, snapshot())).toEqual({
      ok: false,
      issues: [
        {
          code: 'S002',
          severity: 'error',
          path: '/schemaVersion',
          message:
            '더 새로운 Studio 에서 만든 기능입니다. 읽을 수만 있습니다. 앱을 최신으로 바꿔 주세요.',
        },
      ],
    });
    // 프로젝트는 v2 가 지금 버전이다 (v2 에서 network 를 더함)
    expect(
      validator.project({ ...newer, schemaVersion: 3 }).issues[0]?.message
    ).toBe(
      '더 새로운 Studio 에서 만든 프로젝트입니다. 읽을 수만 있습니다. 앱을 최신으로 바꿔 주세요.'
    );
    expect(validator.rooms(newer, { featureIds: [] }).issues[0]?.message).toBe(
      '더 새로운 Studio 에서 만든 방별 설정입니다. 읽을 수만 있습니다. 앱을 최신으로 바꿔 주세요.'
    );
  });
  it('걸리지 않는 가장 가까운 예: schemaVersion 1', () => {
    expect(
      issuesOf(helloWith((f) => (f.schemaVersion = 1))).map((i) => i.code)
    ).toEqual([]);
  });
});

describe('프로젝트의 옛 버전(v1)', () => {
  const v1 = { ...project, schemaVersion: 1 };
  it('v1 은 v2 로 올려서 보고, 오류가 없으면 통과한다', () => {
    expect(validator.project(v1)).toEqual({ ok: true, issues: [] });
  });
  it('v1 의 모양 오류는 같은 경로로 나온다', () => {
    expect(
      validator.project({ ...v1, bot: { ...project.bot, prefix: 7 } }).issues
    ).toEqual([
      {
        code: 'S001',
        severity: 'error',
        path: '/bot/prefix',
        message: '`bot.prefix` 의 값이 올바르지 않습니다. 글자여야 합니다.',
      },
    ]);
  });
  it('v1 파일에 v2 에만 있는 network 를 적으면 S001 (올려서 받아 주지 않는다)', () => {
    expect(
      validator.project({ ...v1, network: { allowedHosts: [] } }).issues
    ).toEqual([
      {
        code: 'S001',
        severity: 'error',
        path: '/network',
        message: '`network` 의 값이 올바르지 않습니다. 모르는 항목입니다.',
      },
    ]);
  });
  it('v2 의 버전으로 v2 에만 있는 항목을 쓰면 통과, 버전이 2 보다 낮은 0 은 S001', () => {
    expect(
      validator.project({ ...project, network: { allowedHosts: [] } }).ok
    ).toBe(true);
    expect(
      validator
        .project({ ...project, schemaVersion: 0 })
        .issues.map((i) => i.code)
    ).toEqual(['S001']);
  });
});

describe('모양 검사가 TypeBox 의 Value.Check 와 같은 답을 낸다', () => {
  const variants: [string, object, unknown][] = [
    ['hello', Feature, hello],
    ['lookupScore', Feature, lookupScore],
    ['project', Project, project],
    ['rooms', Rooms, rooms],
    ['빈 객체', Feature, {}],
    ['null', Feature, null],
    ['이름 숫자', Feature, { ...hello, name: 3 }],
    ['모르는 항목', Project, { ...project, token: 'x' }],
    [
      '시험 방 6개',
      Project,
      {
        ...project,
        bot: { ...project.bot, testRoomIds: ['1', '2', '3', '4', '5', '6'] },
      },
    ],
    [
      '방 ID 모양',
      Rooms,
      { schemaVersion: 1, rooms: { abc: { features: {} } } },
    ],
    [
      '기능 ID 모양',
      Rooms,
      { schemaVersion: 1, rooms: { '1': { features: { X: {} } } } },
    ],
    [
      'cron 짧음',
      Feature,
      {
        ...hello,
        trigger: {
          type: 'schedule',
          when: { kind: 'cron', expression: '* *' },
        },
      },
    ],
    [
      'interval 0분',
      Feature,
      {
        ...hello,
        trigger: {
          type: 'schedule',
          when: { kind: 'interval', minutes: 0, alignToClock: true },
        },
      },
    ],
    [
      'daily 시각',
      Feature,
      {
        ...hello,
        trigger: { type: 'schedule', when: { kind: 'daily', at: '24:00' } },
      },
    ],
    [
      'leave kinds',
      Feature,
      { ...hello, trigger: { type: 'leave', kinds: ['left', 'left'] } },
    ],
    [
      'code ref',
      Feature,
      {
        ...hello,
        steps: [{ type: 'code', ref: 'src/x.ts#f', onError: 'reply' }],
      },
    ],
    [
      '분기 안의 분기',
      Feature,
      {
        ...hello,
        steps: [
          {
            type: 'branch',
            cases: [
              {
                when: { left: 'a', op: 'eq', right: 1 },
                do: [{ type: 'branch', cases: [] }],
              },
            ],
          },
        ],
      },
    ],
    [
      '카드 인자 이름',
      Feature,
      {
        ...hello,
        steps: [
          {
            type: 'kakaolink',
            templateId: 1,
            args: { 'a-b': 'x' },
            fallback: 'reply',
          },
        ],
      },
    ],
    [
      '카드 templateId 0',
      Feature,
      {
        ...hello,
        steps: [
          { type: 'kakaolink', templateId: 0, args: {}, fallback: 'reply' },
        ],
      },
    ],
  ];
  it.each(variants)('%s', (_name, schema, value) => {
    const kind =
      schema === Feature ? 'feature' : schema === Project ? 'project' : 'rooms';
    const result =
      kind === 'feature'
        ? validator.feature(value, snapshot())
        : kind === 'project'
          ? validator.project(value)
          : validator.rooms(value, { featureIds: ['hello', 'welcome'] });
    const shapeOk = !result.issues.some((i) => i.code === 'S001');
    expect(shapeOk).toBe(Value.Check(schema as typeof Feature, value));
  });
});
