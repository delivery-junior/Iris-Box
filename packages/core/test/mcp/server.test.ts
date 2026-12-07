// mcp/server.ts: createMcpServer 와 api/mcp.ts 의 McpServerFactory 구현.
// 글자 단위 동작은 golden.test.ts 가 본다. 여기서는 공유 약속(McpServerConfig·SendPolicy)을 옛 설정으로 옮기는 것,
// 설정 검사, https + 인증서 지문 고정으로 붙는 것을 본다.
import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { IrisBoxError, type McpServerConfig } from '@iris-box/core';
import {
  DEFAULT_CONFIRM_MS,
  INSTRUCTIONS,
  MAX_SEND_CHARS,
  MAX_SEND_RATE,
  SERVER_NAME,
  createMcpServer,
  createMcpServerFactory,
  type AuditEntry,
  type McpServerFactoryDeps,
} from '@iris-box/core/mcp';
import {
  BOT_ID,
  ROOM,
  ROOM2,
  TOKEN,
  createSelfSignedCert,
  defaultRoutes,
  frame,
  startFakeIris,
  type FakeIrisServer,
} from '@iris-box/testkit';
import { fakeIris, json } from './helpers.ts';

const MODERN = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

let id = 0;
const line = (method: string, params: Record<string, unknown> = {}) =>
  JSON.stringify({
    jsonrpc: '2.0',
    id: ++id,
    method,
    params: { _meta: MODERN, ...params },
  });

/** /reply 를 받으면 봇 자신의 메아리를 돌려주는 가짜 Iris-EX */
async function echoingIris(): Promise<FakeIrisServer> {
  const fake: FakeIrisServer = await fakeIris(
    defaultRoutes({
      'POST /reply': ({ body }) => {
        const b = JSON.parse(body) as { room: string; data: string };
        setImmediate(() =>
          fake.broadcast(frame({ msg: b.data, room: b.room, user: BOT_ID }))
        );
        return { json: { success: true } };
      },
    })
  );
  return fake;
}

function harness(
  fake: { url: string },
  over: Partial<McpServerConfig> = {},
  deps: Partial<McpServerFactoryDeps> = {}
) {
  const out: string[] = [];
  const factory = createMcpServerFactory({
    version: '9.9.9',
    log: () => {},
    ...deps,
  });
  const server = factory.create(
    {
      connection: { url: fake.url, token: TOKEN },
      readRooms: [],
      redact: false,
      ...over,
    },
    (l) => out.push(l)
  );
  const send = async (method: string, params?: Record<string, unknown>) => {
    await server.handleLine(line(method, params));
    return json(JSON.parse(out.at(-1) as string));
  };
  return { server, out, send };
}

const toolNames = (r: { result: { tools: { name: string }[] } }) =>
  r.result.tools.map((t) => t.name);

test('factory: 보내기 정책이 없으면 읽기 도구만, serverInfo 는 준 판 번호, 한 줄씩 문자열로 쓴다', async () => {
  const fake = await fakeIris(defaultRoutes());
  const { server, out, send } = harness(fake);
  const disc = await send('server/discover');
  assert.deepEqual(disc.result._meta, {
    'io.modelcontextprotocol/serverInfo': {
      name: SERVER_NAME,
      version: '9.9.9',
    },
  });
  assert.equal(disc.result.instructions, INSTRUCTIONS);
  assert.ok(!toolNames(await send('tools/list')).includes('send_message'));
  assert.ok(out.every((l) => typeof l === 'string' && !l.includes('\n')));

  // 보내기 정책이 있어도 허용 방이 비어 있으면 보내지 않는다 (도구가 없다)
  const empty = harness(fake, {
    send: { allowedRooms: [], maxChars: 100, perMinute: 5 },
  });
  assert.ok(
    !toolNames(await empty.send('tools/list')).includes('send_message')
  );

  // close() 는 처리 중인 요청을 마친 뒤에 풀린다
  void server.handleLine(line('tools/call', { name: 'get_status' }));
  const n = out.length;
  await server.close();
  assert.equal(out.length, n + 1);
  assert.equal(
    json(JSON.parse(out.at(-1) as string)).result.structuredContent.iris_ex
      .reachable,
    true
  );
});

test('factory: SendPolicy 를 옮긴다 — 허용 방, 분당 한도, 최대 글자 수, 감사 로그', async () => {
  const fake = await echoingIris();
  const audit: AuditEntry[] = [];
  const { send } = harness(
    fake,
    { send: { allowedRooms: [ROOM], maxChars: 10, perMinute: 2 } },
    {
      auditLog: { entries: () => [], append: (e) => audit.push(e) },
      auditText: true,
      confirmMs: 1000,
      now: () => 1_800_000_000_000,
    }
  );
  const list = await send('tools/list');
  const def = list.result.tools.find(
    (t: { name: string }) => t.name === 'send_message'
  );
  assert.deepEqual(def.inputSchema.properties.room_id.enum, [ROOM]);
  assert.equal(def.inputSchema.properties.text.maxLength, 10);
  assert.match(def.description, /\(max 10 chars\)/);
  assert.match(def.description, /Rate limited to 2\/min/);

  const ok = await send('tools/call', {
    name: 'send_message',
    arguments: { room_id: ROOM, text: '안녕', request_id: 'a' },
  });
  assert.deepEqual(ok.result.structuredContent, {
    enqueued: true,
    confirmed_by: 'ws_echo',
    delivered: true,
    room_id: ROOM,
    request_id: 'a',
  });
  assert.deepEqual(audit.at(-1), {
    ts: '2027-01-15T08:00:00.000Z',
    room_id: ROOM,
    length: 2,
    request_id: 'a',
    result: 'enqueued',
    delivered: true,
    text: '안녕',
  });
  const long = await send('tools/call', {
    name: 'send_message',
    arguments: { room_id: ROOM, text: 'x'.repeat(11), request_id: 'b' },
  });
  assert.equal(
    long.result.content[0].text,
    'Invalid arguments: text length out of range'
  );
  const outside = await send('tools/call', {
    name: 'send_message',
    arguments: { room_id: ROOM2, text: 'x', request_id: 'c' },
  });
  assert.equal(outside.result.isError, true);
});

test('factory: 감사 로그 기본값 — 본문을 남기지 않고, 확인 시간은 DEFAULT_CONFIRM_MS', async () => {
  const fake = await fakeIris(
    defaultRoutes({ 'POST /reply': () => ({ json: { success: true } }) })
  );
  fake.state.wsReject = true; // 확인 없이 보낸다 → 확인 시간을 기다리지 않는다
  const audit: AuditEntry[] = [];
  const { send } = harness(
    fake,
    {
      send: {
        allowedRooms: [ROOM],
        maxChars: MAX_SEND_CHARS,
        perMinute: MAX_SEND_RATE,
      },
    },
    { auditLog: { entries: () => [], append: (e) => audit.push(e) } }
  );
  const r = await send('tools/call', {
    name: 'send_message',
    arguments: { room_id: ROOM, text: 'hi', request_id: 'a' },
  });
  assert.equal(r.result.structuredContent.delivered, 'unknown');
  assert.equal(audit.at(-1)?.text, undefined);
  assert.equal(DEFAULT_CONFIRM_MS, 5000);
});

test('factory: 잘못된 보내기 설정은 만들기 전에 config 오류', () => {
  const factory = createMcpServerFactory({
    version: '1',
    log: () => {},
    auditLog: { entries: () => [], append: () => {} },
  });
  const make =
    (send: McpServerConfig['send'], f = factory) =>
    () =>
      f.create(
        {
          connection: { url: 'http://127.0.0.1:1', token: TOKEN },
          readRooms: [],
          redact: false,
          send,
        },
        () => {}
      );
  const config = (e: unknown) =>
    e instanceof IrisBoxError && e.code === 'config';
  const good = { allowedRooms: [ROOM], maxChars: 100, perMinute: 5 };
  assert.doesNotThrow(make(good));
  assert.throws(
    make({ ...good, allowedRooms: [ROOM, 'abc'] }),
    (e) => config(e) && /숫자여야 합니다: abc/.test((e as Error).message)
  );
  for (const perMinute of [0, MAX_SEND_RATE + 1, 1.5])
    assert.throws(
      make({ ...good, perMinute }),
      (e) => config(e) && /perMinute 는 1~20/.test((e as Error).message)
    );
  for (const maxChars of [0, MAX_SEND_CHARS + 1])
    assert.throws(
      make({ ...good, maxChars }),
      (e) => config(e) && /maxChars 는 1~2000/.test((e as Error).message)
    );
  const noAudit = createMcpServerFactory({ version: '1', log: () => {} });
  assert.throws(
    make(good, noAudit),
    (e) => config(e) && /감사 로그/.test((e as Error).message)
  );
  // 주소 검사는 Iris-EX 클라이언트가 한다 (토큰을 주소에 넣지 않음)
  assert.throws(
    () =>
      createMcpServer(
        {
          connection: { url: 'http://127.0.0.1:1/?token=x', token: TOKEN },
          readRooms: [],
          redact: false,
          send: null,
        },
        { version: '1', write: () => {}, log: () => {} }
      ),
    (e) => e instanceof IrisBoxError && e.code === 'input'
  );
});

test('https + 인증서 지문 고정: 맞으면 읽고 기다리고, 다르면 아무 요청도 보내지 않는다', async () => {
  const cert = createSelfSignedCert();
  const fake = await startFakeIris({ routes: defaultRoutes(), tls: cert });
  onTestFinished(() => fake.close());
  assert.match(fake.url, /^https:\/\/127\.0\.0\.1:/);

  const pinned = harness(fake, {
    connection: {
      url: fake.url,
      token: TOKEN,
      tlsFingerprint: cert.fingerprint256,
    },
  });
  const status = await pinned.send('tools/call', { name: 'get_status' });
  assert.equal(status.result.structuredContent.iris_ex.reachable, true);
  assert.equal(status.result.structuredContent.iris_ex.version, '0.1.0');
  const waiting = pinned.send('tools/call', {
    name: 'wait_for_message',
    arguments: { room_id: ROOM, timeout_s: 5 },
  });
  await fake.waitWs();
  fake.broadcast(frame({ msg: 'wss 로 왔다', id: '3712345678901234999' }));
  const got = (await waiting).result.structuredContent;
  assert.deepEqual(
    [got.matched, got.message.id, got.message.text],
    [true, '3712345678901234999', 'wss 로 왔다']
  );
  assert.ok(fake.requests.every((r) => r.auth === `Bearer ${TOKEN}`));

  const before = fake.requests.length;
  const wrong = harness(fake, {
    connection: {
      url: fake.url,
      token: TOKEN,
      tlsFingerprint: createSelfSignedCert().fingerprint256,
    },
  });
  const r = await wrong.send('tools/call', { name: 'get_status' });
  assert.equal(r.result.structuredContent.iris_ex.reachable, false);
  assert.match(
    r.result.structuredContent.iris_ex.error,
    /인증서 지문이 설정한 값과 다릅니다/
  );
  assert.equal(fake.requests.length, before, '토큰이 든 요청이 나가지 않았다');
});
