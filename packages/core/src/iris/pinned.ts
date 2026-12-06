// 인증서 지문을 고정한 https/wss 전송. Iris-EX 는 IRIS_TLS=on 에서 인증서가 없으면 자체 서명 인증서를 만들고
// /ex/info 의 tls.fingerprint_sha256 으로 지문을 알려 준다. 자체 서명 인증서는 지문을 고정해야 의미가 있다
// (Iris-EX docs/SECURITY.md). 그래서 인증 기관 검사 대신 "TLS 연결이 맺어진 직후, 무엇이든 보내기 전에" 지문을 비교하고,
// 다르면 연결을 끊는다 — 토큰이 든 요청은 지문이 맞는 연결에만 쓴다.
//
// Node 의 전역 fetch·WebSocket 은 이 검사를 끼울 길이 없어서 node:http 위에 필요한 만큼만 구현한다.
import { createHash, randomBytes } from 'node:crypto';
import http, { type IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import type { Duplex } from 'node:stream';
import tls from 'node:tls';
import { IrisBoxError } from '../api/errors.ts';
import type {
  IrisFetch,
  IrisResponse,
  IrisSocket,
  IrisWebSocketConstructor,
} from './client.ts';
import { IrisError } from './errors.ts';
import { OPCODE, createFrameReader, encodeControlFrame } from './ws-frames.ts';

/**
 * 지문을 "AB:CD:…"(대문자, 쌍점) 꼴로 맞춘다. 쌍점·공백 없이 써도 되고 소문자도 받는다.
 * SHA-256 (64자리 16진수)이 아니면 IrisBoxError('input').
 */
export function normalizeFingerprint(fingerprint: string): string {
  const hex = fingerprint.replace(/[\s:]/g, '').toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(hex))
    throw new IrisBoxError(
      'input',
      '인증서 지문은 SHA-256 (16진수 64자리, 쌍점 구분 가능) 이어야 합니다'
    );
  return hex.replace(/(..)(?!$)/g, '$1:');
}

type CreateConnection = (
  options: unknown,
  callback: (err: Error | null, socket?: Duplex) => void
) => undefined;

/**
 * TLS 를 맺고 지문이 맞을 때만 소켓을 넘긴다. http.request 의 createConnection 으로 쓴다.
 * started 는 소켓을 만들자마자 받는다 — 넘기기 전에 취소·시간 초과가 오면 부르는 쪽이 직접 끊을 수 있게.
 */
function pinnedConnection(
  url: URL,
  pin: string,
  started: (socket: tls.TLSSocket) => void
): CreateConnection {
  return (_options, callback) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const socket = tls.connect({
      host,
      port: Number(url.port) || 443,
      // IP 주소에는 SNI 를 보내지 않는다 (Node 가 경고한다)
      servername: isIP(host) ? undefined : host,
      // 인증 기관 검사 대신 아래에서 지문을 비교한다. 비교 전에는 아무것도 쓰지 않는다.
      rejectUnauthorized: false,
      ALPNProtocols: ['http/1.1'],
    });
    started(socket);
    // 넘기기 전의 오류만 여기서 받는다. 넘긴 뒤에는 http 가 자기 처리기를 붙인다 (그 사이에 I/O 사건은 끼어들지 않는다)
    const onError = (e: Error): void => callback(e);
    socket.on('error', onError);
    socket.once('secureConnect', () => {
      socket.off('error', onError);
      if (socket.getPeerCertificate().fingerprint256 === pin) {
        callback(null, socket);
        return;
      }
      socket.destroy();
      callback(
        new IrisError(
          `Iris-EX 의 인증서 지문이 설정한 값과 다릅니다 (${url.host}). 가로챈 연결일 수 있어 요청을 보내지 않았습니다.`
        )
      );
    });
    return undefined;
  };
}

function requestOptions(
  url: URL,
  pin: string,
  method: string,
  headers: Record<string, string>,
  started: (socket: tls.TLSSocket) => void
): http.RequestOptions {
  return {
    method,
    path: `${url.pathname}${url.search}`,
    headers: { ...headers, Host: url.host },
    createConnection: pinnedConnection(url, pin, started) as never,
  };
}

function requireHttps(url: URL): void {
  if (url.protocol !== 'https:' && url.protocol !== 'wss:')
    throw new IrisBoxError(
      'input',
      `인증서 지문 고정은 https 주소에만 씁니다: ${url.protocol}`
    );
}

export interface PinnedTransport {
  fetch: IrisFetch;
  WebSocket: IrisWebSocketConstructor;
}

/** 응답 본문 하나의 최대 크기. Iris-EX 의 응답은 이보다 훨씬 작다 */
export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

export interface PinnedTransportOptions {
  /** 기본 MAX_RESPONSE_BYTES. 넘으면 연결을 끊고 IrisError */
  maxResponseBytes?: number;
}

/**
 * fingerprint 는 normalizeFingerprint 를 거친다. 이 전송은 넘겨주기(3xx)를 따라가지 않는다 —
 * 3xx 는 그대로 돌려주고, 클라이언트가 "HTTP 3xx 로 답했습니다" 오류로 바꾼다.
 */
export function createPinnedTransport(
  fingerprint: string,
  { maxResponseBytes = MAX_RESPONSE_BYTES }: PinnedTransportOptions = {}
): PinnedTransport {
  const pin = normalizeFingerprint(fingerprint);

  const fetch: IrisFetch = (url, init) =>
    new Promise<IrisResponse>((resolve, reject) => {
      requireHttps(url);
      const { signal } = init;
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      let tlsSocket!: tls.TLSSocket;
      const req = http.request(
        requestOptions(url, pin, init.method, init.headers, (s) => {
          tlsSocket = s;
        })
      );
      const onAbort = (): void => {
        // 아직 지문을 비교하는 중(http 에 넘기기 전)이면 req 를 없애도 TLS 소켓이 남는다. 직접 끊는다.
        tlsSocket.destroy();
        req.destroy();
        reject(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      const fail = (e: unknown): void => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      };
      req.on('error', fail);
      req.on('response', (res: IncomingMessage) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxResponseBytes) {
            req.destroy();
            fail(
              new IrisError(
                `Iris-EX 응답이 너무 큽니다 (${maxResponseBytes}바이트 넘음)`
              )
            );
            return;
          }
          chunks.push(c);
        });
        res.on('error', fail);
        res.on('end', () => {
          signal.removeEventListener('abort', onAbort);
          const status = res.statusCode as number;
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status,
            ok: status >= 200 && status < 300,
            text: () => Promise.resolve(text),
          });
        });
      });
      req.end(init.body);
    });

  class PinnedWebSocket implements IrisSocket {
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    #req: http.ClientRequest;
    #tls!: tls.TLSSocket;
    #socket: Duplex | null = null;
    #closing = false;

    constructor(url: URL, init: { headers: Record<string, string> }) {
      requireHttps(url);
      const key = randomBytes(16).toString('base64');
      const accept = createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
      this.#req = http.request(
        requestOptions(
          url,
          pin,
          'GET',
          {
            ...init.headers,
            Connection: 'Upgrade',
            Upgrade: 'websocket',
            'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': key,
          },
          (s) => {
            this.#tls = s;
          }
        )
      );
      this.#req.on('error', () => this.#end(true));
      this.#req.on('response', (res: IncomingMessage) => {
        res.resume();
        this.#end(true);
      });
      this.#req.on(
        'upgrade',
        (res: IncomingMessage, socket: Duplex, head: Buffer) => {
          socket.on('error', () => {});
          socket.on('close', () => this.#end(!this.#closing));
          if (res.headers['sec-websocket-accept'] !== accept || this.#closing) {
            socket.destroy();
            return;
          }
          this.#socket = socket;
          const reader = createFrameReader({
            message: (data) => this.onmessage?.({ data }),
            ping: (payload) =>
              socket.write(encodeControlFrame(OPCODE.PONG, payload)),
            close: () => this.close(),
            error: () => socket.destroy(),
          });
          socket.on('data', (d: Buffer) => reader.push(d));
          this.onopen?.();
          reader.push(head);
        }
      );
      this.#req.end();
    }

    /** 끝났음을 한 번만 알린다(알린 뒤 처리기를 비운다). 닫기를 요청하지 않았는데 끝났으면 오류도 알린다 */
    #end(error: boolean): void {
      const { onerror, onclose } = this;
      this.onopen = this.onmessage = this.onerror = this.onclose = null;
      if (error && !this.#closing) onerror?.();
      onclose?.();
    }

    close(): void {
      if (this.#closing) return;
      this.#closing = true;
      const socket = this.#socket;
      if (!socket) {
        // 핸드셰이크 전이면 지문을 비교하는 중인 TLS 소켓도 함께 끊는다
        this.#tls.destroy();
        this.#req.destroy();
        return;
      }
      socket.end(encodeControlFrame(OPCODE.CLOSE));
    }
  }

  return { fetch, WebSocket: PinnedWebSocket };
}
