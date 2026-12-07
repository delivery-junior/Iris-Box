// 기능 손잡이(FeatureHandle)의 세부: 키워드 비교, 조건 비교, 단계마다의 막힘·오류, 보낼 곳, HTTP 의 거절.
import './cwd.ts';
import type { Feature } from '@iris-box/studio-core';
import { describe, expect, it } from 'vitest';
import { project } from '../../studio-core/test/fixtures.ts';
import { compare, compileKeyword } from '../src/feature.ts';
import {
  ADMIN_ROOM,
  ADMIN_USER,
  MAIN_ROOM,
  OTHER_ROOM,
  type Sent,
  feed,
  harness,
  message,
} from './harness.ts';

const base = (extra: Partial<Feature>): Feature => ({
  schemaVersion: 1,
  id: 'f',
  name: '시험',
  enabledByDefault: true,
  trigger: { type: 'join' },
  scope: { rooms: 'enabled' },
  guards: [],
  steps: [{ type: 'reply', template: 'a' }],
  templates: { a: 'A {nickname}', b: 'B' },
  ...extra,
});

async function one(
  feature: Feature,
  options: Parameters<typeof harness>[0] = {}
) {
  const h = await harness({ features: [feature], ...options });
  return { ...h, F: h.runtime.feature(feature.id) };
}

describe('compare — branch 의 조건', () => {
  it.each([
    ['', 'empty', undefined, true],
    ['  ', 'empty', undefined, true],
    ['x', 'empty', undefined, false],
    ['x', 'notEmpty', undefined, true],
    ['', 'notEmpty', undefined, false],
    ['10', 'gt', 9, true], // 수로 비교 (글자로는 '10' < '9')
    ['10', 'lt', '9', false],
    ['2', 'eq', 2, true],
    ['2', 'ne', 3, true],
    ['3', 'gte', 3, true],
    ['3', 'lte', 2, false],
    ['b', 'gt', 'a', true],
    ['a', 'lt', 'b', true],
    ['a', 'eq', 'a', true],
    ['', 'eq', undefined, true],
    ['', 'lt', 0, true], // 빈 글자는 수가 아니다
  ] as const)('%j %s %j → %s', (left, op, right, expected) => {
    expect(compare(left, op, right)).toBe(expected);
  });
});

describe('compileKeyword', () => {
  it('겹친 반복과 잘못된 식은 쓰지 않는다', () => {
    expect(compileKeyword('(a+)+$', false)).toBeNull();
    expect(compileKeyword('(', false)).toBeNull();
    expect(compileKeyword('^ab', true)?.flags).toBe('iu');
    expect(compileKeyword('^ab', false)?.flags).toBe('u');
  });
});

describe('키워드 트리거', () => {
  const keyword = (
    match: 'exact' | 'startsWith' | 'contains' | 'regex',
    patterns: string[],
    ignoreCase?: boolean
  ) =>
    base({
      trigger: {
        type: 'keyword',
        match,
        patterns,
        ...(ignoreCase === undefined ? {} : { ignoreCase }),
      },
    });

  it('정확히 · 시작 · 포함 · 대소문자 무시', async () => {
    const sent: Sent[] = [];
    const exact = (await one(keyword('exact', ['Hi'], true))).F;
    expect(exact.matches(message(sent, 'hi'))).toBe(true);
    expect(exact.matches(message(sent, 'hi!'))).toBe(false);
    const starts = (await one(keyword('startsWith', ['!점']))).F;
    expect(starts.matches(message(sent, '!점수'))).toBe(true);
    expect(starts.matches(message(sent, '점수'))).toBe(false);
    const contains = (await one(keyword('contains', ['bot']))).F;
    expect(contains.matches(message(sent, 'robot'))).toBe(true);
    expect(contains.matches(message(sent, 'roBOT'))).toBe(false);
  });

  it('정규식: 쓸 수 없는 식은 한 번 경고하고 건너뛴다. 피드 메시지는 빈 글로 본다', async () => {
    const sent: Sent[] = [];
    const h = await one(keyword('regex', ['(a+)+$', '^\\d+$']));
    expect(h.F.matches(message(sent, '123'))).toBe(true);
    expect(h.F.matches(message(sent, 'aaa'))).toBe(false);
    expect(h.F.matches(feed(sent, 4, '새사람'))).toBe(false);
    expect(h.env.logs.filter((l) => l.message.includes('정규식'))).toHaveLength(
      1
    );
  });

  it('정규식: 시간 제한을 넘는 식은 맞지 않는 것으로 보고 경고한다 (받은 글은 로그에 없다)', async () => {
    const sent: Sent[] = [];
    // 모양 검사(겹친 반복)를 지나가는 느린 식
    const h = await one(keyword('regex', ['^(a|a)*b$']));
    expect(h.F.matches(message(sent, 'aab'))).toBe(true);
    const slow = `${'a'.repeat(40)}!`;
    expect(h.F.matches(message(sent, slow))).toBe(false);
    const warned = h.env.logs.filter((l) => l.message.includes('50ms'));
    expect(warned).toHaveLength(1);
    expect(warned[0]?.message).not.toContain(slow);
  });

  it('정규식: 메시지 하나의 시간은 기능·식이 나눠 쓴다 (느린 식 뒤의 식은 그 메시지에서는 돌리지 않는다)', async () => {
    const sent: Sent[] = [];
    const h = await one(keyword('regex', ['^(a|a)*b$', 'a']));
    const slow = message(sent, `${'a'.repeat(40)}!`);
    expect(h.F.matches(slow)).toBe(false);
    expect(h.env.logs.filter((l) => l.message.includes('50ms'))).toHaveLength(
      2
    );
    // 다음 메시지는 새 예산으로 시작한다
    expect(h.F.matches(message(sent, 'xa'))).toBe(true);
  });

  it('스케줄 기능은 메시지에 맞지 않는다', async () => {
    const h = await one(
      base({
        trigger: { type: 'schedule', when: { kind: 'daily', at: '09:00' } },
      })
    );
    expect(h.F.matches(message([], '아무 글'))).toBe(false);
  });
});

describe('퇴장 트리거', () => {
  it('kinds 로 스스로 나감·내보내짐을 고른다. 이름은 피드에서', async () => {
    const sent: Sent[] = [];
    const left = await one(
      base({ trigger: { type: 'leave', kinds: ['left'] } })
    );
    expect(await left.F.allows(feed(sent, 2, '나간이'))).toBe(true);
    expect(await left.F.allows(feed(sent, 6, '쫓겨난이'))).toBe(false);
    const both = await one(base({ trigger: { type: 'leave' } }));
    const context = feed(sent, 6, '쫓겨난이');
    expect(await both.F.allows(context)).toBe(true);
    expect((await both.F.vars(context)).nickname).toBe('쫓겨난이');
  });
});

describe('조건 (가드)', () => {
  it('봇 관리자만', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({ guards: [{ type: 'botAdmin', onDenied: 'b' }] })
    );
    expect(await h.F.allows(feed(sent, 4, 'x'))).toBe(false);
    expect(sent.map((s) => s.text)).toEqual(['B']);
    expect(await h.F.allows(feed(sent, 4, 'x', { user: ADMIN_USER }))).toBe(
      true
    );
  });

  it('거절 문구가 없으면 조용히 막는다', async () => {
    const sent: Sent[] = [];
    const h = await one(base({ guards: [{ type: 'botAdmin' }] }));
    expect(await h.F.allows(feed(sent, 4, 'x'))).toBe(false);
    expect(sent).toEqual([]);
  });

  it('역할: 일반 단톡방을 막을 수 있다', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        guards: [{ type: 'role', allow: ['HOST'], allowNonOpenChat: false }],
      })
    );
    expect(await h.F.allows(message(sent, '안녕', { role: null }))).toBe(false);
    const open = await one(
      base({ guards: [{ type: 'role', allow: ['HOST'] }] })
    );
    expect(await open.F.allows(message(sent, '안녕', { role: null }))).toBe(
      true
    );
  });

  it('횟수 제한이 막으면 하루 한도는 깎이지 않는다', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        guards: [
          { type: 'throttle', key: 'room', max: 1, windowSeconds: 10 },
          { type: 'dailyQuota', key: 'roomUser', max: 5 },
        ],
      })
    );
    expect(await h.F.allows(feed(sent, 4, 'x'))).toBe(true);
    expect(await h.F.allows(feed(sent, 4, 'x'))).toBe(false);
    const state = JSON.parse(
      h.env.files.get('/bot/.studio/state.json') as string
    );
    expect(Object.values(state.daily)).toEqual([
      { day: '2026-12-07', count: 1 },
    ]);
    expect(Object.keys(state.throttle)).toEqual([`f|throttle|r:${MAIN_ROOM}`]);
  });

  it('하루 한도에 닿으면 자정까지 남은 초를 알려 준다 ({seconds})', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        guards: [{ type: 'dailyQuota', key: 'room', max: 1, onLimited: 'b' }],
        templates: { a: 'A', b: '{seconds}초' },
      }),
      { now: Date.UTC(2026, 11, 7, 14, 59, 0) } // 서울 23:59
    );
    await h.F.allows(feed(sent, 4, 'x'));
    await h.F.allows(feed(sent, 4, 'x'));
    expect(sent.map((s) => s.text)).toEqual(['60초']);
  });
});

describe('문구', () => {
  it('text: 방별 문구가 먼저, 없는 키는 빈 글', async () => {
    const h = await harness();
    const F = h.runtime.feature('hello');
    const context = message([], '안녕');
    const vars = await F.vars(context);
    expect(F.text(context, 'reply', vars)).toBe('어서 오세요, 홍길동님');
    expect(
      F.text(message([], '안녕', { room: OTHER_ROOM }), 'reply', vars)
    ).toBe('홍길동님 안녕하세요!');
    expect(F.text(context, 'nothing', vars)).toBe('');
  });

  it('vars: 명령은 command·args, 이름은 가린 것도 함께, 받은 메시지가 없으면 사람 변수가 없다', async () => {
    const h = await harness();
    const command = h.runtime.feature('lookup-score');
    const vars = await command.vars(message([], '/점수 홍 길동'), { extra: 1 });
    expect(vars).toMatchObject({
      room: '본방',
      nickname: '홍길동',
      nickname_masked: '홍*동',
      command: '/점수',
      args: '홍 길동',
      extra: 1,
      config: { apiBase: 'https://api.example.com' },
    });
    expect((vars.전체보기 as string).length).toBe(500);
    const noArgs = await command.vars(message([], '/점수'));
    expect(noArgs.args).toBe('');
    const schedule = await h.runtime
      .feature('morning-notice')
      .vars(message([], 'x'));
    expect(schedule.nickname).toBeUndefined();
    const unknown = await h.runtime.feature('nope').vars(message([], 'x'));
    expect(unknown.nickname).toBeUndefined();
  });

  it('이름을 알 수 없으면 빈 이름', async () => {
    const h = await harness();
    const context = message([], '안녕', { name: '' });
    expect((await h.runtime.feature('hello').vars(context)).nickname).toBe('');
  });
});

describe('단계', () => {
  it('생성 코드의 위치가 JSON 과 맞지 않으면(구조가 바뀜) 다시 만들라고 던진다', async () => {
    const h = await harness();
    const F = h.runtime.feature('hello');
    const context = message([], '안녕');
    const vars = await F.vars(context);
    await expect(F.send(context, 'steps/0', vars)).rejects.toThrow(
      '기능 hello 의 steps/0 는 send 단계가 아닙니다. 코드를 다시 만들고 봇을 다시 시작해 주세요'
    );
    await expect(F.reply(context, 'steps/9/x', vars)).rejects.toThrow(
      'reply 단계가 아닙니다'
    );
    expect(() => F.test('steps/0', vars)).toThrow('조건이 아닙니다');
    await expect(
      h.runtime.feature('nope').reply(context, 'steps/0', vars)
    ).rejects.toThrow('기능 nope 를 불러오지 못했습니다');
  });

  it('reply 의 이미지: https 만 보낸다', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        steps: [
          {
            type: 'reply',
            template: 'b',
            imageUrl: 'https://img.example.com/{nickname}.png',
          },
          {
            type: 'reply',
            template: 'b',
            imageUrl: 'http://img.example.com/a.png',
          },
        ],
      })
    );
    const context = feed(sent, 4, 'x');
    const vars = await h.F.vars(context);
    await h.F.reply(context, 'steps/0', vars);
    await h.F.reply(context, 'steps/1', vars);
    expect(sent).toEqual([
      { room: MAIN_ROOM, text: 'B', kind: 'text' },
      { room: MAIN_ROOM, text: 'https://img.example.com/x.png', kind: 'image' },
      { room: MAIN_ROOM, text: 'B', kind: 'text' },
    ]);
  });

  it('send: 정한 방으로, 받은 메시지가 없으면 bot.api 로', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        steps: [
          {
            type: 'send',
            to: { kind: 'room', roomId: OTHER_ROOM },
            template: 'b',
          },
        ],
      })
    );
    await h.F.send(
      feed(sent, 4, 'x'),
      'steps/0',
      await h.F.vars(feed(sent, 4, 'x'))
    );
    expect(sent).toEqual([{ room: OTHER_ROOM, text: 'B', kind: 'text' }]);
    await h.F.send(null, 'steps/0', await h.F.vars(null));
    expect(h.botSent).toEqual([{ room: OTHER_ROOM, text: 'B', kind: 'text' }]);
  });

  it('send(adminRoom) 를 스케줄에서: 범위의 방들의 운영진 방으로 (겹치면 한 번)', async () => {
    const h = await one(
      base({
        trigger: { type: 'schedule', when: { kind: 'daily', at: '09:00' } },
        scope: {
          rooms: 'list',
          roomIds: [MAIN_ROOM, OTHER_ROOM, '18400000000000004'],
        },
        steps: [{ type: 'send', to: { kind: 'adminRoom' }, template: 'b' }],
      }),
      {
        rooms: {
          schemaVersion: 1,
          rooms: {
            [MAIN_ROOM]: { adminRoomId: ADMIN_ROOM, features: {} },
            [OTHER_ROOM]: { adminRoomId: ADMIN_ROOM, features: {} },
          },
        },
      }
    );
    await h.F.send(null, 'steps/0', await h.F.vars(null));
    expect(h.botSent.map((s) => s.room)).toEqual([ADMIN_ROOM]);
  });

  it('send(scopeRooms) 를 rooms.json 에서 켠 방으로, 없으면 건너뛴다', async () => {
    const h = await one(
      base({
        enabledByDefault: false,
        trigger: { type: 'schedule', when: { kind: 'daily', at: '09:00' } },
        steps: [{ type: 'send', to: { kind: 'scopeRooms' }, template: 'b' }],
      }),
      {
        rooms: {
          schemaVersion: 1,
          rooms: {
            [OTHER_ROOM]: {
              label: '둘째방',
              features: { f: { enabled: true } },
            },
            [MAIN_ROOM]: { features: {} },
          },
        },
      }
    );
    await h.F.send(null, 'steps/0', await h.F.vars(null));
    expect(h.botSent).toEqual([{ room: OTHER_ROOM, text: 'B', kind: 'text' }]);
    const empty = await one(
      base({
        scope: { rooms: 'list', roomIds: [] },
        steps: [{ type: 'send', to: { kind: 'scopeRooms' }, template: 'b' }],
      })
    );
    await empty.F.send(null, 'steps/0', await empty.F.vars(null));
    expect(empty.botSent).toEqual([]);
  });

  it('받은 메시지도 bot 도 없으면 보낼 수 없다고 던진다', async () => {
    const h = await harness({
      features: [
        base({
          steps: [
            {
              type: 'send',
              to: { kind: 'room', roomId: OTHER_ROOM },
              template: 'b',
            },
          ],
        }),
      ],
      start: false,
    });
    await h.runtime.start({ projectDir: '/bot', bot: undefined as never });
    const F = h.runtime.feature('f');
    await expect(F.send(null, 'steps/0', await F.vars(null))).rejects.toThrow(
      'studio.start({ bot }) 가 불리지 않아 보낼 수 없습니다'
    );
  });

  it('fail: onError 가 없거나 받은 메시지가 없으면 기록만 한다', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        steps: [
          { type: 'code', ref: 'src/hooks/a.ts#run', onError: 'b' },
          { type: 'reply', template: 'a' },
        ],
      }),
      { ipc: true }
    );
    const context = feed(sent, 4, 'x');
    const vars = await h.F.vars(context);
    await h.F.fail(context, 'steps/1', vars, 'plain');
    await h.F.fail(null, 'steps/0', vars, new Error('boom'));
    await h.F.fail(context, 'steps/9', vars, new Error('boom'));
    expect(sent).toEqual([]);
    await h.F.fail(context, 'steps/0', vars, new Error('boom'));
    expect(sent.map((s) => s.text)).toEqual(['B']);
    const traces = h.ipc?.sent
      .filter((m) => m.type === 'trace')
      .map((m) => (m as { steps: { at: string; note?: string }[] }).steps[0]);
    expect(traces?.map((t) => `${t?.at} ${t?.note}`)).toEqual([
      'step:1:reply plain',
      'step:0:code boom',
      'step:9:step boom',
      'step:0:code boom',
    ]);
  });

  it('code: 사람의 함수를 부르고 결과를 돌려준다. 비밀값은 이름으로 읽는다', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        steps: [
          {
            type: 'code',
            ref: 'src/hooks/a.ts#run',
            output: 'out',
            onError: 'b',
          },
        ],
      }),
      { vars: { HOOK_KEY: 'hook-secret' } }
    );
    const context = feed(sent, 4, '사람');
    const vars = await h.F.vars(context);
    const result = await h.F.code(
      context,
      'steps/0',
      vars,
      ({ context: c, vars: v, secret }) => ({
        room: c.room.name,
        nickname: v.nickname,
        key: secret('HOOK_KEY'),
      })
    );
    expect(result).toEqual({
      room: '본방',
      nickname: '사람',
      key: 'hook-secret',
    });
  });
});

describe('카드', () => {
  const cardFeature = base({
    steps: [
      {
        type: 'kakaolink',
        templateId: 7,
        args: { NAME: '{nickname}' },
        fallback: 'b',
      },
    ],
  });

  it('프로젝트에 카카오링크 설정이 없으면 시도하지 않고 폴백 (실패로 세지 않는다)', async () => {
    const sent: Sent[] = [];
    const noLink = { ...project };
    delete noLink.kakaoLink;
    const h = await one(cardFeature, { project: noLink });
    const context = feed(sent, 4, 'x');
    expect(await h.F.card(context, 'steps/0', await h.F.vars(context))).toBe(
      'fallback'
    );
    expect(sent.map((s) => s.text)).toEqual(['B']);
    expect(h.env.cardsMade).toEqual([]);
  });

  it('IRIS_URL 이나 앱 키가 없으면 폴백', async () => {
    const sent: Sent[] = [];
    const h = await one(cardFeature, { vars: { IRIS_URL: undefined } });
    const context = feed(sent, 4, 'x');
    expect(await h.F.card(context, 'steps/0', await h.F.vars(context))).toBe(
      'fallback'
    );
    const noKey = await one(cardFeature, {
      vars: { KAKAOLINK_APP_KEY: undefined },
    });
    expect(
      await noKey.F.card(context, 'steps/0', await noKey.F.vars(context))
    ).toBe('fallback');
    expect([...h.env.cardsMade, ...noKey.env.cardsMade]).toEqual([]);
  });

  it('보내는 도구는 설정이 같으면 다시 만들지 않는다', async () => {
    const sent: Sent[] = [];
    const h = await one(cardFeature, {
      vars: { IRIS_TLS_FINGERPRINT: 'AB:CD' },
    });
    const context = feed(sent, 4, 'x');
    expect(await h.F.card(context, 'steps/0', await h.F.vars(context))).toBe(
      'card'
    );
    expect(await h.F.card(context, 'steps/0', await h.F.vars(context))).toBe(
      'card'
    );
    expect(h.env.cardsMade).toHaveLength(1);
    expect(h.env.cardsMade[0]?.tlsFingerprint).toBe('AB:CD');
    expect(h.env.cardCalls[0]?.args).toEqual({ NAME: 'x' });
  });

  it('실패 기록이 있는 방에서 성공하면 기록을 지운다', async () => {
    const sent: Sent[] = [];
    const h = await one(cardFeature);
    const context = feed(sent, 4, 'x');
    h.env.cardResult = async () => {
      throw new Error('세션 만료');
    };
    expect(await h.F.card(context, 'steps/0', await h.F.vars(context))).toBe(
      'fallback'
    );
    h.env.cardResult = async () => undefined;
    expect(await h.F.card(context, 'steps/0', await h.F.vars(context))).toBe(
      'card'
    );
    const state = JSON.parse(
      h.env.files.get('/bot/.studio/state.json') as string
    );
    expect(state.cards).toEqual({});
    expect(h.env.logs.some((l) => l.message.includes('세션 만료'))).toBe(true);
  });
});

describe('HTTP 단계', () => {
  const http = (
    step: Partial<Extract<Feature['steps'][number], { type: 'http' }>>
  ) =>
    base({
      steps: [
        {
          type: 'http',
          method: 'GET',
          url: 'https://api.example.com/x',
          timeoutMs: 1000,
          output: 'r',
          onError: 'b',
          ...step,
        },
      ],
    });
  const call = async (
    feature: Feature,
    options: Parameters<typeof harness>[0] = {}
  ) => {
    const h = await one(feature, options);
    const vars = await h.F.vars(feed([], 4, 'x'));
    return { h, result: h.F.http('steps/0', vars) };
  };

  it('주소가 http(s) 가 아니거나 읽을 수 없으면 거절', async () => {
    await expect(
      (await call(http({ url: 'ftp://a.example.com/' }))).result
    ).rejects.toThrow('http 나 https 주소만 쓸 수 있습니다');
    await expect(
      (await call(http({ url: '{nothing}' }))).result
    ).rejects.toThrow('주소를 읽을 수 없습니다');
  });

  it('Iris 주소·이 컴퓨터·사설망으로는 요청하지 않는다', async () => {
    await expect(
      (await call(http({ url: 'http://127.0.0.1:3000/aot' }))).result
    ).rejects.toThrow('Iris 주소로는 요청할 수 없습니다');
    await expect(
      (
        await call(http({ url: 'http://iris.local:3000/' }), {
          vars: { IRIS_URL: 'http://iris.local:3000' },
        })
      ).result
    ).rejects.toThrow('Iris 주소로는 요청할 수 없습니다');
    const h = await one(http({ url: 'https://evil.example.com/' }));
    h.env.dns['evil.example.com'] = '192.168.0.10';
    await expect(
      h.F.http('steps/0', await h.F.vars(feed([], 4, 'x')))
    ).rejects.toThrow('이 컴퓨터나 사설망 주소로는 요청할 수 없습니다');
    const viaName = await one(http({ url: 'https://other.example.com/' }), {
      vars: { IRIS_URL: '10.1.1.1:3000' },
    });
    viaName.env.dns['other.example.com'] = '10.1.1.1';
    await expect(
      viaName.F.http('steps/0', await viaName.F.vars(feed([], 4, 'x')))
    ).rejects.toThrow('Iris 주소로는 요청할 수 없습니다');
  });

  describe('허용 주소 (project.network.allowedHosts, STUDIO.md 2.6)', () => {
    const allowed = (
      allowedHosts: { host: string; ports?: number[] }[],
      vars: Record<string, string | undefined> = {}
    ) => ({
      project: { ...project, network: { allowedHosts } },
      vars: { IRIS_URL: '127.0.0.1:3000', ...vars },
    });
    const run = async (
      url: string,
      options: ReturnType<typeof allowed>,
      dns: Record<string, string | string[]> = {}
    ) => {
      const h = await one(http({ url }), options);
      Object.assign(h.env.dns, dns);
      const result = h.F.http('steps/0', await h.F.vars(feed([], 4, 'x')));
      return { h, result };
    };

    it('적은 사설 IP 와 포트로는 요청한다. 다른 포트·적지 않은 IP 는 막는다', async () => {
      const options = allowed([{ host: '192.168.0.20', ports: [8080] }]);
      const ok = await run('http://192.168.0.20:8080/api', options);
      await expect(ok.result).resolves.toEqual({});
      expect(ok.h.env.requests).toHaveLength(1);
      await expect(
        (await run('http://192.168.0.20:9090/api', options)).result
      ).rejects.toThrow('사설망');
      await expect(
        (await run('http://192.168.0.21:8080/api', options)).result
      ).rejects.toThrow('사설망');
    });

    it('범위로 적으면 그 안의 IP, 이름으로 적으면 그 이름 (포트를 적지 않으면 80·443 만)', async () => {
      const options = allowed([
        { host: '192.168.10.0/24', ports: [8080] },
        { host: 'nas.home.arpa' },
      ]);
      await expect(
        (await run('http://192.168.10.7:8080/', options)).result
      ).resolves.toEqual({});
      const nas = { 'nas.home.arpa': '192.168.0.30' };
      await expect(
        (await run('https://nas.home.arpa/x', options, nas)).result
      ).resolves.toEqual({});
      await expect(
        (await run('http://nas.home.arpa:5000/x', options, nas)).result
      ).rejects.toThrow('사설망');
    });

    it('이 컴퓨터·링크 로컬·연결한 Iris 는 적어도 열리지 않는다', async () => {
      const options = allowed(
        [
          { host: '127.0.0.1', ports: [3000, 5555] },
          { host: '169.254.169.254' },
          { host: '192.168.0.50', ports: [3000] },
        ],
        { IRIS_URL: 'http://192.168.0.50:3000' }
      );
      await expect(
        (await run('http://127.0.0.1:5555/', options)).result
      ).rejects.toThrow('이 컴퓨터');
      await expect(
        (await run('http://169.254.169.254/latest/meta-data', options)).result
      ).rejects.toThrow();
      await expect(
        (await run('http://192.168.0.50:3000/aot', options)).result
      ).rejects.toThrow('Iris 주소로는 요청할 수 없습니다');
    });

    it('Iris 를 이름으로 연결했으면 그 이름이 풀린 주소도 막는다. 못 풀면 허용 목록을 쓰지 않는다', async () => {
      const list = [{ host: '192.168.0.50', ports: [3000] }];
      const named = await run(
        'http://192.168.0.50:3000/',
        allowed(list, { IRIS_URL: 'http://phone.home.arpa:3000' }),
        { 'phone.home.arpa': '192.168.0.50' }
      );
      await expect(named.result).rejects.toThrow(
        'Iris 주소로는 요청할 수 없습니다'
      );
      expect(named.h.env.resolved).toContain('phone.home.arpa');
      const unknown = allowed(list, { IRIS_URL: 'http://gone.home.arpa:3000' });
      await expect(
        (await run('http://192.168.0.50:3000/', unknown)).result
      ).rejects.toThrow('사설망');
      // 공개 주소는 그대로 된다
      await expect(
        (await run('https://api.example.com/', unknown)).result
      ).resolves.toEqual({});
    });

    it('DNS 재바인딩: 풀린 주소 가운데 하나라도 막힌 것이면 요청하지 않고, IP 허용은 이름으로 부른 요청에 맞지 않는다', async () => {
      const options = allowed(
        [{ host: 'nas.home.arpa' }, { host: '192.168.0.30' }],
        { IRIS_URL: 'http://192.168.0.99:3000' }
      );
      const rebind = await run('https://nas.home.arpa/', options, {
        'nas.home.arpa': ['192.168.0.30', '127.0.0.1'],
      });
      await expect(rebind.result).rejects.toThrow('이 컴퓨터');
      const publicName = await run('https://api.example.com/', options, {
        'api.example.com': '192.168.0.30',
      });
      await expect(publicName.result).rejects.toThrow('사설망');
    });
  });

  it('IRIS_URL 이 없거나 읽을 수 없어도 사설망 검사는 한다', async () => {
    await expect(
      (
        await call(http({ url: 'http://10.0.0.1/' }), {
          vars: { IRIS_URL: undefined },
        })
      ).result
    ).rejects.toThrow('사설망');
    await expect(
      (
        await call(http({ url: 'http://10.0.0.1/' }), {
          vars: { IRIS_URL: 'http://[bad' },
        })
      ).result
    ).rejects.toThrow('사설망');
  });

  it('비밀값이 없으면 이름만 말하고 던진다', async () => {
    await expect(
      (await call(http({ headers: { 'x-key': { secret: 'MISSING_KEY' } } })))
        .result
    ).rejects.toThrow('비밀값 MISSING_KEY 이 설정되어 있지 않습니다');
  });

  it('POST 본문은 JSON 으로 보낸다 (content-type 을 정했으면 그대로)', async () => {
    const { h, result } = await call(
      http({
        method: 'POST',
        body: '{"name":"{nickname}"}',
        headers: { 'X-Mode': 'a{nickname}' },
      })
    );
    await result;
    expect(h.env.requests[0]).toMatchObject({
      method: 'POST',
      body: '{"name":"x"}',
      headers: { 'X-Mode': 'ax', 'content-type': 'application/json' },
      maxBytes: 1024 * 1024,
    });
    const typed = await call(
      http({
        method: 'POST',
        body: 'a=1',
        headers: { 'Content-Type': 'text/plain' },
      })
    );
    await typed.result;
    expect(typed.h.env.requests[0]?.headers).toEqual({
      'Content-Type': 'text/plain',
    });
    const getWithBody = await call(http({ method: 'GET', body: 'ignored' }));
    await getWithBody.result;
    expect(getWithBody.h.env.requests[0]?.body).toBeUndefined();
  });

  it('2xx 가 아니거나 JSON 이 아니면 던진다', async () => {
    const h = await one(http({}));
    const vars = await h.F.vars(feed([], 4, 'x'));
    h.env.respond = async () => ({ status: 500, body: '{}' });
    await expect(h.F.http('steps/0', vars)).rejects.toThrow(
      '응답 코드가 500 입니다'
    );
    h.env.respond = async () => ({ status: 199, body: '{}' });
    await expect(h.F.http('steps/0', vars)).rejects.toThrow(
      '응답 코드가 199 입니다'
    );
    h.env.respond = async () => ({ status: 200, body: '<html>' });
    await expect(h.F.http('steps/0', vars)).rejects.toThrow(
      '응답이 JSON 이 아닙니다'
    );
  });
});

describe('스케줄 due', () => {
  it('스케줄이 아닌 기능이나 없는 기능은 false', async () => {
    const h = await harness();
    expect(await h.runtime.feature('hello').due()).toBe(false);
    expect(await h.runtime.feature('nope').due()).toBe(false);
  });

  it('interval: 정각 정렬이 아니면 마지막 실행에서 센다', async () => {
    const h = await one(
      base({
        trigger: {
          type: 'schedule',
          when: { kind: 'interval', minutes: 2, alignToClock: false },
        },
      })
    );
    expect(await h.F.due()).toBe(true);
    h.env.advance(60_000);
    expect(await h.F.due()).toBe(false);
    h.env.advance(60_000);
    expect(await h.F.due()).toBe(true);
  });
});

describe('범위 list 와 그 밖의 경계', () => {
  it('list 범위: roomIds 의 방에서만 (방별 켜짐과 무관)', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        enabledByDefault: false,
        scope: { rooms: 'list', roomIds: [OTHER_ROOM] },
      })
    );
    expect(await h.F.allows(feed(sent, 4, 'x'))).toBe(false);
    expect(await h.F.allows(feed(sent, 4, 'x', { room: OTHER_ROOM }))).toBe(
      true
    );
    const none = await one(base({ scope: { rooms: 'list' } }));
    expect(await none.F.isEnabledIn(feed(sent, 4, 'x'))).toBe(false);
    await none.F.send(null, 'steps/0', await none.F.vars(null)).catch(
      () => undefined
    );
    const noTargets = await one(
      base({
        scope: { rooms: 'list' },
        steps: [{ type: 'send', to: { kind: 'scopeRooms' }, template: 'b' }],
      })
    );
    await noTargets.F.send(null, 'steps/0', await noTargets.F.vars(null));
    expect(noTargets.botSent).toEqual([]);
  });

  it('역할을 알 수 없으면(getType 이 null) 일반 단톡방과 같게 본다', async () => {
    const h = await one(
      base({
        guards: [{ type: 'role', allow: ['HOST'], allowNonOpenChat: false }],
      })
    );
    const real = feed([], 4, 'x');
    const context = {
      room: real.room,
      sender: {
        getIdAsString: () => '1',
        getName: async () => 'x',
        getType: async () => null,
      },
      message: real.message,
      reply: async () => undefined,
      replyImageUrl: async () => undefined,
    };
    expect(await h.F.allows(context)).toBe(false);
  });

  it('시계가 뒤로 간 경우 앞날의 기록은 구간에 넣지 않는다', async () => {
    const sent: Sent[] = [];
    const h = await one(
      base({
        guards: [{ type: 'throttle', key: 'user', max: 1, windowSeconds: 60 }],
      })
    );
    expect(await h.F.allows(feed(sent, 4, 'x'))).toBe(true);
    h.env.setNow(h.env.now() - 30_000);
    expect(await h.F.allows(feed(sent, 4, 'x'))).toBe(true);
  });

  it('샌드박스 안에서 "지금 실행"이 아닌 스케줄의 due 는 false, code 단계는 실행했다고 적는다', async () => {
    const { sandboxRuns } = await import('../src/shared.ts');
    const { StateStore } = await import('../src/store.ts');
    const h = await one(
      base({
        trigger: { type: 'schedule', when: { kind: 'daily', at: '09:00' } },
        steps: [{ type: 'code', ref: 'src/hooks/a.ts#run', onError: 'b' }],
      })
    );
    const run = {
      sends: [],
      trace: [] as Array<{ at: string; note?: string }>,
      store: new StateStore(h.env, null),
      http: { mode: 'fake' as const, responses: {} },
      forceDue: 'other',
    };
    const context = feed([], 4, 'x');
    await sandboxRuns.run(run as never, async () => {
      expect(await h.F.due()).toBe(false);
      await h.F.code(context, 'steps/0', await h.F.vars(context), () => 1);
    });
    expect(run.trace.at(-1)).toMatchObject({
      at: 'step:0:code',
      note: '직접 쓴 코드를 실행했습니다',
    });
  });
});

describe('손으로 고친 코드', () => {
  it('F.vars 로 만들지 않은 변수도 받는다 (그때의 내용으로)', async () => {
    const sent: Sent[] = [];
    const h = await one(base({}));
    await h.F.reply(feed(sent, 4, 'x'), 'steps/0', { nickname: '직접' });
    expect(sent.map((s) => s.text)).toEqual(['A 직접']);
  });
});
