// Iris-EX HTTP/WebSocket 클라이언트의 낮은 층. 정책이 허용한 경로만 부를 수 있다.
// lib/mcp/iris.mjs 의 createIrisClient 를 옮겼다 — get/post/waitFor 의 동작(요청 모양, 오류 문구, 시간 초과)은 그대로다.
// 더한 것: 경로 정책을 고를 수 있다(기본 'mcp' = 옛 동작), health(), subscribe().
// 옛 것과 다른 두 곳(정상적인 Iris-EX 와의 주고받기는 같다): 3xx 넘겨주기를 따라가지 않고 오류로 끝내며,
// waitFor 의 match 가 던지면 프로세스를 죽이지 않고 그 오류로 reject 한다.
// 명세: https://github.com/delivery-junior/Iris-EX/blob/main/docs/API.md
import type { IrisRoutePolicy } from '../api/iris-ex.ts';
import { IrisError } from './errors.ts';
import { parseJsonLossless } from './json.ts';
import { isAllowedRoute } from './routes.ts';

/** fetch 가운데 이 클라이언트가 쓰는 부분. globalThis.fetch 를 그대로 넣을 수 있다 */
export interface IrisResponse {
  readonly status: number;
  readonly ok: boolean;
  text(): Promise<string>;
}
export interface IrisRequestInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
  /**
   * 넘겨주기(3xx)를 따라가지 않는다. 허용한 경로의 응답이 금지 경로(/aot 등)로 넘겨 같은 토큰으로 다시 요청하게 만들 수
   * 없게 하려는 것이다. 3xx 는 "HTTP 3xx 로 답했습니다" 오류가 된다.
   */
  redirect: 'manual';
}
export type IrisFetch = (
  url: URL,
  init: IrisRequestInit
) => Promise<IrisResponse>;

/** WebSocket 가운데 이 클라이언트가 쓰는 부분 */
export interface IrisSocket {
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  close(): void;
}
export type IrisWebSocketConstructor = new (
  url: URL,
  init: { headers: Record<string, string> }
) => IrisSocket;

export interface IrisTransport {
  fetch: IrisFetch | typeof globalThis.fetch;
  /** headers 는 Node(undici) 의 WebSocket 이 받는 확장 옵션이다. 토큰을 주소(?token=)에 넣지 않는다. */
  WebSocket: IrisWebSocketConstructor | typeof globalThis.WebSocket;
}

export interface IrisClientOptions extends IrisTransport {
  url: string;
  token: string;
  timeoutMs?: number;
  /** 기본 'mcp' (옛 ALLOWED_ROUTES) */
  policy?: IrisRoutePolicy;
}

export type IrisQuery = Record<string, string | number | undefined>;

export interface WaitForOptions {
  timeoutMs: number;
  signal: AbortSignal;
  onOpen?: () => Promise<void>;
}

export interface IrisClient {
  readonly origin: string;
  readonly policy: IrisRoutePolicy;
  get(path: string, query?: IrisQuery, signal?: AbortSignal): Promise<unknown>;
  /** body 는 이미 만든 JSON 문자열 (64비트 정수를 숫자로 넣어야 해서 JSON.stringify 를 쓰지 않는 경우가 있다) */
  post(path: string, body: string, signal?: AbortSignal): Promise<unknown>;
  /**
   * /ws 에 연결해 match 가 참인 첫 프레임을 돌려준다. timeoutMs 안에 없거나 signal 이 멈추면 null.
   * 연결이 열리면 onOpen 을 부른다 (전송 확인처럼 "연결한 뒤에 무언가를 하는" 경우). onOpen 이 던지면 그 오류로 끝난다.
   * 연결하지 못하거나 끊기면 IrisError.
   */
  waitFor(
    match: (frame: unknown) => boolean,
    opts: WaitForOptions
  ): Promise<unknown>;
  /** GET /healthz (토큰을 보내지 않는다). 2xx 면 true, 그 밖의 답이나 연결 실패는 false */
  health(signal?: AbortSignal): Promise<boolean>;
  /**
   * GET /healthz?deep=1 (토큰을 보내지 않는다, Iris-EX 0.2.0 이상): 보내는 길까지 본 상태.
   * 2xx 면 ok, 503 이면 degraded, 그 밖의 답이나 연결 실패는 unreachable. 던지지 않는다(정책에 없는 경로만 던진다).
   */
  deepHealth(signal?: AbortSignal): Promise<'ok' | 'degraded' | 'unreachable'>;
  /**
   * /ws 를 계속 듣는다. JSON 텍스트 프레임마다 onFrame. close() 나 signal 로 닫으면 closed 가 resolve,
   * 연결하지 못하거나 끊기거나 onFrame 이 던지면 reject. opened 는 연결이 열리면 resolve, 그 전에 끝나면 reject.
   */
  subscribe(
    onFrame: (frame: unknown) => void,
    signal?: AbortSignal
  ): {
    readonly opened: Promise<void>;
    readonly closed: Promise<void>;
    close(): void;
  };
}

const errorName = (e: unknown): string | undefined =>
  (e as { name?: string } | null)?.name;
const errorMessage = (e: unknown): string =>
  (e as { message?: string } | null)?.message ?? String(e);

/**
 * 전송 계층·CLI 와 무관한 Iris-EX 클라이언트. fetch 와 WebSocket 은 주입받는다.
 */
export function createIrisClient({
  url,
  token,
  fetch,
  WebSocket,
  timeoutMs = 10_000,
  policy = 'mcp',
}: IrisClientOptions): IrisClient {
  const base = new URL(url);
  const auth = { Authorization: `Bearer ${token}` };
  const doFetch = fetch as IrisFetch;
  const WS = WebSocket as IrisWebSocketConstructor;

  function target(path: string): URL {
    const u = new URL(base);
    u.pathname = base.pathname.replace(/\/$/, '') + path;
    return u;
  }

  function checkRoute(method: string, path: string): void {
    if (!isAllowedRoute(method, path, policy))
      throw new IrisError(
        `허용하지 않은 Iris-EX 경로입니다: ${method} ${path}`
      );
  }

  async function request(
    method: string,
    path: string,
    {
      query = {},
      body,
      signal,
    }: { query?: IrisQuery; body?: string; signal?: AbortSignal } = {}
  ): Promise<unknown> {
    checkRoute(method, path);
    const u = target(path);
    for (const [k, v] of Object.entries(query))
      if (v !== undefined) u.searchParams.set(k, String(v));
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (signal) signals.push(signal);
    let res: IrisResponse;
    try {
      res = await doFetch(u, {
        method,
        headers:
          body === undefined
            ? auth
            : { ...auth, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.any(signals),
        redirect: 'manual',
      });
    } catch (e) {
      throw new IrisError(
        `Iris-EX에 연결하지 못했습니다 (${base.origin}): ${errorName(e) === 'TimeoutError' ? '시간 초과' : errorMessage(e)}`
      );
    }
    if (res.status === 401)
      throw new IrisError(
        'Iris-EX가 토큰을 거절했습니다 (401). 토큰 설정을 확인하세요.'
      );
    const text = await res.text();
    if (!res.ok)
      throw new IrisError(`Iris-EX 가 HTTP ${res.status} 로 답했습니다`, {
        status: res.status,
      });
    try {
      return parseJsonLossless(text);
    } catch {
      throw new IrisError('Iris-EX 응답이 JSON이 아닙니다');
    }
  }

  /** GET /healthz (토큰 없이). 2xx 면 200, 503 이면 503, 그 밖의 답·연결 실패는 0 */
  async function probe(deep: boolean, signal?: AbortSignal): Promise<number> {
    checkRoute('GET', '/healthz');
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (signal) signals.push(signal);
    const u = target('/healthz');
    if (deep) u.searchParams.set('deep', '1');
    try {
      const res = await doFetch(u, {
        method: 'GET',
        headers: {},
        signal: AbortSignal.any(signals),
        redirect: 'manual',
      });
      await res.text();
      if (res.ok) return 200;
      return res.status === 503 ? 503 : 0;
    } catch {
      return 0;
    }
  }

  function openWs(): IrisSocket {
    const wsUrl = target('/ws');
    wsUrl.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    return new WS(wsUrl, { headers: auth });
  }

  return {
    origin: base.origin,
    policy,
    get: (path, query, signal) => request('GET', path, { query, signal }),
    post: (path, body, signal) => request('POST', path, { body, signal }),

    waitFor(match, { timeoutMs: wait, signal, onOpen = async () => {} }) {
      return new Promise((resolve, reject) => {
        checkRoute('WS', '/ws');
        let done = false;
        const ws = openWs();
        const finish = <T>(fn: (value: T) => void, value: T): void => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          ws.close();
          fn(value);
        };
        const onAbort = (): void => finish(resolve, null);
        const timer = setTimeout(onAbort, wait);
        signal.addEventListener('abort', onAbort);
        if (signal.aborted) onAbort();
        ws.onopen = () => {
          onOpen().catch((e: unknown) => finish(reject, e));
        };
        ws.onmessage = (ev) => {
          if (typeof ev.data !== 'string') return;
          let frame: unknown;
          try {
            frame = parseJsonLossless(ev.data);
          } catch {
            return;
          }
          // match 는 부르는 쪽의 코드다. 던지면 이벤트 처리기 밖으로(프로세스를 죽이게) 내보내지 않고 그 오류로 끝낸다
          let matched: boolean;
          try {
            matched = match(frame);
          } catch (e) {
            finish(reject, e);
            return;
          }
          if (matched) finish(resolve, frame);
        };
        ws.onerror = () =>
          finish(
            reject,
            new IrisError(
              `Iris-EX WebSocket(/ws)에 연결하지 못했습니다 (${base.origin})`
            )
          );
        ws.onclose = () =>
          finish(
            reject,
            new IrisError('Iris-EX WebSocket(/ws) 연결이 끊겼습니다')
          );
      });
    },

    async health(signal) {
      return (await probe(false, signal)) === 200;
    },

    async deepHealth(signal) {
      const status = await probe(true, signal);
      if (status === 200) return 'ok';
      return status === 503 ? 'degraded' : 'unreachable';
    },

    subscribe(onFrame, signal) {
      checkRoute('WS', '/ws');
      let done = false;
      let settle!: (err?: unknown) => void;
      const closed = new Promise<void>((resolve, reject) => {
        settle = (err) => (err === undefined ? resolve() : reject(err));
      });
      let markOpen!: () => void;
      let notOpen!: (err: unknown) => void;
      const opened = new Promise<void>((resolve, reject) => {
        markOpen = resolve;
        notOpen = reject;
      });
      // 기다리는 쪽이 없어도 처리되지 않은 reject 로 남지 않게
      opened.catch(() => {});
      const ws = openWs();
      const finish = (err?: unknown): void => {
        if (done) return;
        done = true;
        signal?.removeEventListener('abort', onAbort);
        ws.close();
        settle(err);
        // 이미 열렸으면 아무 일도 없다
        notOpen(
          err ??
            new IrisError('Iris-EX WebSocket(/ws)이 열리기 전에 닫았습니다')
        );
      };
      ws.onopen = () => markOpen();
      const onAbort = (): void => finish();
      signal?.addEventListener('abort', onAbort);
      if (signal?.aborted) onAbort();
      ws.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return;
        let frame: unknown;
        try {
          frame = parseJsonLossless(ev.data);
        } catch {
          return;
        }
        if (typeof frame !== 'object' || frame === null) return;
        try {
          onFrame(frame);
        } catch (e) {
          finish(e);
        }
      };
      ws.onerror = () =>
        finish(
          new IrisError(
            `Iris-EX WebSocket(/ws)에 연결하지 못했습니다 (${base.origin})`
          )
        );
      ws.onclose = () =>
        finish(new IrisError('Iris-EX WebSocket(/ws) 연결이 끊겼습니다'));
      return { opened, closed, close: () => finish() };
    },
  };
}
