// mcp/jsonrpc.ts, mcp/stdio.ts: JSON-RPC·MCP 수명 주기를 스크립트로 주고받아 확인한다 (네트워크 없음).
// test/mcp-protocol.test.mjs 를 옮겼다 (단언 그대로).
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'vitest';
import {
  ERR,
  LEGACY_VERSIONS,
  MAX_LINE_BYTES,
  SUPPORTED_VERSIONS,
  createRpcServer,
  lineSplitter,
  serveStdio,
  type RpcMessage,
  type ToolSet,
} from '@iris-box/core/mcp';
import { json } from './helpers.ts';

const MODERN = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

/** echo·slow·boom 도구를 가진 처리기 */
function harness() {
  const out: RpcMessage[] = [];
  const logs: string[] = [];
  const gates: (() => void)[] = [];
  const tools: ToolSet = {
    list: () => [
      { name: 'echo', inputSchema: { type: 'object' } },
      { name: 'slow', inputSchema: { type: 'object' } },
      { name: 'boom', inputSchema: { type: 'object' } },
    ],
    async call(name, args, { signal }) {
      if (name === 'boom') throw new Error('kaboom');
      if (name === 'slow') {
        await new Promise<void>((resolve) => {
          gates.push(resolve);
          signal.addEventListener('abort', () => resolve());
        });
        return {
          content: [
            { type: 'text', text: signal.aborted ? 'aborted' : 'done' },
          ],
        };
      }
      return { content: [{ type: 'text', text: JSON.stringify(args) }] };
    },
  };
  const rpc = createRpcServer({
    serverInfo: { name: 't', version: '1' },
    instructions: 'hi',
    tools,
    write: (m) => out.push(m),
    log: (l) => logs.push(l),
  });
  const send = async (obj: unknown) => {
    void rpc.handleLine(typeof obj === 'string' ? obj : JSON.stringify(obj));
    await rpc.drain();
    return json(out.at(-1));
  };
  return { rpc, out, logs, gates, send };
}

test('lineSplitter: 조각난 입력, 여러 줄, 마지막 줄, 너무 긴 줄', () => {
  const lines: string[] = [];
  let over = 0;
  const s = lineSplitter(
    10,
    (l) => lines.push(l),
    () => over++
  );
  s.push(Buffer.from('ab'));
  s.push(Buffer.from('c\nde\n\nf'));
  s.push(Buffer.from('0123456789ABC')); // f + 13바이트 → 한도 초과, 다음 줄바꿈까지 버림
  s.push(Buffer.from('more\nok\n'));
  s.push(Buffer.from('tail'));
  s.end();
  assert.deepEqual(lines, ['abc', 'de', '', 'ok', 'tail']);
  assert.equal(over, 1);

  // 끝에서 한도를 넘은 채로 끝나면 버린다. 비어 있으면 아무것도 넘기지 않는다
  const l2: string[] = [];
  const s2 = lineSplitter(
    3,
    (l) => l2.push(l),
    () => {}
  );
  s2.push(Buffer.from('abcdef'));
  s2.end();
  lineSplitter(
    3,
    (l) => l2.push(l),
    () => {}
  ).end();
  assert.deepEqual(l2, []);
  // 여러 바이트 문자는 바이트로 센다 (한글 한 글자 = 3바이트)
  const l3: string[] = [];
  let o3 = 0;
  const s3 = lineSplitter(
    5,
    (l) => l3.push(l),
    () => o3++
  );
  s3.push(Buffer.from('가나\n가\n'));
  assert.deepEqual([l3, o3], [['가'], 1]);
});

test('legacy: initialize → initialized → tools/list·call, 버전 협상', async () => {
  const h = harness();
  // initialize 전에는 ping 만 받는다
  assert.deepEqual(
    await h.send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    {
      jsonrpc: '2.0',
      id: 1,
      error: {
        code: ERR.INVALID_REQUEST,
        message:
          'initialize 를 먼저 보내거나 요청마다 _meta.io.modelcontextprotocol/protocolVersion 를 넣으세요',
      },
    }
  );
  assert.deepEqual(await h.send({ jsonrpc: '2.0', id: 2, method: 'ping' }), {
    jsonrpc: '2.0',
    id: 2,
    result: {},
  });

  for (const v of LEGACY_VERSIONS) {
    const r = await h.send({
      jsonrpc: '2.0',
      id: `i-${v}`,
      method: 'initialize',
      params: {
        protocolVersion: v,
        capabilities: {},
        clientInfo: { name: 'c', version: '1' },
      },
    });
    assert.deepEqual(r.result, {
      protocolVersion: v,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 't', version: '1' },
      instructions: 'hi',
    });
  }
  // 모르는 버전·modern 버전으로 initialize 하면 가장 새 legacy 버전으로 답한다
  assert.equal(
    (
      await h.send({
        jsonrpc: '2.0',
        id: 3,
        method: 'initialize',
        params: { protocolVersion: '2099-01-01' },
      })
    ).result.protocolVersion,
    '2025-11-25'
  );
  assert.equal(
    (await h.send({ jsonrpc: '2.0', id: 4, method: 'initialize' })).result
      .protocolVersion,
    '2025-11-25'
  );

  const before = h.out.length;
  await h.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(h.out.length, before, '알림에는 답하지 않는다');

  const list = await h.send({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/list',
    params: {},
  });
  assert.deepEqual(
    list.result.tools.map((t: { name: string }) => t.name),
    ['echo', 'slow', 'boom']
  );
  assert.equal(
    list.result.resultType,
    undefined,
    'legacy 결과에는 resultType 이 없다'
  );

  const call = await h.send({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'echo', arguments: { a: 1 } },
  });
  assert.deepEqual(call, {
    jsonrpc: '2.0',
    id: 6,
    result: { content: [{ type: 'text', text: '{"a":1}' }] },
  });
  // arguments 가 없으면 빈 객체
  assert.equal(
    (
      await h.send({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'echo' },
      })
    ).result.content[0].text,
    '{}'
  );
  // legacy 로 server/discover 를 부르면 _meta 가 필요하다고 알린다
  assert.equal(
    (await h.send({ jsonrpc: '2.0', id: 8, method: 'server/discover' })).error
      .code,
    ERR.INVALID_PARAMS
  );
});

test('modern (2026-07-28): 핸드셰이크 없이 server/discover·tools/list·tools/call', async () => {
  const h = harness();
  const disc = await h.send({
    jsonrpc: '2.0',
    id: 'd',
    method: 'server/discover',
    params: { _meta: MODERN },
  });
  assert.deepEqual(disc.result, {
    supportedVersions: SUPPORTED_VERSIONS,
    capabilities: { tools: { listChanged: false } },
    instructions: 'hi',
    ttlMs: 60000,
    cacheScope: 'private',
    resultType: 'complete',
    _meta: {
      'io.modelcontextprotocol/serverInfo': { name: 't', version: '1' },
    },
  });
  const list = await h.send({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/list',
    params: { _meta: MODERN },
  });
  assert.equal(list.result.resultType, 'complete');
  assert.equal(list.result.ttlMs, 60000);
  assert.equal(list.result.cacheScope, 'private');
  const call = await h.send({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { _meta: MODERN, name: 'echo', arguments: { x: 'y' } },
  });
  assert.equal(call.result.content[0].text, '{"x":"y"}');
  assert.equal(call.result.resultType, 'complete');
  assert.equal(
    (
      await h.send({
        jsonrpc: '2.0',
        id: 3,
        method: 'ping',
        params: { _meta: MODERN },
      })
    ).result.resultType,
    'complete'
  );

  // 지원하지 않는 버전 → -32022 와 지원 목록
  assert.deepEqual(
    await h.send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/list',
      params: {
        _meta: {
          ...MODERN,
          'io.modelcontextprotocol/protocolVersion': '1900-01-01',
        },
      },
    }),
    {
      jsonrpc: '2.0',
      id: 4,
      error: {
        code: -32022,
        message: 'Unsupported protocol version',
        data: { supported: SUPPORTED_VERSIONS, requested: '1900-01-01' },
      },
    }
  );
  // legacy 버전을 _meta 로 보내도 modern 으로는 받지 않는다
  assert.equal(
    (
      await h.send({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/list',
        params: {
          _meta: {
            ...MODERN,
            'io.modelcontextprotocol/protocolVersion': '2025-11-25',
          },
        },
      })
    ).error.code,
    -32022
  );
  // clientCapabilities 가 없으면 -32602
  const noCaps = await h.send({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/list',
    params: {
      _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' },
    },
  });
  assert.equal(noCaps.error.code, ERR.INVALID_PARAMS);
});

test('잘못된 입력: 파싱 오류, 배치, 형식, 모르는 메서드·도구, 내부 오류', async () => {
  const h = harness();
  const err = (r: { id: unknown; error: { code: number } }) => [
    r.id,
    r.error.code,
  ];
  assert.deepEqual(err(await h.send('{not json')), [null, ERR.PARSE]);
  assert.deepEqual(
    err(await h.send('[{"jsonrpc":"2.0","id":1,"method":"ping"}]')),
    [null, ERR.INVALID_REQUEST]
  );
  assert.deepEqual(err(await h.send('42')), [null, ERR.INVALID_REQUEST]);
  assert.deepEqual(err(await h.send('null')), [null, ERR.INVALID_REQUEST]);
  assert.deepEqual(
    err(await h.send({ jsonrpc: '1.0', id: 9, method: 'ping' })),
    [9, ERR.INVALID_REQUEST]
  );
  assert.deepEqual(err(await h.send({ id: { x: 1 }, method: 'ping' })), [
    null,
    ERR.INVALID_REQUEST,
  ]);
  assert.deepEqual(err(await h.send({ jsonrpc: '2.0', id: 10, method: 5 })), [
    10,
    ERR.INVALID_REQUEST,
  ]);
  assert.deepEqual(
    err(await h.send({ jsonrpc: '2.0', id: null, method: 'ping' })),
    [null, ERR.INVALID_REQUEST]
  );
  assert.deepEqual(
    err(await h.send({ jsonrpc: '2.0', id: 1.5, method: 'ping' })),
    [null, ERR.INVALID_REQUEST]
  );
  assert.deepEqual(
    err(await h.send({ jsonrpc: '2.0', id: 11, method: 'ping', params: [1] })),
    [11, ERR.INVALID_PARAMS]
  );

  const n = h.out.length;
  await h.send('   ');
  await h.send({ jsonrpc: '2.0', id: 12, result: {} }); // 클라이언트의 응답은 무시
  await h.send({ jsonrpc: '2.0', method: 'notifications/whatever' });
  await h.send({ jsonrpc: '2.0', method: 7 }); // 형식이 틀린 알림 → id 가 없으니 null 로 오류
  assert.equal(h.out.length, n + 1);
  assert.deepEqual(err(json(h.out.at(-1))), [null, ERR.INVALID_REQUEST]);

  assert.deepEqual(
    err(
      await h.send({
        jsonrpc: '2.0',
        id: 13,
        method: 'resources/list',
        params: { _meta: MODERN },
      })
    ),
    [13, ERR.METHOD_NOT_FOUND]
  );
  const call = (params: Record<string, unknown>) =>
    h.send({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { _meta: MODERN, ...params },
    });
  assert.deepEqual(err(await call({ name: 'nope' })), [14, ERR.INVALID_PARAMS]);
  assert.equal(
    (await call({ name: 'nope' })).error.message,
    'Unknown tool: nope'
  );
  assert.deepEqual(err(await call({})), [14, ERR.INVALID_PARAMS]);
  assert.deepEqual(err(await call({ name: 'echo', arguments: [1] })), [
    14,
    ERR.INVALID_PARAMS,
  ]);
  assert.deepEqual(await call({ name: 'boom' }), {
    jsonrpc: '2.0',
    id: 14,
    error: { code: ERR.INTERNAL, message: 'Internal error' },
  });
  assert.match(
    h.logs[0] as string,
    /처리하지 못한 오류 \(tools\/call\): Error: kaboom/
  );

  h.rpc.oversize();
  assert.deepEqual(h.out.at(-1), {
    jsonrpc: '2.0',
    id: null,
    error: {
      code: ERR.INVALID_REQUEST,
      message: `Message too large (max ${MAX_LINE_BYTES} bytes)`,
    },
  });
});

test('notifications/cancelled: 처리 중인 요청을 멈추고 응답하지 않는다', async () => {
  const h = harness();
  const call = (id: string) =>
    h.rpc.handleLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { _meta: MODERN, name: 'slow' },
      })
    );
  void call('a');
  void call('b');
  await new Promise((r) => setImmediate(r));
  void h.rpc.handleLine(
    JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 'a', reason: 'user' },
    })
  );
  void h.rpc.handleLine(
    JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 'zzz' },
    })
  ); // 없는 요청
  void h.rpc.handleLine(
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled' })
  ); // params 없음
  (h.gates[1] as () => void)();
  await h.rpc.drain();
  const out = json(h.out);
  assert.deepEqual(
    out.map((m: { id: unknown }) => m.id),
    ['b']
  );
  assert.equal(out[0].result.content[0].text, 'done');

  // 취소된 뒤에 실패해도 아무것도 보내지 않는다
  const h2 = harness();
  void h2.rpc.handleLine(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 'c',
      method: 'tools/call',
      params: { _meta: MODERN, name: 'slow' },
    })
  );
  await new Promise((r) => setImmediate(r));
  void h2.rpc.handleLine(
    JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 'c' },
    })
  );
  void h2.rpc.handleLine(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 'c',
      method: 'nope',
      params: { _meta: MODERN },
    })
  ); // 같은 id 가 다시 와도
  await h2.rpc.drain();
  const out2 = json(h2.out);
  assert.deepEqual(
    out2.map((m: { id: unknown }) => m.id),
    ['c']
  );
  assert.equal(out2[0].error.code, ERR.METHOD_NOT_FOUND);
});

test('serveStdio: 줄 단위로 읽고, 너무 긴 줄은 거절하고, 입력이 끝나면 처리 중인 요청을 마친 뒤 끝난다', async () => {
  const h = harness();
  const input = new PassThrough();
  const done = serveStdio(h.rpc, input, 200);
  input.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })}\n`
  );
  input.write(
    `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":{"s":"${'x'.repeat(300)}"}}}\n`
  );
  input.write('{"jsonrpc":"2.0","id":3,"method":"ping"}'); // 마지막 줄에 줄바꿈이 없어도 처리
  input.end();
  await done;
  assert.deepEqual(
    json(h.out)
      .map(
        (m: { id: unknown; error?: { code: number } }) =>
          `${m.id}:${m.error?.code ?? 'ok'}`
      )
      .sort(),
    ['1:ok', '3:ok', `null:${ERR.INVALID_REQUEST}`]
  );

  // 문자열 조각도 받는다
  const h2 = harness();
  const input2 = new PassThrough({ encoding: 'utf8' });
  const done2 = serveStdio(h2.rpc, input2);
  input2.end('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
  await done2;
  assert.equal(h2.out.length, 1);
});

test('handleLine 이 돌려주는 Promise 는 그 줄의 요청이 끝나면 풀린다 (알림·잘못된 줄은 바로)', async () => {
  const h = harness();
  await h.rpc.handleLine(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'ping',
      params: { _meta: MODERN },
    })
  );
  assert.equal(h.out.length, 1);
  for (const line of [
    '',
    '{',
    '[]',
    '{"jsonrpc":"1.0"}',
    '{"jsonrpc":"2.0","id":1}',
    '{"jsonrpc":"2.0","method":5}',
    '{"jsonrpc":"2.0","method":"notifications/initialized"}',
  ])
    assert.equal(await h.rpc.handleLine(line), undefined);
});

test('취소된 요청은 도구가 그 뒤에 던져도 아무것도 보내지 않고 로그도 남기지 않는다', async () => {
  const out: RpcMessage[] = [];
  const logs: string[] = [];
  const rpc = createRpcServer({
    serverInfo: { name: 't', version: '1' },
    instructions: 'hi',
    tools: {
      list: () => [{ name: 'fragile' }],
      call: (_name, _args, { signal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('aborted')))
        ),
    },
    write: (m) => out.push(m),
    log: (l) => logs.push(l),
  });
  const done = rpc.handleLine(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 'f',
      method: 'tools/call',
      params: { _meta: MODERN, name: 'fragile' },
    })
  );
  await new Promise((r) => setImmediate(r));
  await rpc.handleLine(
    JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 'f' },
    })
  );
  await done;
  assert.deepEqual([out, logs], [[], []]);
});
