// 테스트용 가짜 Iris-EX: 127.0.0.1 에만 여는 HTTP 서버 + 아주 작은 WebSocket 서버(핸드셰이크와 텍스트 프레임만).
// 진짜 네트워크로 나가지 않는다. 받은 요청은 모두 기록한다 (금지 경로를 부르지 않았는지 확인하는 데 쓴다).
import { createHash } from 'node:crypto';
import http from 'node:http';

export const TOKEN = 'test-token-0123456789';
export const BOT_ID = '400000009';
export const ROOM = '18400000000000001';
export const ROOM2 = '18400000000000002';
export const OUTSIDE = '18400000000000003';

/** Iris-EX /ws·조회 결과와 같은 모양의 프레임 (json 의 값은 모두 문자열) */
export function frame({ id = '3712345678901234567', room = ROOM, user = '400000001', msg = '안녕하세요', type = '1', origin = 'MSG', at = '1796551234', attachment = '{}', ext, sender = '홍길동', roomName = '우리 팀' } = {}) {
  const f = {
    msg,
    room: roomName,
    sender,
    json: { _id: '1', id, type, chat_id: room, user_id: user, message: msg, attachment, created_at: at, v: JSON.stringify({ enc: 31, origin }) },
  };
  if (ext) f.extension = ext;
  return f;
}

function wsFrame(text) {
  const payload = Buffer.from(text);
  const n = payload.length;
  const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
  return Buffer.concat([head, payload]);
}

/**
 * routes: { 'GET /rooms': (ctx) => ({ status?, json?, raw? }) }. 없으면 404.
 * ctx = { url: URL, body: string, headers }
 */
export async function startFakeIris(t, routes = {}) {
  const requests = [];
  const sockets = new Set();
  let opened = 0;
  let waited = 0;
  const state = { routes, wsReject: false, holdWs: false, onWsOpen: null, onWsData: null };
  const authorized = (req) => req.headers.authorization === `Bearer ${TOKEN}`;

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      const url = new URL(req.url, 'http://127.0.0.1');
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, auth: req.headers.authorization });
      if (!authorized(req)) {
        res.writeHead(401, { 'content-type': 'application/json' }).end('{"status":false,"message":"unauthorized"}');
        return;
      }
      const h = state.routes[`${req.method} ${url.pathname}`];
      if (!h) {
        res.writeHead(404).end('{"status":false,"message":"not found"}');
        return;
      }
      const r = await h({ url, body, headers: req.headers });
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' }).end(r.raw ?? JSON.stringify(r.json));
    });
  });

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ method: 'WS', path: url.pathname, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization });
    socket.on('error', () => {});
    if (state.holdWs) {
      // 핸드셰이크에 답하지 않고 붙잡아 둔다 (연결이 열리기 전에 시간이 다 되는 경우)
      sockets.add(socket);
      return;
    }
    if (state.wsReject || !authorized(req) || url.pathname !== '/ws') {
      socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    opened++;
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', (d) => {
      // 클라이언트의 close 프레임(opcode 8)에는 close 로 답하고 끊는다
      if ((d[0] & 0x0f) === 8) socket.end(Buffer.from([0x88, 0]));
      state.onWsData?.(d, socket);
    });
    state.onWsOpen?.(socket);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  t.after(() => {
    for (const s of sockets) s.destroy();
    server.closeAllConnections();
    return new Promise((r) => server.close(r));
  });

  return {
    url,
    requests,
    state,
    get wsClients() {
      return sockets.size;
    },
    /** 연결된 모든 /ws 클라이언트에 JSON 텍스트 프레임을 보낸다 */
    broadcast(obj) {
      const data = wsFrame(typeof obj === 'string' ? obj : JSON.stringify(obj));
      for (const s of sockets) s.write(data);
    },
    /** 바이너리 프레임 (opcode 2) */
    broadcastBinary(bytes) {
      for (const s of sockets) s.write(Buffer.concat([Buffer.from([0x82, bytes.length]), bytes]));
    },
    /** 서버 쪽에서 /ws 연결을 끊는다 */
    dropWs() {
      for (const s of sockets) s.destroy();
    },
    /** 지난번 waitWs 뒤로 새 /ws 연결이 열릴 때까지 */
    async waitWs() {
      while (opened <= waited) await new Promise((r) => setTimeout(r, 5));
      waited = opened;
    },
  };
}

/** 대부분의 테스트가 쓰는 기본 응답 */
export function defaultRoutes(over = {}) {
  return {
    'GET /process-status': () => ({
      json: {
        server_running: true, db_observing: true, port: 3000, bot_id: 400000009, bot_id_resolved: true, bot_name: 'Iris',
        web_server_endpoint: 'http://secret.example/hook?key=abc', db_polling_rate: 100, message_send_rate: 50, uptime_ms: 1234, ws_subscribers: 1,
        sqlcipher: { loaded: true, path: '/x', crypto_database_readable: true },
        logs: [{ timeMs: 1, level: 'INFO', source: 'x', message: 'LOG-BODY-SHOULD-NOT-LEAK' }],
        last_logs: [{ _id: '1', message: 'LAST-LOG-SHOULD-NOT-LEAK' }],
      },
    }),
    'GET /ex/info': () => ({
      json: {
        name: 'Iris-EX', version: '0.1.0', auth: { enabled: true, source: 'file' }, tls: { enabled: false },
        bot_id: BOT_ID, realtime: { mode: 'inotify', active: true, effective_poll_ms: 1000, events: 3, pokes: 2, last_event_at_ms: 1796551234567 },
        query_write_enabled: false,
      },
    }),
    'GET /rooms': () => ({
      raw: `{"rooms":[{"id":${ROOM},"name":"우리 팀","updated_at":"1796551234"},{"id":"${ROOM2}","name":"둘째 방","updated_at":"1796551000"},{"id":"${OUTSIDE}","name":"바깥 방","updated_at":null}]}`,
    }),
    ...over,
  };
}
