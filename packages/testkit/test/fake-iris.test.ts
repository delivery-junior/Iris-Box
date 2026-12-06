// 가짜 Iris-EX 자신의 테스트: 127.0.0.1 에만 열고, 요청을 기록하고, Iris-EX 처럼 인증·/ws 를 흉내 낸다.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import net from 'node:net';
import { onTestFinished, test } from 'vitest';
import {
  BOT_ID,
  OUTSIDE,
  ROOM,
  ROOM2,
  TOKEN,
  createSelfSignedCert,
  defaultRoutes,
  frame,
  startFakeIris,
  wsFrame,
  type FakeIrisOptions,
} from '@iris-box/testkit';

const auth = { Authorization: `Bearer ${TOKEN}` };
/** Node(undici) 의 WebSocket 은 headers 를 받는다. 테스트 형 검사는 DOM 형을 보므로 맞춰 준다 */
const withHeaders = (headers: Record<string, string>) =>
  ({ headers }) as unknown as string[];

async function fakeIris(options: FakeIrisOptions = {}) {
  const fake = await startFakeIris(options);
  onTestFinished(() => fake.close());
  return fake;
}

/** 전역 WebSocket 으로 /ws 에 붙어 받은 글자를 모은다 */
function connect(url: string, headers: Record<string, string> = auth) {
  const ws = new WebSocket(
    `${url.replace('http', 'ws')}/ws`,
    withHeaders(headers)
  );
  const got: unknown[] = [];
  const opened = new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error('ws error'));
  });
  const closed = new Promise<void>((r) => (ws.onclose = () => r()));
  ws.onmessage = (ev) => got.push(ev.data);
  return { ws, got, opened, closed };
}

const until = async (cond: () => boolean) => {
  while (!cond()) await new Promise((r) => setTimeout(r, 5));
};

test('127.0.0.1 에만 열고, 요청을 모두 기록한다. 토큰이 없으면 401, 없는 경로는 404, /healthz 는 토큰 없이', async () => {
  const fake = await fakeIris({
    routes: defaultRoutes({
      'POST /echo': async ({ body, headers, url }) => ({
        json: {
          body,
          ct: headers['content-type'],
          q: url.searchParams.get('q'),
        },
      }),
    }),
  });
  assert.match(fake.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(fake.token, TOKEN);

  const rooms = await fetch(`${fake.url}/rooms`, { headers: auth });
  assert.equal(rooms.status, 200);
  assert.match(await rooms.text(), new RegExp(`"id":${ROOM},`));
  const echo = await fetch(`${fake.url}/echo?q=1`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: '{"a":1}',
  });
  assert.deepEqual(await echo.json(), {
    body: '{"a":1}',
    ct: 'application/json',
    q: '1',
  });
  assert.equal((await fetch(`${fake.url}/rooms`)).status, 401);
  assert.equal(
    (await fetch(`${fake.url}/nope`, { headers: auth })).status,
    404
  );
  const health = await fetch(`${fake.url}/healthz`);
  assert.deepEqual([health.status, await health.text()], [200, 'ok']);
  assert.deepEqual(
    fake.requests.map((r) => [r.method, r.path, r.query, r.auth]),
    [
      ['GET', '/rooms', {}, `Bearer ${TOKEN}`],
      ['POST', '/echo', { q: '1' }, `Bearer ${TOKEN}`],
      ['GET', '/rooms', {}, undefined],
      ['GET', '/nope', {}, `Bearer ${TOKEN}`],
      ['GET', '/healthz', {}, undefined],
    ]
  );
  // 다른 주소(바깥 인터페이스)로는 열려 있지 않다: 서버 주소가 127.0.0.1 인지 직접 본다
  const port = Number(new URL(fake.url).port);
  await new Promise<void>((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => (s.destroy(), resolve()));
    s.on('error', reject);
  });
});

test('기본 응답과 프레임 모양', async () => {
  const fake = await fakeIris({ routes: defaultRoutes() });
  const info = await (
    await fetch(`${fake.url}/ex/info`, { headers: auth })
  ).json();
  assert.equal(info.bot_id, BOT_ID);
  const status = await (
    await fetch(`${fake.url}/process-status`, { headers: auth })
  ).json();
  assert.equal(status.server_running, true);
  assert.deepEqual(
    [ROOM, ROOM2, OUTSIDE].map((r) => r.length),
    [17, 17, 17]
  );
  const f = frame({ ext: { is_mine: true } });
  assert.equal(f.msg, '안녕하세요');
  assert.equal(f.json.chat_id, ROOM);
  assert.equal(f.json.v, '{"enc":31,"origin":"MSG"}');
  assert.deepEqual(f.extension, { is_mine: true });
  assert.equal(frame().extension, undefined);
});

test('/ws: 토큰으로 열고, 텍스트·바이너리·긴 프레임을 보내고, 클라이언트의 close 에 답한다', async () => {
  const fake = await fakeIris();
  const opened: unknown[] = [];
  const data: number[] = [];
  fake.state.onWsOpen = (s) => {
    opened.push(s);
    s.emit('error', new Error('소켓 오류는 삼킨다'));
  };
  fake.state.onWsData = (d) => data.push(d[0]! & 0x0f);
  const c = connect(fake.url);
  await c.opened;
  await fake.waitWs();
  assert.equal(fake.wsClients, 1);
  assert.equal(opened.length, 1);
  c.ws.binaryType = 'arraybuffer';
  fake.broadcast({ a: 1 });
  fake.push('plain');
  fake.broadcastBinary(Buffer.from('bin'));
  const mid = 'm'.repeat(300);
  const big = 'b'.repeat(70_000);
  fake.broadcast(mid);
  fake.broadcast(big);
  fake.broadcastRaw(wsFrame(Buffer.from('raw')));
  await until(() => c.got.length === 6);
  assert.deepEqual(c.got.slice(0, 2), ['{"a":1}', 'plain']);
  assert.equal(Buffer.from(c.got[2] as ArrayBuffer).toString(), 'bin');
  assert.deepEqual(c.got.slice(3), [mid, big, 'raw']);
  assert.equal(fake.requests.at(-1)?.method, 'WS');
  assert.equal(fake.requests.at(-1)?.auth, `Bearer ${TOKEN}`);
  c.ws.close();
  await c.closed;
  assert.ok(data.includes(8));
  await until(() => fake.wsClients === 0);
});

test('/ws: 거절(설정·토큰·경로), 붙잡아 두기, 서버 쪽에서 끊기', async () => {
  const fake = await fakeIris();
  fake.state.wsReject = true;
  await assert.rejects(connect(fake.url).opened);
  fake.state.wsReject = false;
  await assert.rejects(connect(fake.url, {}).opened);
  const wrong = new WebSocket(
    `${fake.url.replace('http', 'ws')}/other`,
    withHeaders(auth)
  );
  await new Promise((r) => (wrong.onerror = r));

  fake.state.holdWs = true;
  const held = connect(fake.url);
  await until(() => fake.wsClients === 1);
  fake.state.holdWs = false;
  fake.dropWs();
  await assert.rejects(held.opened);

  const c = connect(fake.url);
  await c.opened;
  await fake.waitWs();
  fake.dropWs();
  await c.closed;
});

test('TLS: 실행 중에 만든 자체 서명 인증서로 https/wss 를 연다', async () => {
  const cert = createSelfSignedCert();
  const fake = await fakeIris({ tls: cert, routes: defaultRoutes() });
  assert.match(fake.url, /^https:\/\/127\.0\.0\.1:\d+$/);
  // 시스템 인증 기관으로는 믿을 수 없는 인증서다
  await assert.rejects(fetch(`${fake.url}/healthz`));
  assert.equal(fake.requests.length, 0);
});

test('createSelfSignedCert: 파싱되는 X.509, 지문, 이름, 유효 기간', () => {
  const now = new Date('2026-12-07T00:00:00Z');
  const c = createSelfSignedCert('iris.test', now);
  const x = new X509Certificate(c.cert);
  assert.equal(x.subject, 'CN=iris.test');
  assert.equal(x.issuer, 'CN=iris.test');
  assert.equal(x.fingerprint256, c.fingerprint256);
  assert.match(c.fingerprint256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal(new Date(x.validFrom).toISOString(), '2026-12-06T00:00:00.000Z');
  assert.equal(new Date(x.validTo).toISOString(), '2026-12-08T00:00:00.000Z');
  assert.ok(x.verify(x.publicKey), '자기 키로 서명했다');
  assert.match(c.key, /^-----BEGIN PRIVATE KEY-----/);
  assert.notEqual(createSelfSignedCert().fingerprint256, c.fingerprint256);
  assert.equal(
    new X509Certificate(createSelfSignedCert().cert).subject,
    'CN=127.0.0.1'
  );
});
