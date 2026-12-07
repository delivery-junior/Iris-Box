// iris/client.ts: 127.0.0.1 의 가짜 Iris-EX 로 HTTP·WebSocket 클라이언트를 확인한다.
// test/mcp-iris.test.mjs 의 경우를 그대로 옮기고(단언 그대로), 정책·health·subscribe 경우를 더했다.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { onTestFinished, test } from 'vitest';
import {
  IRIS_FORBIDDEN_ROUTES,
  IRIS_ROUTE_POLICIES,
  IrisBoxError,
} from '@iris-box/core';
import {
  ALLOWED_ROUTES,
  IrisError,
  MCP_ROUTES,
  STUDIO_ROUTES,
  createIrisClient,
  isAllowedRoute,
  parseJsonLossless,
  routesFor,
  type IrisClientOptions,
  type IrisWebSocketConstructor,
} from '@iris-box/core/iris';
import {
  ROOM,
  TOKEN,
  defaultRoutes,
  frame,
  startFakeIris,
  type FakeIrisOptions,
} from '@iris-box/testkit';

const client = (url: string, over: Partial<IrisClientOptions> = {}) =>
  createIrisClient({
    url,
    token: TOKEN,
    fetch: globalThis.fetch,
    WebSocket: globalThis.WebSocket,
    ...over,
  });
const never = () => new AbortController().signal;

async function fakeIris(options: FakeIrisOptions = {}) {
  const fake = await startFakeIris(options);
  onTestFinished(() => fake.close());
  return fake;
}

test('parseJsonLossless: 64비트 정수는 원문 문자열로, 나머지는 그대로', () => {
  assert.deepEqual(
    parseJsonLossless(
      '{"a":3712345678901234567,"b":-9223372036854775808,"c":42,"d":1e300,"e":"x","f":1.5}'
    ),
    {
      a: '3712345678901234567',
      b: '-9223372036854775808',
      c: 42,
      d: 1e300,
      e: 'x',
      f: 1.5,
    }
  );
  assert.throws(() => parseJsonLossless('{'), SyntaxError);
});

test('isAllowedRoute: 허용 목록 밖의 경로는 모두 거절', () => {
  assert.equal(isAllowedRoute('GET', '/rooms'), true);
  assert.equal(isAllowedRoute('GET', `/chat/${ROOM}/messages`), true);
  for (const [m, p] of [
    ['GET', '/aot'],
    ['POST', '/query'],
    ['POST', '/decrypt'],
    ['DELETE', '/chat/logs'],
    ['GET', '/config'],
    ['POST', '/config/endpoint'],
    ['POST', '/process-command'],
    ['GET', '/chat/1/deleted'],
    ['GET', '/room/../aot'],
    ['POST', '/rooms'],
    ['GET', '/user/1'],
    ['GET', '/reply'],
  ] as const) {
    assert.equal(isAllowedRoute(m, p), false, `${m} ${p}`);
  }
});

test('경로 정책: mcp는 옛 ALLOWED_ROUTES 에 Iris-EX 0.2.0 의 읽기 둘, studio는 그 위에 둘. 금지 경로는 어느 정책에도 없다', () => {
  assert.equal(ALLOWED_ROUTES, MCP_ROUTES);
  assert.deepEqual(
    MCP_ROUTES.map(([m, re]) => `${m} ${re.source}`),
    [
      'GET ^\\/process-status$',
      'GET ^\\/ex\\/info$',
      'GET ^\\/rooms$',
      'GET ^\\/room\\/-?\\d{1,20}$',
      'GET ^\\/room\\/-?\\d{1,20}\\/members$',
      'GET ^\\/chat\\/-?\\d{1,20}$',
      'GET ^\\/chat\\/-?\\d{1,20}\\/messages$',
      'POST ^\\/search$',
      'POST ^\\/reply$',
      'WS ^\\/ws$',
      'GET ^\\/healthz$',
      'GET ^\\/ex\\/reply\\/[A-Za-z0-9._-]{1,64}$',
    ]
  );
  for (const policy of IRIS_ROUTE_POLICIES) {
    assert.equal(isAllowedRoute('GET', '/healthz', policy), true);
    assert.equal(isAllowedRoute('GET', '/ex/reply/5f0c-a.b_1', policy), true);
    for (const p of [
      '/ex/reply/',
      '/ex/reply/../aot',
      '/ex/reply/a/b',
      `/ex/reply/${'a'.repeat(65)}`,
    ])
      assert.equal(isAllowedRoute('GET', p, policy), false, p);
  }
  assert.deepEqual(STUDIO_ROUTES.slice(0, MCP_ROUTES.length), MCP_ROUTES);
  assert.equal(routesFor('mcp'), MCP_ROUTES);
  assert.equal(routesFor('studio'), STUDIO_ROUTES);
  for (const [m, p] of [
    ['GET', '/config'],
    ['GET', `/chat/${ROOM}/deleted`],
  ] as const) {
    assert.equal(isAllowedRoute(m, p, 'studio'), true, `${m} ${p}`);
    assert.equal(isAllowedRoute(m, p, 'mcp'), false, `${m} ${p}`);
  }
  for (const policy of IRIS_ROUTE_POLICIES) {
    for (const route of IRIS_FORBIDDEN_ROUTES) {
      const [m, p] = route.split(' ') as [string, string];
      assert.equal(isAllowedRoute(m, p, policy), false, `${policy}: ${route}`);
    }
    for (const p of ['/config/endpoint', '/config/botname', '/user/1'])
      assert.equal(isAllowedRoute('POST', p, policy), false);
  }
});

test('get/post: 토큰을 헤더로 보내고 쿼리·본문을 넘긴다', async () => {
  const fake = await fakeIris({
    routes: defaultRoutes({
      'POST /search': ({ body }) => ({
        raw: `{"hits":[{"id":3712345678901234567}],"got":${body}}`,
      }),
    }),
  });
  const iris = client(`${fake.url}/`);
  assert.equal(iris.origin, fake.url);
  assert.equal(iris.policy, 'mcp');
  const rooms = (await iris.get('/rooms', { limit: 5, skip: undefined })) as {
    rooms: { id: string }[];
  };
  assert.equal(rooms.rooms[0]?.id, ROOM);
  const s = await iris.post(
    '/search',
    '{"query":"q","room":18400000000000001}',
    never()
  );
  assert.deepEqual(s, {
    hits: [{ id: '3712345678901234567' }],
    got: { query: 'q', room: ROOM },
  });
  assert.deepEqual(
    fake.requests.map((r) => [r.method, r.path, r.query, r.auth]),
    [
      ['GET', '/rooms', { limit: '5' }, `Bearer ${TOKEN}`],
      ['POST', '/search', {}, `Bearer ${TOKEN}`],
    ]
  );
});

test('오류: 허용하지 않은 경로, 연결 실패, 시간 초과, 401, 500, JSON 아님', async () => {
  const fake = await fakeIris({
    routes: {
      'GET /rooms': () => ({ status: 500, json: { status: false } }),
      'GET /ex/info': () => ({ raw: 'not json' }),
      'GET /process-status': () => new Promise(() => {}), // 답하지 않음
    },
  });
  const iris = client(fake.url, { timeoutMs: 100 });
  await assert.rejects(
    iris.get('/aot'),
    (e) =>
      e instanceof IrisError &&
      /허용하지 않은 Iris-EX 경로입니다: GET \/aot/.test(e.message)
  );
  assert.equal(fake.requests.length, 0, '거절한 경로는 요청을 보내지도 않는다');
  await assert.rejects(iris.get('/rooms'), /HTTP 500/);
  await assert.rejects(iris.get('/ex/info'), /JSON이 아닙니다/);
  await assert.rejects(
    iris.get('/process-status'),
    /연결하지 못했습니다 .*시간 초과/
  );
  await assert.rejects(
    client(fake.url, { token: 'wrong' }).get('/rooms'),
    /토큰을 거절했습니다 \(401\)/
  );

  // 아무도 듣지 않는 포트
  const closed = http.createServer();
  await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
  const port = (closed.address() as AddressInfo).port;
  await new Promise((r) => closed.close(r));
  await assert.rejects(
    client(`http://127.0.0.1:${port}`).get('/rooms'),
    (e) =>
      e instanceof IrisError &&
      /연결하지 못했습니다/.test(e.message) &&
      !e.message.includes(TOKEN)
  );

  // 호출한 쪽이 멈추면 시간 초과가 아니라 그 이유로 끝난다
  const ctl = new AbortController();
  const p = iris.get('/process-status', undefined, ctl.signal);
  ctl.abort();
  await assert.rejects(p, /연결하지 못했습니다/);

  // fetch 가 이름도 메시지도 없는 값을 던져도 한 줄로 바꾼다
  await assert.rejects(
    client(fake.url, {
      fetch: () => Promise.reject(null),
    }).get('/rooms'),
    /연결하지 못했습니다 \(http:\/\/127\.0\.0\.1:\d+\): null$/
  );
});

test('IrisError는 IrisBoxError(iris) 다', () => {
  const e = new IrisError('x');
  assert.ok(e instanceof IrisBoxError);
  assert.equal(e.code, 'iris');
  assert.equal(e.message, 'x');
});

test('waitFor: 연결 후 onOpen, 맞는 프레임만, 바이너리·깨진 프레임 무시, 시간 초과·취소는 null', async () => {
  const fake = await fakeIris();
  const iris = client(fake.url);
  let opened = 0;
  const p = iris.waitFor(
    (f) => {
      const x = f as { json?: { chat_id?: string }; msg?: string };
      return x.json?.chat_id === ROOM && x.msg === 'yes';
    },
    {
      timeoutMs: 5000,
      signal: never(),
      onOpen: async () => {
        opened++;
        fake.broadcastBinary(Buffer.from('bin'));
        fake.broadcast('{broken');
        fake.broadcast(frame({ msg: 'no' }));
        fake.broadcast(frame({ msg: 'yes', id: '3712345678901234999' }));
      },
    }
  );
  const got = (await p) as { json: { id: string } };
  assert.equal(got.json.id, '3712345678901234999');
  assert.equal(opened, 1);
  assert.equal(fake.requests.at(-1)?.auth, `Bearer ${TOKEN}`);
  assert.deepEqual(
    fake.requests.at(-1)?.query,
    {},
    '토큰을 주소에 넣지 않는다'
  );

  // 시간 초과 (onOpen 기본값)
  assert.equal(
    await iris.waitFor(() => true, { timeoutMs: 100, signal: never() }),
    null
  );
  // 연결 중에 취소
  const ctl = new AbortController();
  const p2 = iris.waitFor(() => true, { timeoutMs: 5000, signal: ctl.signal });
  await fake.waitWs();
  ctl.abort();
  assert.equal(await p2, null);
  // 이미 멈춘 signal
  const dead = new AbortController();
  dead.abort();
  assert.equal(
    await iris.waitFor(() => true, { timeoutMs: 5000, signal: dead.signal }),
    null
  );
});

test('waitFor: 연결 거절·끊김·onOpen 실패는 IrisError / 그 오류', async () => {
  const fake = await fakeIris();
  fake.state.wsReject = true;
  await assert.rejects(
    client(fake.url).waitFor(() => true, { timeoutMs: 2000, signal: never() }),
    (e) => e instanceof IrisError && /연결하지 못했습니다/.test(e.message)
  );
  fake.state.wsReject = false;

  const p = client(fake.url).waitFor(() => false, {
    timeoutMs: 5000,
    signal: never(),
  });
  await fake.waitWs();
  fake.dropWs();
  await assert.rejects(p, IrisError);

  await assert.rejects(
    client(fake.url).waitFor(() => false, {
      timeoutMs: 5000,
      signal: never(),
      onOpen: async () => {
        throw new IrisError('reply failed');
      },
    }),
    /reply failed/
  );

  // https 주소면 wss 로 붙는다 (가짜 WebSocket 으로 주소만 확인)
  let seen: [string, string | undefined] | undefined;
  class FakeWs {
    onerror: (() => void) | null = null;
    onopen = null;
    onmessage = null;
    onclose = null;
    constructor(url: URL, opts: { headers: Record<string, string> }) {
      seen = [String(url), opts.headers.Authorization];
      setImmediate(() => this.onerror?.());
    }
    close() {}
  }
  await assert.rejects(
    client('https://box.example:3000/base', {
      WebSocket: FakeWs as IrisWebSocketConstructor,
    }).waitFor(() => true, { timeoutMs: 1000, signal: never() }),
    IrisError
  );
  assert.deepEqual(seen, ['wss://box.example:3000/base/ws', `Bearer ${TOKEN}`]);
});

test('정책 studio: 더한 경로를 부르고, mcp 정책은 같은 경로를 보내기 전에 거절', async () => {
  const fake = await fakeIris({
    routes: { 'GET /config': () => ({ json: { bot_name: 'x' } }) },
  });
  const studio = client(fake.url, { policy: 'studio' });
  assert.equal(studio.policy, 'studio');
  assert.deepEqual(await studio.get('/config'), { bot_name: 'x' });
  await assert.rejects(client(fake.url).get('/config'), /허용하지 않은/);
  assert.equal(fake.requests.length, 1);
});

test('health: 토큰 없이 /healthz, 2xx만 true. mcp·studio 정책 모두에 있다', async () => {
  const fake = await fakeIris();
  assert.equal(await client(fake.url, { policy: 'studio' }).health(), true);
  assert.equal(fake.requests.at(-1)?.path, '/healthz');
  assert.equal(fake.requests.at(-1)?.auth, undefined, '토큰을 보내지 않는다');
  assert.equal(
    await client(fake.url, { policy: 'studio' }).health(never()),
    true
  );
  assert.equal(await client(fake.url).health(), true);

  const notOk = await fakeIris();
  notOk.close();
  assert.equal(
    await client(notOk.url, { policy: 'studio', timeoutMs: 500 }).health(),
    false
  );
  const fiveHundred = await fakeIris();
  const failing = client(fiveHundred.url, {
    policy: 'studio',
    fetch: () =>
      Promise.resolve({ status: 503, ok: false, text: async () => 'down' }),
  });
  assert.equal(await failing.health(), false);
});

test('deepHealth: 토큰 없이 /healthz?deep=1 — 2xx ok, 503 degraded, 그 밖의 답·연결 실패는 unreachable', async () => {
  const fake = await fakeIris();
  assert.equal(await client(fake.url).deepHealth(), 'ok');
  assert.equal(fake.requests.at(-1)?.path, '/healthz');
  assert.deepEqual(fake.requests.at(-1)?.query, { deep: '1' });
  assert.equal(fake.requests.at(-1)?.auth, undefined, '토큰을 보내지 않는다');
  const answering = (status: number) =>
    client(fake.url, {
      fetch: () =>
        Promise.resolve({
          status,
          ok: status >= 200 && status < 300,
          text: async () => 'x',
        }),
    });
  assert.equal(await answering(503).deepHealth(never()), 'degraded');
  assert.equal(await answering(500).deepHealth(), 'unreachable');
  assert.equal(await answering(204).deepHealth(), 'ok');
  const closed = await fakeIris();
  closed.close();
  assert.equal(
    await client(closed.url, { timeoutMs: 500 }).deepHealth(),
    'unreachable'
  );
});

test('subscribe: 프레임마다 부르고, 바이너리·깨진·객체 아닌 프레임은 건너뛴다. close()는 resolve', async () => {
  const fake = await fakeIris();
  const got: unknown[] = [];
  const sub = client(fake.url).subscribe((f) => got.push(f));
  await fake.waitWs();
  fake.broadcastBinary(Buffer.from('bin'));
  fake.broadcast('{broken');
  fake.broadcast('42');
  fake.broadcast('null');
  fake.broadcast(frame({ msg: 'a', id: '3712345678901234999' }));
  while (got.length < 1) await new Promise((r) => setTimeout(r, 5));
  assert.equal(
    (got[0] as { json: { id: string } }).json.id,
    '3712345678901234999'
  );
  assert.equal(got.length, 1);
  sub.close();
  sub.close();
  await sub.closed;
  assert.equal(fake.requests.at(-1)?.auth, `Bearer ${TOKEN}`);
});

test('subscribe: signal로 닫기(이미 멈춘 것도), 끊김·거절·onFrame 예외는 reject', async () => {
  const fake = await fakeIris();
  const ctl = new AbortController();
  const sub = client(fake.url).subscribe(() => {}, ctl.signal);
  await fake.waitWs();
  ctl.abort();
  await sub.closed;

  const dead = new AbortController();
  dead.abort();
  await client(fake.url).subscribe(() => {}, dead.signal).closed;

  const dropped = client(fake.url).subscribe(() => {});
  await fake.waitWs();
  fake.dropWs();
  await assert.rejects(dropped.closed, /연결이 끊겼습니다|연결하지 못했습니다/);

  fake.state.wsReject = true;
  await assert.rejects(
    client(fake.url).subscribe(() => {}).closed,
    /연결하지 못했습니다/
  );
  fake.state.wsReject = false;

  const boom = client(fake.url).subscribe(() => {
    throw new Error('consumer bug');
  });
  await fake.waitWs();
  fake.broadcast(frame());
  await assert.rejects(boom.closed, /consumer bug/);
});

test('subscribe: opened는 연결이 열리면 resolve (그 뒤에 보낸 프레임은 놓치지 않는다), 그 전에 끝나면 reject', async () => {
  const fake = await fakeIris();
  const got: unknown[] = [];
  const sub = client(fake.url).subscribe((f) => got.push(f));
  await sub.opened;
  // 열렸다면 서버 쪽에도 이미 붙어 있다 — 기다리지 않고 바로 보낸다
  assert.equal(fake.wsClients, 1);
  let arrived!: () => void;
  const first = new Promise<void>((r) => (arrived = r));
  const sub2 = client(fake.url).subscribe(() => arrived());
  await sub2.opened;
  fake.broadcast(frame());
  await first;
  sub.close();
  sub2.close();
  await sub.opened;
  await sub.closed;

  const dead = new AbortController();
  dead.abort();
  await assert.rejects(
    client(fake.url).subscribe(() => {}, dead.signal).opened,
    /열리기 전에 닫았습니다/
  );
  fake.state.wsReject = true;
  const rejected = client(fake.url).subscribe(() => {});
  await assert.rejects(rejected.opened, /연결하지 못했습니다/);
  await assert.rejects(rejected.closed, /연결하지 못했습니다/);
  // 아무도 opened 를 기다리지 않아도 처리되지 않은 reject 로 남지 않는다
  fake.state.wsReject = false;
  const unused = client(fake.url).subscribe(() => {});
  unused.close();
  await unused.closed;
});
