// iris/ex-client.ts: IrisExClient 의 형이 있는 메서드를 가짜 Iris-EX 에 대고 확인한다.
import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import {
  IRIS_FORBIDDEN_ROUTES,
  IrisBoxError,
  type IrisExClient,
  type IrisFrame,
} from '@iris-box/core';
import {
  IrisError,
  createIrisClient,
  createIrisExClient,
  createIrisExClientFactory,
  wrapIrisClient,
  type IrisRequestInit,
} from '@iris-box/core/iris';
import {
  BOT_ID,
  ROOM,
  TOKEN,
  createSelfSignedCert,
  defaultRoutes,
  frame,
  startFakeIris,
  type FakeIrisOptions,
} from '@iris-box/testkit';

const never = () => new AbortController().signal;

async function fakeIris(options: FakeIrisOptions = {}) {
  const fake = await startFakeIris(options);
  onTestFinished(() => fake.close());
  return fake;
}

const BIG = '3712345678901234567';

test('정보·상태·설정: 응답을 형에 맞추고 64비트 ID는 문자열로', async () => {
  const fake = await fakeIris({
    routes: defaultRoutes({
      'GET /ex/info': () => ({
        raw: `{"name":"Iris-EX","version":"0.1.0","auth":{"enabled":true,"source":"file"},"tls":{"enabled":true,"source":"self-signed","fingerprint_sha256":"AB:CD","not_after_ms":2111111111000},"bot_id":${BIG},"realtime":{"mode":"inotify","active":true,"effective_poll_ms":1000},"query_write_enabled":false}`,
      }),
      'GET /config': () => ({
        json: {
          bot_name: 'Iris',
          message_send_rate: 80,
          include_system_events: false,
          enable_extension: true,
          broadcast_types: ['text', 1],
        },
      }),
    }),
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  assert.equal(c.origin, fake.url);
  assert.equal(c.policy, 'studio');
  assert.deepEqual(await c.info(), {
    name: 'Iris-EX',
    version: '0.1.0',
    auth: { enabled: true, source: 'file' },
    tls: {
      enabled: true,
      source: 'self-signed',
      fingerprint_sha256: 'AB:CD',
      not_after_ms: 2111111111000,
    },
    bot_id: BIG,
    realtime: { mode: 'inotify', active: true, effective_poll_ms: 1000 },
    query_write_enabled: false,
  });
  assert.deepEqual(await c.processStatus(never()), {
    serverRunning: true,
    dbObserving: true,
    botIdResolved: true,
    uptimeMs: 1234,
    wsSubscribers: 1,
    logs: [
      {
        timeMs: 1,
        level: 'INFO',
        source: 'x',
        message: 'LOG-BODY-SHOULD-NOT-LEAK',
      },
    ],
  });
  assert.deepEqual(await c.config(), {
    botName: 'Iris',
    messageSendRate: 80,
    includeSystemEvents: false,
    enableExtension: true,
    broadcastTypes: ['text', '1'],
  });
  assert.equal(await c.health(), true);

  // 빈 응답(또는 객체가 아닌 값)에도 죽지 않고 기본값
  for (const raw of ['{}', '[]', 'null']) {
    fake.state.routes['GET /ex/info'] = () => ({ raw });
    fake.state.routes['GET /process-status'] = () => ({
      raw: raw === '{}' ? '{"logs":[null]}' : raw,
    });
    fake.state.routes['GET /config'] = () => ({ raw });
    assert.deepEqual(await c.info(), {
      name: '',
      version: '',
      auth: { enabled: false, source: '' },
      tls: { enabled: false },
      bot_id: '',
      realtime: { mode: '', active: false },
      query_write_enabled: false,
    });
    const status = await c.processStatus();
    assert.equal(status.serverRunning, false);
    assert.equal(status.uptimeMs, 0);
    assert.deepEqual(
      status.logs,
      raw === '{}' ? [{ timeMs: 0, level: '', source: '', message: '' }] : []
    );
    // GET /config 는 기본값과 같은 필드를 빼고 보낸다
    assert.deepEqual(await c.config(), {
      botName: '',
      messageSendRate: 50,
      includeSystemEvents: true,
      enableExtension: false,
      broadcastTypes: [],
    });
  }
});

test('방·멤버·메시지·삭제 원문: ID를 문자열로, 쿼리 변환', async () => {
  const fake = await fakeIris({
    routes: defaultRoutes({
      [`GET /room/${ROOM}/members`]: () => ({
        raw: `{"payload":{"members":[{"user_id":400000000000000001,"nickname":"홍길동","profile_image_url":"https://p/1"},{}]}}`,
      }),
      [`GET /chat/${ROOM}/messages`]: () => ({
        raw: `{"payload":{"items":[${JSON.stringify(frame())},"junk",null],"next_cursor":3712345678901234000,"has_more":true}}`,
      }),
      [`GET /chat/${BIG}/deleted`]: () => ({
        raw: `{"payload":{"deleted":true,"who":"admin","log_id":${BIG},"original":${JSON.stringify(frame())}}}`,
      }),
      'GET /chat/1/deleted': () => ({
        json: { success: false, message: 'not a deleted message' },
      }),
      'GET /chat/2/deleted': () => ({ json: { payload: { who: 'x' } } }),
    }),
  });
  const c = createIrisExClient({ url: `${fake.url}/`, token: TOKEN }, 'studio');

  const rooms = await c.rooms(2);
  assert.deepEqual(rooms[0], {
    id: ROOM,
    name: '우리 팀',
    updated_at: '1796551234',
  });
  assert.equal(rooms[2]?.updated_at, '');
  assert.deepEqual(fake.requests.at(-1)?.query, { limit: '2' });
  await c.rooms();
  assert.deepEqual(fake.requests.at(-1)?.query, {});

  assert.deepEqual(await c.members(ROOM), [
    { user_id: '400000000000000001', nickname: '홍길동' },
    { user_id: '', nickname: '' },
  ]);

  const page = await c.messages(ROOM, {
    limit: 5,
    before: BIG,
    userId: '400000001',
    types: ['text', 'photo'],
  });
  assert.deepEqual(fake.requests.at(-1)?.query, {
    limit: '5',
    before: BIG,
    user_id: '400000001',
    types: 'text,photo',
  });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0]?.json.id, BIG);
  assert.equal(page.nextCursor, '3712345678901234000');
  assert.equal(page.hasMore, true);
  await c.messages(ROOM, { after: '1' });
  assert.deepEqual(fake.requests.at(-1)?.query, { after: '1' });
  fake.state.routes[`GET /chat/${ROOM}/messages`] = () => ({ json: {} });
  assert.deepEqual(await c.messages(ROOM), { items: [], hasMore: false });

  assert.deepEqual(await c.deleted(BIG), {
    who: 'admin',
    logId: BIG,
    original: frame() as IrisFrame,
  });
  assert.equal(await c.deleted('1'), null);
  assert.deepEqual(await c.deleted('2'), { who: 'writer', logId: '' });

  fake.state.routes['GET /rooms'] = () => ({ json: {} });
  fake.state.routes[`GET /room/${ROOM}/members`] = () => ({ json: {} });
  assert.deepEqual(await c.rooms(), []);
  assert.deepEqual(await c.members(ROOM), []);
});

test('잘못된 ID는 요청 전에 input 오류', async () => {
  const fake = await fakeIris({ routes: defaultRoutes() });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  const input = (e: unknown) => e instanceof IrisBoxError && e.code === 'input';
  for (const bad of ['../aot', '', '1'.repeat(21), '1 ', 'abc']) {
    await assert.rejects(c.members(bad), input);
    await assert.rejects(c.messages(bad), input);
    await assert.rejects(c.messages(ROOM, { before: bad }), input);
    await assert.rejects(c.messages(ROOM, { after: bad }), input);
    await assert.rejects(c.messages(ROOM, { userId: bad }), input);
    await assert.rejects(c.deleted(bad), input);
    await assert.rejects(c.replyText(bad, 'x'), input);
  }
  assert.deepEqual(fake.requests, []);
});

test('replyText: {type:text, room, data}를 보내고, success:false면 IrisError', async () => {
  const fake = await fakeIris({
    routes: {
      'POST /reply': () => ({ json: { success: true, message: 'Enqueued' } }),
    },
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'mcp');
  // 0.1.0·upstream: ex_request_id 가 없으면 빈 영수증
  assert.deepEqual(await c.replyText(ROOM, '안녕 "따옴표"'), {});
  assert.deepEqual(JSON.parse(fake.requests.at(-1)?.body as string), {
    type: 'text',
    room: ROOM,
    data: '안녕 "따옴표"',
  });
  // 0.2.0 이상: ex_request_id 를 영수증으로. 빈 글자는 없는 것으로
  fake.state.routes['POST /reply'] = () => ({
    json: { success: true, message: 'Enqueued', ex_request_id: '5f0c' },
  });
  assert.deepEqual(await c.replyText(ROOM, 'x'), { exRequestId: '5f0c' });
  fake.state.routes['POST /reply'] = () => ({
    json: { success: true, ex_request_id: '' },
  });
  assert.deepEqual(await c.replyText(ROOM, 'x'), {});
  fake.state.routes['POST /reply'] = () => ({ json: { success: false } });
  await assert.rejects(
    c.replyText(ROOM, 'x', never()),
    (e) => e instanceof IrisError && /거부했습니다/.test(e.message)
  );
});

test('정책: mcp 클라이언트는 studio 전용 경로를 보내기 전에 거절', async () => {
  const fake = await fakeIris({ routes: defaultRoutes() });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'mcp');
  await assert.rejects(
    c.config(),
    /허용하지 않은 Iris-EX 경로입니다: GET \/config/
  );
  await assert.rejects(c.deleted('1'), /허용하지 않은/);
  await assert.rejects(c.health(), /허용하지 않은/);
  assert.deepEqual(fake.requests, []);
});

test('금지 경로: 형에도 메서드가 없고, 실행 중에도 요청이 0건', async () => {
  const fake = await fakeIris({ routes: defaultRoutes() });
  for (const policy of ['mcp', 'studio'] as const) {
    const c: IrisExClient = createIrisExClient(
      { url: fake.url, token: TOKEN },
      policy
    );
    const names = Object.keys(c).join(' ').toLowerCase();
    for (const word of ['aot', 'query', 'decrypt', 'command', 'get', 'post'])
      assert.ok(!new RegExp(`\\b${word}\\b`).test(names), `${policy}: ${word}`);
    // @ts-expect-error -- /aot 를 부르는 메서드는 없다
    assert.equal(c.aot, undefined);
    // @ts-expect-error -- 아무 경로나 부르는 메서드도 없다
    assert.equal(c.get, undefined);
    // 낮은 층으로 직접 불러도 같은 정책이 막는다
    const low = createIrisClient({
      url: fake.url,
      token: TOKEN,
      fetch: globalThis.fetch,
      WebSocket: globalThis.WebSocket,
      policy,
    });
    for (const route of IRIS_FORBIDDEN_ROUTES) {
      const [method, path] = route.split(' ') as [string, string];
      const call =
        method === 'POST' ? low.post(path, '{}') : low.get(path, undefined);
      await assert.rejects(call, /허용하지 않은 Iris-EX 경로입니다/);
    }
  }
  assert.equal(fake.requests.length, 0, '가짜 Iris의 요청 기록이 0건');
});

test('subscribe: 프레임을 형으로 넘기고 close로 끝낸다', async () => {
  const fake = await fakeIris();
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'mcp');
  const got: IrisFrame[] = [];
  const sub = c.subscribe((f) => got.push(f));
  await fake.waitWs();
  fake.push(frame({ user: BOT_ID }));
  while (got.length === 0) await new Promise((r) => setTimeout(r, 5));
  assert.equal(got[0]?.json.user_id, BOT_ID);
  sub.close();
  await sub.closed;
});

test('주소 검사·전송 고르기: 잘못된 주소, 지문은 https에만, 지문을 주면 고정 전송', async () => {
  const input = (e: unknown) => e instanceof IrisBoxError && e.code === 'input';
  const mk = (url: string, tlsFingerprint?: string) =>
    createIrisExClient({ url, token: TOKEN, tlsFingerprint }, 'mcp');
  assert.throws(() => mk('not a url'), input);
  assert.throws(() => mk('ftp://x'), input);
  assert.throws(() => mk('http://u:p@127.0.0.1:3000'), input);
  assert.throws(() => mk('http://127.0.0.1:3000/?token=abc'), input);
  const cert = createSelfSignedCert();
  assert.throws(() => mk('http://127.0.0.1:3000', cert.fingerprint256), input);

  const fake = await fakeIris({ routes: defaultRoutes(), tls: cert });
  const pinned = createIrisExClientFactory({ timeoutMs: 2000 }).create(
    { url: fake.url, token: TOKEN, tlsFingerprint: cert.fingerprint256 },
    'studio'
  );
  assert.equal((await pinned.info()).bot_id, BOT_ID);
  assert.equal(await pinned.health(), true);
  const got: IrisFrame[] = [];
  const sub = pinned.subscribe((f) => got.push(f));
  await fake.waitWs();
  fake.push(frame({ id: BIG }));
  while (got.length === 0) await new Promise((r) => setTimeout(r, 5));
  assert.equal(got[0]?.json.id, BIG);
  sub.close();
  await sub.closed;

  // 지문 없이 https 면 주입한(없으면 전역) fetch 를 쓴다 → 자체 서명이라 거절
  let used = false;
  const injected = createIrisExClientFactory({
    fetch: (url: URL, init: IrisRequestInit) => {
      used = true;
      return globalThis.fetch(url, init);
    },
  }).create({ url: fake.url, token: TOKEN }, 'mcp');
  await assert.rejects(injected.info(), /연결하지 못했습니다/);
  assert.ok(used);
  await assert.rejects(
    createIrisExClient({ url: fake.url, token: TOKEN }, 'mcp').info(),
    /연결하지 못했습니다/
  );
});

test('wrapIrisClient: 낮은 층을 바꿔 끼울 수 있다', async () => {
  const calls: string[] = [];
  const c = wrapIrisClient({
    origin: 'http://x',
    policy: 'mcp',
    get: async (path) => (calls.push(path), {}),
    post: async () => ({}),
    waitFor: async () => null,
    health: async () => false,
    subscribe: () => ({
      opened: Promise.resolve(),
      closed: Promise.resolve(),
      close() {},
    }),
  });
  assert.equal(await c.health(), false);
  await c.rooms();
  await c.subscribe(() => {}).closed;
  assert.deepEqual(calls, ['/rooms']);
});
