// 실제 봇 프로세스의 Environment: Node 내장 모듈과 node-iris 의 KakaoLink.
import { createHash } from 'node:crypto';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { watch as fsWatch } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import {
  Agent as HttpsAgent,
  request as httpsRequest,
  type RequestOptions,
} from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { Duplex } from 'node:stream';
import { connect as tlsConnect, type ConnectionOptions } from 'node:tls';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { KakaoLink } from '@delivery-junior/node-iris';
import WebSocket from 'ws';
import { BOT_ENV, type FromBot } from '@iris-box/studio-core';
import type {
  CardOptions,
  CardSender,
  Environment,
  HttpRequest,
  HttpResponse,
  Ipc,
  IrisListenHandlers,
  IrisListenOptions,
  IrisListener,
} from './environment.ts';
import { nodeResolveAll } from './http-allow.ts';

/** IPC 에 필요한 process 의 일부 (테스트에서 가짜를 넣는다) */
export interface ProcessLike {
  env: Record<string, string | undefined>;
  cwd(): string;
  exit(code: number): void;
  send?: (message: unknown) => boolean;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'disconnect', listener: () => void): unknown;
}

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realTimers: Timers = {
  setTimeout: (callback, ms) => {
    const timer = setTimeout(callback, ms);
    // 런타임의 타이머가 봇 프로세스를 붙잡아 두지 않게
    timer.unref();
    return timer;
  },
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

export async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

export async function listDir(path: string): Promise<string[]> {
  try {
    return (await readdir(path)).sort();
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

/** 같은 폴더의 임시 파일에 쓰고 디스크에 내린 뒤 이름을 바꾼다. 읽는 쪽은 옛 글자나 새 글자만 본다 */
export async function writeAtomic(
  path: string,
  text: string,
  random: () => number = Math.random
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temp = join(
    dirname(path),
    `.${basename(path)}.${random().toString(36).slice(2)}.tmp`
  );
  const file = await open(temp, 'w');
  try {
    await file.writeFile(text, 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
  try {
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

export function watchDir(
  dir: string,
  onChange: () => void,
  watch: typeof fsWatch = fsWatch
): () => void {
  try {
    const watcher = watch(dir, () => onChange());
    // 폴더가 지워지는 등의 오류로 봇이 죽지 않게 (다시 읽기만 멈춘다)
    watcher.on('error', () => undefined);
    return () => watcher.close();
  } catch {
    // 폴더가 없으면 볼 것이 없다
    return () => undefined;
  }
}

/** 이름을 풀어 나온 주소를 모두 검사한 뒤에만 연결한다 */
export function guardedLookup(
  checkAddress: (address: string) => string | null,
  resolve: typeof dnsLookup = dnsLookup
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (error, found) => {
      if (error) return callback(error, '', 0);
      const list = found as unknown as LookupAddress[];
      for (const entry of list) {
        const reason = checkAddress(entry.address);
        if (reason) return callback(new Error(reason), '', 0);
      }
      if (options.all) return callback(null, list);
      const first = list[0] as LookupAddress;
      callback(null, first.address, first.family);
    });
  };
}

export const HTTP_MESSAGES = {
  tooLarge: '응답이 너무 큽니다',
  timeout: '응답 시간이 초과되었습니다',
} as const;

/** 시간 제한은 요청 전체(연결부터 마지막 바이트까지)에 건다. 리디렉션은 따르지 않는다 */
export function sendRequest(
  request: HttpRequest,
  checkAddress: (address: string) => string | null,
  timers: Timers = realTimers
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const host = request.url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host)) {
      const reason = checkAddress(host);
      if (reason) return reject(new Error(reason));
    }
    const send = request.url.protocol === 'https:' ? httpsRequest : httpRequest;
    // Host 는 주소에서만 나온다 (기능의 헤더로 바꾸지 못한다)
    const headers = Object.fromEntries(
      Object.entries(request.headers).filter(
        ([name]) => name.toLowerCase() !== 'host'
      )
    );
    const outgoing = send(request.url, {
      method: request.method,
      headers,
      lookup: guardedLookup(checkAddress),
    });
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      timers.clearTimeout(deadline);
      outgoing.destroy();
      reject(error);
    };
    const deadline = timers.setTimeout(
      () => fail(new Error(HTTP_MESSAGES.timeout)),
      request.timeoutMs
    );
    outgoing.on('response', (response: IncomingMessage) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > request.maxBytes) fail(new Error(HTTP_MESSAGES.tooLarge));
        else chunks.push(chunk);
      });
      response.on('error', fail);
      response.on('end', () => {
        settled = true;
        timers.clearTimeout(deadline);
        resolve({
          status: response.statusCode as number,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    outgoing.on('error', fail);
    outgoing.end(request.body);
  });
}

/** KakaoLink 생성자 모양 (node-iris main 은 네 번째 인자로 Iris-EX 토큰·지문을 받는다) */
export type KakaoLinkConstructor = new (
  irisUrl: string,
  appKey: string,
  origin: string,
  irisOptions: { token?: string; tlsFingerprint?: string }
) => {
  send(
    receiverName: string,
    templateId: number,
    templateArgs: Record<string, string>,
    appKey: undefined,
    origin: undefined,
    searchExact: boolean,
    searchFrom: 'CHATROOMS'
  ): Promise<void>;
};

/**
 * node-iris 의 KakaoLink 로 카드를 보낸다.
 * 방 이름 정확히 일치, 채팅방에서만 찾는다 (친구 이름과 겹쳐 엉뚱한 곳으로 가지 않게).
 * node-iris 1.8.3 은 주소 앞에 항상 `http://` 를 붙이고 네 번째 인자를 받지 않았다. 그래서 `http://` 는 떼어
 * 넘긴다(1.9.0 도 `IP:PORT` 를 http 로 읽는다). 토큰·TLS 지문(네 번째 인자)은 1.9.0 부터 `/aot` 에 실린다.
 */
export function kakaoLinkCards(
  options: CardOptions,
  Link: KakaoLinkConstructor = KakaoLink as unknown as KakaoLinkConstructor
): CardSender {
  const link = new Link(
    options.irisUrl.replace(/^http:\/\//i, ''),
    options.appKey,
    options.origin,
    { token: options.token, tlsFingerprint: options.tlsFingerprint }
  );
  return {
    send: (roomName, templateId, args) =>
      link.send(
        roomName,
        templateId,
        args,
        undefined,
        undefined,
        true,
        'CHATROOMS'
      ),
  };
}

/** "AB:CD:…" (대문자·쌍점) 꼴로. SHA-256 이 아니면 null */
function pinOf(fingerprint: string): string | null {
  const hex = fingerprint.replace(/[\s:]/g, '').toUpperCase();
  return /^[0-9A-F]{64}$/.test(hex) ? hex.replace(/(..)(?!$)/g, '$1:') : null;
}

/**
 * 인증서 지문이 같은 연결만 내주는 https 에이전트. 자체 서명 인증서는 인증 기관 검사를 통과하지 못하므로 검사를 지문 비교로
 * 바꾼다. TLS 를 맺고 지문을 비교한 뒤에야 소켓을 요청에 넘기므로, 지문이 다르면 헤더(토큰)는 한 바이트도 나가지 않는다.
 */
export class PinnedAgent extends HttpsAgent {
  private readonly pin: string;

  constructor(pin: string) {
    super({ keepAlive: false });
    this.pin = pin;
  }

  override createConnection(
    options: RequestOptions,
    callback: (error: Error | null, socket: Duplex) => void
  ): undefined {
    const socket = tlsConnect({
      ...(options as ConnectionOptions),
      rejectUnauthorized: false,
      ALPNProtocols: ['http/1.1'],
    });
    // 둘 중 먼저 온 것 하나만 본다. 실패면 소켓을 넘기지 않는다 (Node 는 오류가 있으면 두 번째 인자를 보지 않는다)
    const onError = (error: Error) => {
      socket.off('secureConnect', onSecure);
      callback(error, socket);
    };
    const onSecure = () => {
      socket.off('error', onError);
      if (socket.getPeerCertificate().fingerprint256 === this.pin) {
        callback(null, socket);
        return;
      }
      socket.destroy();
      callback(
        new Error('Iris 서버의 인증서 지문이 설정한 값과 다릅니다'),
        socket
      );
    };
    socket.once('secureConnect', onSecure);
    socket.once('error', onError);
    return undefined;
  }
}

/** IRIS_URL (`host:port` 또는 http(s)://host:port) → /ws 주소 */
export function irisWsUrl(raw: string): URL {
  const url = new URL(raw.includes('://') ? raw : `http://${raw}`);
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('IRIS_URL은 http:// 또는 https:// 주소여야 합니다');
  const ws = new URL('/ws', url);
  ws.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return ws;
}

/** Iris 의 /ws 를 ws 로 듣는다. 토큰은 Authorization 헤더로만, https+지문이면 PinnedAgent 로 */
export function listenIris(
  options: IrisListenOptions,
  handlers: IrisListenHandlers
): IrisListener {
  let closed = false;
  const fail = (reason: string) => {
    if (closed) return;
    closed = true;
    handlers.onClose(reason);
  };
  let socket: WebSocket;
  try {
    const url = irisWsUrl(options.url);
    let agent: PinnedAgent | undefined;
    if (options.tlsFingerprint) {
      const pin = pinOf(options.tlsFingerprint);
      if (url.protocol !== 'wss:' || pin === null)
        throw new Error(
          'IRIS_TLS_FINGERPRINT는 https 주소의 SHA-256 지문이어야 합니다'
        );
      agent = new PinnedAgent(pin);
    }
    socket = new WebSocket(url, {
      headers: options.token
        ? { Authorization: `Bearer ${options.token}` }
        : {},
      ...(agent ? { agent } : {}),
      handshakeTimeout: 10_000,
      followRedirects: false,
    });
  } catch (error) {
    // 부르는 쪽이 listener 를 받은 뒤에 알리도록 다음 차례로 미룬다
    queueMicrotask(() => fail((error as Error).message));
    return { close: () => void (closed = true) };
  }
  // close() 는 terminate 로 끊으므로 그 뒤에 open·message 가 오지 않는다
  socket.on('open', () => handlers.onOpen());
  socket.on('message', (data, isBinary) => {
    if (!isBinary) handlers.onText(data.toString('utf8'));
  });
  socket.on('unexpected-response', (_request, response) => {
    fail(`HTTP ${response.statusCode}`);
    socket.terminate();
  });
  socket.on('error', (error) => fail(error.message));
  socket.on('close', (code) => fail(`닫힘 ${code}`));
  return {
    close() {
      closed = true;
      socket.terminate();
    },
  };
}

export function processIpc(proc: ProcessLike): Ipc | null {
  if (!proc.env[BOT_ENV.managed] || typeof proc.send !== 'function') {
    return null;
  }
  const send = proc.send.bind(proc);
  return {
    send: (message: FromBot) => {
      send(message);
    },
    onMessage: (listener) => {
      proc.on('message', listener);
    },
    onDisconnect: (listener) => {
      proc.on('disconnect', listener);
    },
  };
}

export function nodeEnvironment(proc: ProcessLike): Environment {
  return {
    now: () => Date.now(),
    setTimeout: realTimers.setTimeout,
    clearTimeout: realTimers.clearTimeout,
    env: proc.env,
    cwd: () => proc.cwd(),
    readText,
    listDir,
    writeAtomic: (path, text) => writeAtomic(path, text),
    watch: watchDir,
    request: (request, checkAddress) => sendRequest(request, checkAddress),
    resolveAll: nodeResolveAll,
    cards: (options) => kakaoLinkCards(options),
    listenIris,
    importModule: (path) => import(pathToFileURL(path).href),
    ipc: processIpc(proc),
    exit: (code) => proc.exit(code),
    log: (level, message) => {
      const line = `[studio] ${level} ${message}`;
      if (level === 'warn' || level === 'error') console.error(line);
      else console.log(line);
    },
    sha256: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
  };
}
