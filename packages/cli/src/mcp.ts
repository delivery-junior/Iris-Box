// `iris-box mcp` 명령: 인자 해석, 접속 정보 결정, stdio 로 서버 실행. lib/mcp/command.mjs 를 옮겼다.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IrisBoxError, type HostSystem } from '@iris-box/core';
import { irisEndpoint, parseEnv } from '@iris-box/core/host';
import {
  DEFAULT_CONFIRM_MS,
  DEFAULT_SEND_RATE,
  MAX_SEND_RATE,
  createFileAuditLog,
  createMcpServer,
  serveStdio,
  type McpSendOptions,
} from '@iris-box/core/mcp';
import { VERSION } from './version.ts';

export const MCP_HELP = `iris-box mcp — Iris-EX를 MCP(Model Context Protocol) 서버로 (stdio)

  --url <주소>          Iris-EX 주소 (기본: 환경 변수 IRIS_URL, 없으면 ~/.iris-box/.env의 IRIS_BOX_BIND·IRIS_BOX_PORT)
  --token-file <파일>   토큰을 이 파일에서 읽기 (기본: IRIS_TOKEN_FILE, IRIS_TOKEN, ~/.iris-box/.env 순)
  --room <방 ID>        읽기 도구를 이 방으로 제한 (여러 번 사용 가능)
  --redact              반환하는 본문에서 전화번호·이메일을 가림
  --allow-send          send_message 도구 켜기 (--send-room이 하나 이상 있어야 함)
  --send-room <방 ID>   보낼 수 있는 방 (여러 번)
  --send-rate <n>       분당 전송 한도 (기본 ${DEFAULT_SEND_RATE}, 최대 ${MAX_SEND_RATE})
  --confirm-timeout <초> 전송 확인을 기다리는 시간 (기본 ${DEFAULT_CONFIRM_MS / 1000}, 1~15)
  --audit-text          감사 로그(~/.iris-box/logs/mcp-send.jsonl)에 보낸 본문도 남김

토큰은 명령줄에 입력하지 않습니다 (--token 없음). 자세한 내용: docs/MCP.md
`;

const ROOM_ID = /^-?\d{1,20}$/;
const VALUE_FLAGS = new Set([
  '--url',
  '--token-file',
  '--room',
  '--send-room',
  '--send-rate',
  '--confirm-timeout',
]);
const BOOL_FLAGS = {
  '--allow-send': 'allowSend',
  '--audit-text': 'auditText',
  '--redact': 'redact',
  '--help': 'help',
} as const;

function fail(message: string): never {
  throw new IrisBoxError('input', message);
}

function intFlag(name: string, raw: string, min: number, max: number): number {
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < min || n > max)
    fail(`${name}는 ${min}~${max} 사이의 정수여야 합니다`);
  return n;
}

export interface McpArgs {
  rooms: string[];
  sendRooms: string[];
  allowSend: boolean;
  auditText: boolean;
  redact: boolean;
  help: boolean;
  sendRate: number;
  confirmMs: number;
  url?: string;
  tokenFile?: string;
}

export function parseMcpArgs(args: readonly string[]): McpArgs {
  const o: McpArgs = {
    rooms: [],
    sendRooms: [],
    allowSend: false,
    auditText: false,
    redact: false,
    help: false,
    sendRate: DEFAULT_SEND_RATE,
    confirmMs: DEFAULT_CONFIRM_MS,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--token' || a.startsWith('--token=')) {
      fail(
        '토큰을 명령줄에 입력하지 마세요 (다른 사용자에게 프로세스 목록으로 보입니다). --token-file이나 IRIS_TOKEN 환경 변수를 사용하세요.'
      );
    }
    if (Object.hasOwn(BOOL_FLAGS, a)) {
      o[BOOL_FLAGS[a as keyof typeof BOOL_FLAGS]] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(a))
      fail(`알 수 없는 옵션입니다: ${a} (iris-box mcp --help)`);
    const v = args[++i];
    if (v === undefined) fail(`${a}에 값이 필요합니다`);
    if (a === '--url') o.url = v;
    else if (a === '--token-file') o.tokenFile = v;
    else if (a === '--send-rate') o.sendRate = intFlag(a, v, 1, MAX_SEND_RATE);
    else if (a === '--confirm-timeout')
      o.confirmMs = intFlag(a, v, 1, 15) * 1000;
    else {
      if (!ROOM_ID.test(v)) fail(`${a}의 방 ID는 숫자여야 합니다: ${v}`);
      (a === '--room' ? o.rooms : o.sendRooms).push(v);
    }
  }
  if (o.allowSend && o.sendRooms.length === 0)
    fail(
      '--allow-send에는 보낼 수 있는 방(--send-room <방 ID>)이 하나 이상 필요합니다.'
    );
  if (!o.allowSend && o.sendRooms.length > 0)
    fail('--send-room은 --allow-send와 함께 사용해야 합니다.');
  return o;
}

export interface McpConnection {
  url: string;
  token: string;
  /** 127.0.0.1 이 아닌 곳에 평문 http 로 접속한다 */
  plainRemote: boolean;
}

/** 접속 주소와 토큰을 정한다. 우선순위: 명령줄 → 환경 변수 → ~/.iris-box/.env */
export function resolveConnection(
  opts: McpArgs,
  {
    env,
    envFile,
  }: { env: Readonly<Record<string, string | undefined>>; envFile: string }
): McpConnection {
  const file = existsSync(envFile)
    ? parseEnv(readFileSync(envFile, 'utf8'))
    : null;
  let url = opts.url || env.IRIS_URL;
  if (!url && file) {
    const { host, port } = irisEndpoint(file);
    url = `http://${host}:${port}`;
  }
  if (!url)
    fail(
      'Iris-EX 주소를 알 수 없습니다. `iris-box init`을 실행하거나 --url / IRIS_URL을 지정하세요.'
    );
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    fail(`주소가 올바르지 않습니다: ${url}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    fail(`http:// 또는 https:// 주소여야 합니다: ${url}`);
  if (parsed.username || parsed.password || parsed.search)
    fail('주소에 사용자 정보나 쿼리(?token= 등)를 포함하지 마세요.');

  const tokenFile = opts.tokenFile || env.IRIS_TOKEN_FILE;
  let token: string | undefined;
  if (tokenFile) {
    if (!existsSync(tokenFile)) fail(`토큰 파일이 없습니다: ${tokenFile}`);
    token = readFileSync(tokenFile, 'utf8').trim();
  } else {
    token = env.IRIS_TOKEN || file?.IRIS_TOKEN;
  }
  if (!token)
    fail(
      '접속 토큰이 없습니다. `iris-box init`, --token-file, 또는 IRIS_TOKEN을 사용하세요.'
    );
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(
    parsed.hostname
  );
  return {
    url: parsed.href.replace(/\/$/, ''),
    token,
    plainRemote: parsed.protocol === 'http:' && !loopback,
  };
}

export async function runMcp(
  { sys, home }: { sys: HostSystem; home: string },
  args: readonly string[]
): Promise<number> {
  const opts = parseMcpArgs(args);
  if (opts.help) {
    sys.err(MCP_HELP); // 표준 출력은 MCP 메시지 전용이라 도움말도 stderr 로
    return 0;
  }
  const conn = resolveConnection(opts, {
    env: sys.env,
    envFile: join(home, '.env'),
  });
  const auditFile = join(home, 'logs', 'mcp-send.jsonl');
  const send: McpSendOptions | null = opts.allowSend
    ? {
        rooms: opts.sendRooms,
        rate: opts.sendRate,
        auditText: opts.auditText,
        confirmMs: opts.confirmMs,
        auditLog: createFileAuditLog(auditFile),
      }
    : null;
  const rpc = createMcpServer(
    {
      connection: { url: conn.url, token: conn.token },
      readRooms: opts.rooms,
      redact: opts.redact,
      send,
    },
    {
      fetch: sys.fetch,
      WebSocket: sys.WebSocket,
      version: VERSION,
      write: sys.out,
      log: sys.err,
    }
  );
  if (conn.plainRemote)
    sys.err(
      'iris-box mcp: 주의: 127.0.0.1이 아닌 주소에 평문 http로 접속합니다. 토큰이 네트워크에 그대로 보입니다.'
    );
  sys.err(
    `iris-box mcp: Iris-EX ${conn.url} · 읽기 범위 ${opts.rooms.length ? opts.rooms.join(',') : '모든 방'} · ` +
      (send
        ? `전송 켜짐 (방 ${opts.sendRooms.join(',')}, 분당 ${opts.sendRate}, 감사 로그 ${auditFile})`
        : '전송 꺼짐')
  );
  await serveStdio(rpc, sys.stdin);
  return 0;
}
