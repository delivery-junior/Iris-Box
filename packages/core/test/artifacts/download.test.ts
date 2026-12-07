import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { IrisBoxError } from '@iris-box/core';
import {
  download,
  requireHttps,
  type DownloadRequest,
} from '@iris-box/core/artifacts';
import { fakeServer, serveBytes, tempDir } from './fixtures.ts';

const BODY = Buffer.from('scrcpy 대신 받는 내용 '.repeat(4000));
const SHA = createHash('sha256').update(BODY).digest('hex');
const URL_ = 'https://artifacts.test/release/file.tar.gz';

async function request(
  fetch: typeof globalThis.fetch,
  extra: Partial<DownloadRequest> = {}
): Promise<DownloadRequest> {
  const dir = await tempDir();
  return {
    url: URL_,
    sha256: SHA,
    bytes: BODY.length,
    partPath: join(dir, 'file.part'),
    fetch,
    ...extra,
  };
}

async function failure(promise: Promise<unknown>): Promise<IrisBoxError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  );
  expect(error).toBeInstanceOf(IrisBoxError);
  expect((error as IrisBoxError).code).toBe('download');
  return error as IrisBoxError;
}

async function exists(path: string): Promise<boolean> {
  const dir = join(path, '..');
  return (await readdir(dir)).includes(path.slice(dir.length + 1));
}

describe('requireHttps', () => {
  it('https만 받는다', () => {
    expect(requireHttps('https://example.org/a').host).toBe('example.org');
    expect(() => requireHttps('http://example.org/a')).toThrow(
      'https 주소에서만 다운로드합니다: http://example.org'
    );
    expect(() => requireHttps('file:///etc/passwd')).toThrow(
      'https 주소에서만'
    );
    expect(() => requireHttps('미정')).toThrow('주소가 올바르지 않습니다');
  });
});

describe('download', () => {
  it('받아서 해시를 확인하고 진행률을 알린다', async () => {
    const server = await fakeServer(serveBytes(BODY));
    const progress = vi.fn();
    const req = await request(server.fetch, { onProgress: progress });
    await download(req);
    expect((await readFile(req.partPath)).equals(BODY)).toBe(true);
    expect(progress).toHaveBeenLastCalledWith(BODY.length, BODY.length);
    expect(server.requests).toEqual([
      { url: '/release/file.tar.gz', range: undefined },
    ]);
  });

  it('해시가 다르면 임시 파일을 지우고 실패한다', async () => {
    const tampered = Buffer.from(BODY);
    tampered[10] = (tampered[10] as number) ^ 0xff;
    const server = await fakeServer(serveBytes(tampered));
    const req = await request(server.fetch);
    const error = await failure(download(req));
    expect(error.message).toMatch(/SHA-256이 목록과 다릅니다/);
    expect(await exists(req.partPath)).toBe(false);
  });

  it('연결이 끊기면 Range로 남은 부분만 이어받는다', async () => {
    let calls = 0;
    const server = await fakeServer((request, response) => {
      calls += 1;
      // 처음 한 번은 중간에 끊고, 다음은 Range 대로
      serveBytes(BODY, { cutAfter: calls === 1 ? 10_000 : undefined })(
        request,
        response
      );
    });
    const req = await request(server.fetch);
    await download(req);
    expect((await readFile(req.partPath)).equals(BODY)).toBe(true);
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]?.range).toMatch(/^bytes=\d+-$/);
    expect(Number(server.requests[1]?.range?.slice(6, -1))).toBeGreaterThan(0);
  });

  it('서버가 Range를 무시하고 처음부터 주면 처음부터 다시 쓴다', async () => {
    const req = await request(
      (await fakeServer(serveBytes(BODY, { ignoreRange: true }))).fetch
    );
    await writeFile(req.partPath, BODY.subarray(0, 100));
    await download(req);
    expect((await readFile(req.partPath)).equals(BODY)).toBe(true);
  });

  it('이미 끝까지 받아 둔 임시 파일은 다시 받지 않고 해시만 본다', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const req = await request(fetch);
    await writeFile(req.partPath, BODY);
    await download(req);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('목록보다 큰 임시 파일은 버리고 처음부터 받는다', async () => {
    const server = await fakeServer(serveBytes(BODY));
    const req = await request(server.fetch);
    await writeFile(req.partPath, Buffer.concat([BODY, BODY]));
    await download(req);
    expect(server.requests[0]?.range).toBeUndefined();
    expect((await readFile(req.partPath)).equals(BODY)).toBe(true);
  });

  it('계속 끊기면 정해진 횟수만 시도하고 임시 파일을 지운다', async () => {
    const server = await fakeServer(serveBytes(BODY, { cutAfter: 1000 }));
    const req = await request(server.fetch, { maxAttempts: 2 });
    const error = await failure(download(req));
    expect(error.message).toMatch(/연결이 끊겼습니다 \(2번 시도\)/);
    expect(server.requests).toHaveLength(2);
    expect(await exists(req.partPath)).toBe(false);
  });

  it('응답이 일찍 끝나면(내용 길이 없이) 다시 시도한다', async () => {
    const server = await fakeServer((_request, response) => {
      response.writeHead(200);
      response.end(BODY.subarray(0, 10));
    });
    const error = await failure(
      download(await request(server.fetch, { maxAttempts: 1 }))
    );
    expect(error.message).toMatch(
      /끝까지 다운로드하지 못했습니다 \(1번 시도\)/
    );
  });

  it('서버 오류(5xx, 429)는 다시 시도하고, 4xx는 바로 실패한다', async () => {
    let calls = 0;
    const flaky = await fakeServer((request, response) => {
      calls += 1;
      if (calls === 1) {
        response.writeHead(503).end();
        return;
      }
      if (calls === 2) {
        response.writeHead(429).end();
        return;
      }
      serveBytes(BODY)(request, response);
    });
    await download(await request(flaky.fetch));
    expect(calls).toBe(3);

    const missing = await fakeServer((_request, response) => {
      response.writeHead(404).end('nope');
    });
    const error = await failure(download(await request(missing.fetch)));
    expect(error.message).toBe(
      '다운로드하지 못했습니다 (artifacts.test, HTTP 404)'
    );
    expect(missing.requests).toHaveLength(1);
  });

  it('fetch 자체가 실패하면 정해진 횟수만 시도한다', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError('fetch failed');
    });
    const error = await failure(
      download(await request(fetch, { maxAttempts: 3 }))
    );
    expect(error.message).toBe('연결하지 못했습니다 (3번 시도)');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('https로 넘겨주는 것은 따라가고, https가 아닌 곳으로 넘기면 거절한다', async () => {
    const server = await fakeServer((request, response) => {
      if (request.url === '/release/file.tar.gz') {
        response.writeHead(302, { location: '/storage/real' }).end();
      } else if (request.url === '/storage/real') {
        response
          .writeHead(307, { location: 'https://cdn.test/blob?sig=1' })
          .end();
      } else if (request.url === '/blob?sig=1') {
        serveBytes(BODY)(request, response);
      } else {
        response.writeHead(301, { location: 'http://insecure.test/x' }).end();
      }
    });
    const req = await request(server.fetch);
    await download(req);
    expect(server.requests.map((r) => r.url)).toEqual([
      '/release/file.tar.gz',
      '/storage/real',
      '/blob?sig=1',
    ]);

    const bad = await failure(
      download(
        await request(server.fetch, { url: 'https://artifacts.test/other' })
      )
    );
    expect(bad.message).toBe(
      'https 주소에서만 다운로드합니다: http://insecure.test'
    );
  });

  it('넘겨주기가 너무 많거나 주소가 없으면 거절한다', async () => {
    const loop = await fakeServer((_request, response) => {
      response.writeHead(302, { location: '/again' }).end();
    });
    expect(
      (await failure(download(await request(loop.fetch, { maxRedirects: 2 }))))
        .message
    ).toMatch(/너무 많습니다/);
    expect(loop.requests).toHaveLength(3);

    const nowhere = await fakeServer((_request, response) => {
      response.writeHead(303).end();
    });
    expect(
      (await failure(download(await request(nowhere.fetch)))).message
    ).toBe('리디렉션할 주소가 없습니다');
  });

  it('크기가 목록과 다르면(내용 길이) 받기 전에 거절한다', async () => {
    const server = await fakeServer(serveBytes(Buffer.concat([BODY, BODY])));
    const error = await failure(download(await request(server.fetch)));
    expect(error.message).toMatch(/크기가 목록과 다릅니다/);
  });

  it('내용 길이 없이 목록보다 많이 오면 멈춘다', async () => {
    const server = await fakeServer((_request, response) => {
      response.writeHead(200);
      response.end(Buffer.concat([BODY, Buffer.from('more')]));
    });
    const req = await request(server.fetch);
    const error = await failure(download(req));
    expect(error.message).toMatch(/보다 많은 데이터를 받았습니다/);
    expect(await exists(req.partPath)).toBe(false);
  });

  it('이어받은 범위가 요청과 다르면 거절한다', async () => {
    const server = await fakeServer((_request, response) => {
      response
        .writeHead(206, { 'content-range': `bytes 0-9/${BODY.length}` })
        .end(BODY.subarray(0, 10));
    });
    const req = await request(server.fetch);
    await writeFile(req.partPath, BODY.subarray(0, 100));
    const error = await failure(download(req));
    expect(error.message).toMatch(/이어받은 범위가 맞지 않습니다/);
    expect(await exists(req.partPath)).toBe(false);
  });

  it('Range를 보내지 않았는데 206이 오면 거절한다', async () => {
    const server = await fakeServer((_request, response) => {
      response.writeHead(206).end();
    });
    const error = await failure(download(await request(server.fetch)));
    expect(error.message).toMatch(/HTTP 206/);
  });

  it('내용 없는 오류 응답도 처리한다', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(null, { status: 404 })
    );
    const error = await failure(download(await request(fetch)));
    expect(error.message).toMatch(/HTTP 404/);
  });

  it('내용이 없는 응답은 거절한다', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(null, { status: 200 })
    );
    const error = await failure(download(await request(fetch)));
    expect(error.message).toBe('응답에 내용이 없습니다');
  });

  it('멈추면(AbortSignal) 다시 시도하지 않고 임시 파일을 지운다', async () => {
    const controller = new AbortController();
    const server = await fakeServer((_request, response) => {
      response.writeHead(200, { 'content-length': BODY.length });
      response.write(BODY.subarray(0, 1000), () =>
        controller.abort(new Error('사용자가 멈춤'))
      );
    });
    const req = await request(server.fetch, { signal: controller.signal });
    const error = await failure(download(req));
    expect(error.message).toBe('다운로드를 취소했습니다');
    expect((error.cause as Error).message).toBe('사용자가 멈춤');
    expect(server.requests).toHaveLength(1);
    expect(await exists(req.partPath)).toBe(false);
  });

  it.each([
    ['정해지지 않은 해시', { sha256: '미정' }, /SHA-256이 정해지지 않았거나/],
    ['대문자 해시', { sha256: SHA.toUpperCase() }, /SHA-256/],
    ['크기 0', { bytes: 0 }, /크기가 올바르지/],
    ['정수가 아닌 크기', { bytes: 1.5 }, /크기가 올바르지/],
    ['http 주소', { url: 'http://artifacts.test/a' }, /https 주소에서만/],
  ])('%s는 아무것도 보내지 않고 거절한다', async (_t, extra, pattern) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const error = await failure(download(await request(fetch, extra)));
    expect(error.message).toMatch(pattern);
    expect(fetch).not.toHaveBeenCalled();
  });
});
