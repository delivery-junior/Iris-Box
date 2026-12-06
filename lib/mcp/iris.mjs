// Iris-EX HTTP/WebSocket 클라이언트 (MCP 서버 전용). 허용한 경로만 부를 수 있다.
// 명세: https://github.com/delivery-junior/Iris-EX/blob/main/docs/API.md

export class IrisError extends Error {}

/**
 * MCP 서버가 부를 수 있는 Iris-EX 경로 전부. 여기에 없는 경로(/aot, /query, /decrypt, DELETE /chat/logs,
 * /config/*, /process-command …)는 요청을 만들기 전에 거절한다.
 */
export const ALLOWED_ROUTES = [
  ['GET', /^\/process-status$/],
  ['GET', /^\/ex\/info$/],
  ['GET', /^\/rooms$/],
  ['GET', /^\/room\/-?\d{1,20}$/],
  ['GET', /^\/room\/-?\d{1,20}\/members$/],
  ['GET', /^\/chat\/-?\d{1,20}$/],
  ['GET', /^\/chat\/-?\d{1,20}\/messages$/],
  ['POST', /^\/search$/],
  ['POST', /^\/reply$/],
  ['WS', /^\/ws$/],
];

export function isAllowedRoute(method, path) {
  return ALLOWED_ROUTES.some(([m, re]) => m === method && re.test(path));
}

/**
 * JSON 을 읽되, Number 로 정확히 담을 수 없는 정수(64비트 ID)는 원문 문자열로 바꾼다.
 * Iris-EX 는 /search 의 id, 멤버의 user_id 같은 64비트 값을 JSON 숫자로 보낸다.
 */
export function parseJsonLossless(text) {
  return JSON.parse(text, (key, value, ctx) =>
    typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(ctx.source) ? ctx.source : value
  );
}

/**
 * @typedef {{
 *   origin: string,
 *   get(path: string, query?: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<any>,
 *   post(path: string, body: string, signal?: AbortSignal): Promise<any>,
 *   waitFor(match: (frame: any) => boolean, opts: { timeoutMs: number, signal: AbortSignal, onOpen?: () => Promise<void> }): Promise<any | null>,
 * }} IrisClient
 */

/**
 * 전송 계층·CLI 와 무관한 Iris-EX 클라이언트. fetch 와 WebSocket 은 주입받는다.
 * @param {{ url: string, token: string, fetch: typeof globalThis.fetch, WebSocket: typeof globalThis.WebSocket, timeoutMs?: number }} opts
 * @returns {IrisClient}
 */
export function createIrisClient({ url, token, fetch, WebSocket, timeoutMs = 10_000 }) {
  const base = new URL(url);
  const auth = { Authorization: `Bearer ${token}` };

  function target(path) {
    const u = new URL(base);
    u.pathname = base.pathname.replace(/\/$/, '') + path;
    return u;
  }

  async function request(method, path, { query = {}, body, signal } = {}) {
    if (!isAllowedRoute(method, path)) throw new IrisError(`허용하지 않은 Iris-EX 경로입니다: ${method} ${path}`);
    const u = target(path);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) u.searchParams.set(k, String(v));
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (signal) signals.push(signal);
    let res;
    try {
      res = await fetch(u, {
        method,
        headers: body === undefined ? auth : { ...auth, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.any(signals),
      });
    } catch (e) {
      throw new IrisError(`Iris-EX 에 연결하지 못했습니다 (${base.origin}): ${e.name === 'TimeoutError' ? '시간 초과' : e.message}`);
    }
    if (res.status === 401) throw new IrisError('Iris-EX 가 토큰을 거절했습니다 (401). 토큰 설정을 확인하세요.');
    const text = await res.text();
    if (!res.ok) throw new IrisError(`Iris-EX 가 HTTP ${res.status} 로 답했습니다`);
    try {
      return parseJsonLossless(text);
    } catch {
      throw new IrisError('Iris-EX 응답이 JSON 이 아닙니다');
    }
  }

  return {
    origin: base.origin,
    get: (path, query, signal) => request('GET', path, { query, signal }),
    /** body 는 이미 만든 JSON 문자열 (64비트 정수를 숫자로 넣어야 해서 JSON.stringify 를 쓰지 않는 경우가 있다) */
    post: (path, body, signal) => request('POST', path, { body, signal }),

    /**
     * /ws 에 연결해 match 가 참인 첫 프레임을 돌려준다. timeoutMs 안에 없거나 signal 이 멈추면 null.
     * 연결이 열리면 onOpen 을 부른다 (전송 확인처럼 "연결한 뒤에 무언가를 하는" 경우). onOpen 이 던지면 그 오류로 끝난다.
     * 연결하지 못하거나 끊기면 IrisError.
     */
    waitFor(match, { timeoutMs: wait, signal, onOpen = async () => {} }) {
      return new Promise((resolve, reject) => {
        const wsUrl = target('/ws');
        wsUrl.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
        let done = false;
        let ws;
        const finish = (fn, value) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          ws.close();
          fn(value);
        };
        const onAbort = () => finish(resolve, null);
        const timer = setTimeout(onAbort, wait);
        signal.addEventListener('abort', onAbort);
        // headers 는 Node(undici) 의 WebSocket 이 받는 확장 옵션이다. 토큰을 주소(?token=)에 넣지 않는다.
        ws = new WebSocket(wsUrl, { headers: auth });
        if (signal.aborted) onAbort();
        ws.onopen = () => {
          onOpen().catch((e) => finish(reject, e));
        };
        ws.onmessage = (ev) => {
          if (typeof ev.data !== 'string') return;
          let frame;
          try {
            frame = parseJsonLossless(ev.data);
          } catch {
            return;
          }
          if (match(frame)) finish(resolve, frame);
        };
        ws.onerror = () => finish(reject, new IrisError(`Iris-EX WebSocket(/ws)에 연결하지 못했습니다 (${base.origin})`));
        ws.onclose = () => finish(reject, new IrisError('Iris-EX WebSocket(/ws) 연결이 끊겼습니다'));
      });
    },
  };
}
