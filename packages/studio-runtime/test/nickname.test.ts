// studio.onNicknameChange: Iris-EX 0.3.0 의 member_profile_changed 를 받아 처리기에 넘긴다.
// 런타임 쪽은 가짜 환경(listenIris 기록)으로, 실제 /ws 연결(node-environment)은 127.0.0.1 의 가짜 Iris-EX 로 확인한다.
import './cwd.ts';
import { onTestFinished, describe, expect, it } from 'vitest';
import { createSelfSignedCert, startFakeIris, TOKEN } from '@iris-box/testkit';
import type { NicknameChange } from '../src/index.ts';
import { irisWsUrl, listenIris } from '../src/node-environment.ts';
import {
  MEMBER_EVENTS_MESSAGES,
  MEMBER_EVENTS_RETRY_MAX_MS,
  createStudioRuntime,
  nicknameChangeOf,
} from '../src/runtime.ts';
import { fakeEnv, settle } from './fakes.ts';

const ROOM = '18400000000000001';
const frame = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    event: 'member_profile_changed',
    room: '오픈채팅',
    chat_id: ROOM,
    user_id: '400000001',
    changes: { nickname: { from: '이전', to: '새 이름' } },
    detected_at_ms: 1796551234567,
    ...over,
  });

describe('nicknameChangeOf', () => {
  it('숫자로 온 64비트 ID 도 원래 글자 그대로 읽는다', () => {
    const raw = `{"event":"member_profile_changed","room":"방","chat_id":18400000000000001,"user_id":9007199254740993,"changes":{"nickname":{"from":"a","to":"b"}},"detected_at_ms":1}`;
    expect(nicknameChangeOf(raw)).toMatchObject({
      roomId: '18400000000000001',
      userId: '9007199254740993',
    });
  });

  it('member_profile_changed 만 골라 바꾸고, 채팅 프레임·잘못된 모양은 null', () => {
    expect(nicknameChangeOf(frame())).toEqual({
      roomId: ROOM,
      roomName: '오픈채팅',
      userId: '400000001',
      from: '이전',
      to: '새 이름',
      detectedAtMs: 1796551234567,
    });
    expect(nicknameChangeOf(frame({ room: null }))?.roomName).toBeNull();
    expect(nicknameChangeOf(frame({ detected_at_ms: 'x' }))?.detectedAtMs).toBe(
      0
    );
    for (const bad of [
      'not json',
      'null',
      JSON.stringify({ msg: '안녕', json: { chat_id: ROOM } }),
      frame({ event: 'other' }),
      frame({ chat_id: 1.5 }),
      frame().replace('"400000001"', '4e8'),
      frame({ user_id: 'x' }),
      frame({ changes: { nickname: { from: 'a' } } }),
      frame({ changes: null }),
    ])
      expect(nicknameChangeOf(bad)).toBeNull();
  });
});

describe('studio.onNicknameChange — 런타임', () => {
  const vars = {
    IRIS_URL: 'https://127.0.0.1:3000',
    IRIS_TOKEN: 'secret-token',
  };

  it('처리기가 생기면 한 번 붙고, 모두 떼면 닫는다. 토큰을 넘긴다', () => {
    const env = fakeEnv({ vars });
    const runtime = createStudioRuntime(env);
    const offA = runtime.onNicknameChange(() => {});
    const offB = runtime.onNicknameChange(() => {});
    expect(env.listens).toHaveLength(1);
    expect(env.listens[0]?.options).toEqual({
      url: vars.IRIS_URL,
      token: vars.IRIS_TOKEN,
    });
    offA();
    expect(env.listens[0]?.closed).toBe(false);
    offB();
    expect(env.listens[0]?.closed).toBe(true);
  });

  it('모든 처리기에 넘기고, 한 처리기가 던져도 다음 이벤트를 받는다 (닉네임은 로그에 남기지 않는다)', async () => {
    const env = fakeEnv({ vars });
    const runtime = createStudioRuntime(env);
    const got: NicknameChange[] = [];
    runtime.onNicknameChange(() => {
      throw new Error('처리 실패');
    });
    runtime.onNicknameChange(() => Promise.reject('문자열 거절'));
    runtime.onNicknameChange(async (change) => {
      got.push(change);
    });
    const listen = env.listens[0];
    listen?.handlers.onOpen();
    listen?.handlers.onText(JSON.stringify({ msg: '채팅', json: {} }));
    listen?.handlers.onText(frame());
    listen?.handlers.onText(frame({ user_id: '400000002' }));
    await settle();
    expect(got.map((c) => c.userId)).toEqual(['400000001', '400000002']);
    const warnings = env.logs.filter((l) => l.level === 'warn');
    expect(warnings.map((l) => l.message).sort()).toEqual(
      [
        MEMBER_EVENTS_MESSAGES.handlerFailed('처리 실패'),
        MEMBER_EVENTS_MESSAGES.handlerFailed('처리 실패'),
        MEMBER_EVENTS_MESSAGES.handlerFailed('문자열 거절'),
        MEMBER_EVENTS_MESSAGES.handlerFailed('문자열 거절'),
      ].sort()
    );
    expect(JSON.stringify(env.logs)).not.toContain('새 이름');
  });

  it('끊기면 1초부터 두 배씩(최대 30초) 늘려 다시 붙고, 열리면 간격을 되돌린다', () => {
    const env = fakeEnv({ vars });
    const runtime = createStudioRuntime(env);
    runtime.onNicknameChange(() => {});
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const listen = env.listens.at(-1);
      const before = env.now();
      listen?.handlers.onClose('HTTP 502');
      const count = env.listens.length;
      let waited = 0;
      while (env.listens.length === count) {
        env.advance(1000);
        waited += 1000;
      }
      waits.push(waited);
      expect(env.now() - before).toBe(waited);
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(MEMBER_EVENTS_RETRY_MAX_MS).toBe(30000);
    env.listens.at(-1)?.handlers.onOpen();
    env.listens.at(-1)?.handlers.onClose('닫힘 1006');
    const count = env.listens.length;
    env.advance(1000);
    expect(env.listens.length).toBe(count + 1);
    expect(env.logs.at(-1)?.message).toBe(
      MEMBER_EVENTS_MESSAGES.closed('닫힘 1006', 1)
    );
  });

  it('처리기를 모두 떼면 다시 붙지 않고, stop() 은 연결을 닫고 처리기를 지운다', async () => {
    const env = fakeEnv({ vars });
    const runtime = createStudioRuntime(env);
    const off = runtime.onNicknameChange(() => {});
    env.listens[0]?.handlers.onClose('x');
    off();
    env.advance(60_000);
    expect(env.listens).toHaveLength(1);

    const got: string[] = [];
    runtime.onNicknameChange((c) => void got.push(c.to));
    expect(env.listens).toHaveLength(2);
    await runtime.stop();
    expect(env.listens[1]?.closed).toBe(true);
    env.listens[1]?.handlers.onText(frame());
    env.listens[1]?.handlers.onClose('x');
    env.advance(60_000);
    await settle();
    expect(got).toEqual([]);
    expect(env.listens).toHaveLength(2);
  });

  it('토큰이 없으면 주소만 넘긴다', () => {
    const env = fakeEnv({ vars: { IRIS_URL: '127.0.0.1:3000' } });
    createStudioRuntime(env).onNicknameChange(() => {});
    expect(env.listens[0]?.options).toEqual({ url: '127.0.0.1:3000' });
  });

  it('IRIS_URL 이 없으면 붙지 않고 경고를 한 번만 남긴다', () => {
    const env = fakeEnv({ vars: {} });
    const runtime = createStudioRuntime(env);
    runtime.onNicknameChange(() => {});
    runtime.onNicknameChange(() => {});
    expect(env.listens).toEqual([]);
    expect(env.logs).toEqual([
      { level: 'warn', message: MEMBER_EVENTS_MESSAGES.noUrl },
    ]);
  });

  it('인증서 지문을 고정한 https 연결이면 붙지 않고 경고를 한 번만 남긴다', () => {
    const env = fakeEnv({
      vars: { ...vars, IRIS_TLS_FINGERPRINT: 'AB'.repeat(32) },
    });
    const runtime = createStudioRuntime(env);
    runtime.onNicknameChange(() => {});
    runtime.onNicknameChange(() => {});
    expect(env.listens).toEqual([]);
    expect(env.logs).toEqual([
      { level: 'warn', message: MEMBER_EVENTS_MESSAGES.pinned },
    ]);
  });
});

describe('listenIris — node-environment', () => {
  it('IRIS_URL 을 /ws 주소로 바꾼다', () => {
    expect(irisWsUrl('127.0.0.1:3000').href).toBe('ws://127.0.0.1:3000/ws');
    expect(irisWsUrl('https://iris.local:3000/').href).toBe(
      'wss://iris.local:3000/ws'
    );
    expect(() => irisWsUrl('ftp://x')).toThrow();
  });

  async function listen(url: string, options: { token?: string } = {}) {
    const texts: string[] = [];
    const events: string[] = [];
    let opened!: () => void;
    let closedWith!: (reason: string) => void;
    const open = new Promise<void>((r) => (opened = r));
    const closed = new Promise<string>((r) => (closedWith = r));
    const listener = listenIris(
      { url, ...options },
      {
        onOpen: () => {
          events.push('open');
          opened();
        },
        onText: (text) => texts.push(text),
        onClose: (reason) => {
          events.push('close');
          closedWith(reason);
        },
      }
    );
    onTestFinished(() => listener.close());
    return { texts, events, open, closed, listener };
  }

  it('http: 토큰을 헤더로 보내고 글자 프레임을 넘긴다. close() 뒤에는 onClose 를 부르지 않는다', async () => {
    const fake = await startFakeIris();
    onTestFinished(() => fake.close());
    const l = await listen(fake.url, { token: TOKEN });
    await l.open;
    expect(fake.requests.at(-1)).toMatchObject({
      method: 'WS',
      path: '/ws',
      auth: `Bearer ${TOKEN}`,
    });
    fake.broadcastBinary(new TextEncoder().encode(frame()));
    fake.broadcast(JSON.parse(frame()));
    await expect.poll(() => l.texts.length).toBe(1);
    expect(nicknameChangeOf(l.texts[0] as string)?.to).toBe('새 이름');
    l.listener.close();
    await new Promise((r) => setTimeout(r, 30));
    expect(l.events).toEqual(['open']);
  });

  it('토큰이 틀리면(401) 이유와 함께 onClose', async () => {
    const fake = await startFakeIris();
    onTestFinished(() => fake.close());
    fake.state.wsReject = true;
    const l = await listen(fake.url, { token: 'wrong' });
    expect(await l.closed).toBe('HTTP 401');
  });

  it('토큰 없이 붙으면 Authorization 을 보내지 않는다 (Iris-EX 는 401)', async () => {
    const fake = await startFakeIris();
    onTestFinished(() => fake.close());
    const l = await listen(fake.url);
    expect(await l.closed).toBe('HTTP 401');
    expect(fake.requests.at(-1)?.auth).toBeUndefined();
  });

  it('https 는 인증 기관 검사를 그대로 한다: 자체 서명 인증서면 토큰을 보내기 전에 끊는다', async () => {
    const fake = await startFakeIris({ tls: createSelfSignedCert() });
    onTestFinished(() => fake.close());
    const l = await listen(fake.url, { token: TOKEN });
    expect(await l.closed).toMatch(/certificate/i);
    expect(fake.requests).toEqual([]);
  });

  it('IRIS_URL 이 http(s) 가 아니면 붙지 않고 이유를 알린다 (listener 를 받은 뒤에)', async () => {
    const l = await listen('ftp://127.0.0.1:1');
    expect(await l.closed).toContain('IRIS_URL');
    l.listener.close();
  });

  it('연결하지 못하면 그 이유로 onClose', async () => {
    const l = await listen('127.0.0.1:1');
    expect(await l.closed).toMatch(/ECONNREFUSED|connect/);
  });
});
