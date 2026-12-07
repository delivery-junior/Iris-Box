// iris/ex-client.ts: Iris-EX 0.2·0.3 의 경로(전체 방 목록, 역할, 보낸 결과, 닉네임 변경 이벤트, 데몬 로그)를 가짜 Iris-EX 에 대고 확인한다.
import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { IrisBoxError, type IrisMemberProfileChanged } from '@iris-box/core';
import {
  asMemberProfileChanged,
  createIrisExClient,
  IrisError,
} from '@iris-box/core/iris';
import {
  ROOM,
  TOKEN,
  startFakeIris,
  type FakeIrisOptions,
} from '@iris-box/testkit';

async function fakeIris(options: FakeIrisOptions = {}) {
  const fake = await startFakeIris(options);
  onTestFinished(() => fake.close());
  return fake;
}

const BIG = '18400000000000001';
const input = (e: unknown) => e instanceof IrisBoxError && e.code === 'input';

test('info: 0.2·0.3 의 send·member_events 를 읽고, 없거나 모양이 틀리면 뺀다', async () => {
  const fake = await fakeIris({
    routes: {
      'GET /ex/info': () => ({
        json: {
          name: 'Iris-EX',
          version: '0.3.0',
          send: {
            text: {
              status: 'degraded',
              pending: 2,
              consecutive_timeouts: 3,
              consecutive_failures: 0,
              delivered: 10,
              timeouts: 4,
              failures: 1,
              last_error: 'timeout',
              last_delivered_at_ms: 1796551234000,
            },
            media: { status: 'ok' },
            queue_length: 1,
          },
          member_events: { enabled: true, running: true, events: 7 },
        },
      }),
    },
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  const info = await c.info();
  assert.equal(info.send?.text.status, 'degraded');
  assert.equal(info.send?.text.consecutive_timeouts, 3);
  assert.equal(info.send?.text.last_error, 'timeout');
  assert.equal(info.send?.media.status, 'ok');
  assert.equal(info.send?.media.pending, 0);
  assert.equal(info.send?.queue_length, 1);
  assert.deepEqual(info.member_events, {
    enabled: true,
    running: true,
    events: 7,
  });

  fake.state.routes['GET /ex/info'] = () => ({
    json: { name: 'Iris-EX', version: '0.1.0', send: 'x', member_events: {} },
  });
  const old = await c.info();
  assert.equal('send' in old, false);
  assert.equal('member_events' in old, false);
});

test('allRooms: ?all=true·limit·cursor 로 부르고 type·member_count·next_cursor 를 읽는다', async () => {
  const fake = await fakeIris({
    routes: {
      'GET /rooms': () => ({
        raw: `{"rooms":[{"id":${BIG},"name":"팀","updated_at":"1796551234","type":"OM","member_count":12},{"id":"2","name":null,"updated_at":null,"type":null,"member_count":-1}],"next_cursor":${BIG},"has_more":true}`,
      }),
    },
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  const page = await c.allRooms?.({ limit: 50, cursor: '100' });
  assert.deepEqual(fake.requests.at(-1)?.query, {
    all: 'true',
    limit: '50',
    cursor: '100',
  });
  assert.deepEqual(page, {
    rooms: [
      {
        id: BIG,
        name: '팀',
        updated_at: '1796551234',
        type: 'OM',
        member_count: 12,
      },
      { id: '2', name: '', updated_at: '' },
    ],
    nextCursor: BIG,
    hasMore: true,
  });
  // 마지막 페이지: next_cursor null
  fake.state.routes['GET /rooms'] = () => ({
    json: { rooms: [], next_cursor: null, has_more: false },
  });
  assert.deepEqual(await c.allRooms?.(), { rooms: [], hasMore: false });
  assert.deepEqual(fake.requests.at(-1)?.query, { all: 'true' });
  // 커서는 숫자 ID 만 — 요청 전에 거절
  const before = fake.requests.length;
  await assert.rejects(c.allRooms!({ cursor: '../aot' }), input);
  assert.equal(fake.requests.length, before);
});

test('members: roles 를 물을 때만 ?roles=true, 모르는 역할·null 은 뺀다', async () => {
  const fake = await fakeIris({
    routes: {
      [`GET /room/${ROOM}/members`]: () => ({
        json: {
          payload: {
            members: [
              { user_id: '1', nickname: '방장', role: 'HOST' },
              { user_id: '2', nickname: '부방장', role: 'MANAGER' },
              { user_id: '3', nickname: '모름', role: 'ADMIN' },
              { user_id: '4', nickname: '일반 단톡', role: null },
            ],
          },
        },
      }),
    },
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  assert.deepEqual(await c.members(ROOM, undefined, { roles: true }), [
    { user_id: '1', nickname: '방장', role: 'HOST' },
    { user_id: '2', nickname: '부방장', role: 'MANAGER' },
    { user_id: '3', nickname: '모름' },
    { user_id: '4', nickname: '일반 단톡' },
  ]);
  assert.deepEqual(fake.requests.at(-1)?.query, { roles: 'true' });
  // 묻지 않으면 쿼리도 역할도 없다 (응답에 있어도)
  const plain = await c.members(ROOM);
  assert.deepEqual(fake.requests.at(-1)?.query, {});
  assert.equal(
    plain.some((m) => 'role' in m),
    false
  );
});

test('replyStatus: GET /ex/reply/{id}, 404 는 null, 모양이 틀린 ID 는 묻지 않는다', async () => {
  const fake = await fakeIris({
    routes: {
      'GET /ex/reply/5f0c-1': () => ({
        raw: `{"id":"5f0c-1","type":"text","room":"${ROOM}","state":"delivered","requested_at_ms":1,"attempted_at_ms":2,"resolved_at_ms":3,"log_id":3712345678901234567,"late":true}`,
      }),
      'GET /ex/reply/t': () => ({
        json: { id: 't', state: 'timeout', error: 'not confirmed' },
      }),
      'GET /ex/reply/odd': () => ({ json: { id: 'odd', state: 'lost' } }),
    },
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  assert.deepEqual(await c.replyStatus?.('5f0c-1'), {
    id: '5f0c-1',
    state: 'delivered',
    late: true,
    logId: '3712345678901234567',
    requestedAtMs: 1,
    attemptedAtMs: 2,
    resolvedAtMs: 3,
  });
  assert.deepEqual(await c.replyStatus?.('t'), {
    id: 't',
    state: 'timeout',
    error: 'not confirmed',
  });
  // 모르는 ID (가짜 Iris 는 없는 경로에 404)
  assert.equal(await c.replyStatus?.('gone'), null);
  // 404 가 아닌 오류는 그대로
  fake.state.routes['GET /ex/reply/err'] = () => ({ status: 500 });
  await assert.rejects(c.replyStatus!('err'), IrisError);
  // 보내는 길 상태: 낮은 층의 /healthz?deep=1 그대로
  assert.equal(await c.deepHealth?.(), 'ok');
  // 모르는 state 는 읽지 못한 것
  await assert.rejects(c.replyStatus!('odd'), IrisError);
  const before = fake.requests.length;
  for (const bad of ['', '../aot', 'a'.repeat(65), 'a b'])
    await assert.rejects(c.replyStatus!(bad), input);
  assert.equal(fake.requests.length, before);
});

test('setMemberEvents: POST /config/memberevents {enable}, "applied (not saved)" 면 saved:false', async () => {
  const fake = await fakeIris({
    routes: {
      'POST /config/memberevents': () => ({
        json: { success: true, message: 'success' },
      }),
    },
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  assert.deepEqual(await c.setMemberEvents?.(true), { saved: true });
  assert.deepEqual(JSON.parse(fake.requests.at(-1)?.body ?? ''), {
    enable: true,
  });
  fake.state.routes['POST /config/memberevents'] = () => ({
    json: { success: true, message: 'applied (not saved)' },
  });
  assert.deepEqual(await c.setMemberEvents?.(false), { saved: false });
  fake.state.routes['POST /config/memberevents'] = () => ({
    json: { success: false, message: 'missing or invalid value' },
  });
  await assert.rejects(c.setMemberEvents!(true), IrisError);
  // MCP 정책에는 설정 쓰기가 없다
  const mcp = createIrisExClient({ url: fake.url, token: TOKEN }, 'mcp');
  const count = fake.requests.length;
  await assert.rejects(mcp.setMemberEvents!(true));
  await assert.rejects(mcp.exLogs!());
  assert.equal(fake.requests.length, count);
});

test('exLogs: since·limit 로 부르고 seq·time_ms·level·message 를 읽는다', async () => {
  const fake = await fakeIris({
    routes: {
      'GET /ex/logs': () => ({
        json: {
          entries: [
            {
              seq: 812,
              time_ms: 1796551234567,
              level: 'INFO',
              message: 'started',
              request_id: 'abc',
            },
            null,
          ],
          next: 812,
          more: true,
          gap: false,
        },
      }),
    },
  });
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  assert.deepEqual(await c.exLogs?.({ since: 10, limit: 100 }), {
    entries: [
      { seq: 812, timeMs: 1796551234567, level: 'INFO', message: 'started' },
      { seq: 0, timeMs: 0, level: '', message: '' },
    ],
    next: 812,
    more: true,
    gap: false,
  });
  assert.deepEqual(fake.requests.at(-1)?.query, { since: '10', limit: '100' });
});

test('member_profile_changed: 닉네임 변경 프레임만 골라 형에 맞춘다', async () => {
  const good = {
    event: 'member_profile_changed',
    room: '오픈채팅',
    chat_id: BIG,
    user_id: '400000001',
    changes: { nickname: { from: '이전', to: '새 이름' } },
    detected_at_ms: 1796551234567,
  };
  assert.deepEqual(asMemberProfileChanged(good), {
    room: '오픈채팅',
    chatId: BIG,
    userId: '400000001',
    nickname: { from: '이전', to: '새 이름' },
    detectedAtMs: 1796551234567,
  });
  assert.equal(asMemberProfileChanged({ ...good, room: null })?.room, null);
  for (const bad of [
    null,
    { ...good, event: 'other' },
    { ...good, chat_id: 'x' },
    { ...good, changes: {} },
    { msg: 'hi', json: {} },
  ])
    assert.equal(asMemberProfileChanged(bad), null);

  const fake = await fakeIris();
  const c = createIrisExClient({ url: fake.url, token: TOKEN }, 'studio');
  const got: IrisMemberProfileChanged[] = [];
  const abort = new AbortController();
  const sub = c.subscribeMemberEvents!((e) => got.push(e), abort.signal);
  await sub.opened;
  fake.broadcast({ msg: '채팅', room: 'r', sender: 's', json: { id: '1' } });
  fake.broadcast(good);
  await new Promise((r) => setTimeout(r, 50));
  sub.close();
  await sub.closed;
  assert.equal(got.length, 1);
  assert.equal(got[0]?.nickname.to, '새 이름');
});
