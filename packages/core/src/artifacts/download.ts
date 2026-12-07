// 내려받기: https 만, 크기 한도, 끊기면 이어받기(HTTP Range), 끝나면 SHA-256 확인.
// 성공하면 partPath 에 해시를 확인한 내용이 있다(fsync 함). 실패하면 partPath 를 지운다 — 해시를 확인하지 않은 바이트는
// 남기지 않는다. 이어받기는 한 번의 download() 안에서만 한다(연결이 끊겨도 같은 호출 안에서 남은 부분만 다시 받는다).
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, rm, stat } from 'node:fs/promises';
import { IrisBoxError } from '../api/errors.ts';

export interface DownloadRequest {
  /** https 주소만 */
  url: string;
  /** 소문자 16진수 64자 */
  sha256: string;
  /** 정확한 크기. 이보다 많이 오면 멈춘다 */
  bytes: number;
  /** 받는 동안 쓰는 임시 파일 */
  partPath: string;
  fetch: typeof globalThis.fetch;
  signal?: AbortSignal;
  onProgress?: (receivedBytes: number, totalBytes: number) => void;
  /** 넘겨주기(redirect) 최대 횟수. 기본 5 */
  maxRedirects?: number;
  /** 연결이 끊겼을 때 몇 번까지 시도할지 (처음 포함). 기본 3 */
  maxAttempts?: number;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const SHA256 = /^[0-9a-f]{64}$/;

/** 우리가 판단해 멈춘 것. 다시 시도하지 않는다 */
function fail(message: string, cause?: unknown): never {
  throw new IrisBoxError(
    'download',
    message,
    cause === undefined ? undefined : { cause }
  );
}

/** 다시 시도하면 될 수도 있는 것 (연결 끊김, 서버 오류) */
class Retryable extends Error {}

export function requireHttps(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (error) {
    return fail(`주소가 올바르지 않습니다: ${url}`, error);
  }
  if (parsed.protocol !== 'https:')
    fail(`https 주소에서만 다운로드합니다: ${parsed.protocol}//${parsed.host}`);
  return parsed;
}

/** 쓰지 않을 응답의 내용은 읽지 않고 닫는다 */
async function discard(response: Response): Promise<void> {
  await response.body?.cancel();
}

async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

async function get(
  request: DownloadRequest,
  from: number
): Promise<{ response: Response; url: URL }> {
  let url = requireHttps(request.url);
  const maxRedirects = request.maxRedirects ?? 5;
  for (let hop = 0; ; hop += 1) {
    const headers: Record<string, string> = { 'accept-encoding': 'identity' };
    if (from > 0) headers.range = `bytes=${from}-`;
    const response = await request.fetch(url, {
      redirect: 'manual',
      headers,
      signal: request.signal,
    });
    if (!REDIRECTS.has(response.status)) return { response, url };
    await discard(response);
    if (hop >= maxRedirects) fail('리디렉션이 너무 많습니다');
    const location = response.headers.get('location');
    if (!location) fail('리디렉션할 주소가 없습니다');
    url = requireHttps(new URL(location, url).href);
  }
}

/** 한 번 받아 본다. 끝까지 받았으면 true */
async function attempt(request: DownloadRequest): Promise<void> {
  const { bytes, partPath } = request;
  let have = await sizeOf(partPath);
  if (have > bytes) {
    await rm(partPath, { force: true });
    have = 0;
  }
  if (have === bytes) return;

  const { response, url } = await get(request, have);
  let start: number;
  if (response.status === 206 && have > 0) {
    const range = response.headers.get('content-range');
    if (range !== `bytes ${have}-${bytes - 1}/${bytes}`) {
      await discard(response);
      fail(`이어받은 범위가 맞지 않습니다 (${url.host}): ${range}`);
    }
    start = have;
  } else if (response.status === 200) {
    start = 0;
  } else {
    await discard(response);
    const message = `다운로드하지 못했습니다 (${url.host}, HTTP ${response.status})`;
    if (response.status >= 500 || response.status === 429)
      throw new Retryable(message);
    fail(message);
  }
  const length = response.headers.get('content-length');
  if (length !== null && Number(length) !== bytes - start) {
    await discard(response);
    fail(
      `크기가 목록과 다릅니다: 목록 ${bytes}바이트, 서버 ${start + Number(length)}바이트`
    );
  }
  if (!response.body) fail('응답에 내용이 없습니다');

  const handle = await open(partPath, start === 0 ? 'w' : 'a');
  let received = start;
  try {
    for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
      received += chunk.length;
      if (received > bytes)
        fail(`목록의 크기(${bytes}바이트)보다 많은 데이터를 받았습니다`);
      // writeFile 은 짧게 쓰인 경우에도 끝까지 다시 쓴다
      await handle.writeFile(chunk);
      request.onProgress?.(received, bytes);
    }
    await handle.sync();
  } catch (error) {
    if (error instanceof IrisBoxError) throw error;
    throw new Retryable('연결이 끊겼습니다', { cause: error });
  } finally {
    await handle.close();
  }
  if (received < bytes) throw new Retryable('끝까지 다운로드하지 못했습니다');
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * 받아서 해시를 확인한다. 성공하면 partPath 에 확인된 내용이 남고, 실패하면 partPath 는 지워진다.
 * IrisBoxError('download') 만 던진다.
 */
export async function download(request: DownloadRequest): Promise<void> {
  requireHttps(request.url);
  if (!SHA256.test(request.sha256))
    fail('목록의 SHA-256이 정해지지 않았거나 올바르지 않습니다');
  if (!Number.isSafeInteger(request.bytes) || request.bytes <= 0)
    fail('목록의 크기가 올바르지 않습니다');
  const maxAttempts = request.maxAttempts ?? 3;
  try {
    for (let n = 1; ; n += 1) {
      try {
        await attempt(request);
        break;
      } catch (error) {
        if (request.signal?.aborted)
          fail('다운로드를 취소했습니다', request.signal.reason);
        if (error instanceof Retryable) {
          if (n >= maxAttempts)
            fail(`${error.message} (${n}번 시도)`, error.cause);
          continue;
        }
        if (error instanceof IrisBoxError) throw error;
        // fetch 자체가 실패한 경우 (이름 풀이·연결 거부 등)
        if (n >= maxAttempts) fail(`연결하지 못했습니다 (${n}번 시도)`, error);
      }
    }
    const actual = await sha256File(request.partPath);
    if (actual !== request.sha256)
      fail(
        `다운로드한 파일의 SHA-256이 목록과 다릅니다 (기대 ${request.sha256}, 실제 ${actual}). 파일을 삭제했습니다`
      );
  } catch (error) {
    await rm(request.partPath, { force: true });
    throw error;
  }
}
