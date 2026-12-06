// 런타임의 바깥 모양: 부모(Studio 백엔드)와의 IPC, 샌드박스, 시작·끝, 손코드 명령 보고.
import './cwd.ts';
import {
  ChatContext,
  getRegisteredCommands,
  getRegisteredControllers,
} from '@delivery-junior/node-iris';
import type { Feature, SandboxInput } from '@iris-box/studio-core';
import { describe, expect, it } from 'vitest';
import {
  codeHook,
  lookupScore,
  morningNotice,
} from '../../studio-core/test/fixtures.ts';
import { readFileSync } from 'node:fs';
import {
  ACTIVITY_SAVE_DELAY_MS,
  GENERATED_ENTRY,
  PREFIX_CHANGED,
  RELOAD_DELAY_MS,
  RUNTIME_VERSION,
  SANDBOX_REFUSED,
  createStudioRuntime,
  sandboxHttpOf,
} from '../src/runtime.ts';
import { fakeEnv, fakeIpc, settle } from './fakes.ts';
import { generated, registry } from './generated.ts';
import {
  ADMIN_ROOM,
  DIR,
  EXAMPLES,
  MAIN_ROOM,
  OTHER_ROOM,
  type Sent,
  USER,
  harness,
  message,
  writeProject,
} from './harness.ts';

const input = (extra: Partial<SandboxInput> = {}): SandboxInput => ({
  roomId: MAIN_ROOM,
  roomName: '본방',
  senderId: USER,
  senderName: '홍길동',
  senderRole: 'NORMAL',
  kind: 'message',
  text: '안녕',
  ...extra,
});

/** 샌드박스용: 이 런타임의 생성 컨트롤러만 보이는 등록표 */
async function sandboxHarness(features: Feature[] = EXAMPLES) {
  let classes: ReturnType<typeof generated> | null = null;
  const h = await harness({
    features,
    ipc: true,
    nodeIris: {
      fromFrame: ChatContext.fromFrame.bind(ChatContext),
      getRegisteredCommands,
      getRegisteredControllers: () =>
        registry(classes as ReturnType<typeof generated>),
    },
  });
  classes = generated(h.runtime);
  return h;
}

describe('버전', () => {
  it('RUNTIME_VERSION 은 package.json 의 version 과 같다', () => {
    const packageJson = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    ) as { version: string };
    expect(RUNTIME_VERSION).toBe(packageJson.version);
  });
});

describe('부모와의 IPC', () => {
  it('시작하면 ready 로 기능 목록과 손코드 명령을 알린다 (Studio 의 것은 빼고)', async () => {
    const h = await harness({ ipc: true });
    generated(h.runtime); // Studio_lookup_score 의 /점수 가 등록표에 들어간다
    const ready = h.ipc?.sent[0];
    expect(ready).toMatchObject({
      type: 'ready',
      runtimeVersion: RUNTIME_VERSION,
      features: ['hello', 'lookup-score', 'morning-notice', 'welcome'],
    });
    // 폴더를 보지 않는다 (부모가 reload 를 보낸다)
    expect(h.env.watched.size).toBe(0);
  });

  it('reload → reloaded (실패하면 이유. 비밀값은 가린다)', async () => {
    const h = await harness({ ipc: true });
    h.ipc?.emit({ type: 'reload', reason: 'features' });
    await settle();
    expect(h.ipc?.sent.at(-1)).toEqual({ type: 'reloaded', ok: true });
    h.put('studio/features/hello.json', '{ iris-token-secret');
    h.ipc?.emit({ type: 'reload', reason: 'features' });
    await settle();
    expect(h.ipc?.sent.at(-1)).toEqual({
      type: 'reloaded',
      ok: false,
      message:
        'studio/features/hello.json: JSON 으로 읽을 수 없습니다 (쓰는 중이었을 수 있습니다)',
    });
  });

  it('shutdown → 상태를 다 쓰고 끝난다', async () => {
    const h = await harness({ ipc: true });
    h.ipc?.emit({ type: 'shutdown' });
    await settle();
    expect(h.env.exits).toEqual([0]);
  });

  it('부모와의 연결이 끊기면 스스로 끝난다', async () => {
    const h = await harness({ ipc: true });
    h.ipc?.disconnect();
    await settle();
    expect(h.env.exits).toEqual([0]);
  });

  it('모르는 메시지는 무시하고, 처리 중 오류는 로그로 알린다', async () => {
    const h = await harness({ ipc: true });
    const before = h.ipc?.sent.length;
    h.ipc?.emit('text');
    h.ipc?.emit(null);
    h.ipc?.emit({ type: 'nope' });
    h.ipc?.emit({ type: 'sandbox', id: 'not-a-number' });
    await settle();
    expect(h.ipc?.sent.length).toBe(before);
    h.ipc?.emit({ type: 'sandbox', id: 1 }); // input 이 없다
    await settle();
    expect(h.ipc?.sent.at(-1)).toMatchObject({ type: 'log', level: 'error' });
  });

  it('IPC 가 없으면 로그는 환경의 로그로 간다', async () => {
    const h = await harness({
      features: [{ ...lookupScore, name: 'INVALID' }],
    });
    expect(h.env.logs).toEqual([
      {
        level: 'warn',
        message:
          'studio/features/lookup-score.json: S001 기능이 올바르지 않습니다',
      },
    ]);
  });
});

describe('샌드박스 — 보내지 않고 시험', () => {
  it('맞은 기능을 실제 생성 코드로 돌리고, 보내려던 것과 단계 기록을 돌려준다', async () => {
    const h = await sandboxHarness();
    const result = await h.runtime.sandbox(input());
    expect(result.matched).toEqual(['hello']);
    expect(result.sends).toEqual([
      { kind: 'text', roomId: MAIN_ROOM, body: '어서 오세요, 홍길동님' },
    ]);
    expect(result.codeHandlersRan).toBe(false);
    expect(result.trace.map((t) => `${t.at}:${t.outcome}`)).toEqual([
      'trigger:pass',
      'scope:pass',
      'guard:throttle:pass',
      'step:0:reply:ran',
    ]);
    expect(h.botSent).toEqual([]);
  });

  it('실제 횟수를 깎지 않는다', async () => {
    const h = await sandboxHarness();
    for (let i = 0; i < 5; i += 1) await h.runtime.sandbox(input());
    const sent: Sent[] = [];
    const { hello } = generated(h.runtime);
    await new hello().run(message(sent, '안녕'));
    expect(sent.map((s) => s.text)).toEqual(['어서 오세요, 홍길동님']);
  });

  it('명령: node-iris 와 같은 비교(같거나 뒤에 공백), http 는 가짜 응답, 카드는 기록만', async () => {
    const h = await sandboxHarness();
    const result = await h.runtime.sandbox(input({ text: '/점수 홍길동' }), {
      mode: 'fake',
      responses: { 'steps/0': { items: [{ score: 7 }] } },
    });
    expect(result.matched).toEqual(['lookup-score']);
    expect(result.sends).toEqual([
      {
        kind: 'kakaolink',
        roomId: MAIN_ROOM,
        body: '홍*동님 점수: 7점 (2026-12-07 09:00 기준)',
        card: {
          templateId: 12345,
          args: { NICKNAME: '홍*동', SCORE: '7', DATE: '2026-12-07 09:00' },
        },
      },
    ]);
    expect(h.env.requests).toEqual([]);
    expect(h.env.cardsMade).toEqual([]);
    expect(
      (await h.runtime.sandbox(input({ text: '/점수맨' }))).matched
    ).toEqual([]);
    expect(
      (await h.runtime.sandbox(input({ text: '/score' }))).matched
    ).toEqual(['lookup-score']);
  });

  it('가짜 응답이 없으면 http 단계가 실패해 onError 를 보낸다', async () => {
    const h = await sandboxHarness();
    const result = await h.runtime.sandbox(input({ text: '/점수 홍길동' }));
    expect(result.sends.map((s) => s.body)).toEqual([
      '조회 중 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.',
    ]);
    expect(result.trace.at(-1)).toMatchObject({
      at: 'step:0:http',
      outcome: 'error',
      note: '가짜 응답이 없습니다',
    });
  });

  it('"실제로 요청"은 GET 만. POST 는 샌드박스에서 보내지 않는다', async () => {
    const post: Feature = {
      ...lookupScore,
      steps: lookupScore.steps.map((s) =>
        s.type === 'http' ? { ...s, method: 'POST', body: '{"q":"{args}"}' } : s
      ),
    };
    const h = await sandboxHarness([post]);
    await h.runtime.sandbox(input({ text: '/점수 홍길동' }), {
      mode: 'real',
      responses: {},
    });
    expect(h.env.requests).toEqual([]);
    const get = await sandboxHarness();
    get.env.respond = async () => ({ status: 200, body: '{"items":[]}' });
    const result = await get.runtime.sandbox(input({ text: '/점수 홍길동' }), {
      mode: 'real',
      responses: {},
    });
    expect(get.env.requests).toHaveLength(1);
    expect(result.sends.map((s) => s.body)).toEqual([
      "'홍길동' 님을 찾지 못했어요.",
    ]);
  });

  it('입장·퇴장·내보내짐 피드를 만들어 그 트리거의 기능을 돌린다', async () => {
    const leave: Feature = {
      schemaVersion: 1,
      id: 'bye',
      name: '작별',
      enabledByDefault: true,
      trigger: { type: 'leave', kinds: ['kicked'] },
      scope: { rooms: 'enabled' },
      guards: [],
      steps: [{ type: 'reply', template: 'bye' }],
      templates: { bye: '{nickname}님이 내보내졌습니다' },
    };
    const h = await sandboxHarness([...EXAMPLES, leave]);
    const joined = await h.runtime.sandbox(
      input({ kind: 'join', senderName: '새사람' })
    );
    expect(joined.matched).toEqual(['welcome']);
    expect(joined.sends.map((s) => [s.roomId, s.body])).toEqual([
      [MAIN_ROOM, '새사람님 환영해요! 공지를 꼭 읽어 주세요.'],
      [ADMIN_ROOM, '[입장] 새사람'],
    ]);
    const kicked = await h.runtime.sandbox(
      input({ kind: 'kicked', senderName: '말썽' })
    );
    expect(kicked.matched).toEqual(['bye']);
    // bye 는 생성 코드가 없다
    expect(kicked.trace).toEqual([
      {
        featureId: 'bye',
        at: 'trigger',
        outcome: 'error',
        note: '생성된 코드를 찾지 못했습니다. 코드를 만들고 빌드해 주세요',
      },
    ]);
    const left = await h.runtime.sandbox(input({ kind: 'leave' }));
    expect(left.matched).toEqual(['bye']);
  });

  it('스케줄 기능을 "지금 실행": 시각과 무관하게 한 번 돌고 bot.api 로 보내지 않는다', async () => {
    const h = await sandboxHarness();
    h.env.setNow(Date.UTC(2026, 11, 7, 5, 0)); // 서울 14:00 — 스케줄 시각이 아니다
    const result = await h.runtime.sandbox(
      input({ runScheduleOf: 'morning-notice' })
    );
    expect(result.matched).toEqual(['morning-notice']);
    expect(result.sends.map((s) => s.roomId)).toEqual([MAIN_ROOM]);
    expect(h.botSent).toEqual([]);
    const other = await h.runtime.sandbox(input({ runScheduleOf: 'hello' }));
    expect(other.matched).toEqual([]);
  });

  it('스케줄이 아닌 기능은 "지금 실행" 중에 due 가 false', async () => {
    const h = await sandboxHarness();
    const run = await h.runtime.sandbox(
      input({ runScheduleOf: 'morning-notice' })
    );
    expect(run.trace[0]).toMatchObject({ at: 'trigger', note: '지금 실행' });
    expect(await h.runtime.feature('hello').due()).toBe(false);
  });

  it('컨트롤러가 던지면 기록에 남긴다 (비밀값은 가린다)', async () => {
    const throwing: Feature = {
      ...codeHook,
      id: 'settle',
      enabledByDefault: true,
    };
    let classes: Map<string, Array<new () => unknown>> = new Map();
    const h = await harness({
      features: [throwing],
      vars: { SETTLE_KEY: 'settle-secret-value' },
      nodeIris: {
        fromFrame: ChatContext.fromFrame.bind(ChatContext),
        getRegisteredCommands,
        getRegisteredControllers: () => classes,
      },
    });
    const F = h.runtime.feature('settle');
    class Studio_settle {
      async run(context: ChatContext) {
        if (!(await F.allows(context))) return;
        const vars = await F.vars(context);
        throw new Error(`실패 ${String(vars.args)} ${h.env.env.SETTLE_KEY}`);
      }
    }
    classes = new Map([['message', [Studio_settle]]]);
    h.runtime.feature('settle'); // 같은 손잡이를 돌려준다
    const result = await h.runtime.sandbox(
      input({ senderId: '400000001', text: '!정산 이번달' })
    );
    expect(result.trace.at(-1)).toEqual({
      featureId: 'settle',
      at: 'handler',
      outcome: 'error',
      note: '실패 이번달 settle-secret-value',
    });
    // 비밀값으로 읽힌 적이 있는 값만 가린다
    h.runtime.feature('settle');
    await h.runtime
      .feature('settle')
      .code(
        message([], '!정산'),
        'steps/0',
        await h.runtime.feature('settle').vars(message([], '!정산')),
        ({ secret }) => secret('SETTLE_KEY')
      );
    const again = await h.runtime.sandbox(
      input({ senderId: '400000001', text: '!정산 이번달' })
    );
    expect(again.trace.at(-1)?.note).toBe('실패 이번달 [비밀값]');
  });

  it('방·사람 ID 가 숫자가 아니면 아무것도 돌리지 않는다', async () => {
    const h = await sandboxHarness();
    const result = await h.runtime.sandbox(input({ roomId: '../etc' }));
    expect(result).toEqual({
      matched: [],
      trace: [
        {
          featureId: '',
          at: 'input',
          outcome: 'error',
          note: '방 ID 와 보낸 사람 ID 는 숫자여야 합니다',
        },
      ],
      sends: [],
      codeHandlersRan: false,
    });
    const badUser = await h.runtime.sandbox(input({ senderId: 'x' }));
    expect(badUser.matched).toEqual([]);
  });

  it('역할: 고른 역할로 node-iris 의 getType 에 답한다 (REAL_PROFILE 은 역할 없음)', async () => {
    const hostOnly: Feature = {
      ...lookupScore,
      guards: [
        {
          type: 'role',
          allow: ['HOST'],
          allowNonOpenChat: false,
          onDenied: 'quota',
        },
      ],
    };
    const h = await sandboxHarness([hostOnly]);
    const fake = {
      mode: 'fake' as const,
      responses: { 'steps/0': { items: [] } },
    };
    const denied = await h.runtime.sandbox(
      input({ text: '/점수 a', senderRole: 'MANAGER' }),
      fake
    );
    expect(denied.trace.find((t) => t.at === 'guard:role')).toMatchObject({
      outcome: 'block',
      note: 'MANAGER 은 쓸 수 없습니다',
    });
    const host = await h.runtime.sandbox(
      input({ text: '/점수 a', senderRole: 'HOST' }),
      fake
    );
    expect(host.trace.find((t) => t.at === 'guard:role')?.outcome).toBe('pass');
    const real = await h.runtime.sandbox(
      input({ text: '/점수 a', senderRole: 'REAL_PROFILE' }),
      fake
    );
    expect(real.trace.find((t) => t.at === 'guard:role')).toMatchObject({
      outcome: 'block',
      note: 'REAL_PROFILE 은 쓸 수 없습니다',
    });
  });

  it('기록용 API 는 보내기를 모두 기록하고, 모르는 호출은 거절한다', async () => {
    let classes: Map<string, Array<new () => unknown>> = new Map();
    const h = await harness({
      features: [{ ...codeHook, guards: [], enabledByDefault: true }],
      nodeIris: {
        fromFrame: ChatContext.fromFrame.bind(ChatContext),
        getRegisteredCommands,
        getRegisteredControllers: () => classes,
      },
    });
    class Studio_settle {
      async run(context: ChatContext) {
        await context.replyImageUrl('https://img/1.png');
        await context.replyImageUrls(
          ['https://img/2.png', 'https://img/3.png'],
          OTHER_ROOM
        );
        await context.replyMedia([]);
        await context.replyFile({ url: 'x' } as never);
        await context.reply('글');
        await (
          context.api as unknown as Record<
            string,
            (room: string) => Promise<unknown>
          >
        ).getRoomInfo?.(MAIN_ROOM);
      }
    }
    classes = new Map([['message', [Studio_settle]]]);
    const result = await h.runtime.sandbox(input({ text: '!정산' }));
    expect(result.sends).toEqual([
      { kind: 'image', roomId: MAIN_ROOM, body: 'https://img/1.png' },
      { kind: 'image', roomId: OTHER_ROOM, body: 'https://img/2.png' },
      { kind: 'image', roomId: OTHER_ROOM, body: 'https://img/3.png' },
      { kind: 'image', roomId: MAIN_ROOM, body: '(미디어)' },
      { kind: 'image', roomId: MAIN_ROOM, body: '(파일)' },
      { kind: 'text', roomId: MAIN_ROOM, body: '글' },
    ]);
    expect(result.trace.at(-1)?.note).toBe(
      '샌드박스에서는 getRoomInfo 을 쓸 수 없습니다'
    );
  });

  it('IPC 의 sandbox 요청에 sandbox-result 로 답한다', async () => {
    const h = await sandboxHarness();
    h.ipc?.emit({
      type: 'sandbox',
      id: 7,
      input: input({ text: '/점수 홍길동' }),
      http: { mode: 'fake', responses: { 'steps/0': { items: [] } } },
    });
    await settle();
    await settle();
    const reply = h.ipc?.sent.find((m) => m.type === 'sandbox-result');
    expect(reply).toMatchObject({
      type: 'sandbox-result',
      id: 7,
      result: { matched: ['lookup-score'] },
    });
  });

  it('sandboxHttpOf: 계약에 없는 http 항목은 모양을 보고 꺼낸다', () => {
    expect(sandboxHttpOf({})).toEqual({ mode: 'fake', responses: {} });
    expect(sandboxHttpOf({ http: { mode: 'real', responses: null } })).toEqual({
      mode: 'real',
      responses: {},
    });
    expect(sandboxHttpOf({ http: { mode: 'x', responses: { a: 1 } } })).toEqual(
      {
        mode: 'fake',
        responses: { a: 1 },
      }
    );
  });
});

describe('샌드박스 전용 프로세스', () => {
  it('Studio 가 띄운 것이 아니면(IPC 없음) 바로 끝난다', async () => {
    const env = fakeEnv();
    const runtime = createStudioRuntime(env, {});
    await runtime.startSandbox({});
    expect(env.exits).toEqual([1]);
    expect(env.logs[0]?.level).toBe('error');
  });

  it('빌드된 생성 코드를 불러오고, 무엇도 보내지 않는다', async () => {
    const ipc = fakeIpc();
    const env = fakeEnv({ ipc, cwd: DIR });
    writeProject(env, {});
    const { engineFactory, fakeValidator } = await import('./fakes.ts');
    const runtime = createStudioRuntime(env, {
      engine: engineFactory(),
      validator: fakeValidator(),
    });
    await runtime.startSandbox({});
    expect(env.imported).toEqual([`${DIR}/${GENERATED_ENTRY}`]);
    expect(ipc.sent[0]).toMatchObject({ type: 'ready' });
    // 샌드박스 실행 밖에서 무엇을 보내려 하면 거절한다
    const sent: Sent[] = [];
    const F = runtime.feature('welcome');
    const context = message(sent, '안녕');
    await expect(
      F.reply(context, 'steps/0', await F.vars(context))
    ).rejects.toThrow('샌드박스 전용 프로세스는 메시지를 보내지 않습니다');
    await expect(F.send(null, 'steps/1', await F.vars(null))).rejects.toThrow(
      '샌드박스 전용 프로세스는 메시지를 보내지 않습니다'
    );
    expect(sent).toEqual([]);
    // 대화 수도 세지 않는다
    const Counter = runtime.controllers[0] as new () => {
      count(c: unknown): Promise<void>;
    };
    await new Counter().count(context);
    expect(env.timers).toEqual([]);
  });

  it('생성 코드를 불러오지 못하면 알리고 계속한다', async () => {
    const ipc = fakeIpc();
    const env = fakeEnv({ ipc });
    writeProject(env, {});
    env.importResult = async () => {
      throw new Error('Cannot find module');
    };
    const { engineFactory, fakeValidator } = await import('./fakes.ts');
    const runtime = createStudioRuntime(env, {
      engine: engineFactory(),
      validator: fakeValidator(),
    });
    await runtime.startSandbox({ projectDir: DIR });
    expect(ipc.sent).toContainEqual({
      type: 'log',
      level: 'error',
      message: `생성 코드(${GENERATED_ENTRY})를 불러오지 못했습니다. 코드를 만들고 빌드해 주세요: Cannot find module`,
    });
    expect(ipc.sent.at(-1)).toMatchObject({ type: 'ready' });
  });
});

describe('시작과 끝', () => {
  it('두 번 시작해도 한 번만 준비한다', async () => {
    const h = await harness();
    await h.runtime.start({ bot: { api: { reply: async () => undefined } } });
    expect(h.env.watched.size).toBe(3);
  });

  it('끝내면 폴더 보기와 기다리는 다시 읽기를 멈추고 상태를 쓴다', async () => {
    const h = await harness();
    h.env.watched.get('/bot/studio')?.();
    const Counter = h.runtime.controllers[0] as new () => {
      count(c: unknown): Promise<void>;
    };
    await new Counter().count(message([], '잡담'));
    await h.runtime.stop();
    expect(h.env.watched.size).toBe(0);
    expect(h.env.timers.every((t) => t.cleared)).toBe(true);
    expect(
      JSON.parse(h.env.files.get(`${DIR}/.studio/state.json`) as string)
        .activity
    ).toEqual({
      [MAIN_ROOM]: 1,
    });
    await h.runtime.stop();
  });

  it('대화 수는 모아서 쓴다', async () => {
    const h = await harness();
    const Counter = h.runtime.controllers[0] as new () => {
      count(c: unknown): Promise<void>;
    };
    await new Counter().count(message([], '잡담'));
    await new Counter().count(message([], '잡담'));
    expect(h.env.writes.filter((w) => w.endsWith('state.json'))).toEqual([]);
    h.env.advance(ACTIVITY_SAVE_DELAY_MS);
    await settle();
    expect(h.env.writes.filter((w) => w.endsWith('state.json'))).toHaveLength(
      1
    );
  });

  it('시작 전에는 대화를 세지 않고 기능도 동작하지 않는다', async () => {
    const h = await harness({ start: false });
    const Counter = h.runtime.controllers[0] as new () => {
      count(c: unknown): Promise<void>;
    };
    await new Counter().count(message([], '잡담'));
    const F = h.runtime.feature('hello');
    const context = message([], '안녕');
    expect(F.matches(context)).toBe(false);
    expect(await F.allows(context)).toBe(false);
    expect(await F.isEnabledIn(context)).toBe(false);
    expect(await F.due()).toBe(false);
    expect(h.env.timers).toEqual([]);
  });

  it('project.json 이 없으면 아무 기능도 쓰지 않고 이유를 알린다', async () => {
    const env = fakeEnv();
    const { engineFactory, fakeValidator } = await import('./fakes.ts');
    const runtime = createStudioRuntime(env, {
      engine: engineFactory(),
      validator: fakeValidator(),
    });
    await runtime.start({
      projectDir: DIR,
      bot: { api: { reply: async () => undefined } },
    });
    expect(env.logs).toEqual([
      { level: 'warn', message: 'studio/project.json: 파일이 없습니다' },
    ]);
    const vars = await runtime.feature('hello').vars(null);
    expect(vars).toMatchObject({ room: '', config: {} });
  });

  it('start 의 secret 으로 비밀값을 읽는다 (기본은 환경 변수)', async () => {
    const env = fakeEnv({ vars: { IRIS_URL: '10.0.0.5:3000' } });
    writeProject(env, { features: [lookupScore] });
    const { engineFactory, fakeValidator } = await import('./fakes.ts');
    const runtime = createStudioRuntime(env, {
      engine: engineFactory(),
      validator: fakeValidator(),
    });
    const asked: string[] = [];
    await runtime.start({
      projectDir: DIR,
      bot: { api: { reply: async () => undefined } },
      secret: (name) => {
        asked.push(name);
        return `${name.toLowerCase()}-value`;
      },
    });
    env.respond = async () => ({ status: 200, body: '{"items":[]}' });
    const F = runtime.feature('lookup-score');
    const context = message([], '/점수 a');
    const vars = await F.vars(context);
    await F.http('steps/0', vars);
    expect(env.requests[0]?.headers.Authorization).toBe('score_api_key-value');
    expect(asked).toEqual(['IRIS_TOKEN', 'SCORE_API_KEY']);
  });

  it('기본 생성 함수(studio-core 하위 경로)를 쓴다 — WP-04 전에는 시작하지 못한다', async () => {
    const env = fakeEnv();
    writeProject(env, {});
    const runtime = createStudioRuntime(env);
    const started = await runtime
      .start({
        projectDir: DIR,
        bot: { api: { reply: async () => undefined } },
      })
      .then(
        () => 'started',
        (error: Error) => error.message
      );
    expect([
      'started',
      expect.stringContaining('찾지 못했습니다'),
    ]).toContainEqual(started);
  });
});

describe('스케줄 기능의 시간대', () => {
  it('기능의 timezone 이 프로젝트의 것보다 먼저다', async () => {
    const berlin: Feature = {
      ...morningNotice,
      guards: [],
      trigger: { ...morningNotice.trigger, timezone: 'Europe/Berlin' },
    } as Feature;
    // 월요일 09:00 베를린 = 08:00 UTC
    const h = await harness({
      features: [berlin],
      now: Date.UTC(2026, 11, 7, 8, 0, 5),
    });
    expect(await h.runtime.feature('morning-notice').due()).toBe(true);
  });

  it('cron 식이 실행 중에 틀리면(검증을 거치지 않은 경우) 한 번만 경고하고 보내지 않는다', async () => {
    const broken = {
      ...morningNotice,
      trigger: {
        type: 'schedule',
        when: { kind: 'cron', expression: 'a b c d e' },
      },
    } as Feature;
    const h = await harness({ features: [broken] });
    const F = h.runtime.feature('morning-notice');
    expect(await F.due()).toBe(false);
    h.env.advance(60_000);
    expect(await F.due()).toBe(false);
    expect(
      h.env.logs.filter((l) => l.message.includes('실행 시각'))
    ).toHaveLength(1);
  });
});

describe('손코드 명령 보고 (ready 의 codeCommands)', () => {
  it('Studio 것을 빼고, 별칭을 하나로 묶고, 설명·분류가 있으면 싣는다', async () => {
    const commands = new Map<string, unknown>([
      [
        '도움말',
        {
          target: 'HelpController',
          method: 'help',
          allCommands: ['도움말', 'help'],
          description: '도움말을 보여 줍니다',
          category: '일반',
        },
      ],
      [
        'help',
        {
          target: 'HelpController',
          method: 'help',
          allCommands: ['도움말', 'help'],
        },
      ],
      ['점수', { target: 'Studio_lookup_score', method: 'run' }],
      ['핑', { target: 'PingController' }],
      ['이상', {}],
    ]);
    const h = await harness({
      ipc: true,
      nodeIris: {
        fromFrame: ChatContext.fromFrame.bind(ChatContext),
        getRegisteredCommands: () => commands as never,
        getRegisteredControllers,
      },
    });
    expect(h.ipc?.sent[0]).toMatchObject({
      type: 'ready',
      codeCommands: [
        {
          names: ['도움말', 'help'],
          controller: 'HelpController',
          description: '도움말을 보여 줍니다',
          category: '일반',
        },
        { names: ['핑'], controller: 'PingController' },
        { names: ['이상'], controller: '' },
      ],
    });
  });
});

describe('샌드박스 — 그 밖의 경계', () => {
  it('이미지 답장도 기록만 한다. 글이 없는 메시지는 빈 글로 본다', async () => {
    const withImage: Feature = {
      schemaVersion: 1,
      id: 'hello',
      name: '인사',
      enabledByDefault: true,
      trigger: { type: 'keyword', match: 'exact', patterns: ['안녕'] },
      scope: { rooms: 'enabled' },
      guards: [],
      steps: [
        {
          type: 'reply',
          template: 'a',
          imageUrl: 'https://img.example.com/a.png',
        },
      ],
      templates: { a: 'A' },
    };
    const h = await sandboxHarness([withImage]);
    const result = await h.runtime.sandbox(input());
    expect(result.sends).toEqual([
      {
        kind: 'text',
        roomId: MAIN_ROOM,
        body: 'A',
      },
      {
        kind: 'image',
        roomId: MAIN_ROOM,
        body: 'https://img.example.com/a.png',
      },
    ]);
    const noText = input();
    delete noText.text;
    expect((await h.runtime.sandbox(noText)).matched).toEqual([]);
  });

  it('불러온 내용이 없으면 맞는 기능이 없다', async () => {
    const h = await harness({ start: false });
    expect((await h.runtime.sandbox(input())).matched).toEqual([]);
  });

  it('project.json 없이 샌드박스 프로세스를 띄우면 빈 기능 목록으로 ready', async () => {
    const ipc = fakeIpc();
    const env = fakeEnv({ ipc });
    const { engineFactory, fakeValidator } = await import('./fakes.ts');
    const runtime = createStudioRuntime(env, {
      engine: engineFactory(),
      validator: fakeValidator(),
    });
    await runtime.startSandbox({ projectDir: DIR });
    expect(ipc.sent.at(-1)).toMatchObject({ type: 'ready', features: [] });
  });

  it('검증기만 기본(studio-core 하위 경로)으로 찾는다 — WP-04 전에는 시작하지 못한다', async () => {
    const env = fakeEnv();
    writeProject(env, {});
    const { engineFactory } = await import('./fakes.ts');
    const runtime = createStudioRuntime(env, { engine: engineFactory() });
    const started = await runtime
      .start({
        projectDir: DIR,
        bot: { api: { reply: async () => undefined } },
      })
      .then(
        () => 'started',
        (error: Error) => error.message
      );
    expect(['started', expect.stringContaining('검증기')]).toContainEqual(
      started
    );
  });
});

describe('검토 반영 (#27)', () => {
  it('샌드박스 전용 프로세스는 샌드박스 밖에서 이미지·카드도 내보내지 않는다', async () => {
    const ipc = fakeIpc();
    const env = fakeEnv({
      ipc,
      vars: { IRIS_URL: '127.0.0.1:3000', KAKAOLINK_APP_KEY: 'k' },
    });
    const card: Feature = {
      schemaVersion: 1,
      id: 'card',
      name: '카드',
      enabledByDefault: true,
      trigger: { type: 'join' },
      scope: { rooms: 'enabled' },
      guards: [],
      steps: [
        { type: 'kakaolink', templateId: 1, args: {}, fallback: 'a' },
        {
          type: 'reply',
          template: 'a',
          imageUrl: 'https://img.example.com/a.png',
        },
      ],
      templates: { a: 'A' },
    };
    writeProject(env, { features: [card] });
    const { engineFactory, fakeValidator } = await import('./fakes.ts');
    const runtime = createStudioRuntime(env, {
      engine: engineFactory(),
      validator: fakeValidator(),
    });
    await runtime.startSandbox({ projectDir: DIR });
    const F = runtime.feature('card');
    const sent: Sent[] = [];
    const context = message(sent, 'x');
    const vars = await F.vars(context);
    await expect(F.card(context, 'steps/0', vars)).rejects.toThrow(
      SANDBOX_REFUSED
    );
    const image = { ...context, reply: async () => undefined } as never;
    await expect(F.reply(image, 'steps/1', vars)).rejects.toThrow(
      SANDBOX_REFUSED
    );
    expect(env.cardsMade).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('처음에 없던 features/ 가 생겨도 다시 읽을 때 보기를 새로 건다', async () => {
    const h = await harness();
    const watch = h.env.watch;
    const calls: string[] = [];
    h.env.watch = (dir, onChange) => {
      calls.push(dir);
      return watch(dir, onChange);
    };
    h.env.watched.get('/bot/studio')?.();
    h.env.advance(RELOAD_DELAY_MS);
    await settle();
    expect(calls.sort()).toEqual([
      '/bot/studio',
      '/bot/studio/ejected',
      '/bot/studio/features',
    ]);
  });

  it('명령 접두사는 구조다: 바뀌면 알리고, 샌드박스는 처음 접두사로 맞춘다', async () => {
    const h = await sandboxHarness();
    const { project } = await import('../../studio-core/test/fixtures.ts');
    h.put('studio/project.json', {
      ...project,
      bot: { ...project.bot, prefix: '!' },
    });
    await h.runtime.reload();
    expect(h.ipc?.sent).toContainEqual({
      type: 'log',
      level: 'warn',
      message: PREFIX_CHANGED('/', '!'),
    });
    const fake = {
      mode: 'fake' as const,
      responses: { 'steps/0': { items: [] } },
    };
    expect(
      (await h.runtime.sandbox(input({ text: '/점수 a' }), fake)).matched
    ).toEqual(['lookup-score']);
    expect(
      (await h.runtime.sandbox(input({ text: '!점수 a' }), fake)).matched
    ).toEqual([]);
  });

  it('실행 중에 시간대가 바뀌어도 그 실행은 처음 내용의 시간대로 문구를 만든다', async () => {
    const h = await harness();
    const F = h.runtime.feature('hello');
    const context = message([], '안녕');
    expect(await F.allows(context)).toBe(true);
    const vars = await F.vars(context);
    const { project } = await import('../../studio-core/test/fixtures.ts');
    h.put('studio/project.json', {
      ...project,
      bot: { ...project.bot, timezone: 'UTC' },
    });
    await h.runtime.reload();
    F.text(context, 'reply', vars);
    expect(h.engines.made.map((e) => e.timeZone)).toEqual(['Asia/Seoul']);
    F.text(context, 'reply', await F.vars(message([], '안녕')));
    expect(h.engines.made.map((e) => e.timeZone)).toEqual([
      'Asia/Seoul',
      'UTC',
    ]);
  });
});
