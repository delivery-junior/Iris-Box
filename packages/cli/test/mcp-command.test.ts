import { it, onTestFinished } from 'vitest';
// test/mcp-command.test.mjs 를 옮겼다 (단언 그대로).
// lib/mcp/command.mjs: `iris-box mcp` 인자·접속 정보, main() 을 거친 실행, 실제 프로세스(bin/iris-box.mjs mcp) 핸드셰이크.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { main } from '../src/main.ts';
import { MCP_HELP, parseMcpArgs, resolveConnection } from '../src/mcp.ts';
import { fakeSys, writeConfig } from './helpers.ts';
import {
  ROOM,
  ROOM2,
  TOKEN,
  defaultRoutes,
  frame,
  startFakeIris,
  type RouteHandler,
} from '@iris-box/testkit';

async function startIris(routes: Record<string, RouteHandler>) {
  const fake = await startFakeIris({ routes });
  onTestFinished(() => fake.close());
  return fake;
}

// bin/iris-box.mjs 는 lib/ 를 지우는 PR 에서 이 CLI 로 바뀐다. 그 전까지는 새 진입점(src/bin.ts)을 직접 띄운다.
const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url));
const MODERN = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

it('parseMcpArgs: 기본값, 값 있는 옵션, 반복 옵션', () => {
  assert.deepEqual(parseMcpArgs([]), {
    rooms: [],
    sendRooms: [],
    allowSend: false,
    auditText: false,
    redact: false,
    help: false,
    sendRate: 10,
    confirmMs: 5000,
  });
  const o = parseMcpArgs([
    '--url',
    'http://x:1',
    '--token-file',
    '/t',
    '--room',
    ROOM,
    '--room',
    ROOM2,
    '--redact',
    '--allow-send',
    '--send-room',
    ROOM,
    '--send-rate',
    '3',
    '--confirm-timeout',
    '2',
    '--audit-text',
    '--help',
  ]);
  assert.deepEqual(o, {
    rooms: [ROOM, ROOM2],
    sendRooms: [ROOM],
    allowSend: true,
    auditText: true,
    redact: true,
    help: true,
    sendRate: 3,
    confirmMs: 2000,
    url: 'http://x:1',
    tokenFile: '/t',
  });
});

it('parseMcpArgs: 거절하는 경우', () => {
  const bad: [string[], RegExp][] = [
    [['--token', 'abc'], /토큰을 명령줄에 넣지 마세요/],
    [['--token=abc'], /토큰을 명령줄에 넣지 마세요/],
    [['--nope'], /모르는 옵션입니다: --nope/],
    [['--url=http://x'], /모르는 옵션입니다/],
    [['--url'], /--url 에 값이 필요합니다/],
    [['--room', 'abc'], /방 ID 는 숫자여야 합니다/],
    [
      ['--send-rate', '21', '--allow-send', '--send-room', '1'],
      /--send-rate 는 1~20/,
    ],
    [['--send-rate', '0'], /1~20/],
    [['--send-rate', '1.5'], /1~20/],
    [['--confirm-timeout', '16'], /--confirm-timeout 는 1~15/],
    [['--allow-send'], /--allow-send 에는 보낼 수 있는 방/],
    [['--send-room', '1'], /--send-room 은 --allow-send 와 함께/],
  ];
  for (const [args, re] of bad)
    assert.throws(() => parseMcpArgs(args), re, args.join(' '));
});

it('resolveConnection: 명령줄 → 환경 변수 → 설정 파일, 주소·토큰 검사', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-mcp-conn-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const envFile = join(dir, '.env');
  const tokenFile = join(dir, 'token');
  writeFileSync(tokenFile, 'from-file\n');
  const where = (env = {}) => ({ env, envFile });
  const none = parseMcpArgs([]);

  assert.throws(() => resolveConnection(none, where()), /주소를 모릅니다/);
  assert.throws(
    () => resolveConnection(none, where({ IRIS_URL: 'http://127.0.0.1:3000' })),
    /접속 토큰이 없습니다/
  );
  assert.deepEqual(
    resolveConnection(
      none,
      where({ IRIS_URL: 'http://127.0.0.1:3000/', IRIS_TOKEN: 'env' })
    ),
    { url: 'http://127.0.0.1:3000', token: 'env', plainRemote: false }
  );

  writeFileSync(
    envFile,
    'IRIS_BOX_BIND=0.0.0.0\nIRIS_BOX_PORT=3100\nIRIS_TOKEN=cfg\n'
  );
  assert.deepEqual(resolveConnection(none, where()), {
    url: 'http://127.0.0.1:3100',
    token: 'cfg',
    plainRemote: false,
  });
  assert.equal(
    resolveConnection(none, where({ IRIS_TOKEN: 'env' })).token,
    'env'
  );
  assert.equal(
    resolveConnection(none, where({ IRIS_TOKEN_FILE: tokenFile })).token,
    'from-file'
  );
  assert.equal(
    resolveConnection(
      parseMcpArgs(['--token-file', tokenFile]),
      where({ IRIS_TOKEN: 'env' })
    ).token,
    'from-file'
  );
  assert.throws(
    () =>
      resolveConnection(
        parseMcpArgs(['--token-file', join(dir, 'missing')]),
        where()
      ),
    /토큰 파일이 없습니다/
  );
  assert.equal(
    resolveConnection(
      parseMcpArgs(['--url', 'http://localhost:9']),
      where({ IRIS_URL: 'http://127.0.0.1:1' })
    ).url,
    'http://localhost:9'
  );

  assert.equal(
    resolveConnection(parseMcpArgs(['--url', 'http://192.0.2.1:3000']), where())
      .plainRemote,
    true
  );
  assert.equal(
    resolveConnection(
      parseMcpArgs(['--url', 'https://192.0.2.1:3000']),
      where()
    ).plainRemote,
    false
  );
  assert.equal(
    resolveConnection(parseMcpArgs(['--url', 'http://[::1]:3000']), where())
      .plainRemote,
    false
  );
  assert.throws(
    () => resolveConnection(parseMcpArgs(['--url', 'not a url']), where()),
    /주소가 올바르지 않습니다/
  );
  assert.throws(
    () => resolveConnection(parseMcpArgs(['--url', 'ftp://x']), where()),
    /http:\/\/ 또는 https:\/\//
  );
  assert.throws(
    () =>
      resolveConnection(
        parseMcpArgs(['--url', 'http://127.0.0.1:3000/?token=abc']),
        where()
      ),
    /쿼리/
  );
  assert.throws(
    () =>
      resolveConnection(
        parseMcpArgs(['--url', 'http://u:p@127.0.0.1:3000']),
        where()
      ),
    /사용자 정보/
  );

  writeFileSync(envFile, 'IRIS_BOX_PORT=3100\n');
  assert.throws(() => resolveConnection(none, where()), /접속 토큰이 없습니다/);
});

/** main(['mcp', …]) 을 가짜 sys(진짜 fetch·WebSocket, PassThrough stdin)로 실행 */
function mcpSys(env: Record<string, string> = {}) {
  const sys = fakeSys({
    props: { stdin: new PassThrough(), WebSocket: globalThis.WebSocket },
  });
  Object.assign(sys, {
    env: { ...sys.env, ...env },
    fetch: (url: string, init?: RequestInit) => globalThis.fetch(url, init),
  });
  return sys;
}

it('main mcp: 도움말은 stderr 로, 설정 오류는 종료 코드 1', async () => {
  const sys = mcpSys();
  assert.equal(await main(['mcp', '--help'], sys), 0);
  assert.deepEqual(sys.lines, { out: [], err: [MCP_HELP] });

  const noCfg = mcpSys();
  assert.equal(await main(['mcp'], noCfg), 1);
  assert.match(noCfg.lines.err.at(-1)!, /^오류: Iris-EX 주소를 모릅니다/);
  assert.deepEqual(noCfg.lines.out, []);
});

it('main mcp: 설정 파일로 접속해 stdin 의 요청을 처리하고, 표준 출력에는 MCP 메시지만 쓴다', async () => {
  const fake = await startIris(
    defaultRoutes({
      [`GET /chat/${ROOM}/messages`]: () => ({
        json: { payload: { items: [frame()] } },
      }),
    })
  );
  const sys = mcpSys();
  const port = new URL(fake.url).port;
  writeConfig(
    sys,
    `IRIS_BOX_BIND=127.0.0.1\nIRIS_BOX_PORT=${port}\nIRIS_TOKEN=${TOKEN}\n`
  );
  const run = main(
    ['mcp', '--room', ROOM, '--allow-send', '--send-room', ROOM2],
    sys
  );
  const send = (o: unknown) =>
    (sys.stdin as PassThrough).write(`${JSON.stringify(o)}\n`);
  send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '0' },
    },
  });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  send({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'read_messages', arguments: { room_id: ROOM, limit: 1 } },
  });
  (sys.stdin as PassThrough).end();
  assert.equal(await run, 0);

  const msgs = sys.lines.out.map((l) => JSON.parse(l));
  const byId = Object.fromEntries(msgs.map((m) => [m.id, m]));
  assert.equal(byId[1].result.protocolVersion, '2025-06-18');
  assert.equal(byId[1].result.serverInfo.name, 'iris-box');
  assert.ok(
    byId[2].result.tools.some(
      (d: { name: string }) => d.name === 'send_message'
    )
  );
  assert.equal(byId[3].result.structuredContent.messages[0].text, '안녕하세요');
  assert.match(
    sys.lines.err.join('\n'),
    /읽기 범위 18400000000000001 · 전송 켜짐 \(방 18400000000000002, 분당 10, 감사 로그 .*mcp-send\.jsonl\)/
  );
  assert.ok(!sys.lines.err.join('\n').includes(TOKEN));
});

it('main mcp: 127.0.0.1 밖의 평문 주소는 경고', async () => {
  const sys = mcpSys({ IRIS_URL: 'http://192.0.2.1:3000', IRIS_TOKEN: 'x' });
  const run = main(['mcp'], sys);
  (sys.stdin as PassThrough).end();
  assert.equal(await run, 0);
  assert.match(sys.lines.err[0]!, /평문 http/);
  assert.match(sys.lines.err[1]!, /모든 방 · 전송 꺼짐/);
});

it('실제 프로세스: bin/iris-box.mjs mcp 의 modern·legacy 핸드셰이크와 도구 호출', async () => {
  const fake = await startIris(defaultRoutes());
  const home = mkdtempSync(join(tmpdir(), 'iris-box-mcp-bin-'));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));

  async function session(lines: unknown[]) {
    const child = spawn(
      process.execPath,
      ['--conditions=@iris-box/source', bin, 'mcp', '--url', fake.url],
      {
        env: {
          IRIS_BOX_HOME: home,
          IRIS_TOKEN: TOKEN,
          PATH: '',
          NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE ?? '',
        },
      }
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    for (const l of lines)
      child.stdin.write(`${typeof l === 'string' ? l : JSON.stringify(l)}\n`);
    child.stdin.end();
    const code = await new Promise((r) => child.on('close', r));
    return {
      code,
      err,
      msgs: out
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l)),
    };
  }

  // Claude Code 2.1.x 와 같은 순서: server/discover 탐색 → modern 요청
  const modern = await session([
    {
      jsonrpc: '2.0',
      id: 'server-discover-probe-1',
      method: 'server/discover',
      params: { _meta: MODERN },
    },
    { jsonrpc: '2.0', id: 0, method: 'tools/list', params: { _meta: MODERN } },
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { _meta: MODERN, name: 'get_status', arguments: {} },
    },
    'garbage',
  ]);
  assert.equal(modern.code, 0);
  const m = Object.fromEntries(modern.msgs.map((x) => [x.id, x]));
  assert.ok(
    m['server-discover-probe-1'].result.supportedVersions.includes('2026-07-28')
  );
  assert.equal(m[0].result.tools.length, 8);
  assert.equal(m[1].result.structuredContent.iris_ex.version, '0.1.0');
  assert.equal(m[1].result.resultType, 'complete');
  assert.equal(m.null.error.code, -32700);
  assert.match(modern.err, /iris-box mcp: Iris-EX http:\/\/127\.0\.0\.1:\d+/);

  // 예전 클라이언트: initialize 핸드셰이크
  const legacy = await session([
    {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'x', version: '1' },
      },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_rooms', arguments: { limit: 1 } },
    },
  ]);
  assert.equal(legacy.msgs[0].result.protocolVersion, '2025-11-25');
  assert.equal(legacy.msgs[1].result.structuredContent.rooms[0].id, ROOM);
  assert.equal(
    fake.requests.filter((r) => r.auth !== `Bearer ${TOKEN}`).length,
    0
  );
});
