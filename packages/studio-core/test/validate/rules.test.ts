// F001~F016 · P001 · X001 · X002 — 오류 번호마다 "걸리는 예"와 "걸리지 않는 가장 가까운 예".
// 문구는 docs/STUDIO.md 2.4 의 표와 글자가 같다(마지막 describe 가 표를 읽어 확인한다).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Feature, Project, Rooms } from '@iris-box/studio-core';
import {
  MESSAGES,
  REASONS,
  featureFileIssue,
  validator,
} from '@iris-box/studio-core/validate';
import {
  codeHook,
  hello,
  lookupScore,
  morningNotice,
  project,
  rooms,
  welcome,
} from '../fixtures.ts';
import { edit, issuesOf, only, snapshot } from './helpers.ts';

const withProject = (change: (p: Project) => void) => {
  const p = structuredClone(project);
  change(p);
  return snapshot({ project: p });
};

describe('F001 — 없는 문구 키', () => {
  const message =
    '문구 `missing` 가 없습니다. 문구를 추가하거나 다른 문구를 골라 주세요.';

  it('reply 의 template', () => {
    const f = edit(hello, (f) => {
      f.steps = [{ type: 'reply', template: 'missing' }];
    });
    expect(only('F001', f)).toEqual([['/steps/0/template', message]]);
    expect(issuesOf(f).find((i) => i.code === 'F001')?.severity).toBe('error');
    expect(validator.feature(f, snapshot()).ok).toBe(false);
  });

  it('조건의 onDenied · onLimited, 카드의 fallback, http·code 의 onError, 분기 안', () => {
    const f = edit(lookupScore, (f) => {
      f.guards = [
        { type: 'role', allow: ['HOST'], onDenied: 'missing' },
        { type: 'dailyQuota', key: 'user', max: 1, onLimited: 'missing' },
      ];
      f.steps[0] = { ...(f.steps[0] as object), onError: 'missing' } as never;
      f.steps.push({
        type: 'code',
        ref: 'src/hooks/a.ts#b',
        onError: 'missing',
      });
      const kakao = f.steps[2] as { fallback: string };
      kakao.fallback = 'missing';
      const branch = f.steps[1] as { cases: { do: { template?: string }[] }[] };
      (branch.cases[0]?.do[0] as { template: string }).template = 'missing';
    });
    expect(only('F001', f).map(([path]) => path)).toEqual([
      '/guards/0/onDenied',
      '/guards/1/onLimited',
      '/steps/0/onError',
      '/steps/1/cases/0/do/0/template',
      '/steps/2/fallback',
      '/steps/3/onError',
    ]);
  });

  it('send 의 template', () => {
    const f = edit(welcome, (f) => {
      f.steps[1] = { type: 'send', to: { kind: 'adminRoom' }, template: 'x' };
    });
    expect(only('F001', f)).toEqual([
      ['/steps/1/template', MESSAGES.F001('x')],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 있는 다른 키를 고름', () => {
    const f = edit(hello, (f) => {
      f.steps = [{ type: 'reply', template: 'throttled' }];
    });
    expect(only('F001', f)).toEqual([]);
  });
});

describe('F002 — 문구의 중괄호·서식', () => {
  it('닫는 중괄호가 없음 (위치는 1부터 센 글자 번호)', () => {
    const f = edit(hello, (f) => {
      f.templates.reply = '안녕 {nickname';
    });
    expect(only('F002', f)).toEqual([
      [
        '/templates/reply',
        '문구 `reply` 의 4번째 글자: 닫는 중괄호가 없습니다.',
      ],
    ]);
  });

  it('모르는 서식', () => {
    const f = edit(hello, (f) => {
      f.templates.reply = '{nickname|upper}';
    });
    expect(only('F002', f)).toEqual([
      [
        '/templates/reply',
        '문구 `reply` 의 1번째 글자: 모르는 서식 `upper` 입니다.',
      ],
    ]);
  });

  it('쓰지 않는 문구도, 단계 안의 글자(카드 인자·주소·조건)도 본다', () => {
    const f = edit(lookupScore, (f) => {
      f.templates.unused = '}';
      const kakao = f.steps[2] as { args: Record<string, string> };
      kakao.args.NICKNAME = '{args|mask:1}';
      const branch = f.steps[1] as { cases: { when: { left: string } }[] };
      (branch.cases[0] as { when: { left: string } }).when.left = '{result';
    });
    expect(only('F002', f)).toEqual([
      [
        '/templates/unused',
        '문구 `unused` 의 1번째 글자: 여는 중괄호가 없습니다.',
      ],
      [
        '/steps/1/cases/0/when/left',
        '문구 `steps.1.cases.0.when.left` 의 1번째 글자: 닫는 중괄호가 없습니다.',
      ],
      [
        '/steps/2/args/NICKNAME',
        '문구 `steps.2.args.NICKNAME` 의 1번째 글자: 서식 `mask` 에는 인자를 쓰지 않습니다.',
      ],
    ]);
  });

  it('답하기의 이미지 주소, http 의 본문 (JSON 의 중괄호도 {{ }} 로 써야 한다)', () => {
    const withBody = (body: string) =>
      edit(hello, (f) => {
        f.steps = [
          {
            type: 'reply',
            template: 'reply',
            imageUrl: 'https://img.example.com/{nickname',
          },
          {
            type: 'http',
            method: 'POST',
            url: 'https://api.example.com/x',
            body,
            timeoutMs: 1000,
            output: 'res',
            onError: 'reply',
          },
        ];
      });
    expect(only('F002', withBody('{"name": "{nickname}"}'))).toEqual([
      [
        '/steps/0/imageUrl',
        '문구 `steps.0.imageUrl` 의 25번째 글자: 닫는 중괄호가 없습니다.',
      ],
      [
        '/steps/1/body',
        '문구 `steps.1.body` 의 1번째 글자: 변수 `"name": "{nickname}"` 의 이름이 올바르지 않습니다.',
      ],
    ]);
    expect(only('F002', withBody('{{"name": "{nickname}"}}'))).toEqual([
      [
        '/steps/0/imageUrl',
        '문구 `steps.0.imageUrl` 의 25번째 글자: 닫는 중괄호가 없습니다.',
      ],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: {{ 로 쓴 중괄호 글자', () => {
    const f = edit(hello, (f) => {
      f.templates.reply = '안녕 {{nickname';
    });
    expect(only('F002', f)).toEqual([]);
  });
});

describe('F003 — 이 트리거에서 값이 없는 변수 (경고)', () => {
  it('키워드 기능에서 {args}', () => {
    const f = edit(hello, (f) => {
      f.templates.reply = '{args} {args}';
    });
    const found = issuesOf(f).filter((i) => i.code === 'F003');
    expect(found).toEqual([
      {
        code: 'F003',
        severity: 'warning',
        path: '/templates/reply',
        message:
          '문구 `reply` 의 `args` 는 이 기능에서 값이 없어 빈 칸으로 나옵니다.',
      },
    ]);
    expect(validator.feature(f, snapshot()).ok).toBe(true);
  });

  it('스케줄에서 {nickname}, onLimited 가 아닌 문구의 {seconds}, 없는 상수, 모르는 이름', () => {
    const f = edit(morningNotice, (f) => {
      f.templates.message =
        '{nickname} {seconds} {config.nope} {config.apiBase.x} {config} {score}';
    });
    expect(only('F003', f).map(([, m]) => m)).toEqual(
      [
        'nickname',
        'seconds',
        'config.nope',
        'config.apiBase.x',
        'config',
        'score',
      ].map((v) => MESSAGES.F003('message', v))
    );
  });

  it('프로젝트에 상수가 없으면 config 는 모두 없음', () => {
    const f = edit(morningNotice, (f) => {
      f.templates.message = '{config.apiBase}';
    });
    const context = withProject((p) => {
      delete p.config;
    });
    expect(only('F003', f, context)).toEqual([
      ['/templates/message', MESSAGES.F003('message', 'config.apiBase')],
    ]);
  });

  it('onLimited 문구를 다른 곳에서도 쓰면 {seconds} 는 거기서 빈 칸', () => {
    const f = edit(hello, (f) => {
      f.steps.push({ type: 'reply', template: 'throttled' });
    });
    expect(only('F003', f)).toEqual([
      ['/templates/throttled', MESSAGES.F003('throttled', 'seconds')],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 명령 기능의 {args}, 입장의 {nickname}, onLimited 의 {seconds}, 있는 상수, 공통 변수', () => {
    expect(only('F003', lookupScore)).toEqual([]);
    expect(only('F003', welcome)).toEqual([]);
    expect(only('F003', hello)).toEqual([]);
    const f = edit(morningNotice, (f) => {
      f.templates.message =
        '{room} {now|date} {전체보기} {config.apiBase} {nickname_masked|default:"x"}';
    });
    expect(only('F003', f)).toEqual([
      ['/templates/message', MESSAGES.F003('message', 'nickname_masked')],
    ]);
    const g = edit(morningNotice, (f) => {
      f.templates.message = '{room} {now|date} {전체보기} {config.apiBase}';
    });
    expect(only('F003', g)).toEqual([]);
  });
});

describe('F004 — 트리거와 단계가 맞지 않음', () => {
  it('스케줄에 "이 방에 답하기"', () => {
    const f = edit(morningNotice, (f) => {
      f.steps = [{ type: 'reply', template: 'message' }];
    });
    expect(only('F004', f)).toEqual([
      [
        '/steps/0',
        '정해진 때 실행하는 기능에는 "이 방에 답하기"를 쓸 수 없습니다. "다른 방으로 보내기"를 쓰세요.',
      ],
    ]);
  });

  it('스케줄에 카드, 분기 안의 답하기', () => {
    const f = edit(morningNotice, (f) => {
      f.steps = [
        { type: 'kakaolink', templateId: 1, args: {}, fallback: 'message' },
        {
          type: 'branch',
          cases: [
            {
              when: { left: '{room}', op: 'notEmpty' },
              do: [{ type: 'reply', template: 'message' }],
            },
          ],
        },
      ];
    });
    expect(only('F004', f)).toEqual([
      [
        '/steps/0',
        '정해진 때 실행하는 기능에는 "카드 보내기"를 쓸 수 없습니다. "다른 방으로 보내기"를 쓰세요.',
      ],
      ['/steps/1/cases/0/do/0', MESSAGES.F004reply],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 스케줄의 send, 입장의 reply', () => {
    expect(only('F004', morningNotice)).toEqual([]);
    expect(only('F004', welcome)).toEqual([]);
  });
});

describe('F005 — 스케줄 전용 조건', () => {
  const message =
    '"최소 대화 수"와 "같은 내용 건너뛰기"는 정해진 때 실행하는 기능에서만 쓸 수 있습니다.';

  it('키워드 기능에 minActivity · skipIfSameAsLast', () => {
    const f = edit(hello, (f) => {
      f.guards.push(
        { type: 'minActivity', messages: 3 },
        { type: 'skipIfSameAsLast' }
      );
    });
    expect(only('F005', f)).toEqual([
      ['/guards/1', message],
      ['/guards/2', message],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 스케줄 기능의 같은 조건', () => {
    expect(only('F005', morningNotice)).toEqual([]);
  });
});

describe('F006 — 방 목록이 비었음', () => {
  it('roomIds 가 빈 목록이거나 없음', () => {
    const empty = edit(hello, (f) => {
      f.scope = { rooms: 'list', roomIds: [] };
    });
    const missing = edit(hello, (f) => {
      f.scope = { rooms: 'list' };
    });
    expect(only('F006', empty)).toEqual([
      ['/scope', '방을 하나 이상 골라 주세요.'],
    ]);
    expect(only('F006', missing)).toEqual([['/scope', MESSAGES.F006]]);
  });

  it('걸리지 않는 가장 가까운 예: 방 하나, 또는 enabled 의 빈 목록', () => {
    expect(
      only(
        'F006',
        edit(hello, (f) => {
          f.scope = { rooms: 'list', roomIds: ['1'] };
        })
      )
    ).toEqual([]);
    expect(
      only(
        'F006',
        edit(hello, (f) => {
          f.scope = { rooms: 'enabled', roomIds: [] };
        })
      )
    ).toEqual([]);
  });
});

describe('F007 — 스케줄인데 보낼 방을 정할 수 없음', () => {
  const enabledScope = edit(morningNotice, (f) => {
    f.scope = { rooms: 'enabled' };
  });
  const message =
    '보낼 방을 정할 수 없습니다. 방 목록을 고르거나, 방별 설정에서 이 기능을 켠 방이 있어야 합니다.';

  it('방별 설정에 켠 방이 없음', () => {
    expect(only('F007', enabledScope)).toEqual([['/scope', message]]);
  });

  it('방별 설정이 비어 있으면 enabledByDefault 로도 정할 수 없음', () => {
    const f = edit(enabledScope, (f) => {
      f.enabledByDefault = true;
    });
    const context = snapshot({ rooms: { schemaVersion: 1, rooms: {} } });
    expect(only('F007', f, context)).toEqual([['/scope', message]]);
  });

  it('방에서 끈 기능', () => {
    const r: Rooms = structuredClone(rooms);
    (r.rooms['18400000000000001'] as Rooms['rooms'][string]).features[
      'morning-notice'
    ] = { enabled: false };
    const f = edit(enabledScope, (f) => {
      f.enabledByDefault = true;
    });
    expect(only('F007', f, snapshot({ rooms: r }))).toEqual([
      ['/scope', message],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 한 방에서 켬 / 설정이 없는 방 + enabledByDefault / 방 목록', () => {
    const r: Rooms = structuredClone(rooms);
    (r.rooms['18400000000000001'] as Rooms['rooms'][string]).features[
      'morning-notice'
    ] = { enabled: true };
    expect(only('F007', enabledScope, snapshot({ rooms: r }))).toEqual([]);
    const byDefault = edit(enabledScope, (f) => {
      f.enabledByDefault = true;
    });
    expect(only('F007', byDefault)).toEqual([]);
    expect(only('F007', morningNotice)).toEqual([]);
  });

  it('스케줄이 아니면 보지 않는다', () => {
    expect(
      only('F007', hello, snapshot({ rooms: { schemaVersion: 1, rooms: {} } }))
    ).toEqual([]);
  });
});

describe('F008 — 정규식', () => {
  const regex = (patterns: string[]) =>
    edit(hello, (f) => {
      f.trigger = { type: 'keyword', match: 'regex', patterns };
    });

  it('겹친 반복 · 문법 (패턴마다)', () => {
    expect(only('F008', regex(['^안녕$', '(a+)+', '(']))).toEqual([
      [
        '/trigger/patterns/1',
        '정규식 `(a+)+` 을 쓸 수 없습니다: 반복 안에 반복이 있어 아주 느려질 수 있습니다.',
      ],
      [
        '/trigger/patterns/2',
        '정규식 `(` 을 쓸 수 없습니다: 정규식 문법이 올바르지 않습니다.',
      ],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 안쪽 횟수가 정해진 반복, 정규식이 아닌 키워드의 같은 글', () => {
    expect(only('F008', regex(['(\\d{3})+']))).toEqual([]);
    expect(
      only(
        'F008',
        edit(hello, (f) => {
          f.trigger = {
            type: 'keyword',
            match: 'contains',
            patterns: ['(a+)+'],
          };
        })
      )
    ).toEqual([]);
  });
});

describe('F009 — cron 식 · 시간대', () => {
  const cron = (expression: string, timezone?: string) =>
    edit(morningNotice, (f) => {
      f.trigger = {
        type: 'schedule',
        when: { kind: 'cron', expression },
        ...(timezone === undefined ? {} : { timezone }),
      };
    });

  it('칸 수 · 범위', () => {
    expect(only('F009', cron('0 9 * * * *'))).toEqual([
      [
        '/trigger/when/expression',
        '실행 시각을 읽을 수 없습니다: 칸이 5개여야 합니다(지금 6개).',
      ],
    ]);
    expect(only('F009', cron('0 25 * * *'))).toEqual([
      [
        '/trigger/when/expression',
        '실행 시각을 읽을 수 없습니다: 시 칸은 0부터 23까지입니다.',
      ],
    ]);
  });

  it('시간대', () => {
    expect(only('F009', cron('0 9 * * 1-5', 'Mars/Base'))).toEqual([
      [
        '/trigger/timezone',
        '실행 시각을 읽을 수 없습니다: 시간대 `Mars/Base` 를 찾을 수 없습니다.',
      ],
    ]);
  });

  it('걸리지 않는 가장 가까운 예', () => {
    expect(only('F009', cron('0 9 * * 1-5', 'Asia/Seoul'))).toEqual([]);
    expect(only('F009', cron('0 23 * * 7'))).toEqual([]);
  });
});

describe('F010 — 카카오링크 설정 없음', () => {
  it('프로젝트에 kakaoLink 가 없음', () => {
    const context = withProject((p) => {
      delete p.kakaoLink;
    });
    expect(only('F010', lookupScore, context)).toEqual([
      [
        '/steps/2',
        '카드를 보내려면 프로젝트 설정에 카카오링크 앱 키와 도메인이 있어야 합니다.',
      ],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 설정이 있음 / 카드를 쓰지 않음', () => {
    expect(only('F010', lookupScore)).toEqual([]);
    const context = withProject((p) => {
      delete p.kakaoLink;
    });
    expect(only('F010', hello, context)).toEqual([]);
  });
});

describe('F011 — 등록되지 않은 비밀값', () => {
  it('헤더의 비밀값 이름이 secrets 에 없음 (secrets 가 아예 없어도)', () => {
    const message =
      '비밀값 `SCORE_API_KEY` 이 등록되어 있지 않습니다. 설정 → 비밀값에서 추가해 주세요.';
    const fewer = withProject((p) => {
      p.secrets = ['KAKAOLINK_APP_KEY'];
    });
    expect(only('F011', lookupScore, fewer)).toEqual([
      ['/steps/0/headers/Authorization', message],
    ]);
    const none = withProject((p) => {
      delete p.secrets;
    });
    expect(only('F011', lookupScore, none)).toEqual([
      ['/steps/0/headers/Authorization', message],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 등록됨 / 글자 헤더', () => {
    expect(only('F011', lookupScore)).toEqual([]);
    const plain = edit(lookupScore, (f) => {
      (f.steps[0] as { headers: Record<string, unknown> }).headers = {
        Authorization: 'Bearer {config.apiBase}',
      };
    });
    const none = withProject((p) => {
      delete p.secrets;
    });
    expect(only('F011', plain, none)).toEqual([]);
  });
});

describe('F012 — http 주소', () => {
  const at = (url: string) =>
    edit(lookupScore, (f) => {
      (f.steps[0] as { url: string }).url = url;
    });

  it('이 컴퓨터 · 사설망 · http(s) 아님', () => {
    expect(only('F012', at('http://127.0.0.1:3000/x'))).toEqual([
      [
        '/steps/0/url',
        '이 주소로는 요청할 수 없습니다: 이 컴퓨터를 가리킵니다.',
      ],
    ]);
    expect(only('F012', at('http://192.168.0.2/x'))).toEqual([
      [
        '/steps/0/url',
        '이 주소로는 요청할 수 없습니다: 사설망 주소입니다. 설정 → 프로젝트 → 허용 주소에 넣어야 쓸 수 있습니다.',
      ],
    ]);
    expect(only('F012', at('file:///etc/passwd'))).toEqual([
      [
        '/steps/0/url',
        MESSAGES.F012('http:// 나 https:// 로 시작하는 주소여야 합니다.'),
      ],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 공인 주소, 경로 자리의 변수', () => {
    expect(only('F012', at('http://8.8.8.8/x'))).toEqual([]);
    expect(only('F012', at('https://api.example.com/{args}'))).toEqual([]);
  });

  it('허용 주소에 있는 사설 IP 는 통과, 포트가 다르면 그 이유', () => {
    const context = withProject((p) => {
      p.network = {
        allowedHosts: [
          { host: '192.168.0.0/24', ports: [8080] },
          { host: 'fd00::10' },
        ],
      };
    });
    expect(only('F012', at('http://192.168.0.2:8080/x'), context)).toEqual([]);
    expect(only('F012', at('http://[fd00::10]/x'), context)).toEqual([]);
    expect(only('F012', at('http://192.168.0.2/x'), context)).toEqual([
      [
        '/steps/0/url',
        '이 주소로는 요청할 수 없습니다: 허용 주소에 이 포트(80)가 없습니다.',
      ],
    ]);
    // 걸리지 않는 가장 가까운 예의 반대: 범위 밖
    expect(only('F012', at('http://192.168.1.2:8080/x'), context)).toEqual([
      ['/steps/0/url', MESSAGES.F012(REASONS.urlPrivate)],
    ]);
  });

  it('이 컴퓨터와 Iris 주소는 허용 주소에 있어도 막는다', () => {
    const context = {
      ...withProject((p) => {
        p.network = {
          allowedHosts: [
            { host: '127.0.0.1', ports: [3000] },
            { host: 'phone.home.arpa', ports: [3000] },
            { host: '192.168.0.5', ports: [3000] },
          ],
        };
      }),
      irisHosts: ['phone.home.arpa', '192.168.0.5'],
    };
    expect(only('F012', at('http://127.0.0.1:3000/aot'), context)).toEqual([
      ['/steps/0/url', MESSAGES.F012(REASONS.urlLocal)],
    ]);
    expect(only('F012', at('http://PHONE.home.arpa.:3000/'), context)).toEqual([
      ['/steps/0/url', MESSAGES.F012(REASONS.urlIris)],
    ]);
    expect(only('F012', at('http://192.168.0.5:3000/aot'), context)).toEqual([
      ['/steps/0/url', MESSAGES.F012(REASONS.urlIris)],
    ]);
    // Iris 를 모르면(백엔드가 넘기지 않으면) 허용 목록대로 — 실행 중인 봇이 IRIS_URL 로 한 번 더 막는다
    expect(
      only('F012', at('http://192.168.0.5:3000/aot'), {
        ...context,
        irisHosts: undefined,
      })
    ).toEqual([]);
  });

  it('프로젝트에 상수가 없으면 {config.…} 는 변수다', () => {
    const context = withProject((p) => {
      delete p.config;
    });
    expect(only('F012', lookupScore, context)).toEqual([
      [
        '/steps/0/url',
        '이 주소로는 요청할 수 없습니다: 주소의 앞부분(어느 서버인지)은 변수로 정할 수 없습니다.',
      ],
    ]);
  });
});

describe('F013 — 단계의 결과 변수', () => {
  it('만들기 전에 씀: 조건 문구, 그 단계 자신의 onError, 단계 자신의 주소', () => {
    const f = edit(lookupScore, (f) => {
      f.templates.quota = '{result.count}/{result.max}회 썼어요.';
      f.templates.error = '{result.message}';
      (f.steps[0] as { url: string }).url =
        'https://api.example.com/{result.x}';
    });
    const message =
      '변수 `result` 은 1번째 단계에서 만들어집니다. 그 앞에서는 쓸 수 없습니다.';
    expect(only('F013', f)).toEqual([
      ['/templates/error', message],
      ['/templates/quota', message],
      ['/steps/0/url', message],
    ]);
  });

  it('같은 이름을 두 번 만듦 (분기 안 포함), Studio 가 정해 둔 이름', () => {
    const f = edit(codeHook, (f) => {
      f.steps.push(
        {
          type: 'code',
          ref: 'src/hooks/a.ts#b',
          output: 'summary',
          onError: 'error',
        },
        {
          type: 'branch',
          cases: [
            {
              when: { left: '{summary}', op: 'notEmpty' },
              do: [
                {
                  type: 'code',
                  ref: 'src/hooks/a.ts#c',
                  output: 'summary',
                  onError: 'error',
                },
              ],
            },
          ],
        },
        {
          type: 'code',
          ref: 'src/hooks/a.ts#d',
          output: 'nickname',
          onError: 'error',
        }
      );
    });
    expect(only('F013', f)).toEqual([
      [
        '/steps/2/output',
        '변수 `summary` 은 이미 1번째 단계에서 만들어집니다. 다른 이름을 써 주세요.',
      ],
      ['/steps/3/cases/0/do/0/output', MESSAGES.F013duplicate('summary', 1)],
      [
        '/steps/4/output',
        '변수 `nickname` 은 Studio 가 정해 둔 이름입니다. 다른 이름을 써 주세요.',
      ],
    ]);
  });

  it.each([
    'room',
    'now',
    'config',
    'nickname_masked',
    'command',
    'args',
    'seconds',
  ])('정해 둔 이름: %s', (name) => {
    const f = edit(codeHook, (f) => {
      (f.steps[0] as { output: string }).output = name;
      f.templates.reply = 'x';
    });
    expect(only('F013', f)).toEqual([
      ['/steps/0/output', MESSAGES.F013reserved(name)],
    ]);
  });

  it('분기의 한 갈래에서 만든 변수를 다른 갈래나 분기 뒤에서 씀', () => {
    const f = edit(lookupScore, (f) => {
      const branch = f.steps[1] as { cases: { do: unknown[] }[] };
      (branch.cases[0] as { do: unknown[] }).do = [
        {
          type: 'code',
          ref: 'src/hooks/a.ts#b',
          output: 'extra',
          onError: 'error',
        },
        { type: 'reply', template: 'notFound' },
      ];
      (branch.cases[1] as { do: unknown[] }).do = [
        { type: 'reply', template: 'multiple' },
        { type: 'stop' },
      ];
      f.templates.notFound = '{extra.text}';
      f.templates.multiple = '{extra.text}';
      (f.steps[2] as { args: Record<string, string> }).args.SCORE = '{extra.n}';
    });
    const message =
      '변수 `extra` 은 2번째 단계의 한 갈래 안에서만 만들어집니다. 그 갈래 밖에서는 쓸 수 없습니다.';
    expect(only('F013', f)).toEqual([
      ['/templates/multiple', message],
      ['/steps/2/args/SCORE', message],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 뒤의 단계에서 씀, 결과 없는 code, 쓰지 않는 문구', () => {
    expect(only('F013', lookupScore)).toEqual([]);
    expect(only('F013', codeHook)).toEqual([]);
    const noOutput = edit(codeHook, (f) => {
      f.steps[0] = { type: 'code', ref: 'src/hooks/a.ts#b', onError: 'error' };
      f.templates.reply = '{summary.text}';
    });
    expect(only('F013', noOutput)).toEqual([]);
    const unused = edit(lookupScore, (f) => {
      f.templates.later = '{result.x}';
    });
    expect(only('F013', unused)).toEqual([]);
  });
});

describe('F014 — 조건의 연산자와 비교 값', () => {
  const when = (condition: {
    left: string;
    op: string;
    right?: string | number;
  }) =>
    edit(lookupScore, (f) => {
      const branch = f.steps[1] as { cases: { when: unknown }[] };
      (branch.cases[0] as { when: unknown }).when = condition;
    });

  it('"비어 있음" 에 비교 값', () => {
    expect(
      only('F014', when({ left: '{args}', op: 'empty', right: 0 }))
    ).toEqual([
      [
        '/steps/1/cases/0/when/right',
        '"비어 있음" 조건에는 비교할 값을 적지 않습니다.',
      ],
    ]);
    expect(
      only('F014', when({ left: '{args}', op: 'notEmpty', right: '' }))
    ).toEqual([['/steps/1/cases/0/when/right', MESSAGES.F014empty]]);
  });

  it('비교 연산자에 비교 값이 없음', () => {
    expect(only('F014', when({ left: '{args}', op: 'gte' }))).toEqual([
      ['/steps/1/cases/0/when', '비교할 값을 적어 주세요.'],
    ]);
  });

  it('걸리지 않는 가장 가까운 예', () => {
    expect(only('F014', when({ left: '{args}', op: 'empty' }))).toEqual([]);
    expect(
      only('F014', when({ left: '{args}', op: 'gte', right: '' }))
    ).toEqual([]);
    expect(
      only('F014', when({ left: '{args}', op: 'eq', right: '{args}' }))
    ).toEqual([]);
  });
});

describe('F015 — 같은 조건이 두 번', () => {
  it('종류의 화면 이름으로', () => {
    const f = edit(hello, (f) => {
      f.guards.push(
        { type: 'throttle', key: 'user', max: 1, windowSeconds: 1 },
        { type: 'botAdmin' },
        { type: 'botAdmin' }
      );
    });
    expect(only('F015', f)).toEqual([
      ['/guards/1', '같은 조건이 두 번 있습니다: 횟수 제한'],
      ['/guards/3', '같은 조건이 두 번 있습니다: 봇 관리자만'],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 비슷하지만 다른 종류(횟수 제한 + 하루 한도)', () => {
    const f = edit(hello, (f) => {
      f.guards.push({ type: 'dailyQuota', key: 'user', max: 1 });
    });
    expect(only('F015', f)).toEqual([]);
  });
});

describe('F016 — 끝내기 뒤의 단계 (경고)', () => {
  it('맨 위 목록과 분기 안', () => {
    const f = edit(lookupScore, (f) => {
      f.steps.splice(2, 0, { type: 'stop' });
      const branch = f.steps[1] as {
        cases: { do: unknown[] }[];
        otherwise?: unknown[];
      };
      branch.otherwise = [
        { type: 'stop' },
        { type: 'reply', template: 'error' },
      ];
    });
    const found = issuesOf(f).filter((i) => i.code === 'F016');
    expect(found.map((i) => [i.severity, i.path, i.message])).toEqual([
      ['warning', '/steps/2', '이 뒤의 단계는 실행되지 않습니다.'],
      ['warning', '/steps/1/otherwise/0', '이 뒤의 단계는 실행되지 않습니다.'],
    ]);
    expect(validator.feature(f, snapshot()).ok).toBe(true);
  });

  it('걸리지 않는 가장 가까운 예: 목록 끝의 끝내기', () => {
    expect(only('F016', lookupScore)).toEqual([]);
  });
});

describe('X001 — 명령 이름이 겹침', () => {
  it('손으로 쓴 코드의 명령', () => {
    const context = snapshot({ codeCommandNames: ['점수'] });
    expect(only('X001', lookupScore, context)).toEqual([
      ['/trigger/names/0', '명령 `점수` 은 이미 `코드` 에서 쓰고 있습니다.'],
    ]);
  });

  it('다른 기능의 명령 (별칭 포함). 접두사가 달라도 겹친다', () => {
    const f = edit(codeHook, (f) => {
      f.trigger = {
        type: 'command',
        names: ['정산', 'score'],
        prefix: '!',
        args: 'none',
      };
    });
    expect(only('X001', f)).toEqual([
      [
        '/trigger/names/1',
        '명령 `score` 은 이미 `lookup-score` 에서 쓰고 있습니다.',
      ],
    ]);
  });

  it('코드와 기능이 함께 쓰면 코드로 적는다', () => {
    const f = edit(codeHook, (f) => {
      f.trigger = { type: 'command', names: ['score'], args: 'none' };
    });
    expect(only('X001', f, snapshot({ codeCommandNames: ['score'] }))).toEqual([
      ['/trigger/names/0', MESSAGES.X001('score', '코드')],
    ]);
  });

  it('걸리지 않는 가장 가까운 예: 같은 ID(자기 자신), 한 글자 다른 이름, 키워드 기능의 같은 글', () => {
    expect(only('X001', lookupScore)).toEqual([]);
    const near = edit(codeHook, (f) => {
      f.trigger = { type: 'command', names: ['scores'], args: 'none' };
    });
    expect(only('X001', near)).toEqual([]);
    const keyword = edit(hello, (f) => {
      f.trigger = { type: 'keyword', match: 'exact', patterns: ['점수'] };
    });
    expect(
      only('X001', keyword, snapshot({ codeCommandNames: ['점수'] }))
    ).toEqual([]);
  });
});

describe('X002 — 기능 ID 와 파일 이름 (featureFileIssue)', () => {
  it('다름', () => {
    expect(featureFileIssue('hello', 'studio/features/hi.json')).toEqual({
      code: 'X002',
      severity: 'error',
      path: '/id',
      message: '기능 ID `hello` 가 파일 이름과 다릅니다.',
    });
    expect(featureFileIssue('hello', 'hello.jsonc')?.code).toBe('X002');
    expect(featureFileIssue('hello', 'Hello.json')?.code).toBe('X002');
  });

  it('걸리지 않는 가장 가까운 예: 같은 이름 (경로 구분자는 / 와 \\ 둘 다)', () => {
    expect(featureFileIssue('hello', 'hello.json')).toBeNull();
    expect(featureFileIssue('hello', 'studio/features/hello.json')).toBeNull();
    expect(
      featureFileIssue('hello', 'C:\\bot\\studio\\features\\hello.json')
    ).toBeNull();
  });
});

describe('P001 — 프로젝트 값', () => {
  const p001 = (input: unknown) =>
    validator
      .project(input)
      .issues.map((i) => [i.code, i.severity, i.path, i.message]);

  it('시간대', () => {
    const p = structuredClone(project);
    p.bot.timezone = 'Asia/Seol';
    expect(p001(p)).toEqual([
      [
        'P001',
        'error',
        '/bot/timezone',
        '시간대: 시간대 `Asia/Seol` 를 찾을 수 없습니다.',
      ],
    ]);
  });

  it('허용 주소: 줄마다 읽을 수 없음 · 넓음 · 시작 아님 · 이 컴퓨터 · 공개(경고) · 두 번', () => {
    const p = structuredClone(project);
    p.network = {
      allowedHosts: [
        { host: 'nas.home.arpa', ports: [5000] },
        { host: '1.2.3' },
        { host: '10.0.0.0/16' },
        { host: '192.168.0.10/24' },
        { host: '127.0.0.1' },
        { host: '8.8.8.8' },
        { host: 'nas.home.arpa', ports: [80] },
        { host: '192.168.0.0/24' },
        { host: '192.168.0.0/24', ports: [8080] },
      ],
    };
    expect(p001(p)).toEqual([
      [
        'P001',
        'error',
        '/network/allowedHosts/1/host',
        '허용 주소: 호스트 `1.2.3` 를 읽을 수 없습니다. 이름, IP, 또는 `192.168.0.0/24` 모양으로 적어 주세요.',
      ],
      [
        'P001',
        'error',
        '/network/allowedHosts/2/host',
        '허용 주소: `10.0.0.0/16` 는 범위가 너무 넓습니다. IPv4 는 /24, IPv6 는 /64 보다 좁게 적어 주세요.',
      ],
      [
        'P001',
        'error',
        '/network/allowedHosts/3/host',
        '허용 주소: `192.168.0.10/24` 는 범위의 시작 주소가 아닙니다. `192.168.0.0/24` 으로 적어 주세요.',
      ],
      [
        'P001',
        'error',
        '/network/allowedHosts/4/host',
        '허용 주소: `127.0.0.1` 는 이 컴퓨터나 특수 용도 주소라 허용할 수 없습니다.',
      ],
      [
        'P001',
        'warning',
        '/network/allowedHosts/5/host',
        '허용 주소: `8.8.8.8` 는 공개 주소라 적지 않아도 요청할 수 있습니다.',
      ],
      [
        'P001',
        'error',
        '/network/allowedHosts/6/host',
        '허용 주소: `nas.home.arpa` 가 두 번 있습니다. 포트는 한 줄에 모아 적어 주세요.',
      ],
      [
        'P001',
        'error',
        '/network/allowedHosts/8/host',
        '허용 주소: `192.168.0.0/24` 가 두 번 있습니다. 포트는 한 줄에 모아 적어 주세요.',
      ],
    ]);
    // 경고만 있으면 ok
    p.network.allowedHosts = [{ host: '8.8.8.8' }];
    expect(validator.project(p).ok).toBe(true);
  });

  it('걸리지 않는 가장 가까운 예: 사설 IP · 범위 · 이름 · IPv6', () => {
    const p = structuredClone(project);
    p.network = {
      allowedHosts: [
        { host: 'nas.home.arpa', ports: [5000], note: '집 NAS' },
        { host: '192.168.0.10' },
        { host: '192.168.1.0/24' },
        { host: '100.64.0.7' },
        { host: 'fd00:1::/64' },
      ],
    };
    expect(validator.project(p)).toEqual({ ok: true, issues: [] });
  });

  it('카카오링크: 앱 키 비밀값이 목록에 없음, 도메인 모양', () => {
    const p = structuredClone(project);
    p.secrets = ['SCORE_API_KEY'];
    (p.kakaoLink as { origin: string }).origin = 'example.com';
    expect(p001(p)).toEqual([
      [
        'P001',
        'error',
        '/kakaoLink/appKeySecret',
        '카카오링크 앱 키: 비밀값 목록에 `KAKAOLINK_APP_KEY` 이 없습니다. 설정 → 비밀값에서 추가해 주세요.',
      ],
      [
        'P001',
        'error',
        '/kakaoLink/origin',
        '카카오링크 도메인: http:// 나 https:// 로 시작하는 주소여야 합니다.',
      ],
    ]);
    const q = structuredClone(project);
    delete q.secrets;
    (q.kakaoLink as { origin: string }).origin = 'https://example.com/path';
    expect(p001(q).map(([, , path]) => path)).toEqual([
      '/kakaoLink/appKeySecret',
      '/kakaoLink/origin',
    ]);
  });

  it.each([
    'https://user:pw@example.com',
    'https://example.com:abc',
    'https://example.com/path',
    'https://example.com/?',
    'https://example.com#x',
    'ftp://example.com',
  ])('카카오링크 도메인으로 쓸 수 없음: %s', (origin) => {
    const p = structuredClone(project);
    (p.kakaoLink as { origin: string }).origin = origin;
    expect(p001(p)).toEqual([
      [
        'P001',
        'error',
        '/kakaoLink/origin',
        '카카오링크 도메인: http:// 나 https:// 로 시작하는 주소여야 합니다.',
      ],
    ]);
  });

  it.each([
    'https://example.com:8443',
    'https://카카오.kr',
    'HTTPS://EXAMPLE.COM',
  ])('카카오링크 도메인으로 쓸 수 있음: %s', (origin) => {
    const p = structuredClone(project);
    (p.kakaoLink as { origin: string }).origin = origin;
    expect(p001(p)).toEqual([]);
  });

  it('걸리지 않는 가장 가까운 예: 끝 / 가 있는 도메인, 카카오링크 없음', () => {
    const p = structuredClone(project);
    (p.kakaoLink as { origin: string }).origin = 'http://localhost:8080/';
    expect(p001(p)).toEqual([]);
    const q = structuredClone(project);
    delete q.kakaoLink;
    delete q.secrets;
    expect(p001(q)).toEqual([]);
  });

  it('방별 설정: 없는 기능의 설정은 경고, 방별 문구의 중괄호는 F002', () => {
    const r: Rooms = structuredClone(rooms);
    const room = r.rooms['18400000000000001'] as Rooms['rooms'][string];
    room.features.ghost = { enabled: true };
    (
      room.features.hello as { templates: Record<string, string> }
    ).templates.reply = '{nickname';
    const result = validator.rooms(r, { featureIds: ['hello', 'welcome'] });
    expect(result.ok).toBe(false);
    expect(
      result.issues.map((i) => [i.code, i.severity, i.path, i.message])
    ).toEqual([
      [
        'F002',
        'error',
        '/rooms/18400000000000001/features/hello/templates/reply',
        '문구 `reply` 의 1번째 글자: 닫는 중괄호가 없습니다.',
      ],
      [
        'P001',
        'warning',
        '/rooms/18400000000000001/features/ghost',
        '방 `18400000000000001`: 없는 기능 `ghost` 의 설정입니다.',
      ],
    ]);
  });

  it('방별 설정의 걸리지 않는 가장 가까운 예: 있는 기능, 문구 없는 설정', () => {
    const r: Rooms = structuredClone(rooms);
    (r.rooms['18400000000000001'] as Rooms['rooms'][string]).features.hello = {
      enabled: false,
    };
    expect(validator.rooms(r, { featureIds: ['hello', 'welcome'] })).toEqual({
      ok: true,
      issues: [],
    });
  });

  it('명세의 예 "시험 방이 6개 이상" 은 스키마(maxItems 5)가 먼저 S001 로 잡는다', () => {
    const p = structuredClone(project);
    p.bot.testRoomIds = ['1', '2', '3', '4', '5', '6'];
    expect(p001(p)).toEqual([
      [
        'S001',
        'error',
        '/bot/testRoomIds',
        '`bot.testRoomIds` 의 값이 올바르지 않습니다. 5개 이하여야 합니다.',
      ],
    ]);
  });
});

describe('예제 다섯 개는 서로를 맥락으로 두고 오류 0', () => {
  it.each([hello, lookupScore, morningNotice, welcome, codeHook] as Feature[])(
    '$id',
    (feature) => {
      expect(issuesOf(feature)).toEqual([]);
    }
  );
});

describe('문구가 docs/STUDIO.md 2.4 의 표와 글자가 같다', () => {
  const doc = readFileSync(
    new URL('../../../../docs/STUDIO.md', import.meta.url),
    'utf8'
  );
  const rows = new Map(
    [
      ...doc.matchAll(/^\| ([SFPX][0-9]{3}) \| [^|]+ \| [^|]+ \| (.+) \|$/gm),
    ].map((m) => [m[1] as string, m[2] as string])
  );

  it('표에 모든 번호가 있다', () => {
    expect([...rows.keys()].sort()).toEqual(
      [
        'S001',
        'S002',
        ...Array.from(
          { length: 16 },
          (_, i) => `F${String(i + 1).padStart(3, '0')}`
        ),
        'P001',
        'X001',
        'X002',
      ].sort()
    );
  });

  it.each([
    ['F004', MESSAGES.F004reply],
    ['F005', MESSAGES.F005],
    ['F006', MESSAGES.F006],
    ['F007', MESSAGES.F007],
    ['F010', MESSAGES.F010],
    ['F014', MESSAGES.F014empty],
    ['F014', MESSAGES.F014missing],
    ['F016', MESSAGES.F016],
    ['S002', MESSAGES.S002('feature')],
  ])('%s: 고정 문구', (code, message) => {
    expect(rows.get(code)).toContain(message);
  });

  it.each([
    ['S001', MESSAGES.S001('{항목}')],
    ['F001', MESSAGES.F001('{키}')],
    [
      'F002',
      MESSAGES.F002(
        '{키}',
        '{위치}' as unknown as number,
        '닫는 중괄호가 없습니다.'
      ),
    ],
    ['F003', MESSAGES.F003('{키}', '{변수}')],
    ['F008', MESSAGES.F008('{패턴}', '{이유}')],
    ['F009', MESSAGES.F009('{이유}')],
    ['F011', MESSAGES.F011('{이름}')],
    ['F012', MESSAGES.F012('{이유}')],
    ['F013', MESSAGES.F013('{이름}', '{n}' as unknown as number)],
    ['F015', MESSAGES.F015('{종류}')],
    ['P001', MESSAGES.P001('{항목}', '{이유}')],
    ['X001', MESSAGES.X001('{이름}', '{다른 기능}')],
    ['X002', MESSAGES.X002('{id}')],
  ])('%s: 자리 표시를 넣으면 표의 글과 같다', (code, message) => {
    expect(rows.get(code)).toContain(message);
  });
});
