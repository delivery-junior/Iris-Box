// iris/pinned.ts, iris/ws-frames.ts: 지문을 고정한 https/wss. 가짜 Iris-EX 를 실행 중에 만든 자체 서명 인증서로 TLS 로 연다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import tls from 'node:tls';
import { onTestFinished, test, vi } from 'vitest';
import { IrisBoxError } from '@iris-box/core';
import {
  IrisError,
  MAX_WS_MESSAGE_BYTES,
  OPCODE,
  createFrameReader,
  createIrisClient,
  createPinnedTransport,
  encodeControlFrame,
  normalizeFingerprint,
  type IrisRequestInit,
  type IrisSocket,
} from '@iris-box/core/iris';
import {
  ROOM,
  TOKEN,
  createSelfSignedCert,
  defaultRoutes,
  frame,
  startFakeIris,
  wsFrame,
  type FakeIrisOptions,
} from '@iris-box/testkit';

const cert = createSelfSignedCert();
const other = createSelfSignedCert();
const never = () => new AbortController().signal;

async function tlsIris(options: FakeIrisOptions = {}) {
  const fake = await startFakeIris({ ...options, tls: cert });
  onTestFinished(() => fake.close());
  return fake;
}

const pinnedClient = (
  url: string,
  fp = cert.fingerprint256,
  timeoutMs = 2000
) =>
  createIrisClient({
    url,
    token: TOKEN,
    ...createPinnedTransport(fp),
    timeoutMs,
  });

/** 응답을 직접 짜는 TLS 서버 (가짜 Iris-EX 로 만들 수 없는 잘못된 답) */
async function rawTlsServer(
  onRequest: (socket: tls.TLSSocket, head: string) => void
) {
  const server = tls.createServer(
    { key: cert.key, cert: cert.cert },
    (socket) => {
      socket.on('error', () => {});
      let head = '';
      socket.on('data', (d: Buffer) => {
        head += d.toString('latin1');
        if (head.includes('\r\n\r\n')) onRequest(socket, head);
      });
    }
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  onTestFinished(() => new Promise<void>((r) => server.close(() => r())));
  return `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test('normalizeFingerprint: 쌍점·대소문자·공백을 맞추고, SHA-256이 아니면 input 오류', () => {
  const hex = cert.fingerprint256.replace(/:/g, '');
  assert.equal(normalizeFingerprint(hex.toLowerCase()), cert.fingerprint256);
  assert.equal(
    normalizeFingerprint(` ${cert.fingerprint256} `),
    cert.fingerprint256
  );
  for (const bad of ['', 'AB:CD', `${hex}00`, hex.replace(/^./, 'G')]) {
    assert.throws(
      () => normalizeFingerprint(bad),
      (e) => e instanceof IrisBoxError && e.code === 'input'
    );
  }
  assert.throws(() => createPinnedTransport('nope'), IrisBoxError);
});

test('https: 지문이 맞으면 토큰을 헤더로 보내고 64비트 ID를 지킨다', async () => {
  const fake = await tlsIris({ routes: defaultRoutes() });
  assert.match(fake.url, /^https:\/\/127\.0\.0\.1:\d+$/);
  const iris = pinnedClient(
    fake.url,
    cert.fingerprint256.replace(/:/g, '').toLowerCase()
  );
  const rooms = (await iris.get('/rooms', { limit: 2 })) as {
    rooms: { id: string }[];
  };
  assert.equal(rooms.rooms[0]?.id, ROOM);
  assert.deepEqual(
    fake.requests.map((r) => [r.method, r.path, r.query, r.auth]),
    [['GET', '/rooms', { limit: '2' }, `Bearer ${TOKEN}`]]
  );
  // 본문이 있는 요청, 오류 상태
  fake.state.routes['POST /reply'] = ({ body }) => ({
    status: 500,
    json: { body },
  });
  await assert.rejects(iris.post('/reply', '{"x":1}'), /HTTP 500/);
  assert.equal(fake.requests.at(-1)?.body, '{"x":1}');
  await assert.rejects(
    pinnedClient(fake.url)
      .get('/process-status')
      .then(() => iris.get('/aot')),
    /허용하지 않은/
  );
  // 이름(SNI)으로 붙어도 지문만 맞으면 된다 (localhost 는 127.0.0.1)
  const byName = pinnedClient(fake.url.replace('127.0.0.1', 'localhost'));
  assert.ok(await byName.get('/ex/info'));
});

test('https: 지문이 다르면 아무 요청도 보내지 않는다 (토큰이 나가지 않음)', async () => {
  const fake = await tlsIris({ routes: defaultRoutes() });
  await assert.rejects(
    pinnedClient(fake.url, other.fingerprint256).get('/rooms'),
    (e) =>
      e instanceof IrisError &&
      /인증서 지문이 설정한 값과 다릅니다/.test(e.message) &&
      !e.message.includes(TOKEN)
  );
  // 지문 없이 전역 fetch 로 붙으면 자체 서명 인증서라 거절된다 (검사를 끄지 않는다)
  await assert.rejects(
    createIrisClient({
      url: fake.url,
      token: TOKEN,
      fetch: globalThis.fetch,
      WebSocket: globalThis.WebSocket,
    }).get('/rooms'),
    /연결하지 못했습니다/
  );
  // wss 도 마찬가지
  await assert.rejects(
    pinnedClient(fake.url, other.fingerprint256).waitFor(() => true, {
      timeoutMs: 2000,
      signal: never(),
    }),
    /연결하지 못했습니다/
  );
  assert.deepEqual(fake.requests, []);
});

test('fetch: http 주소·취소·시간 초과·연결 실패·응답 도중 끊김', async () => {
  const t = createPinnedTransport(cert.fingerprint256);
  const init = (signal = never()): IrisRequestInit => ({
    method: 'GET',
    headers: { Authorization: `Bearer ${TOKEN}` },
    signal,
    redirect: 'manual',
  });
  await assert.rejects(
    t.fetch(new URL('http://127.0.0.1:1/x'), init()),
    (e) => e instanceof IrisBoxError && e.code === 'input'
  );
  const dead = new AbortController();
  dead.abort(new Error('already'));
  await assert.rejects(
    t.fetch(new URL('https://127.0.0.1:1/x'), init(dead.signal)),
    /already/
  );

  const fake = await tlsIris({
    routes: { 'GET /rooms': () => new Promise(() => {}) },
  });
  const ctl = new AbortController();
  const p = t.fetch(new URL(`${fake.url}/rooms`), init(ctl.signal));
  while (fake.requests.length === 0) await new Promise((r) => setTimeout(r, 5));
  ctl.abort(new Error('stop'));
  await assert.rejects(p, /stop/);
  await assert.rejects(
    pinnedClient(fake.url, cert.fingerprint256, 100).get('/rooms'),
    /시간 초과/
  );

  // 기본 포트(443)는 이 테스트 환경에서 아무도 듣지 않는다 → 연결 실패
  await assert.rejects(
    pinnedClient('https://127.0.0.1').get('/rooms'),
    /연결하지 못했습니다/
  );

  const cut = await rawTlsServer((socket) => {
    socket.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n{"a"');
    setTimeout(() => socket.destroy(), 20);
  });
  await assert.rejects(t.fetch(new URL(`${cut}/rooms`), init()));
});

test('wss: 지문이 맞으면 프레임을 받고, ping에 pong, 바이너리·깨진 것은 건너뜀, 조각난 메시지를 합친다', async () => {
  const fake = await tlsIris();
  const pongs: Buffer[] = [];
  fake.state.onWsData = (d) => {
    if ((d[0]! & 0x0f) === OPCODE.PONG) pongs.push(d);
  };
  const iris = pinnedClient(fake.url);
  const text = Buffer.from(
    JSON.stringify(frame({ msg: 'yes', id: '3712345678901234999' }))
  );
  const got = (await iris.waitFor(
    (f) => (f as { msg?: string }).msg === 'yes',
    {
      timeoutMs: 5000,
      signal: never(),
      onOpen: async () => {
        fake.broadcastRaw(wsFrame(Buffer.from('hi'), OPCODE.PING));
        fake.broadcastRaw(wsFrame(Buffer.alloc(0), OPCODE.PONG));
        fake.broadcastBinary(Buffer.from('bin'));
        fake.broadcast('{broken');
        fake.broadcast(frame({ msg: 'no' }));
        fake.broadcastRaw(wsFrame(text.subarray(0, 10), OPCODE.TEXT, false));
        fake.broadcastRaw(
          wsFrame(text.subarray(10, 20), OPCODE.CONTINUATION, false)
        );
        fake.broadcastRaw(
          wsFrame(text.subarray(20), OPCODE.CONTINUATION, true)
        );
      },
    }
  )) as { json: { id: string } };
  assert.equal(got.json.id, '3712345678901234999');
  assert.equal(fake.requests.at(-1)?.method, 'WS');
  assert.equal(fake.requests.at(-1)?.auth, `Bearer ${TOKEN}`);
  while (pongs.length === 0) await new Promise((r) => setTimeout(r, 5));
  // pong 은 가린(mask) 프레임이고 ping 의 본문을 돌려준다
  const pong = pongs[0]!;
  assert.equal(pong[1]! & 0x80, 0x80);
  const mask = pong.subarray(2, 6);
  assert.equal(
    Buffer.from(pong.subarray(6).map((b, i) => b ^ mask[i % 4]!)).toString(),
    'hi'
  );
});

test('wss: 서버가 닫거나 끊거나 거절하거나 규약을 어기면 끝난다', async () => {
  const fake = await tlsIris();
  const iris = pinnedClient(fake.url);
  const wait = () =>
    iris.waitFor(() => false, { timeoutMs: 5000, signal: never() });

  // 서버의 close 프레임 → 끊김
  const closedByServer = wait();
  await fake.waitWs();
  fake.broadcastRaw(wsFrame(Buffer.alloc(0), OPCODE.CLOSE));
  await assert.rejects(closedByServer, /연결이 끊겼습니다/);

  const dropped = wait();
  await fake.waitWs();
  fake.dropWs();
  await assert.rejects(dropped, IrisError);

  const violated = wait();
  await fake.waitWs();
  fake.broadcastRaw(Buffer.from([0x81, 0x80, 0, 0, 0, 0])); // 서버가 가린 프레임
  await assert.rejects(violated, /연결하지 못했습니다/);

  fake.state.wsReject = true;
  await assert.rejects(wait(), /연결하지 못했습니다/);
  fake.state.wsReject = false;

  // 핸드셰이크 답을 붙잡아 두면 시간이 다 되어 null, 그때 연결을 닫는다
  fake.state.holdWs = true;
  assert.equal(
    await iris.waitFor(() => true, { timeoutMs: 100, signal: never() }),
    null
  );
  fake.state.holdWs = false;

  // 우리가 close() 하면 close 프레임을 보내고, 오류 없이 onclose 만 한 번
  const t = createPinnedTransport(cert.fingerprint256);
  const events: string[] = [];
  const ws: IrisSocket = new t.WebSocket(
    new URL(`${fake.url.replace('https', 'wss')}/ws`),
    {
      headers: { Authorization: `Bearer ${TOKEN}` },
    }
  );
  ws.onerror = () => events.push('error');
  ws.onclose = () => events.push('close');
  await new Promise<void>((r) => (ws.onopen = r));
  ws.close();
  ws.close();
  while (!events.includes('close')) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(events, ['close']);
  assert.throws(
    () => new t.WebSocket(new URL('ws://127.0.0.1:1/ws'), { headers: {} }),
    IrisBoxError
  );
});

test('wss: Sec-WebSocket-Accept가 틀린 핸드셰이크는 거절', async () => {
  const url = await rawTlsServer((socket) => {
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: wrong\r\n\r\n'
    );
  });
  await assert.rejects(
    pinnedClient(url).waitFor(() => true, { timeoutMs: 2000, signal: never() }),
    /연결하지 못했습니다/
  );
  // 맞는 accept 와 함께 첫 프레임이 핸드셰이크와 같은 조각으로 와도 받는다
  const url2 = await rawTlsServer((socket, head) => {
    const key = /sec-websocket-key: (.+)\r\n/i.exec(head)![1];
    const accept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      Buffer.concat([
        Buffer.from(
          `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
        ),
        wsFrame(Buffer.from('{"msg":"early"}')),
      ])
    );
  });
  assert.deepEqual(
    await pinnedClient(url2).waitFor(() => true, {
      timeoutMs: 2000,
      signal: never(),
    }),
    { msg: 'early' }
  );
});

test('createFrameReader: 조각난 헤더, 길이 세 가지, 규약 위반', () => {
  const run = (...chunks: Buffer[]) => {
    const out: string[] = [];
    const r = createFrameReader({
      message: (d) =>
        out.push(typeof d === 'string' ? `t:${d}` : `b:${d.length}`),
      ping: (p) => out.push(`ping:${p}`),
      close: () => out.push('close'),
      error: (reason) => out.push(`error:${reason}`),
    });
    for (const c of chunks) r.push(c);
    return out;
  };
  const mid = wsFrame(Buffer.alloc(300, 1), OPCODE.BINARY);
  const big = wsFrame(Buffer.alloc(70_000, 1), OPCODE.BINARY);
  // 한 바이트씩 들어와도 같은 결과
  assert.deepEqual(run(...[...mid].map((b) => Buffer.from([b]))), ['b:300']);
  assert.deepEqual(run(big.subarray(0, 5), big.subarray(5)), ['b:70000']);
  assert.deepEqual(
    run(
      Buffer.concat([
        wsFrame(Buffer.from('a')),
        wsFrame(Buffer.from('p'), OPCODE.PING),
        wsFrame(Buffer.from('b')),
      ])
    ),
    ['t:a', 'ping:p', 't:b']
  );
  // close 뒤로는 읽지 않는다
  assert.deepEqual(
    run(
      Buffer.concat([
        wsFrame(Buffer.alloc(0), OPCODE.CLOSE),
        wsFrame(Buffer.from('a')),
      ])
    ),
    ['close']
  );

  const tooBig = Buffer.alloc(10);
  tooBig[0] = 0x82;
  tooBig[1] = 127;
  tooBig.writeBigUInt64BE(BigInt(MAX_WS_MESSAGE_BYTES) + 1n, 2);
  const errors: [Buffer[], RegExp][] = [
    [[tooBig], /너무 큽니다/],
    [[wsFrame(Buffer.from('x'), OPCODE.PING, false)], /조각난 제어 프레임/],
    [[wsFrame(Buffer.alloc(126), OPCODE.PING)], /조각난 제어 프레임/],
    [[wsFrame(Buffer.from('x'), 0x0b)], /알 수 없는 opcode 11/],
    [[wsFrame(Buffer.from('x'), 3)], /알 수 없는 opcode 3/],
    [[wsFrame(Buffer.from('x'), OPCODE.CONTINUATION)], /시작 없는/],
    [
      [
        wsFrame(Buffer.from('x'), OPCODE.TEXT, false),
        wsFrame(Buffer.from('y')),
      ],
      /끝나기 전에/,
    ],
    [[Buffer.from([0x81, 0x81, 0, 0, 0, 0, 1])], /가린 프레임/],
  ];
  for (const [chunks, re] of errors) {
    const out = run(...chunks, wsFrame(Buffer.from('after')));
    assert.equal(out.length, 1, String(re));
    assert.match(out[0]!, re);
  }
  // 조각을 합친 크기가 한도를 넘으면
  const half = Buffer.alloc(MAX_WS_MESSAGE_BYTES / 2 + 1);
  assert.match(
    run(
      wsFrame(half, OPCODE.BINARY, false),
      wsFrame(half, OPCODE.CONTINUATION, true)
    ).join(),
    /너무 큽니다/
  );
});

test('encodeControlFrame: 가린 제어 프레임 (본문 없어도)', () => {
  const f = encodeControlFrame(OPCODE.CLOSE);
  assert.deepEqual([f[0], f[1], f.length], [0x88, 0x80, 6]);
  const p = encodeControlFrame(OPCODE.PONG, Buffer.from('abc'));
  const mask = p.subarray(2, 6);
  assert.equal(
    Buffer.from(p.subarray(6).map((b, i) => b ^ mask[i % 4]!)).toString(),
    'abc'
  );
});

test('https 서버는 진짜 TLS 다 (Node https로 지문을 확인)', async () => {
  const fake = await tlsIris();
  const fp = await new Promise<string>((resolve, reject) => {
    const req = https.get(
      `${fake.url}/healthz`,
      { rejectUnauthorized: false },
      (res) => {
        resolve(
          (res.socket as tls.TLSSocket).getPeerCertificate().fingerprint256
        );
        res.resume();
      }
    );
    req.on('error', reject);
  });
  assert.equal(fp, cert.fingerprint256);
});

test('wss: 연결된 소켓의 오류는 삼키고(프로세스를 죽이지 않음) 끊김으로 끝난다', async () => {
  const fake = await tlsIris();
  const sockets: tls.TLSSocket[] = [];
  const connect = tls.connect;
  const spy = vi.spyOn(tls, 'connect').mockImplementation(((
    ...args: Parameters<typeof tls.connect>
  ) => {
    const s = connect(...args);
    sockets.push(s);
    return s;
  }) as typeof tls.connect);
  onTestFinished(() => spy.mockRestore());
  // fake.waitWs() 는 서버가 101 을 쓴 순간 풀려서, 클라이언트가 아직 upgrade 를 처리하지 않았을 수 있다
  // (그러면 오류는 http 의 핸드셰이크 전 처리기로 가서 삼키는 처리기를 거치지 않는다). onOpen 은 upgrade
  // 처리기가 오류 처리기를 붙인 뒤에만 불리므로 순서가 항상 같다.
  let emitted = false;
  const p = pinnedClient(fake.url).waitFor(() => false, {
    timeoutMs: 5000,
    signal: never(),
    onOpen: async () => {
      const socket = sockets.at(-1)!;
      // 업그레이드 뒤 http 는 자기 오류 처리기를 뗀다. 우리 처리기가 없으면 emit 이 던진다
      socket.emit('error', new Error('reset'));
      emitted = true;
      socket.destroy();
    },
  });
  await assert.rejects(p, IrisError);
  assert.equal(emitted, true);
});
