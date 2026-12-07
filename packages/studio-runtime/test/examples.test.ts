// docs/STUDIO.md 4.7 의 예제 네 기능을, 그 문서의 생성 코드 그대로 + node-iris 의 진짜 ChatContext 로 돌린다.
import './cwd.ts';
import { describe, expect, it } from 'vitest';
import { lookupScore, morningNotice } from '../../studio-core/test/fixtures.ts';
import type { Feature } from '@iris-box/studio-core';
import { generated } from './generated.ts';
import {
  ADMIN_ROOM,
  MAIN_ROOM,
  OTHER_ROOM,
  type Sent,
  feed,
  harness,
  message,
} from './harness.ts';
import { settle } from './fakes.ts';

const SCORE_OK = {
  status: 200,
  body: JSON.stringify({ items: [{ name: '홍길동', score: 12345 }] }),
};

describe('예제 1 — 키워드에 답하기 (hello)', () => {
  it('켜진 방에서 정확히 맞는 글에 방별 문구로 답한다', async () => {
    const h = await harness();
    const { hello } = generated(h.runtime);
    const sent: Sent[] = [];
    await new hello().run(message(sent, '안녕'));
    await new hello().run(message(sent, 'ㅎㅇ'));
    await new hello().run(message(sent, '안녕하세요')); // exact 라서 아님
    expect(sent).toEqual([
      { room: MAIN_ROOM, text: '어서 오세요, 홍길동님', kind: 'text' },
      { room: MAIN_ROOM, text: '어서 오세요, 홍길동님', kind: 'text' },
    ]);
  });

  it('꺼진 방·설정이 없는 방에서는 아무 말도 하지 않는다', async () => {
    const h = await harness();
    const { hello } = generated(h.runtime);
    const sent: Sent[] = [];
    await new hello().run(message(sent, '안녕', { room: OTHER_ROOM }));
    await new hello().run(message(sent, '안녕', { room: '999' }));
    expect(sent).toEqual([]);
  });

  it('같은 방·같은 사람은 60초에 3번까지, 넘으면 남은 초를 알려 준다', async () => {
    const h = await harness();
    const { hello } = generated(h.runtime);
    const sent: Sent[] = [];
    for (let i = 0; i < 3; i += 1) {
      await new hello().run(message(sent, '안녕'));
      h.env.advance(10_000);
    }
    await new hello().run(message(sent, '안녕'));
    expect(sent.at(-1)?.text).toBe('30초 뒤에 다시 해 주세요.');
    // 다른 사람은 따로 센다
    await new hello().run(
      message(sent, '안녕', { user: '400000099', name: '김철수' })
    );
    expect(sent.at(-1)?.text).toBe('어서 오세요, 김철수님');
    // 첫 번째 것이 구간을 벗어나면 다시 된다
    h.env.advance(30_000);
    await new hello().run(message(sent, '안녕'));
    expect(sent.at(-1)?.text).toBe('어서 오세요, 홍길동님');
  });
});

describe('횟수 제한은 다시 시작해도 남는다', () => {
  it('3번 쓴 뒤 런타임을 새로 만들어도 4번째는 막힌다', async () => {
    const h = await harness();
    const sent: Sent[] = [];
    for (let i = 0; i < 3; i += 1) {
      await new (generated(h.runtime).hello)().run(message(sent, '안녕'));
    }
    await h.runtime.stop();
    const again = await harness({ env: h.env });
    await new (generated(again.runtime).hello)().run(message(sent, '안녕'));
    expect(sent.map((s) => s.text)).toEqual([
      '어서 오세요, 홍길동님',
      '어서 오세요, 홍길동님',
      '어서 오세요, 홍길동님',
      '60초 뒤에 다시 해 주세요.',
    ]);
  });
});

describe('예제 2 — 명령 + 인자 → HTTP → 카드 (lookup-score)', () => {
  it('비밀값을 헤더에 넣어 조회하고 카드를 보낸다', async () => {
    const h = await harness();
    h.env.respond = async () => SCORE_OK;
    const { lookupScore: Controller } = generated(h.runtime);
    const sent: Sent[] = [];
    await new Controller().run(message(sent, '/점수 홍길동'));
    expect(sent).toEqual([]);
    const request = h.env.requests[0];
    expect(request?.url.href).toBe(
      'https://api.example.com/score?name=%ED%99%8D%EA%B8%B8%EB%8F%99'
    );
    expect(request?.headers).toEqual({ Authorization: 'score-api-key-secret' });
    expect(request?.timeoutMs).toBe(8000);
    expect(h.env.cardsMade).toEqual([
      {
        irisUrl: '127.0.0.1:3000',
        appKey: 'kakao-app-key',
        origin: 'https://example.com',
        token: 'iris-token-secret',
        tlsFingerprint: undefined,
      },
    ]);
    expect(
      h.env.cardCalls.map(({ room, templateId, args }) => ({
        room,
        templateId,
        args,
      }))
    ).toEqual([
      {
        room: '본방',
        templateId: 12345,
        args: { NICKNAME: '홍*동', SCORE: '12,345', DATE: '2026-12-07 09:00' },
      },
    ]);
  });

  it('인자가 없으면 node-iris 의 @HasParam 이 막는다', async () => {
    const h = await harness();
    const { lookupScore: Controller } = generated(h.runtime);
    const sent: Sent[] = [];
    await new Controller().run(message(sent, '/점수'));
    expect(h.env.requests).toEqual([]);
  });

  it('꺼진 방에서는 @HasRole(F.isEnabledIn) 이 조용히 막는다', async () => {
    const h = await harness();
    const { lookupScore: Controller } = generated(h.runtime);
    const sent: Sent[] = [];
    await new Controller().run(
      message(sent, '/점수 홍길동', { room: OTHER_ROOM })
    );
    expect(sent).toEqual([]);
    expect(h.env.requests).toEqual([]);
  });

  it('결과가 없거나 여럿이면 분기의 문구를 보내고 멈춘다', async () => {
    const h = await harness();
    const { lookupScore: Controller } = generated(h.runtime);
    const sent: Sent[] = [];
    h.env.respond = async () => ({ status: 200, body: '{"items":[]}' });
    await new Controller().run(message(sent, '/점수 없는사람'));
    h.env.respond = async () => ({ status: 200, body: '{"items":[{},{}]}' });
    await new Controller().run(message(sent, '/점수 홍'));
    expect(sent.map((s) => s.text)).toEqual([
      "'없는사람' 님을 찾지 못했어요.",
      '같은 이름이 2명 있어요. 조금 더 정확히 입력해 주세요.',
    ]);
    expect(h.env.cardCalls).toEqual([]);
  });

  it('HTTP 가 실패하면 onError 문구. 오류에 비밀값이 섞여도 로그·기록에 나오지 않는다', async () => {
    const h = await harness({ ipc: true });
    const { lookupScore: Controller } = generated(h.runtime);
    const sent: Sent[] = [];
    h.env.respond = async (request) => {
      throw new Error(`거절됨: ${request.headers.Authorization}`);
    };
    await new Controller().run(message(sent, '/점수 홍길동'));
    expect(sent.map((s) => s.text)).toEqual([
      '조회 중 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.',
    ]);
    const everything = JSON.stringify(h.ipc?.sent);
    expect(everything).toContain('거절됨: [비밀값]');
    expect(everything).not.toContain('score-api-key-secret');
  });

  it('카드를 못 보내면 폴백 글. 그 방에서 연속 2번 실패하면 자정까지 바로 폴백', async () => {
    const h = await harness();
    h.env.respond = async () => SCORE_OK;
    h.env.cardResult = async () => {
      throw new Error('KakaoLinkSendException: Send failed');
    };
    const { lookupScore: Controller } = generated(h.runtime);
    const sent: Sent[] = [];
    const fallback = '홍*동님 점수: 12,345점 (2026-12-07 09:00 기준)';
    await new Controller().run(message(sent, '/점수 홍길동'));
    await new Controller().run(message(sent, '/점수 홍길동'));
    expect(h.env.cardCalls).toHaveLength(2);
    await new Controller().run(message(sent, '/점수 홍길동'));
    expect(h.env.cardCalls).toHaveLength(2); // 세 번째는 시도하지 않는다
    expect(sent.map((s) => s.text)).toEqual([fallback, fallback, fallback]);
    // 서울 자정이 지나면 다시 시도하고, 성공하면 기록을 지운다
    h.env.setNow(Date.UTC(2026, 11, 7, 15, 0, 1));
    h.env.cardResult = async () => undefined;
    await new Controller().run(message(sent, '/점수 홍길동'));
    expect(h.env.cardCalls).toHaveLength(3);
    expect(sent).toHaveLength(3);
  });

  it('하루 한도는 사람마다, 서울 자정에 초기화된다 (다시 시작해도 유지)', async () => {
    const quotaOf2: Feature = {
      ...lookupScore,
      guards: [{ type: 'dailyQuota', key: 'user', max: 2, onLimited: 'quota' }],
    };
    const h = await harness({
      features: [quotaOf2],
      now: Date.UTC(2026, 11, 7, 14, 0),
    });
    h.env.respond = async () => SCORE_OK;
    const sent: Sent[] = [];
    const run = async (runtime = h.runtime) =>
      new (generated(runtime).lookupScore)().run(message(sent, '/점수 홍길동'));
    await run();
    await run();
    await run();
    expect(sent.at(-1)?.text).toBe('오늘은 여기까지! 내일 다시 이용해 주세요.');
    expect(h.env.requests).toHaveLength(2);
    // 런타임을 다시 만들어도(봇 재시작) 오늘의 횟수가 남는다
    await h.runtime.stop();
    const again = await harness({ env: h.env });
    await run(again.runtime);
    expect(h.env.requests).toHaveLength(2);
    // 서울 자정(15:00 UTC)이 지나면 다시 된다
    h.env.setNow(Date.UTC(2026, 11, 7, 15, 0, 0));
    await run(again.runtime);
    expect(h.env.requests).toHaveLength(3);
  });

  it('역할 조건: 오픈채팅의 역할이 맞지 않으면 막는다', async () => {
    const hostOnly: Feature = {
      ...lookupScore,
      guards: [{ type: 'role', allow: ['HOST'], onDenied: 'quota' }],
    };
    const h = await harness({ features: [hostOnly] });
    h.env.respond = async () => SCORE_OK;
    const { lookupScore: Controller } = generated(h.runtime);
    const sent: Sent[] = [];
    await new Controller().run(message(sent, '/점수 홍길동', { role: 2 }));
    expect(sent.map((s) => s.text)).toEqual([
      '오늘은 여기까지! 내일 다시 이용해 주세요.',
    ]);
    await new Controller().run(message(sent, '/점수 홍길동', { role: 1 }));
    expect(h.env.requests).toHaveLength(1);
    // 일반 단톡방(역할 없음)은 allowNonOpenChat 기본값(true)으로 허용
    await new Controller().run(message(sent, '/점수 홍길동', { role: null }));
    expect(h.env.requests).toHaveLength(2);
  });
});

describe('예제 3 — 정해진 시각 공지 (morning-notice)', () => {
  it('평일 09:00 에 목록의 방으로 한 번만 보낸다 (같은 분에 두 번 보내지 않는다)', async () => {
    const h = await harness();
    const { morningNotice: Controller } = generated(h.runtime);
    await new Controller().tick();
    h.env.advance(20_000);
    await new Controller().tick();
    expect(h.botSent).toEqual([
      {
        room: MAIN_ROOM,
        text: '좋은 아침입니다! 오늘은 2026-12-07 09:00입니다.',
        kind: 'text',
      },
    ]);
    h.env.advance(60_000); // 09:01
    await new Controller().tick();
    expect(h.botSent).toHaveLength(1);
  });

  it('주말에는 보내지 않는다', async () => {
    const h = await harness({ now: Date.UTC(2026, 11, 6, 0, 0, 10) }); // 일요일
    const { morningNotice: Controller } = generated(h.runtime);
    await new Controller().tick();
    expect(h.botSent).toEqual([]);
  });

  it('제외 시간대에는 보내지 않는다', async () => {
    const early: Feature = {
      ...morningNotice,
      trigger: {
        type: 'schedule',
        when: { kind: 'interval', minutes: 1, alignToClock: true },
        exclude: [{ from: '06:00', to: '06:10' }],
      },
    };
    const h = await harness({
      features: [early],
      now: Date.UTC(2026, 11, 6, 21, 5),
    }); // 서울 06:05
    const { morningNotice: Controller } = generated(h.runtime);
    await new Controller().tick();
    expect(h.botSent).toEqual([]);
    h.env.advance(5 * 60_000); // 06:10
    await new Controller().tick();
    expect(h.botSent).toHaveLength(1);
  });

  it('최소 대화 수: 마지막 발송 뒤 그 방에 대화가 5개 있어야 다음 날 보낸다', async () => {
    const h = await harness();
    const { morningNotice: Controller } = generated(h.runtime);
    const Counter = h.runtime.controllers[0] as new () => {
      count(context: unknown): Promise<void>;
    };
    await new Controller().tick();
    expect(h.botSent).toHaveLength(1);
    const sent: Sent[] = [];
    for (let i = 0; i < 4; i += 1)
      await new Counter().count(message(sent, '잡담'));
    h.env.advance(86_400_000); // 화요일 09:00
    await new Controller().tick();
    expect(h.botSent).toHaveLength(1);
    await new Counter().count(message(sent, '잡담'));
    h.env.advance(86_400_000); // 수요일 09:00
    await new Controller().tick();
    expect(h.botSent).toHaveLength(2);
  });

  it('같은 내용 건너뛰기: 직전과 글이 같으면 보내지 않는다', async () => {
    const same: Feature = {
      ...morningNotice,
      guards: [{ type: 'skipIfSameAsLast' }],
      templates: { message: '매일 같은 공지' },
    };
    const h = await harness({ features: [same] });
    const { morningNotice: Controller } = generated(h.runtime);
    await new Controller().tick();
    h.env.advance(86_400_000);
    await new Controller().tick();
    expect(h.botSent).toHaveLength(1);
    h.put('studio/features/morning-notice.json', {
      ...same,
      templates: { message: '새 공지' },
    });
    await h.runtime.reload();
    h.env.advance(86_400_000);
    await new Controller().tick();
    expect(h.botSent.map((s) => s.text)).toEqual(['매일 같은 공지', '새 공지']);
  });

  it('스케줄 실행 기록은 다시 시작해도 남는다 (같은 분에 다시 보내지 않는다)', async () => {
    const h = await harness();
    await new (generated(h.runtime).morningNotice)().tick();
    await h.runtime.stop();
    const again = await harness({ env: h.env });
    await new (generated(again.runtime).morningNotice)().tick();
    expect(h.botSent).toHaveLength(1);
    expect(again.botSent).toEqual([]);
  });
});

describe('예제 4 — 입장 환영 (welcome)', () => {
  it('들어온 사람의 이름으로 이 방에 답하고, 운영진 방에 알린다', async () => {
    const h = await harness();
    const { welcome } = generated(h.runtime);
    const sent: Sent[] = [];
    await new welcome().run(feed(sent, 4, '새사람'));
    expect(sent).toEqual([
      {
        room: MAIN_ROOM,
        text: '새사람님 환영해요! 공지를 꼭 읽어 주세요.',
        kind: 'text',
      },
      { room: ADMIN_ROOM, text: '[입장] 새사람', kind: 'text' },
    ]);
  });

  it('운영진 방이 없는 방이면 알림을 건너뛴다', async () => {
    const h = await harness({
      rooms: {
        schemaVersion: 1,
        rooms: { [OTHER_ROOM]: { features: { welcome: { enabled: true } } } },
      },
    });
    const { welcome } = generated(h.runtime);
    const sent: Sent[] = [];
    await new welcome().run(feed(sent, 4, '새사람', { room: OTHER_ROOM }));
    expect(sent).toHaveLength(1);
  });
});

describe('내용만 바꾼 JSON 은 다시 시작하지 않고 반영된다', () => {
  it('reload 뒤 다음 메시지부터 새 문구 · 새 키워드', async () => {
    const h = await harness();
    const { hello } = generated(h.runtime);
    const sent: Sent[] = [];
    h.put('studio/rooms.json', {
      schemaVersion: 1,
      rooms: { [MAIN_ROOM]: { features: { hello: { enabled: true } } } },
    });
    h.put('studio/features/hello.json', {
      ...(await import('../../studio-core/test/fixtures.ts')).hello,
      trigger: { type: 'keyword', match: 'contains', patterns: ['하이'] },
    });
    await new hello().run(message(sent, '하이루'));
    expect(sent).toEqual([]);
    expect((await h.runtime.reload()).ok).toBe(true);
    await new hello().run(message(sent, '하이루'));
    expect(sent.map((s) => s.text)).toEqual(['홍길동님 안녕하세요!']);
  });

  it('반쯤 쓰인 파일은 반영하지 않고 옛 것을 계속 쓴다', async () => {
    const h = await harness();
    const { hello } = generated(h.runtime);
    const sent: Sent[] = [];
    h.put(
      'studio/rooms.json',
      '{"schemaVersion":1,"rooms":{"18400000000000001":{"fea'
    );
    const result = await h.runtime.reload();
    expect(result.ok).toBe(false);
    await new hello().run(message(sent, '안녕'));
    expect(sent.map((s) => s.text)).toEqual(['어서 오세요, 홍길동님']);
  });

  it('Studio 밖에서 돌 때는 studio/ 폴더의 변경을 보고 모아서 다시 읽는다', async () => {
    const h = await harness();
    const { hello } = generated(h.runtime);
    expect([...h.env.watched.keys()].sort()).toEqual([
      '/bot/studio',
      '/bot/studio/ejected',
      '/bot/studio/features',
    ]);
    h.put('studio/rooms.json', { schemaVersion: 1, rooms: {} });
    h.env.watched.get('/bot/studio')?.();
    h.env.watched.get('/bot/studio/features')?.();
    h.env.advance(299);
    const sent: Sent[] = [];
    await new hello().run(message(sent, '안녕'));
    expect(sent).toHaveLength(1);
    h.env.advance(1);
    await settle();
    await new hello().run(message(sent, '안녕'));
    expect(sent).toHaveLength(1); // 이제 rooms.json 에 켠 방이 없다
  });

  it('메시지 하나를 처리하는 동안에는 같은 내용 덩어리를 끝까지 쓴다', async () => {
    const h = await harness();
    const hello = h.runtime.feature('hello');
    const sent: Sent[] = [];
    const context = message(sent, '안녕');
    expect(await hello.allows(context)).toBe(true);
    const vars = await hello.vars(context);
    h.put('studio/features/hello.json', {
      ...(await import('../../studio-core/test/fixtures.ts')).hello,
      templates: { reply: '새 문구', throttled: 'x' },
    });
    await h.runtime.reload();
    await hello.reply(context, 'steps/0', vars);
    expect(sent.map((s) => s.text)).toEqual(['어서 오세요, 홍길동님']);
  });
});

describe('시간대', () => {
  it('하루 한도는 서머타임이 있는 시간대의 자정에도 맞게 초기화된다', async () => {
    const quota: Feature = {
      ...lookupScore,
      guards: [{ type: 'dailyQuota', key: 'room', max: 1, onLimited: 'quota' }],
    };
    // 2026-11-01 은 뉴욕의 서머타임 끝 (25시간). 23:30 EST = 04:30 UTC 11월 2일
    const h = await harness({
      features: [quota],
      project: {
        ...(await import('../../studio-core/test/fixtures.ts')).project,
        bot: {
          ...(await import('../../studio-core/test/fixtures.ts')).project.bot,
          timezone: 'America/New_York',
        },
      },
      now: Date.UTC(2026, 10, 2, 4, 30),
    });
    h.env.respond = async () => SCORE_OK;
    const sent: Sent[] = [];
    const run = () =>
      new (generated(h.runtime).lookupScore)().run(
        message(sent, '/점수 홍길동')
      );
    await run();
    await run();
    expect(sent.at(-1)?.text).toBe('오늘은 여기까지! 내일 다시 이용해 주세요.');
    h.env.setNow(Date.UTC(2026, 10, 2, 4, 59, 59)); // 23:59:59 EST
    await run();
    expect(h.env.requests).toHaveLength(1);
    h.env.setNow(Date.UTC(2026, 10, 2, 5, 0, 0)); // 자정 EST
    await run();
    expect(h.env.requests).toHaveLength(2);
    expect(h.engines.made.map((e) => e.timeZone)).toEqual(['America/New_York']);
  });
});

describe('진짜 문구 엔진(WP-04)으로', () => {
  it('카드 인자·폴백 문구·공지가 문서의 서식대로 나온다', async () => {
    const { loadEngineFactory } = await import('../src/core-bridge.ts');
    const h = await harness({ engine: await loadEngineFactory() });
    h.env.respond = async () => SCORE_OK;
    h.env.cardResult = async () => {
      throw new Error('KakaoLinkSendException');
    };
    const classes = generated(h.runtime);
    const sent: Sent[] = [];
    await new classes.lookupScore().run(message(sent, '/점수 홍길동'));
    expect(h.env.cardCalls[0]?.args).toEqual({
      NICKNAME: '홍*동',
      SCORE: '12,345',
      DATE: '2026년 12월 7일 9시',
    });
    expect(sent.map((s) => s.text)).toEqual([
      '홍*동님 점수: 12,345점 (2026년 12월 7일 9시 기준)',
    ]);
    await new classes.morningNotice().tick();
    expect(h.botSent.map((s) => s.text)).toEqual([
      '좋은 아침입니다! 오늘은 12월 7일 월요일입니다.',
    ]);
  });
});

describe('진짜 검증기(WP-04)로', () => {
  it('예제 네 기능이 통과해 동작하고, 틀린 기능은 반영하지 않고 옛 것을 쓴다', async () => {
    const h = await harness({ realValidator: true });
    const { hello } = generated(h.runtime);
    const sent: Sent[] = [];
    expect(await h.runtime.reload()).toEqual({ ok: true, problems: [] });
    await new hello().run(message(sent, '안녕'));
    expect(sent.map((s) => s.text)).toEqual(['어서 오세요, 홍길동님']);
    const { hello: original } =
      await import('../../studio-core/test/fixtures.ts');
    // F001: 단계가 쓰는 문구 키가 templates 에 없다
    h.put('studio/features/hello.json', {
      ...original,
      templates: {},
    });
    const result = await h.runtime.reload();
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toMatch(/features\/hello\.json: F001 /);
    await new hello().run(message(sent, '안녕'));
    expect(sent.map((s) => s.text)).toEqual([
      '어서 오세요, 홍길동님',
      '어서 오세요, 홍길동님',
    ]);
  });
});
