// MCP 가 Iris-EX 0.2·0.3 기능을 쓰는지: 버전 판단(한 번 읽고 기억), list_all_rooms, 멤버 역할, get_send_health,
// send_message 의 /ex/reply/{id} 확인. 가짜 Iris-EX(127.0.0.1)의 /ex/info 버전을 0.1·0.2·0.3·없음(upstream)으로 바꿔 본다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  IrisError,
  createIrisClient,
  type IrisClient,
} from '@iris-box/core/iris';
import {
  createFeatureProbe,
  createFileAuditLog,
  createSender,
  createTools,
  needsVersion,
  type AuditEntry,
  type SenderOptions,
  type ToolResult,
} from '@iris-box/core/mcp';
import {
  BOT_ID,
  OUTSIDE,
  ROOM,
  ROOM2,
  TOKEN,
  defaultRoutes,
  type FakeIrisServer,
  type RouteHandler,
} from '@iris-box/testkit';
import { fakeIris, json, never, tempDir } from './helpers.ts';

const info =
  (version: string, extra: Record<string, unknown> = {}): RouteHandler =>
  () => ({
    json: {
      name: 'Iris-EX',
      version,
      bot_id: BOT_ID,
      auth: { enabled: true },
      tls: { enabled: false },
      realtime: { mode: 'inotify', active: true },
      ...extra,
    },
  });

function client(fake: FakeIrisServer): IrisClient {
  return createIrisClient({
    url: fake.url,
    token: TOKEN,
    fetch: globalThis.fetch,
    WebSocket: globalThis.WebSocket,
    timeoutMs: 2000,
  });
}

async function tools(
  version: string | null,
  routes: Record<string, RouteHandler> = {},
  readRooms: string[] = []
) {
  const fake = await fakeIris(
    defaultRoutes({
      'GET /ex/info':
        version === null ? () => ({ status: 404, json: {} }) : info(version),
      ...routes,
    })
  );
  const set = createTools({
    iris: client(fake),
    readRooms,
    redact: false,
    sender: null,
  });
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    set.call(name, args, { signal: never() });
  const count = (path: string) =>
    fake.requests.filter((r) => r.path === path).length;
  return { fake, call, count };
}

const errText = (r: ToolResult): string => (
  assert.equal(r.isError, true),
  r.content[0]?.text as string
);
const data = (r: ToolResult) => (
  assert.notEqual(r.isError, true, r.content[0]?.text),
  json(r.structuredContent)
);

const ALL_ROOMS: RouteHandler = () => ({
  raw: `{"rooms":[{"id":${ROOM},"name":"우리 팀","updated_at":"1796551234","type":"OM","member_count":12},{"id":"${OUTSIDE}","name":null,"updated_at":null,"type":"MemoChat","member_count":null}],"next_cursor":"${OUTSIDE}","has_more":true}`,
});

test('버전 판단: get_status 에 features, 0.1 은 없음·0.3 은 전부. /ex/info 는 한 번만 읽는다', async () => {
  const old = await tools('0.1.0');
  assert.deepEqual(data(await old.call('get_status')).iris_ex.features, []);

  const now = await tools('0.3.0', { 'GET /rooms': ALL_ROOMS });
  assert.deepEqual(data(await now.call('get_status')).iris_ex.features, [
    'replyStatus',
    'sendHealth',
    'allRooms',
    'memberRoles',
    'memberEvents',
    'daemonLogs',
  ]);
  // get_status 가 읽은 것을 기억한다
  await now.call('list_all_rooms');
  await now.call('list_all_rooms');
  assert.equal(now.count('/ex/info'), 1);

  // 처음부터 다른 도구로 시작해도 한 번
  const fresh = await tools('0.3.0', { 'GET /rooms': ALL_ROOMS });
  await fresh.call('list_all_rooms');
  await fresh.call('list_all_rooms');
  assert.equal(fresh.count('/ex/info'), 1);
});

test('list_all_rooms: /rooms?all=true 의 페이지, 종류·인원, 범위 밖 방은 뺀다', async () => {
  const { fake, call } = await tools('0.3.0', { 'GET /rooms': ALL_ROOMS });
  const r = data(await call('list_all_rooms', { limit: 2, cursor: '1' }));
  assert.deepEqual(fake.requests.at(-1)?.query, {
    all: 'true',
    limit: '2',
    cursor: '1',
  });
  assert.deepEqual(r.rooms, [
    {
      id: ROOM,
      name: '우리 팀',
      updated_at: '2026-12-06T10:00:34.000Z',
      type: 'OM',
      member_count: 12,
    },
    {
      id: OUTSIDE,
      name: null,
      updated_at: null,
      type: 'MemoChat',
      member_count: null,
    },
  ]);
  assert.equal(r.next_cursor, OUTSIDE);
  assert.equal(r.has_more, true);
  assert.ok(r.content_warning);
  // 첫 페이지는 cursor 없이, 기본 30개
  await call('list_all_rooms');
  assert.deepEqual(fake.requests.at(-1)?.query, { all: 'true', limit: '30' });
  // 마지막 페이지
  fake.state.routes['GET /rooms'] = () => ({
    json: { rooms: [], next_cursor: null, has_more: false },
  });
  const end = data(await call('list_all_rooms'));
  assert.deepEqual(
    [end.rooms, end.next_cursor, end.has_more],
    [[], null, false]
  );
  fake.state.routes['GET /rooms'] = () => ({ json: {} });
  assert.deepEqual(data(await call('list_all_rooms')).rooms, []);
  assert.match(
    errText(await call('list_all_rooms', { cursor: 'abc' })),
    /cursor has an invalid format/
  );

  const scoped = await tools('0.3.0', { 'GET /rooms': ALL_ROOMS }, [
    ROOM2,
    ROOM,
  ]);
  assert.deepEqual(
    data(await scoped.call('list_all_rooms')).rooms.map(
      (x: { id: string }) => x.id
    ),
    [ROOM]
  );
});

test('list_all_rooms·get_send_health: 기능이 없는 Iris-EX·upstream 이면 필요한 판을 알리고 그 경로를 부르지 않는다', async () => {
  const v2 = await tools('0.2.0');
  assert.equal(
    errText(await v2.call('list_all_rooms')),
    'Iris-EX 0.3.0 이상이 필요합니다 (연결된 버전: Iris-EX 0.2.0)'
  );
  const v1 = await tools('0.1.0');
  assert.equal(
    errText(await v1.call('get_send_health')),
    'Iris-EX 0.2.0 이상이 필요합니다 (연결된 버전: Iris-EX 0.1.0)'
  );
  const upstream = await tools(null);
  assert.equal(
    errText(await upstream.call('list_all_rooms')),
    'Iris-EX 0.3.0 이상이 필요합니다 (연결된 버전: Iris (/ex/info 없음))'
  );
  // upstream 이라는 답은 기억한다
  await upstream.call('get_send_health');
  assert.equal(upstream.count('/ex/info'), 1);
  for (const { fake } of [v2, v1, upstream]) {
    assert.ok(
      !fake.requests.some(
        (r) => r.path === '/healthz' || (r.path === '/rooms' && r.query.all)
      )
    );
  }
  // 연결이 안 되면 "판이 낮다"가 아니라 그 오류. 기억하지 않고 다음에 다시 읽는다
  const down = await tools('0.3.0', {
    'GET /ex/info': () => ({ status: 500, json: {} }),
  });
  assert.match(errText(await down.call('list_all_rooms')), /HTTP 500/);
  down.fake.state.routes['GET /ex/info'] = info('0.3.0');
  down.fake.state.routes['GET /rooms'] = ALL_ROOMS;
  assert.equal(data(await down.call('list_all_rooms')).rooms.length, 2);
  assert.equal(down.count('/ex/info'), 2);
  // 버전을 모르는 응답
  assert.equal(
    needsVersion('0.3.0', { name: null, version: null, features: [] }),
    'Iris-EX 0.3.0 이상이 필요합니다 (연결된 버전: 확인 불가)'
  );
  const blank = await tools('');
  assert.match(errText(await blank.call('list_all_rooms')), /Iris-EX\)$/);
});

test('get_room_members: 0.3.0 이면 ?roles=true 로 역할을 싣고, null·모르는 값은 빼고, 사진 주소는 버린다', async () => {
  const members: RouteHandler = () => ({
    raw: `{"payload":{"members":[{"user_id":1,"nickname":"방장","profile_image_url":"https://x/1.jpg","role":"HOST"},{"user_id":2,"nickname":"일반","role":"NORMAL"},{"user_id":3,"nickname":"단톡","role":null},{"user_id":4,"nickname":"이상","role":"OWNER"}]}}`,
  });
  const v3 = await tools('0.3.0', { [`GET /room/${ROOM}/members`]: members });
  const r = data(await v3.call('get_room_members', { room_id: ROOM }));
  assert.deepEqual(v3.fake.requests.at(-1)?.query, { roles: 'true' });
  assert.deepEqual(r.members, [
    { user_id: '1', nickname: '방장', role: 'HOST' },
    { user_id: '2', nickname: '일반', role: 'NORMAL' },
    { user_id: '3', nickname: '단톡' },
    { user_id: '4', nickname: '이상' },
  ]);
  assert.ok(!JSON.stringify(r).includes('https://'));

  const v2 = await tools('0.2.0', { [`GET /room/${ROOM}/members`]: members });
  const r2 = data(await v2.call('get_room_members', { room_id: ROOM }));
  assert.deepEqual(v2.fake.requests.at(-1)?.query, {});
  assert.deepEqual(r2.members[0], { user_id: '1', nickname: '방장' });
});

test('get_send_health: /healthz?deep=1 과 /ex/info 의 send 요약 (본문 없음)', async () => {
  const send = {
    confirm_timeout_ms: 10000,
    queue_length: 2,
    text: {
      status: 'degraded',
      pending: 1,
      last_delivered_at_ms: 1796551234400,
      consecutive_timeouts: 3,
      consecutive_failures: 0,
      delivered: 812,
      timeouts: 4,
      failures: 0,
      last_error: 'x'.repeat(300),
      last_error_at_ms: 1796550000000,
    },
    media: { pending: 0, delivered: 'many' },
  };
  const { fake, call } = await tools('0.2.0', {
    'GET /ex/info': info('0.2.0', { send }),
    'GET /healthz': ({ url }) =>
      url.searchParams.get('deep') === '1'
        ? { status: 503, raw: 'degraded' }
        : { raw: 'ok' },
  });
  const r = data(await call('get_send_health'));
  assert.equal(r.health, 'degraded');
  assert.deepEqual(r.text, {
    status: 'degraded',
    pending: 1,
    last_delivered_at: '2026-12-06T10:00:34.400Z',
    consecutive_timeouts: 3,
    consecutive_failures: 0,
    delivered: 812,
    timeouts: 4,
    failures: 0,
    last_error: `${'x'.repeat(200)}…`,
    last_error_at: '2026-12-06T09:40:00.000Z',
  });
  assert.deepEqual(r.media, {
    status: null,
    pending: 0,
    last_delivered_at: null,
    consecutive_timeouts: null,
    consecutive_failures: null,
    delivered: null,
    timeouts: null,
    failures: null,
    last_error: null,
    last_error_at: null,
  });
  assert.equal(r.queue_length, 2);
  const health = fake.requests.find((q) => q.path === '/healthz');
  assert.deepEqual(health?.query, { deep: '1' });
  assert.equal(health?.auth, undefined, '/healthz 에는 토큰을 보내지 않는다');

  // send 구역이 없거나 모양이 다르면 null, /ex/info 를 다시 읽지 못하면 error
  fake.state.routes['GET /ex/info'] = info('0.2.0', {
    send: { text: 'x', queue_length: 'n' },
  });
  fake.state.routes['GET /healthz'] = () => ({});
  const r2 = data(await call('get_send_health'));
  assert.deepEqual(
    [r2.health, r2.text, r2.media, r2.queue_length],
    ['ok', null, null, null]
  );
  fake.state.routes['GET /ex/info'] = info('0.2.0', { send: null });
  assert.equal(data(await call('get_send_health')).text, null);
  fake.state.routes['GET /ex/info'] = () => ({ status: 500, json: {} });
  const r3 = data(await call('get_send_health'));
  assert.equal(r3.health, 'ok');
  assert.match(r3.error, /HTTP 500/);
});

test('예상하지 못한 예외(버그)는 기능 판단·보내는 길 요약에서도 삼키지 않는다', async () => {
  const bug: IrisClient = {
    origin: 'x',
    get: async () => {
      throw new TypeError('bug');
    },
  } as unknown as IrisClient;
  await assert.rejects(createFeatureProbe(bug).get(never()), TypeError);
  // 객체가 아닌 /ex/info 응답은 기능 없음
  for (const odd of [null, 'Iris-EX', 3])
    assert.deepEqual(createFeatureProbe(bug).seed(odd), {
      name: null,
      version: null,
      features: [],
    });

  let calls = 0;
  const flaky = {
    origin: 'x',
    deepHealth: async () => 'ok',
    get: async () => {
      calls++;
      if (calls === 1) return { name: 'Iris-EX', version: '0.2.0' };
      throw new TypeError('bug');
    },
  } as unknown as IrisClient;
  const set = createTools({
    iris: flaky,
    readRooms: [],
    redact: false,
    sender: null,
  });
  await assert.rejects(
    set.call('get_send_health', {}, { signal: never() }),
    TypeError
  );
});

// ── send_message: /ex/reply/{id} ──────────────────────────────────────

interface ReplyOptions extends Partial<SenderOptions> {
  version?: string;
  /** /reply 의 응답 */
  receipt?: Record<string, unknown>;
  /** GET /ex/reply/{id} 가 차례로 돌려줄 것 (마지막 것을 계속) */
  states?: RouteHandler[];
}

async function sending({
  version = '0.2.0',
  receipt = { success: true, message: 'Enqueued', ex_request_id: '5f0c-1' },
  states = [() => ({ json: { id: '5f0c-1', state: 'delivered' } })],
  ...opts
}: ReplyOptions = {}) {
  let n = 0;
  const fake = await fakeIris(
    defaultRoutes({
      'GET /ex/info': info(version),
      'POST /reply': () => ({ json: receipt }),
      'GET /ex/reply/5f0c-1': (ctx) =>
        (states[Math.min(n++, states.length - 1)] as RouteHandler)(ctx),
    })
  );
  const dir = tempDir();
  const auditFile = join(dir, 'mcp-send.jsonl');
  const iris = client(fake);
  const sender = createSender({
    iris,
    rooms: [ROOM],
    rate: 10,
    auditLog: createFileAuditLog(auditFile),
    auditText: false,
    confirmMs: 300,
    pollMs: 10,
    features: createFeatureProbe(iris),
    ...opts,
  });
  const send = (id = 'r1') =>
    sender.send({ room_id: ROOM, text: '안녕', request_id: id }, never());
  const audit = (): AuditEntry[] =>
    readFileSync(auditFile, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as AuditEntry)
      .filter((e) => e.result !== 'attempt');
  return { fake, sender, send, audit, auditFile, iris };
}

const pending: RouteHandler = () => ({
  json: { id: '5f0c-1', state: 'pending' },
});

test('send_message (0.2.0+): /ws 에 붙지 않고 /ex/reply/{id} 로 확인한다 — 나감', async () => {
  const { fake, send, audit } = await sending({
    states: [
      pending,
      pending,
      () => ({ json: { id: '5f0c-1', state: 'delivered', log_id: '9' } }),
    ],
  });
  assert.deepEqual(await send(), {
    enqueued: true,
    confirmed_by: 'ex_reply',
    ex_request_id: '5f0c-1',
    state: 'delivered',
    delivered: true,
    room_id: ROOM,
    request_id: 'r1',
  });
  assert.ok(!fake.requests.some((r) => r.method === 'WS'));
  assert.equal(
    fake.requests.filter((r) => r.path === '/ex/reply/5f0c-1').length,
    3
  );
  assert.deepEqual(
    audit().map((e) => [e.result, e.delivered, e.state]),
    [['enqueued', true, 'delivered']]
  );
});

test('send_message (0.2.0+): 시간 초과·실패·끝까지 대기·늦게 나감', async () => {
  const timeout = await sending({
    states: [
      () => ({
        json: { id: '5f0c-1', state: 'timeout', error: 'no row in 10s' },
      }),
    ],
  });
  const t = await timeout.send();
  assert.deepEqual([t.delivered, t.state], [false, 'timeout']);
  assert.match(t.note as string, /확인하지 못했습니다: no row in 10s\. 늦게/);

  const failed = await sending({
    states: [() => ({ json: { id: '5f0c-1', state: 'failed', error: '' } })],
  });
  const f = await failed.send();
  assert.deepEqual([f.delivered, f.state], [false, 'failed']);
  assert.equal(f.note, 'Iris-EX가 전송에 실패했습니다');

  const waiting = await sending({ states: [pending], confirmMs: 30 });
  const w = await waiting.send();
  assert.deepEqual([w.delivered, w.state], [false, 'pending']);
  assert.match(w.note as string, /0.03초 안에 전송 결과가 나지 않았습니다/);
  // 30ms / 10ms = 3번 더 묻는다
  assert.equal(
    waiting.fake.requests.filter((r) => r.path === '/ex/reply/5f0c-1').length,
    4
  );
  assert.equal(waiting.audit()[0]?.state, 'pending');

  const late = await sending({
    states: [
      () => ({ json: { id: '5f0c-1', state: 'delivered', late: true } }),
    ],
  });
  const l = await late.send();
  assert.deepEqual([l.delivered, l.state], [true, 'delivered']);
  assert.match(l.note as string, /시간 초과로 처리된 뒤에/);
});

test('send_message (0.2.0+): 결과를 모르면 unknown — 요청 ID 없음·이상한 ID·404·읽기 실패·모르는 상태', async () => {
  const nothing = await sending({
    receipt: null as unknown as Record<string, unknown>,
  });
  assert.equal((await nothing.send()).delivered, 'unknown');

  const noId = await sending({ receipt: { success: true } });
  const a = await noId.send();
  assert.deepEqual(
    [a.enqueued, a.delivered, a.state],
    [true, 'unknown', undefined]
  );
  assert.match(a.note as string, /ex_request_id/);

  const badId = await sending({
    receipt: { success: true, ex_request_id: '../aot' },
  });
  assert.equal((await badId.send()).delivered, 'unknown');
  assert.ok(!badId.fake.requests.some((r) => r.path.startsWith('/ex/reply')));

  const gone = await sending({
    states: [() => ({ status: 404, json: { status: false } })],
  });
  const g = await gone.send();
  assert.deepEqual([g.delivered, g.ex_request_id], ['unknown', '5f0c-1']);
  assert.match(g.note as string, /이 요청 ID를 모릅니다/);

  const broken = await sending({ states: [() => ({ status: 500, json: {} })] });
  assert.match(
    (await broken.send()).note as string,
    /결과를 읽지 못했습니다: .*HTTP 500/
  );

  const odd = await sending({
    states: [() => ({ json: { state: 'teleported' } })],
  });
  assert.match((await odd.send()).note as string, /알 수 없는 전송 결과/);

  // /reply 자체가 실패하면 오류 (같은 request_id 로 다시 시도 가능)
  const refused = await sending();
  refused.fake.state.routes['POST /reply'] = () => ({ status: 500, json: {} });
  await assert.rejects(refused.send('x'), IrisError);
  assert.equal(refused.audit().at(-1)?.result, 'error');
});

test('send_message (0.2.0+): 취소되면 더 묻지 않는다', async () => {
  const { sender } = await sending({ states: [pending], confirmMs: 5000 });
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 30);
  const started = Date.now();
  const r = await sender.send(
    { room_id: ROOM, text: '안녕', request_id: 'c' },
    stop.signal
  );
  assert.ok(Date.now() - started < 2000, '5초를 다 기다리지 않는다');
  assert.equal(r.delivered, 'unknown');
});

test('send_message (0.2.0+): 상태가 감사 로그로 이어져 다시 시작해도 남는다. 버그(예외)는 삼키지 않는다', async () => {
  const { send, auditFile, iris } = await sending({
    states: [() => ({ json: { id: '5f0c-1', state: 'timeout' } })],
  });
  await send('keep');
  const again = createSender({
    iris,
    rooms: [ROOM],
    rate: 10,
    auditLog: createFileAuditLog(auditFile),
    auditText: false,
    confirmMs: 300,
  });
  const dup = await again.send(
    { room_id: ROOM, text: '안녕', request_id: 'keep' },
    never()
  );
  assert.deepEqual(
    [dup.duplicate, dup.delivered, dup.state],
    [true, false, 'timeout']
  );

  let n = 0;
  const bug = {
    origin: 'x',
    get: async (path: string) => {
      if (path === '/ex/info') return { name: 'Iris-EX', version: '0.2.0' };
      n++;
      throw new TypeError('bug');
    },
    post: async () => ({ ex_request_id: 'abc' }),
  } as unknown as IrisClient;
  const s = createSender({
    iris: bug,
    rooms: [ROOM],
    rate: 10,
    auditLog: { entries: () => [], append: () => {} },
    auditText: false,
    confirmMs: 300,
    features: createFeatureProbe(bug),
  });
  await assert.rejects(
    s.send({ room_id: ROOM, text: 'x', request_id: 'b' }, never()),
    TypeError
  );
  assert.equal(n, 1);
});

test('send_message (0.1.0·upstream): 예전처럼 /ws 메아리로 확인한다 (confirmed_by ws_echo)', async () => {
  const fake = await fakeIris(
    defaultRoutes({
      'POST /reply': () => {
        setImmediate(() =>
          fake.broadcast({
            msg: '안녕',
            room: '방',
            sender: '봇',
            json: { chat_id: ROOM, user_id: BOT_ID, message: '안녕' },
          })
        );
        return { json: { success: true, ex_request_id: 'ignored' } };
      },
    })
  );
  const iris = client(fake);
  const sender = createSender({
    iris,
    rooms: [ROOM],
    rate: 10,
    auditLog: { entries: () => [], append: () => {} },
    auditText: false,
    confirmMs: 1000,
    features: createFeatureProbe(iris),
  });
  const r = await sender.send(
    { room_id: ROOM, text: '안녕', request_id: 'o' },
    never()
  );
  assert.deepEqual(
    [r.confirmed_by, r.delivered, r.state],
    ['ws_echo', true, undefined]
  );
  assert.ok(fake.requests.some((q) => q.method === 'WS'));
  assert.ok(!fake.requests.some((q) => q.path.startsWith('/ex/reply')));
});
