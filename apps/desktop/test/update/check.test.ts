import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_RESPONSE_BYTES,
  RELEASES_URL,
  checkForUpdate,
  pickNewerRelease,
  readLimited,
  type FetchLike,
} from '../../src/main/update/check.ts';
import { parseVersion } from '../../src/main/update/version.ts';

const release = (
  tag: string,
  extra: Partial<{ draft: unknown; prerelease: unknown }> = {}
) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  // 응답의 주소는 쓰지 않는다 — 다른 곳을 가리켜도 우리가 만든 주소를 연다
  html_url: 'https://example.invalid/phishing',
  ...extra,
});

let server: Server | undefined;
const requests: IncomingMessage[] = [];

/** 127.0.0.1 의 가짜 GitHub. handler 가 응답을 정한다 */
async function fakeGitHub(
  handler: (res: ServerResponse) => void
): Promise<string> {
  server = createServer((req, res) => {
    requests.push(req);
    handler(res);
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/repos/delivery-junior/Iris-Box/releases`;
}

const json = (body: unknown) => (res: ServerResponse) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
};

const nodeFetch: FetchLike = (url, init) => fetch(url, init);

afterEach(async () => {
  requests.length = 0;
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve) ?? resolve(undefined));
  server = undefined;
});

describe('checkForUpdate', () => {
  it('더 높은 정식판이 있으면 그 판의 릴리스 페이지를 알린다', async () => {
    const url = await fakeGitHub(
      json([
        release('ex-v9.9.9'), // Iris-EX 릴리스 — 앱 판이 아님
        release('app-v0.4.0', { draft: true }),
        release('app-v0.3.0-rc.1', { prerelease: true }),
        release('app-v0.2.1'),
        release('app-v0.3.0'),
        release('app-v0.1.0'),
      ])
    );
    const result = await checkForUpdate({
      currentVersion: '0.2.0',
      fetch: nodeFetch,
      url,
    });
    expect(result).toEqual({
      status: 'available',
      current: '0.2.0',
      latest: {
        version: '0.3.0',
        url: 'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v0.3.0',
      },
    });
    expect(requests).toHaveLength(1);
    const [request] = requests as [IncomingMessage];
    expect(request.method).toBe('GET');
    expect(request.headers.accept).toBe('application/vnd.github+json');
    expect(request.headers['user-agent']).toBe('Iris-Box/0.2.0');
  });

  it('새 판이 없으면 current', async () => {
    const url = await fakeGitHub(
      json([release('app-v0.2.0'), release('app-v0.1.0')])
    );
    expect(
      await checkForUpdate({ currentVersion: '0.2.0', fetch: nodeFetch, url })
    ).toEqual({ status: 'current', current: '0.2.0' });
  });

  it('200 이 아니면 http 오류', async () => {
    const url = await fakeGitHub((res) => {
      res.statusCode = 403;
      res.end('rate limited');
    });
    expect(
      await checkForUpdate({ currentVersion: '0.2.0', fetch: nodeFetch, url })
    ).toEqual({ status: 'error', current: '0.2.0', reason: 'http' });
  });

  it('JSON 이 아니거나 목록이 아니면 format 오류', async () => {
    for (const body of ['<html>', '{"message":"x"}']) {
      const url = await fakeGitHub((res) => res.end(body));
      expect(
        await checkForUpdate({ currentVersion: '0.2.0', fetch: nodeFetch, url })
      ).toEqual({ status: 'error', current: '0.2.0', reason: 'format' });
      server?.closeAllConnections();
      await new Promise((resolve) => server!.close(resolve));
      server = undefined;
    }
  });

  it('너무 큰 응답은 읽지 않는다 (알린 크기, 실제 크기)', async () => {
    let url = await fakeGitHub((res) => {
      res.setHeader('content-length', String(MAX_RESPONSE_BYTES + 1));
      res.end();
    });
    // 알린 크기만 보고 멈춘다 (본문을 읽지 않는다)
    const declared = await checkForUpdate({
      currentVersion: '0.2.0',
      fetch: async (u, init) => {
        const response = await fetch(u, init);
        return {
          ok: response.ok,
          status: response.status,
          headers: response.headers,
          body: new ReadableStream<Uint8Array>({
            pull() {
              throw new Error('읽으면 안 됨');
            },
          }),
        };
      },
      url,
    });
    expect(declared).toEqual({
      status: 'error',
      current: '0.2.0',
      reason: 'format',
    });
    server?.closeAllConnections();
    await new Promise((resolve) => server!.close(resolve));

    url = await fakeGitHub((res) => {
      // content-length 없이(chunked) 크게
      res.write('[');
      res.end(`${' '.repeat(MAX_RESPONSE_BYTES)}]`);
    });
    expect(
      await checkForUpdate({ currentVersion: '0.2.0', fetch: nodeFetch, url })
    ).toEqual({ status: 'error', current: '0.2.0', reason: 'format' });
  });

  it('닿지 못하거나 시간이 지나면 network 오류', async () => {
    const url = await fakeGitHub(() => {
      // 답하지 않는다
    });
    expect(
      await checkForUpdate({
        currentVersion: '0.2.0',
        fetch: nodeFetch,
        url,
        timeoutMs: 50,
      })
    ).toEqual({ status: 'error', current: '0.2.0', reason: 'network' });

    // 닫힌 포트
    const { port } = server!.address() as AddressInfo;
    server!.closeAllConnections();
    await new Promise((resolve) => server!.close(resolve));
    server = undefined;
    expect(
      await checkForUpdate({
        currentVersion: '0.2.0',
        fetch: nodeFetch,
        url: `http://127.0.0.1:${port}/`,
      })
    ).toEqual({ status: 'error', current: '0.2.0', reason: 'network' });
  });

  it('이 앱의 판을 읽을 수 없으면 묻지 않는다', async () => {
    let called = false;
    const result = await checkForUpdate({
      currentVersion: '0.0.0-dev+local',
      fetch: () => {
        called = true;
        throw new Error('부르면 안 됨');
      },
    });
    expect(result).toEqual({
      status: 'error',
      current: '0.0.0-dev+local',
      reason: 'format',
    });
    expect(called).toBe(false);
  });

  it('기본 주소는 GitHub 의 delivery-junior/Iris-Box 릴리스 목록', async () => {
    let asked = '';
    await checkForUpdate({
      currentVersion: '0.2.0',
      fetch: async (url) => {
        asked = url;
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          body: new Response('[]').body,
        };
      },
    });
    expect(asked).toBe(RELEASES_URL);
    expect(RELEASES_URL).toBe(
      'https://api.github.com/repos/delivery-junior/Iris-Box/releases?per_page=30'
    );
  });
});

describe('readLimited', () => {
  it('본문이 없으면 빈 글', async () => {
    expect(await readLimited(null, 10)).toBe('');
  });

  it('한도를 넘으면 그 자리에서 받기를 멈춘다', async () => {
    let pulled = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(4));
      },
      cancel() {
        cancelled = true;
      },
    });
    expect(await readLimited(endless, 10)).toBeUndefined();
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(5);
  });

  it('한도 안이면 UTF-8 글로', async () => {
    expect(await readLimited(new Response('새 판').body, 100)).toBe('새 판');
  });
});

describe('pickNewerRelease', () => {
  const current = (text: string) => parseVersion(text)!;

  it('정식판을 쓰는 사람에게는 시험판을 알리지 않는다', () => {
    const body = JSON.stringify([
      release('app-v1.0.0-rc.1'),
      release('app-v0.9.0', { prerelease: true }),
    ]);
    expect(pickNewerRelease(body, current('0.8.0'))).toBeNull();
  });

  it('시험판을 쓰는 사람에게는 다음 시험판과 정식판을 알린다', () => {
    expect(
      pickNewerRelease(
        JSON.stringify([
          release('app-v1.0.0-rc.2', { prerelease: true }),
          release('app-v1.0.0-rc.1', { prerelease: true }),
        ]),
        current('1.0.0-rc.1')
      )
    ).toEqual({
      version: '1.0.0-rc.2',
      url: 'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v1.0.0-rc.2',
    });
    expect(
      pickNewerRelease(
        JSON.stringify([
          release('app-v1.0.0-rc.2', { prerelease: true }),
          release('app-v1.0.0'),
        ]),
        current('1.0.0-rc.1')
      )?.version
    ).toBe('1.0.0');
  });

  it('모르는 항목은 건너뛴다', () => {
    const body = JSON.stringify([
      null,
      'app-v9.0.0',
      { tag_name: 7 },
      { tag_name: 'app-v9.0.0' }, // draft 칸이 없음 — 초안이 아니라고 확신할 수 없다
      release('app-vX'),
      release('app-v9.0.0', { prerelease: 'no' }),
      release('app-v1.1.0'),
      release('app-v1.0.5'), // 낮은 판이 뒤에 와도 높은 판을 고른다
    ]);
    expect(pickNewerRelease(body, current('1.0.0'))?.version).toBe('1.1.0');
  });

  it('JSON 이 아니면 undefined', () => {
    expect(pickNewerRelease('nope', current('1.0.0'))).toBeUndefined();
  });
});
