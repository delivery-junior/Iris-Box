// lib/mcp/iris.mjs: 127.0.0.1 의 가짜 Iris-EX 로 HTTP·WebSocket 클라이언트를 확인한다.
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { IrisError, createIrisClient, isAllowedRoute, parseJsonLossless } from '../lib/mcp/iris.mjs';
import { ROOM, TOKEN, defaultRoutes, frame, startFakeIris } from './fake-iris.mjs';

const client = (url, over = {}) => createIrisClient({ url, token: TOKEN, fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, ...over });
const never = () => new AbortController().signal;

test('parseJsonLossless: 64비트 정수는 원문 문자열로, 나머지는 그대로', () => {
  assert.deepEqual(parseJsonLossless('{"a":3712345678901234567,"b":-9223372036854775808,"c":42,"d":1e300,"e":"x","f":1.5}'), {
    a: '3712345678901234567', b: '-9223372036854775808', c: 42, d: 1e300, e: 'x', f: 1.5,
  });
  assert.throws(() => parseJsonLossless('{'), SyntaxError);
});

test('isAllowedRoute: 허용 목록 밖의 경로는 모두 거절', () => {
  assert.equal(isAllowedRoute('GET', '/rooms'), true);
  assert.equal(isAllowedRoute('GET', `/chat/${ROOM}/messages`), true);
  for (const [m, p] of [
    ['GET', '/aot'], ['POST', '/query'], ['POST', '/decrypt'], ['DELETE', '/chat/logs'], ['GET', '/config'], ['POST', '/config/endpoint'],
    ['POST', '/process-command'], ['GET', '/chat/1/deleted'], ['GET', '/room/../aot'], ['POST', '/rooms'], ['GET', '/user/1'], ['GET', '/reply'],
  ]) {
    assert.equal(isAllowedRoute(m, p), false, `${m} ${p}`);
  }
});

test('get/post: 토큰을 헤더로 보내고 쿼리·본문을 넘긴다', async (t) => {
  const fake = await startFakeIris(t, defaultRoutes({ 'POST /search': ({ body }) => ({ raw: `{"hits":[{"id":3712345678901234567}],"got":${body}}` }) }));
  const iris = client(`${fake.url}/`);
  assert.equal(iris.origin, fake.url);
  const rooms = await iris.get('/rooms', { limit: 5, skip: undefined });
  assert.equal(rooms.rooms[0].id, ROOM);
  const s = await iris.post('/search', '{"query":"q","room":18400000000000001}', never());
  assert.deepEqual(s, { hits: [{ id: '3712345678901234567' }], got: { query: 'q', room: ROOM } });
  assert.deepEqual(fake.requests.map((r) => [r.method, r.path, r.query, r.auth]), [
    ['GET', '/rooms', { limit: '5' }, `Bearer ${TOKEN}`],
    ['POST', '/search', {}, `Bearer ${TOKEN}`],
  ]);
});

test('오류: 허용하지 않은 경로, 연결 실패, 시간 초과, 401, 500, JSON 아님', async (t) => {
  const fake = await startFakeIris(t, {
    'GET /rooms': () => ({ status: 500, json: { status: false } }),
    'GET /ex/info': () => ({ raw: 'not json' }),
    'GET /process-status': () => new Promise(() => {}), // 답하지 않음
  });
  const iris = client(fake.url, { timeoutMs: 100 });
  await assert.rejects(iris.get('/aot'), (e) => e instanceof IrisError && /허용하지 않은 Iris-EX 경로입니다: GET \/aot/.test(e.message));
  assert.equal(fake.requests.length, 0, '거절한 경로는 요청을 보내지도 않는다');
  await assert.rejects(iris.get('/rooms'), /HTTP 500/);
  await assert.rejects(iris.get('/ex/info'), /JSON 이 아닙니다/);
  await assert.rejects(iris.get('/process-status'), /연결하지 못했습니다 .*시간 초과/);
  await assert.rejects(client(fake.url, { token: 'wrong' }).get('/rooms'), /토큰을 거절했습니다 \(401\)/);

  // 아무도 듣지 않는 포트
  const closed = http.createServer();
  await new Promise((r) => closed.listen(0, '127.0.0.1', r));
  const port = closed.address().port;
  await new Promise((r) => closed.close(r));
  await assert.rejects(client(`http://127.0.0.1:${port}`).get('/rooms'), (e) => e instanceof IrisError && /연결하지 못했습니다/.test(e.message) && !e.message.includes(TOKEN));

  // 호출한 쪽이 멈추면 시간 초과가 아니라 그 이유로 끝난다
  const ctl = new AbortController();
  const p = iris.get('/process-status', undefined, ctl.signal);
  ctl.abort();
  await assert.rejects(p, /연결하지 못했습니다/);
});

test('waitFor: 연결 후 onOpen, 맞는 프레임만, 바이너리·깨진 프레임 무시, 시간 초과·취소는 null', async (t) => {
  const fake = await startFakeIris(t);
  const iris = client(fake.url);
  let opened = 0;
  const p = iris.waitFor((f) => f.json?.chat_id === ROOM && f.msg === 'yes', {
    timeoutMs: 5000,
    signal: never(),
    onOpen: async () => {
      opened++;
      fake.broadcastBinary(Buffer.from('bin'));
      fake.broadcast('{broken');
      fake.broadcast(frame({ msg: 'no' }));
      fake.broadcast(frame({ msg: 'yes', id: '3712345678901234999' }));
    },
  });
  const got = await p;
  assert.equal(got.json.id, '3712345678901234999');
  assert.equal(opened, 1);
  assert.equal(fake.requests.at(-1).auth, `Bearer ${TOKEN}`);
  assert.deepEqual(fake.requests.at(-1).query, {}, '토큰을 주소에 넣지 않는다');

  // 시간 초과 (onOpen 기본값)
  assert.equal(await iris.waitFor(() => true, { timeoutMs: 100, signal: never() }), null);
  // 연결 중에 취소
  const ctl = new AbortController();
  const p2 = iris.waitFor(() => true, { timeoutMs: 5000, signal: ctl.signal });
  await fake.waitWs();
  ctl.abort();
  assert.equal(await p2, null);
  // 이미 멈춘 signal
  const dead = new AbortController();
  dead.abort();
  assert.equal(await iris.waitFor(() => true, { timeoutMs: 5000, signal: dead.signal }), null);
});

test('waitFor: 연결 거절·끊김·onOpen 실패는 IrisError / 그 오류', async (t) => {
  const fake = await startFakeIris(t);
  fake.state.wsReject = true;
  await assert.rejects(client(fake.url).waitFor(() => true, { timeoutMs: 2000, signal: never() }), (e) => e instanceof IrisError && /연결하지 못했습니다/.test(e.message));
  fake.state.wsReject = false;

  const p = client(fake.url).waitFor(() => false, { timeoutMs: 5000, signal: never() });
  await fake.waitWs();
  fake.dropWs();
  await assert.rejects(p, IrisError);

  await assert.rejects(
    client(fake.url).waitFor(() => false, { timeoutMs: 5000, signal: never(), onOpen: async () => { throw new IrisError('reply failed'); } }),
    /reply failed/
  );

  // https 주소면 wss 로 붙는다 (가짜 WebSocket 으로 주소만 확인)
  let seen;
  class FakeWs {
    constructor(url, opts) {
      seen = [String(url), opts.headers.Authorization];
      setImmediate(() => this.onerror());
    }
    close() {}
  }
  await assert.rejects(client('https://box.example:3000/base', { WebSocket: FakeWs }).waitFor(() => true, { timeoutMs: 1000, signal: never() }), IrisError);
  assert.deepEqual(seen, ['wss://box.example:3000/base/ws', `Bearer ${TOKEN}`]);
});
