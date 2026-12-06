// `iris-box mcp` 명령: 인자 해석, 접속 정보 결정, stdio 로 서버 실행.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from '../envfile.mjs';
import { CliError } from '../errors.mjs';
import { DEFAULT_CONFIRM_MS, DEFAULT_SEND_RATE, MAX_SEND_RATE, createFileAuditLog } from './send.mjs';
import { createMcpServer } from './server.mjs';
import { serveStdio } from './stdio.mjs';

export const MCP_HELP = `iris-box mcp — Iris-EX 를 MCP(Model Context Protocol) 서버로 (stdio)

  --url <주소>          Iris-EX 주소 (기본: 환경 변수 IRIS_URL, 없으면 ~/.iris-box/.env 의 IRIS_BOX_BIND·IRIS_BOX_PORT)
  --token-file <파일>   토큰을 이 파일에서 읽기 (기본: IRIS_TOKEN_FILE, IRIS_TOKEN, ~/.iris-box/.env 순)
  --room <방 ID>        읽기 도구를 이 방으로 제한 (여러 번 쓸 수 있음)
  --redact              돌려주는 본문에서 전화번호·이메일을 가림
  --allow-send          send_message 도구 켜기 (--send-room 이 하나 이상 있어야 함)
  --send-room <방 ID>   보낼 수 있는 방 (여러 번)
  --send-rate <n>       분당 전송 한도 (기본 ${DEFAULT_SEND_RATE}, 최대 ${MAX_SEND_RATE})
  --confirm-timeout <초> 전송 확인을 기다리는 시간 (기본 ${DEFAULT_CONFIRM_MS / 1000}, 1~15)
  --audit-text          감사 로그(~/.iris-box/logs/mcp-send.jsonl)에 보낸 본문도 남김

토큰은 명령줄에 넣지 않습니다 (--token 없음). 자세한 내용: docs/MCP.md
`;

const ROOM_ID = /^-?\d{1,20}$/;
const VALUE_FLAGS = new Set(['--url', '--token-file', '--room', '--send-room', '--send-rate', '--confirm-timeout']);
const BOOL_FLAGS = new Set(['--allow-send', '--audit-text', '--redact', '--help']);

function fail(message) {
  throw new CliError(message);
}

function intFlag(name, raw, min, max) {
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < min || n > max) fail(`${name} 는 ${min}~${max} 사이의 정수여야 합니다`);
  return n;
}

/** @param {string[]} args */
export function parseMcpArgs(args) {
  const o = { rooms: [], sendRooms: [], allowSend: false, auditText: false, redact: false, help: false, sendRate: DEFAULT_SEND_RATE, confirmMs: DEFAULT_CONFIRM_MS };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--token' || a.startsWith('--token=')) {
      fail('토큰을 명령줄에 넣지 마세요 (다른 사용자에게 프로세스 목록으로 보입니다). --token-file 이나 IRIS_TOKEN 환경 변수를 쓰세요.');
    }
    if (BOOL_FLAGS.has(a)) {
      const key = { '--allow-send': 'allowSend', '--audit-text': 'auditText', '--redact': 'redact', '--help': 'help' }[a];
      o[key] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(a)) fail(`모르는 옵션입니다: ${a} (iris-box mcp --help)`);
    const v = args[++i];
    if (v === undefined) fail(`${a} 에 값이 필요합니다`);
    if (a === '--url') o.url = v;
    else if (a === '--token-file') o.tokenFile = v;
    else if (a === '--send-rate') o.sendRate = intFlag(a, v, 1, MAX_SEND_RATE);
    else if (a === '--confirm-timeout') o.confirmMs = intFlag(a, v, 1, 15) * 1000;
    else {
      if (!ROOM_ID.test(v)) fail(`${a} 의 방 ID 는 숫자여야 합니다: ${v}`);
      (a === '--room' ? o.rooms : o.sendRooms).push(v);
    }
  }
  if (o.allowSend && o.sendRooms.length === 0) fail('--allow-send 에는 보낼 수 있는 방(--send-room <방 ID>)이 하나 이상 필요합니다.');
  if (!o.allowSend && o.sendRooms.length > 0) fail('--send-room 은 --allow-send 와 함께 써야 합니다.');
  return o;
}

/**
 * 접속 주소와 토큰을 정한다. 우선순위: 명령줄 → 환경 변수 → ~/.iris-box/.env
 * @param {ReturnType<typeof parseMcpArgs>} opts
 * @param {{ env: Record<string, string | undefined>, envFile: string, endpoint(env: object): { host: string, port: string } }} where
 */
export function resolveConnection(opts, { env, envFile, endpoint }) {
  const file = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : null;
  let url = opts.url || env.IRIS_URL;
  if (!url && file) {
    const { host, port } = endpoint(file);
    url = `http://${host}:${port}`;
  }
  if (!url) fail('Iris-EX 주소를 모릅니다. `iris-box init` 을 하거나 --url / IRIS_URL 을 주세요.');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail(`주소가 올바르지 않습니다: ${url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') fail(`http:// 또는 https:// 주소여야 합니다: ${url}`);
  if (parsed.username || parsed.password || parsed.search) fail('주소에 사용자 정보나 쿼리(?token= 등)를 넣지 마세요.');

  const tokenFile = opts.tokenFile || env.IRIS_TOKEN_FILE;
  let token;
  if (tokenFile) {
    if (!existsSync(tokenFile)) fail(`토큰 파일이 없습니다: ${tokenFile}`);
    token = readFileSync(tokenFile, 'utf8').trim();
  } else {
    token = env.IRIS_TOKEN || file?.IRIS_TOKEN;
  }
  if (!token) fail('접속 토큰이 없습니다. `iris-box init`, --token-file, 또는 IRIS_TOKEN 을 쓰세요.');
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  return { url: parsed.href.replace(/\/$/, ''), token, plainRemote: parsed.protocol === 'http:' && !loopback };
}

/**
 * @param {{ sys: object, home: string, envFile: string, endpoint: Function }} ctx cli.mjs 의 context + endpoint
 * @param {string[]} args
 */
export async function runMcp({ sys, home, envFile, endpoint }, args) {
  const opts = parseMcpArgs(args);
  if (opts.help) {
    sys.err(MCP_HELP); // 표준 출력은 MCP 메시지 전용이라 도움말도 stderr 로
    return 0;
  }
  const conn = resolveConnection(opts, { env: sys.env, envFile, endpoint });
  const auditFile = join(home, 'logs', 'mcp-send.jsonl');
  const config = {
    url: conn.url,
    token: conn.token,
    readRooms: opts.rooms,
    redact: opts.redact,
    send: opts.allowSend
      ? { rooms: opts.sendRooms, rate: opts.sendRate, auditText: opts.auditText, confirmMs: opts.confirmMs, auditLog: createFileAuditLog(auditFile) }
      : null,
  };
  const rpc = createMcpServer(config, {
    fetch: sys.fetch,
    WebSocket: sys.WebSocket,
    write: (msg) => sys.out(JSON.stringify(msg)),
    log: sys.err,
  });
  if (conn.plainRemote) sys.err('iris-box mcp: 주의 — 127.0.0.1 이 아닌 주소에 평문 http 로 접속합니다. 토큰이 네트워크에 그대로 보입니다.');
  sys.err(
    `iris-box mcp: Iris-EX ${conn.url} · 읽기 범위 ${opts.rooms.length ? opts.rooms.join(',') : '모든 방'} · ` +
      (config.send ? `전송 켜짐 (방 ${opts.sendRooms.join(',')}, 분당 ${opts.sendRate}, 감사 로그 ${auditFile})` : '전송 꺼짐')
  );
  await serveStdio(rpc, sys.stdin);
  return 0;
}
