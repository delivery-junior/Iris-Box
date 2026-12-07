// 시험 전송(IrisService.sendTest — studio.testSend 가 부른다). 127.0.0.1 의 가짜 Iris-EX 로만 보낸다.
import { afterEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { createIrisExClientFactory } from '@iris-box/core/iris';
import {
  BOT_ID,
  ROOM,
  ROOM2,
  TOKEN,
  defaultRoutes,
  frame,
  startFakeIris,
  type FakeIrisServer,
  type RouteHandler,
} from '@iris-box/testkit';
import {
  IRIS_MESSAGES,
  IrisService,
  MAX_TEST_SEND_CHARS,
  tlsFingerprintProbe,
  tokenSecretOf,
  type TestSendRequest,
} from '@iris-box/backend/iris';
import { Redactor } from '../../src/logging/redact.ts';
import type { LogRecord } from '../../src/logging/logger.ts';
import { MemorySecretStore } from '../../src/secrets/index.ts';
import { environment, memoryFiles } from '../memory-port.ts';

const servers: FakeIrisServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

/** 처음 부를 때(보내기 전)는 before, 그 뒤로는 after 를 주는 최근 메시지 */
function afterSend(after: unknown[], before: unknown[] = []): RouteHandler {
  let calls = 0;
  return () => ({
    json: { payload: { items: ++calls === 1 ? before : after } },
  });
}

const SENT_LOG = join(environment.homeDir, 'logs', 'sent.log');
const TEXT = '테스트 전송입니다';

async function setup(
  routes: Record<string, RouteHandler> = {},
  confirmMs?: number
) {
  const server = await startFakeIris({ routes: defaultRoutes(routes) });
  servers.push(server);
  const { files, written } = memoryFiles();
  files.writeAtomic(
    join(environment.homeDir, 'iris-connections.json'),
    JSON.stringify({
      profiles: [
        {
          id: 'p1',
          name: 'a',
          kind: 'remote',
          url: server.url,
          tokenSecret: tokenSecretOf('p1'),
        },
      ],
    })
  );
  const records: LogRecord[] = [];
  const log = {
    debug: () => {},
    info: () => {},
    warn: (message: string) =>
      void records.push({ timeMs: 0, level: 'warn', source: 'iris', message }),
    error: () => {},
  };
  const options = {
    deps: {
      clients: createIrisExClientFactory(),
      fingerprint: tlsFingerprintProbe(),
      confirmMs,
    },
    secrets: new MemorySecretStore({ [tokenSecretOf('p1')]: TOKEN }),
    files,
    homeDir: environment.homeDir,
    clock: () => Date.UTC(2026, 11, 7),
    redactor: new Redactor(),
    log,
  };
  const service = new IrisService(options);
  return { server, service, written, records, files, options };
}

const request = (over: Partial<TestSendRequest> = {}): TestSendRequest => ({
  profileId: 'p1',
  roomId: ROOM,
  text: TEXT,
  confirm: true,
  testRoomIds: [ROOM],
  ...over,
});

/**
 * /reply 를 받으면 바로 /ws 로 봇 자신의 메아리를 돌려주는 경로. 시간을 두지 않는다 — sendTest 는 /ws 가 열린 뒤에만 보내므로
 * 이때 이미 붙어 있다 (예전에는 열리기 전에 보낼 수 있어, 메아리를 놓치고 5초를 넘기는 일이 가끔 있었다).
 */
function echoing(server: () => FakeIrisServer, user = BOT_ID): RouteHandler {
  return ({ body }) => {
    const { room, data } = JSON.parse(body) as { room: string; data: string };
    expect(server().wsClients).toBe(1);
    // 다른 사람의 같은 글, 다른 방의 글은 메아리가 아니다
    server().broadcast(frame({ room, user: '1', msg: data, id: '97' }));
    server().broadcast(frame({ room: ROOM2, user, msg: data, id: '98' }));
    server().broadcast(frame({ room, user, msg: data, id: '99' }));
    return { json: { success: true } };
  };
}

/** 서버 쪽 /ws 소켓이 닫히면 resolve (시간을 재지 않고 기다린다) */
function wsClosedOnServer(server: FakeIrisServer): Promise<void> {
  return new Promise((resolve) => {
    server.state.onWsOpen = (socket) => socket.once('close', () => resolve());
  });
}

describe('테스트 전송 — 거절', () => {
  it('확인하지 않았거나, 테스트 방이 아니거나, 테스트 방이 너무 많으면 denied이고 아무것도 보내지 않는다', async () => {
    const { server, service, written } = await setup();
    const denied = [
      [request({ confirm: false }), IRIS_MESSAGES.notConfirmed],
      [request({ testRoomIds: [] }), IRIS_MESSAGES.notTestRoom],
      [request({ roomId: ROOM2 }), IRIS_MESSAGES.notTestRoom],
      [
        request({ testRoomIds: ['1', '2', '3', '4', '5', ROOM] }),
        IRIS_MESSAGES.tooManyTestRooms,
      ],
    ] as const;
    for (const [input, message] of denied) {
      await expect(service.sendTest(input)).rejects.toMatchObject({
        code: 'denied',
        message,
      });
    }
    for (const text of ['   ', 'a'.repeat(MAX_TEST_SEND_CHARS + 1)]) {
      await expect(service.sendTest(request({ text }))).rejects.toMatchObject({
        code: 'input',
        message: IRIS_MESSAGES.badText,
      });
    }
    await expect(
      service.sendTest(request({ profileId: 'nope' }))
    ).rejects.toMatchObject({ code: 'input' });
    expect(server.requests).toEqual([]);
    expect(written.has(SENT_LOG)).toBe(false);
  });
});

describe('테스트 전송 — 보내기', () => {
  it('/ws로 봇 자신의 메시지가 돌아오면 delivered. 보낸 기록에는 글 내용이 없다', async () => {
    const ref: { server?: FakeIrisServer } = {};
    const s = await setup({
      'POST /reply': echoing(() => ref.server as FakeIrisServer),
    });
    const server = (ref.server = s.server);
    const wsClosed = wsClosedOnServer(server);
    expect(await s.service.sendTest(request())).toEqual({ delivered: true });
    const reply = server.requests.find((r) => r.path === '/reply');
    expect(JSON.parse(reply?.body as string)).toEqual({
      type: 'text',
      room: ROOM,
      data: TEXT,
    });
    // /ws 에 먼저 붙고 나서 보냈다
    const order = server.requests.map((r) => `${r.method} ${r.path}`);
    expect(order.indexOf('WS /ws')).toBeLessThan(order.indexOf('POST /reply'));
    const line = s.written.get(SENT_LOG) as string;
    expect(JSON.parse(line)).toEqual({
      ts: '2026-12-07T00:00:00.000Z',
      roomId: ROOM,
      chars: Array.from(TEXT).length,
      result: 'sent',
      delivered: true,
    });
    expect(line).not.toContain(TEXT);
    // 끝나면 /ws 를 닫는다
    await wsClosed;
    expect(server.wsClients).toBe(0);
  });

  it('/ws 핸드셰이크가 confirmMs 안에 끝나지 않으면 기다리지 않고 보내고, 최근 메시지로 확인한다', async () => {
    const s = await setup(
      {
        'POST /reply': () => ({ json: { success: true } }),
        [`GET /chat/${ROOM}/messages`]: afterSend([
          frame({ id: '100', room: ROOM, user: BOT_ID, msg: TEXT }),
        ]),
      },
      30
    );
    s.server.state.holdWs = true;
    expect(await s.service.sendTest(request())).toEqual({ delivered: true });
    const order = s.server.requests.map((r) => `${r.method} ${r.path}`);
    expect(order.indexOf('WS /ws')).toBeLessThan(order.indexOf('POST /reply'));
  });

  it('열렸는지 알리지 않는 클라이언트(opened 없음)여도 보낸다', async () => {
    const s = await setup(
      {
        'POST /reply': () => ({ json: { success: true } }),
        [`GET /chat/${ROOM}/messages`]: afterSend([
          frame({ id: '100', room: ROOM, user: BOT_ID, msg: TEXT }),
        ]),
      },
      30
    );
    const real = createIrisExClientFactory();
    const service = new IrisService({
      ...s.options,
      deps: {
        ...s.options.deps,
        clients: {
          create: (connection, policy) => {
            const client = real.create(connection, policy);
            return {
              ...client,
              subscribe: (onFrame, signal) => {
                const { closed, close } = client.subscribe(onFrame, signal);
                return { closed, close };
              },
            };
          },
        },
      },
    });
    expect(await service.sendTest(request())).toEqual({ delivered: true });
  });

  it('메아리를 못 봤으면 최근 메시지에서 찾는다', async () => {
    const s = await setup(
      {
        'POST /reply': () => ({ json: { success: true } }),
        // 보내기 전에는 비어 있고, 보낸 뒤에 봇의 글이 보인다
        [`GET /chat/${ROOM}/messages`]: afterSend([
          frame({ id: '100', room: ROOM, user: BOT_ID, msg: TEXT }),
        ]),
      },
      30
    );
    expect(await s.service.sendTest(request())).toEqual({ delivered: true });
  });

  it('최근 메시지에서는 보내기 전 마지막 메시지보다 새 것만 본다 (전에 보낸 같은 글은 아님)', async () => {
    const old = frame({ id: '100', room: ROOM, user: BOT_ID, msg: TEXT });
    const s = await setup(
      {
        'POST /reply': () => ({ json: { success: true } }),
        [`GET /chat/${ROOM}/messages`]: () => ({
          json: {
            payload: {
              items: [
                old,
                frame({ id: 'x', msg: TEXT }),
                frame({ id: '50', msg: '다른 글' }),
              ],
            },
          },
        }),
      },
      30
    );
    expect(await s.service.sendTest(request())).toEqual({ delivered: false });
    // 보낸 뒤 더 새 ID 로 보이면 찾는다
    s.server.state.routes[`GET /chat/${ROOM}/messages`] = afterSend(
      [old, frame({ id: '101', room: ROOM, user: BOT_ID, msg: TEXT })],
      [frame({ id: '50', msg: '다른 글' }), old]
    );
    expect(await s.service.sendTest(request())).toEqual({ delivered: true });
  });

  it('보내기 전 마지막 메시지를 읽지 못하면 최근 메시지로는 확인하지 않는다', async () => {
    let calls = 0;
    const s = await setup(
      {
        'POST /reply': () => ({ json: { success: true } }),
        [`GET /chat/${ROOM}/messages`]: () =>
          ++calls === 1
            ? { status: 500 }
            : {
                json: {
                  payload: {
                    items: [
                      frame({ id: '5', room: ROOM, user: BOT_ID, msg: TEXT }),
                    ],
                  },
                },
              },
      },
      30
    );
    expect(await s.service.sendTest(request())).toEqual({ delivered: false });
    expect(calls).toBe(1);
  });

  it('보낸 뒤 최근 메시지 조회가 실패하면 delivered: false', async () => {
    let calls = 0;
    const s = await setup(
      {
        'POST /reply': () => ({ json: { success: true } }),
        [`GET /chat/${ROOM}/messages`]: () =>
          ++calls === 1
            ? { json: { payload: { items: [] } } }
            : { status: 500 },
      },
      30
    );
    expect(await s.service.sendTest(request())).toEqual({ delivered: false });
    expect(calls).toBe(2);
  });

  it('기록(sent.log)을 남기지 못해도 보낸 결과는 그대로이고 경고만 남긴다', async () => {
    const s = await setup(
      {
        'POST /reply': () => ({ json: { success: true } }),
        [`GET /chat/${ROOM}/messages`]: afterSend([
          frame({ id: '7', room: ROOM, user: BOT_ID, msg: TEXT }),
        ]),
      },
      30
    );
    s.files.append = () => {
      throw new Error('disk full');
    };
    expect(await s.service.sendTest(request())).toEqual({ delivered: true });
    expect(s.records.map((r) => r.message)).toContain(
      '테스트 전송 기록(sent.log)을 남기지 못했습니다'
    );
  });

  it('어디서도 못 보면 delivered: false (최근 메시지 조회가 실패해도)', async () => {
    const s = await setup(
      {
        'POST /reply': () => ({ json: { success: true } }),
        [`GET /chat/${ROOM}/messages`]: () => ({ json: { payload: {} } }),
      },
      30
    );
    expect(await s.service.sendTest(request())).toEqual({ delivered: false });
    s.server.state.routes[`GET /chat/${ROOM}/messages`] = () => ({
      status: 500,
    });
    expect(await s.service.sendTest(request())).toEqual({ delivered: false });
    const lines = (s.written.get(SENT_LOG) as string).trim().split('\n');
    expect(lines.map((l) => JSON.parse(l).delivered)).toEqual([false, false]);
  });

  it('/ws에 붙지 못해도 보내고 최근 메시지로 확인한다. 봇 ID를 몰라도 origin WRITE면 자기 것', async () => {
    const s = await setup(
      {
        'GET /ex/info': () => ({ status: 500 }),
        'POST /reply': () => ({ json: { success: true } }),
        [`GET /chat/${ROOM}/messages`]: afterSend([
          frame({ id: '9', room: ROOM, user: '1', msg: TEXT, origin: 'WRITE' }),
        ]),
      },
      30
    );
    s.server.state.wsReject = true;
    expect(await s.service.sendTest(request())).toEqual({ delivered: true });
  });

  it('Iris-EX가 전송을 받지 않으면 iris 오류이고 기록은 error', async () => {
    const s = await setup({ 'POST /reply': () => ({ status: 500 }) });
    await expect(s.service.sendTest(request())).rejects.toMatchObject({
      code: 'iris',
    });
    expect(JSON.parse(s.written.get(SENT_LOG) as string)).toMatchObject({
      result: 'error',
      delivered: false,
    });
  });
});
