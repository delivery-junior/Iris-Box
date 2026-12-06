// 옮기면서 더 단단히 한 곳: 넘겨주기(3xx)를 따라가지 않음, waitFor 의 match 가 던질 때, 64비트 범위,
// 프레임 모양 맞추기, 지문 비교 중에 취소하면 TLS 소켓도 끊음, 고정 전송의 응답 크기 상한.
import assert from 'node:assert/strict';
import net, { type AddressInfo, type Socket } from 'node:net';
import { onTestFinished, test } from 'vitest';
import { IrisBoxError } from '@iris-box/core';
import {
  IrisError,
  asIrisFrame,
  createIrisClient,
  createIrisExClient,
  createPinnedTransport,
  type IrisRequestInit,
} from '@iris-box/core/iris';
import {
  ROOM,
  TOKEN,
  createSelfSignedCert,
  defaultRoutes,
  frame,
  startFakeIris,
  type FakeIrisOptions,
} from '@iris-box/testkit';

const cert = createSelfSignedCert();
const never = () => new AbortController().signal;

async function fakeIris(options: FakeIrisOptions = {}) {
  const fake = await startFakeIris(options);
  onTestFinished(() => fake.close());
  return fake;
}

const redirectToAot = () => ({
  status: 302,
  headers: { location: '/aot' },
  json: {},
});

test('넘겨주기(3xx)를 따라가지 않는다 — 허용 경로가 /aot 로 넘겨도 /aot 요청은 0건 (http, https 고정)', async () => {
  for (const options of [{}, { tls: cert }]) {
    const fake = await fakeIris({
      ...options,
      routes: defaultRoutes({
        'GET /rooms': redirectToAot,
        'GET /aot': () => ({ json: { aot: 'SESSION' } }),
      }),
    });
    const c = createIrisExClient(
      {
        url: fake.url,
        token: TOKEN,
        ...(options.tls ? { tlsFingerprint: cert.fingerprint256 } : {}),
      },
      'studio'
    );
    await assert.rejects(
      c.rooms(5, never()),
      (e) => e instanceof IrisError && /HTTP 302/.test(e.message)
    );
    assert.deepEqual(
      fake.requests.map((r) => r.path),
      ['/rooms']
    );
  }
  // health 도 따라가지 않는다 (3xx 는 살아 있지 않음)
  const seen: string[] = [];
  const health = await createIrisClient({
    url: 'http://127.0.0.1:1',
    token: TOKEN,
    policy: 'studio',
    fetch: async (url: URL, init: IrisRequestInit) => {
      seen.push(`${url.pathname} ${init.redirect}`);
      return { status: 301, ok: false, text: async () => '' };
    },
    WebSocket: globalThis.WebSocket,
  }).health(never());
  assert.deepEqual([health, seen], [false, ['/healthz manual']]);
});

test('waitFor: match 가 던지면 그 오류로 reject 하고 연결을 닫는다', async () => {
  const fake = await fakeIris({ routes: defaultRoutes() });
  const c = createIrisClient({
    url: fake.url,
    token: TOKEN,
    fetch: globalThis.fetch,
    WebSocket: globalThis.WebSocket,
  });
  const boom = new TypeError('match 의 버그');
  const p = c.waitFor(
    () => {
      throw boom;
    },
    { timeoutMs: 5000, signal: never() }
  );
  await fake.waitWs();
  fake.broadcast(frame());
  await assert.rejects(p, (e) => e === boom);
  for (let i = 0; i < 100 && fake.wsClients > 0; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(fake.wsClients, 0);
});

test('ID 는 부호 있는 64비트 범위 안이어야 한다 (요청 전에 input 오류)', async () => {
  const fake = await fakeIris({
    routes: defaultRoutes({
      'GET /room/-9223372036854775808/members': () => ({ json: {} }),
      'GET /room/9223372036854775807/members': () => ({ json: {} }),
    }),
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  assert.deepEqual(await c.members('-9223372036854775808', never()), []);
  assert.deepEqual(await c.members('9223372036854775807', never()), []);
  const n = fake.requests.length;
  for (const bad of ['9223372036854775808', '-9223372036854775809'])
    await assert.rejects(
      c.members(bad, never()),
      (e) => e instanceof IrisBoxError && e.code === 'input'
    );
  assert.equal(fake.requests.length, n);
});

test('asIrisFrame: json 이 객체인 것만 프레임, json 의 값은 문자열이나 null 로', () => {
  assert.equal(asIrisFrame(null), null);
  assert.equal(asIrisFrame([]), null);
  assert.equal(asIrisFrame({ msg: 'x' }), null);
  assert.equal(asIrisFrame({ json: [] }), null);
  assert.deepEqual(
    asIrisFrame({
      msg: 5,
      json: { id: 42, chat_id: ROOM, v: { origin: 'MSG' }, a: null, b: true },
      extension: 'x',
    }),
    {
      msg: '5',
      room: '',
      sender: '',
      json: {
        id: '42',
        chat_id: ROOM,
        v: '{"origin":"MSG"}',
        a: null,
        b: 'true',
      },
    }
  );
  const f = frame({ ext: { is_mine: true } });
  assert.deepEqual(asIrisFrame(f), f);
});

test('messages · deleted · subscribe 는 프레임 모양이 아닌 것을 건너뛰고 64비트 ID 를 문자열로 준다', async () => {
  const fake = await fakeIris({
    routes: defaultRoutes({
      [`GET /chat/${ROOM}/messages`]: () => ({
        raw: `{"payload":{"items":[{"json":{"id":3712345678901234567,"chat_id":${ROOM}}},{"msg":"json 없음"},7],"has_more":false}}`,
      }),
      'GET /chat/1/deleted': () => ({
        json: { payload: { who: 'admin', log_id: 1, original: { msg: 'x' } } },
      }),
    }),
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  const page = await c.messages(ROOM, {}, never());
  assert.deepEqual(page.items, [
    {
      msg: '',
      room: '',
      sender: '',
      json: { id: '3712345678901234567', chat_id: ROOM },
    },
  ]);
  assert.deepEqual(await c.deleted('1', never()), {
    who: 'admin',
    logId: '1',
  });

  const got: unknown[] = [];
  const sub = c.subscribe((f) => got.push(f), never());
  await fake.waitWs();
  fake.broadcast({ msg: 'json 없음' });
  fake.broadcast(`{"json":{"id":3712345678901234568}}`);
  for (let i = 0; i < 100 && got.length === 0; i++)
    await new Promise((r) => setTimeout(r, 10));
  sub.close();
  await sub.closed;
  assert.deepEqual(got, [
    { msg: '', room: '', sender: '', json: { id: '3712345678901234568' } },
  ]);
});

/** TLS 핸드셰이크에 답하지 않는 서버. 붙은 소켓이 닫힐 때까지 기다릴 수 있다 */
async function stalledServer() {
  const sockets: Socket[] = [];
  const server = net.createServer((s) => {
    s.on('error', () => {});
    s.resume(); // 읽어야 상대가 끊은 것(EOF)을 알아차린다
    sockets.push(s);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  onTestFinished(() => {
    for (const s of sockets) s.destroy();
    return new Promise<void>((r) => server.close(() => r()));
  });
  const port = (server.address() as AddressInfo).port;
  const closed = async () => {
    for (let i = 0; i < 200 && sockets.length === 0; i++)
      await new Promise((r) => setTimeout(r, 5));
    const s = sockets[0] as Socket;
    if (!s.closed) await new Promise((r) => s.once('close', r));
  };
  return { url: `https://127.0.0.1:${port}`, closed };
}

test('지문을 비교하기 전(핸드셰이크 중)에 취소·시간 초과·닫기를 하면 TLS 소켓도 끊는다', async () => {
  const t = createPinnedTransport(cert.fingerprint256);
  const stalled = await stalledServer();
  await assert.rejects(
    t.fetch(new URL(`${stalled.url}/rooms`), {
      method: 'GET',
      headers: {},
      signal: AbortSignal.timeout(50),
      redirect: 'manual',
    }),
    (e) => (e as Error).name === 'TimeoutError'
  );
  await stalled.closed();

  const stalledWs = await stalledServer();
  const ws = new t.WebSocket(
    new URL(`${stalledWs.url.replace('https', 'wss')}/ws`),
    {
      headers: {},
    }
  );
  let events = 0;
  ws.onopen = ws.onerror = ws.onclose = () => events++;
  await new Promise((r) => setTimeout(r, 20));
  ws.close();
  await stalledWs.closed();
  assert.equal(events, 0, '닫기를 요청했으므로 오류를 알리지 않는다');
});

test('고정 전송: 응답 본문이 상한을 넘으면 끊고 IrisError', async () => {
  const fake = await fakeIris({
    tls: cert,
    routes: defaultRoutes({
      'GET /rooms': () => ({ raw: `{"rooms":"${'x'.repeat(4096)}"}` }),
    }),
  });
  const small = createPinnedTransport(cert.fingerprint256, {
    maxResponseBytes: 1024,
  });
  const c = createIrisClient({ url: fake.url, token: TOKEN, ...small });
  await assert.rejects(
    c.get('/rooms', { limit: 1 }, never()),
    (e) =>
      e instanceof IrisError &&
      /응답이 너무 큽니다 \(1024바이트 넘음\)/.test(e.message)
  );
  // 기본 상한 안이면 그대로 읽는다
  const roomy = createIrisClient({
    url: fake.url,
    token: TOKEN,
    ...createPinnedTransport(cert.fingerprint256),
  });
  assert.equal(
    ((await roomy.get('/rooms', undefined, never())) as { rooms: string }).rooms
      .length,
    4096
  );
});
