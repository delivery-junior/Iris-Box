// 테스트용 가짜 Iris-EX: 127.0.0.1 에만 여는 HTTP(S) 서버 + 아주 작은 WebSocket 서버(핸드셰이크와 텍스트 프레임만).
// 진짜 네트워크로 나가지 않는다. 받은 요청은 모두 기록한다 (금지 경로를 부르지 않았는지 확인하는 데 쓴다).
// test/fake-iris.mjs 를 옮겼다. 달라진 것: node:test 의 t 대신 close() 를 돌려주고, TLS(https/wss)로도 열 수 있다.
import { createHash } from 'node:crypto';
import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
} from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import type { FakeIris } from '../index.ts';
import { TOKEN } from './fixtures.ts';

export interface RouteContext {
  url: URL;
  body: string;
  headers: IncomingHttpHeaders;
}

export interface RouteReply {
  status?: number;
  json?: unknown;
  /** 있으면 json 대신 이 글자를 그대로 보낸다 (64비트 정수를 JSON 숫자로 보낼 때) */
  raw?: string;
  /** 더할 응답 헤더 (넘겨주기의 Location 같은 것) */
  headers?: Record<string, string>;
}

/** 'GET /rooms' 같은 키에 붙는 처리기. 없는 경로는 404 */
export type RouteHandler = (
  ctx: RouteContext
) => RouteReply | Promise<RouteReply>;

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body?: string;
  auth: string | undefined;
}

/** 테스트가 실행 중에 바꾸는 동작 */
export interface FakeIrisState {
  routes: Record<string, RouteHandler>;
  /** /ws 핸드셰이크를 401 로 거절 */
  wsReject: boolean;
  /** /ws 핸드셰이크에 답하지 않고 붙잡아 둔다 (연결이 열리기 전에 시간이 다 되는 경우) */
  holdWs: boolean;
  onWsOpen: ((socket: Duplex) => void) | null;
  onWsData: ((data: Buffer, socket: Duplex) => void) | null;
}

export interface FakeIrisOptions {
  routes?: Record<string, RouteHandler>;
  /** 주면 https/wss 로 연다. 키는 저장소에 넣지 않는다 — createSelfSignedCert() 로 실행 중에 만든다 */
  tls?: { key: string; cert: string };
}

export interface FakeIrisServer extends FakeIris {
  readonly requests: RecordedRequest[];
  readonly state: FakeIrisState;
  /** 지금 열려 있는 /ws 연결 수 */
  readonly wsClients: number;
  /** 연결된 모든 /ws 클라이언트에 JSON 텍스트 프레임을 보낸다 (문자열은 그대로) */
  broadcast(obj: unknown): void;
  /** 바이너리 프레임 (opcode 2) */
  broadcastBinary(bytes: Uint8Array): void;
  /** 이미 만든 바이트를 그대로 보낸다 (조각난 프레임, ping 같은 경우를 시험할 때) */
  broadcastRaw(bytes: Uint8Array): void;
  /** 서버 쪽에서 /ws 연결을 끊는다 */
  dropWs(): void;
  /** 지난번 waitWs 뒤로 새 /ws 연결이 열릴 때까지 */
  waitWs(): Promise<void>;
}

/** 서버 → 클라이언트 프레임 (가리지 않음) */
export function wsFrame(payload: Uint8Array, opcode = 1, fin = true): Buffer {
  const n = payload.length;
  const first = (fin ? 0x80 : 0) | opcode;
  let head: Buffer;
  if (n < 126) head = Buffer.from([first, n]);
  else if (n < 65536) head = Buffer.from([first, 126, n >> 8, n & 255]);
  else {
    head = Buffer.alloc(10);
    head[0] = first;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(n), 2);
  }
  return Buffer.concat([head, payload]);
}

const authorized = (req: IncomingMessage): boolean =>
  req.headers.authorization === `Bearer ${TOKEN}`;

const queryOf = (url: URL): Record<string, string> =>
  Object.fromEntries(url.searchParams);

export async function startFakeIris(
  options: FakeIrisOptions = {}
): Promise<FakeIrisServer> {
  const requests: RecordedRequest[] = [];
  const sockets = new Set<Duplex>();
  let opened = 0;
  let waited = 0;
  const state: FakeIrisState = {
    routes: options.routes ?? {},
    wsReject: false,
    holdWs: false,
    onWsOpen: null,
    onWsData: null,
  };

  const handle = (req: IncomingMessage, res: http.ServerResponse): void => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d));
    req.on('end', async () => {
      const url = new URL(req.url as string, 'http://127.0.0.1');
      const method = req.method as string;
      requests.push({
        method,
        path: url.pathname,
        query: queryOf(url),
        body,
        auth: req.headers.authorization,
      });
      // Iris-EX 와 같이 /healthz 만 토큰 없이 답한다. 'GET /healthz' 처리기가 있으면 그 답(예: ?deep=1 의 503 degraded)
      if (method === 'GET' && url.pathname === '/healthz') {
        const health = state.routes['GET /healthz'];
        const r = health
          ? await health({ url, body, headers: req.headers })
          : {};
        res
          .writeHead(r.status ?? 200, { 'content-type': 'text/plain' })
          .end(r.raw ?? 'ok');
        return;
      }
      if (!authorized(req)) {
        res
          .writeHead(401, { 'content-type': 'application/json' })
          .end('{"status":false,"message":"unauthorized"}');
        return;
      }
      const h = state.routes[`${method} ${url.pathname}`];
      if (!h) {
        res.writeHead(404).end('{"status":false,"message":"not found"}');
        return;
      }
      const r = await h({ url, body, headers: req.headers });
      res
        .writeHead(r.status ?? 200, {
          'content-type': 'application/json',
          ...r.headers,
        })
        .end(r.raw ?? JSON.stringify(r.json));
    });
  };

  const server = options.tls
    ? https.createServer(
        { key: options.tls.key, cert: options.tls.cert },
        handle
      )
    : http.createServer(handle);

  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    const url = new URL(req.url as string, 'http://127.0.0.1');
    requests.push({
      method: 'WS',
      path: url.pathname,
      query: queryOf(url),
      auth: req.headers.authorization,
    });
    socket.on('error', () => {});
    if (state.holdWs) {
      sockets.add(socket);
      return;
    }
    if (state.wsReject || !authorized(req) || url.pathname !== '/ws') {
      socket.end(
        'HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'
      );
      return;
    }
    const accept = createHash('sha1')
      .update(
        `${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`
      )
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    sockets.add(socket);
    opened++;
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', (d: Buffer) => {
      // 클라이언트의 close 프레임(opcode 8)에는 close 로 답하고 끊는다
      if (((d[0] as number) & 0x0f) === 8) socket.end(Buffer.from([0x88, 0]));
      state.onWsData?.(d, socket);
    });
    state.onWsOpen?.(socket);
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  const url = `${options.tls ? 'https' : 'http'}://127.0.0.1:${port}`;

  const send = (bytes: Uint8Array): void => {
    for (const s of sockets) s.write(bytes);
  };
  const broadcast = (obj: unknown): void =>
    send(
      wsFrame(Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)))
    );

  return {
    url,
    token: TOKEN,
    requests,
    state,
    get wsClients() {
      return sockets.size;
    },
    broadcast,
    push: broadcast,
    broadcastBinary: (bytes) => send(wsFrame(bytes, 2)),
    broadcastRaw: send,
    dropWs() {
      for (const s of sockets) s.destroy();
    },
    async waitWs() {
      while (opened <= waited) await new Promise((r) => setTimeout(r, 5));
      waited = opened;
    },
    close() {
      for (const s of sockets) s.destroy();
      server.closeAllConnections();
      return new Promise<void>((r) => server.close(() => r()));
    },
  };
}
