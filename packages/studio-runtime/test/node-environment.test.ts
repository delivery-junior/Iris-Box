// 실제 봇 프로세스의 Environment. 파일은 임시 폴더에만, HTTP 는 127.0.0.1 의 시험 서버에만 쓴다.
import './cwd.ts';
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOT_ENV } from '@iris-box/studio-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpRequest } from '../src/environment.ts';
import {
  HTTP_MESSAGES,
  type KakaoLinkConstructor,
  type ProcessLike,
  type Timers,
  guardedLookup,
  kakaoLinkCards,
  listDir,
  nodeEnvironment,
  processIpc,
  readText,
  sendRequest,
  watchDir,
  writeAtomic,
} from '../src/node-environment.ts';

const temp = () => mkdtemp(join(tmpdir(), 'studio-runtime-env-'));
const allowAll = () => null;

describe('파일', () => {
  it('readText: 없으면 undefined, 그 밖의 오류는 던진다', async () => {
    const dir = await temp();
    expect(await readText(join(dir, 'none.json'))).toBeUndefined();
    await writeFile(join(dir, 'a.json'), '가');
    expect(await readText(join(dir, 'a.json'))).toBe('가');
    await expect(readText(dir)).rejects.toMatchObject({ code: 'EISDIR' });
  });

  it('listDir: 없으면 빈 목록, 이름순, 폴더가 아니면 던진다', async () => {
    const dir = await temp();
    expect(await listDir(join(dir, 'none'))).toEqual([]);
    await writeFile(join(dir, 'b'), '');
    await writeFile(join(dir, 'a'), '');
    expect(await listDir(dir)).toEqual(['a', 'b']);
    await expect(listDir(join(dir, 'a'))).rejects.toMatchObject({
      code: 'ENOTDIR',
    });
  });

  it('writeAtomic: 폴더를 만들고, 임시 파일을 남기지 않는다', async () => {
    const dir = await temp();
    const path = join(dir, 'deep', 'state.json');
    await writeAtomic(path, '하나', () => 0.5);
    await writeAtomic(path, '둘');
    expect(await readFile(path, 'utf8')).toBe('둘');
    expect(await readdir(join(dir, 'deep'))).toEqual(['state.json']);
  });

  it('writeAtomic: 이름을 바꾸지 못하면 임시 파일을 지우고 던진다', async () => {
    const dir = await temp();
    await mkdir(join(dir, 'taken', 'inside'), { recursive: true });
    await expect(writeAtomic(join(dir, 'taken'), 'x')).rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(['taken']);
  });

  it('watchDir: 바뀌면 알리고, 멈출 수 있다. 폴더가 없으면 아무것도 하지 않는다', async () => {
    const dir = await temp();
    const changed = new Promise<void>((resolve) => {
      const stop = watchDir(dir, () => {
        stop();
        resolve();
      });
    });
    await writeFile(join(dir, 'rooms.json'), '{}');
    await changed;
    // 보는 중의 오류는 삼킨다 (봇이 죽지 않게)
    const { EventEmitter } = await import('node:events');
    const watcher = Object.assign(new EventEmitter(), {
      close: () => undefined,
    });
    watchDir(dir, () => undefined, (() => watcher) as never);
    expect(() => watcher.emit('error', new Error('EPERM'))).not.toThrow();
    const stopMissing = watchDir(join(dir, 'none'), () => undefined);
    expect(stopMissing()).toBeUndefined();
  });
});

describe('guardedLookup — 풀어 나온 주소를 모두 검사한 뒤에만 연결', () => {
  type Resolve = NonNullable<Parameters<typeof guardedLookup>[1]>;
  const resolver = (
    result: Error | Array<{ address: string; family: number }>
  ): Resolve =>
    ((
      _host: string,
      _options: unknown,
      callback: (...args: unknown[]) => void
    ) =>
      result instanceof Error
        ? callback(result)
        : callback(null, result)) as unknown as Resolve;

  const run = (resolve: Resolve, all: boolean) =>
    new Promise<unknown[]>((done) =>
      guardedLookup((a) => (a.startsWith('10.') ? '사설망' : null), resolve)(
        'host',
        { all },
        (...args: unknown[]) => done(args)
      )
    );

  it('하나라도 막힌 주소면 연결하지 않는다', async () => {
    const [error] = await run(
      resolver([
        { address: '8.8.8.8', family: 4 },
        { address: '10.0.0.1', family: 4 },
      ]),
      false
    );
    expect((error as Error).message).toBe('사설망');
  });

  it('통과하면 all 이면 목록, 아니면 첫 주소', async () => {
    const list = [{ address: '8.8.8.8', family: 4 }];
    expect(await run(resolver(list), true)).toEqual([null, list]);
    expect(await run(resolver(list), false)).toEqual([null, '8.8.8.8', 4]);
  });

  it('이름을 풀지 못하면 그 오류', async () => {
    const failure = new Error('ENOTFOUND');
    expect((await run(resolver(failure), false))[0]).toBe(failure);
  });
});

describe('sendRequest — 127.0.0.1 의 시험 서버', () => {
  let server: Server | null = null;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
    server = null;
  });

  async function serve(
    handler: Parameters<typeof createServer>[1]
  ): Promise<string> {
    server = createServer(handler);
    await new Promise<void>((resolve) =>
      server?.listen(0, '127.0.0.1', resolve)
    );
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  const request = (
    url: string,
    extra: Partial<HttpRequest> = {}
  ): HttpRequest => ({
    url: new URL(url),
    method: 'GET',
    headers: {},
    timeoutMs: 5000,
    maxBytes: 1024,
    ...extra,
  });

  it('응답 코드와 본문을 돌려준다 (POST 본문과 헤더를 보내고, Host 는 바꾸지 못한다)', async () => {
    const base = await serve((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () =>
        res
          .writeHead(201)
          .end(
            `${req.method} ${req.headers['x-a']} ${req.headers.host} ${body}`
          )
      );
    });
    expect(
      await sendRequest(
        request(`${base}/x`, {
          method: 'POST',
          headers: { 'x-a': '1', HOST: 'internal.example' },
          body: '{}',
        }),
        allowAll
      )
    ).toEqual({
      status: 201,
      body: `POST 1 ${new URL(base).host} {}`,
    });
  });

  it('주소가 IP 면 연결 전에 검사한다', async () => {
    await expect(
      sendRequest(request('http://10.0.0.1/'), () => '사설망')
    ).rejects.toThrow('사설망');
    await expect(
      sendRequest(request('http://[::1]/'), (a) =>
        a === '::1' ? '루프백' : null
      )
    ).rejects.toThrow('루프백');
  });

  it('이름이면 풀어 나온 주소를 검사한다 (https 도 같다)', async () => {
    await expect(
      sendRequest(request('https://localhost:1/'), () => '막음')
    ).rejects.toThrow('막음');
  });

  it('응답이 너무 크면 끊는다', async () => {
    const base = await serve((_req, res) => res.end('x'.repeat(5000)));
    await expect(
      sendRequest(request(base, { maxBytes: 100 }), allowAll)
    ).rejects.toThrow(HTTP_MESSAGES.tooLarge);
  });

  it('시간 제한은 요청 전체에 건다 (가짜 타이머로 바로 울린다)', async () => {
    const base = await serve(() => undefined); // 답하지 않는다
    let fire: () => void = () => undefined;
    const cleared: unknown[] = [];
    const timers: Timers = {
      setTimeout: (callback, ms) => {
        expect(ms).toBe(5000);
        fire = callback;
        return 'deadline';
      },
      clearTimeout: (handle) => cleared.push(handle),
    };
    const pending = sendRequest(request(base), allowAll, timers);
    await new Promise((resolve) => setImmediate(resolve));
    fire();
    await expect(pending).rejects.toThrow(HTTP_MESSAGES.timeout);
    fire(); // 이미 끝난 요청에 늦게 울려도 아무 일도 없다
    expect(cleared).toEqual(['deadline']);
  });

  it('연결하지 못하면 그 오류', async () => {
    const base = await serve(() => undefined);
    server?.close();
    server = null;
    await new Promise((resolve) => setImmediate(resolve));
    await expect(sendRequest(request(base), allowAll)).rejects.toMatchObject({
      code: 'ECONNREFUSED',
    });
  });
});

describe('kakaoLinkCards', () => {
  it('방 이름 정확히, 채팅방에서만 찾는다. http:// 는 떼고 토큰·지문을 넘긴다', async () => {
    const made: unknown[][] = [];
    const sends: unknown[][] = [];
    class FakeLink {
      constructor(...args: unknown[]) {
        made.push(args);
      }
      async send(...args: unknown[]) {
        sends.push(args);
      }
    }
    const cards = kakaoLinkCards(
      {
        irisUrl: 'http://127.0.0.1:3000',
        appKey: 'key',
        origin: 'https://example.com',
        token: 't',
        tlsFingerprint: 'f',
      },
      FakeLink as unknown as KakaoLinkConstructor
    );
    await cards.send('본방', 7, { A: '1' });
    expect(made).toEqual([
      [
        '127.0.0.1:3000',
        'key',
        'https://example.com',
        { token: 't', tlsFingerprint: 'f' },
      ],
    ]);
    expect(sends).toEqual([
      ['본방', 7, { A: '1' }, undefined, undefined, true, 'CHATROOMS'],
    ]);
  });

  it('기본은 node-iris 의 KakaoLink (만들기만 하고 보내지 않는다)', () => {
    const cards = kakaoLinkCards({
      irisUrl: 'https://10.0.0.2:3000',
      appKey: 'key',
      origin: 'https://example.com',
    });
    expect(typeof cards.send).toBe('function');
  });
});

function fakeProcess(env: Record<string, string | undefined>, withSend = true) {
  const listeners: Record<string, Array<(m?: unknown) => void>> = {};
  const sent: unknown[] = [];
  const exits: number[] = [];
  const proc: ProcessLike = {
    env,
    cwd: () => '/project',
    exit: (code) => {
      exits.push(code);
    },
    ...(withSend
      ? {
          send: (message: unknown) => {
            sent.push(message);
            return true;
          },
        }
      : {}),
    on: (event: string, listener: (m?: unknown) => void) => {
      (listeners[event] ??= []).push(listener);
      return proc;
    },
  } as ProcessLike;
  return { proc, listeners, sent, exits };
}

describe('processIpc — IRIS_BOX_STUDIO 가 있을 때만', () => {
  it('없거나 send 가 없으면 null', () => {
    expect(processIpc(fakeProcess({}).proc)).toBeNull();
    expect(
      processIpc(fakeProcess({ [BOT_ENV.managed]: '1' }, false).proc)
    ).toBeNull();
  });

  it('보내기·받기·끊김', () => {
    const { proc, listeners, sent } = fakeProcess({ [BOT_ENV.managed]: '1' });
    const ipc = processIpc(proc);
    const got: unknown[] = [];
    let gone = false;
    ipc?.onMessage((m) => got.push(m));
    ipc?.onDisconnect(() => {
      gone = true;
    });
    ipc?.send({ type: 'reloaded', ok: true });
    listeners.message?.[0]?.({ type: 'shutdown' });
    listeners.disconnect?.[0]?.();
    expect(sent).toEqual([{ type: 'reloaded', ok: true }]);
    expect(got).toEqual([{ type: 'shutdown' }]);
    expect(gone).toBe(true);
  });
});

describe('nodeEnvironment', () => {
  afterEach(() => vi.restoreAllMocks());

  it('process 의 값과 Node 의 도구를 잇는다', async () => {
    const { proc, exits } = fakeProcess({ A: '1' });
    const env = nodeEnvironment(proc);
    expect(Math.abs(env.now() - Date.now())).toBeLessThan(1000);
    expect(env.env.A).toBe('1');
    expect(env.cwd()).toBe('/project');
    expect(env.ipc).toBeNull();
    env.exit(3);
    expect(exits).toEqual([3]);
    expect(env.sha256('a')).toBe(
      'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb'
    );
    const fired = await new Promise<boolean>((resolve) => {
      env.setTimeout(() => resolve(true), 1);
    });
    expect(fired).toBe(true);
    let late = false;
    env.clearTimeout(env.setTimeout(() => (late = true), 1));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(late).toBe(false);
  });

  it('파일·폴더 보기·HTTP·카드·모듈 불러오기', async () => {
    const env = nodeEnvironment(fakeProcess({}).proc);
    const dir = await temp();
    await env.writeAtomic(join(dir, 'a.json'), '1');
    expect(await env.readText(join(dir, 'a.json'))).toBe('1');
    expect(await env.listDir(dir)).toEqual(['a.json']);
    env.watch(join(dir, 'none'), () => undefined)();
    await expect(
      env.request(
        {
          url: new URL('http://10.0.0.1/'),
          method: 'GET',
          headers: {},
          timeoutMs: 10,
          maxBytes: 1,
        },
        () => '막음'
      )
    ).rejects.toThrow('막음');
    expect(
      typeof env.cards({
        irisUrl: '127.0.0.1:3000',
        appKey: 'k',
        origin: 'https://e.com',
      }).send
    ).toBe('function');
    const module = join(dir, 'generated.mjs');
    await writeFile(module, 'export const loaded = 42;');
    expect(await env.importModule(module)).toMatchObject({ loaded: 42 });
  });

  it('로그: 경고·오류는 stderr, 나머지는 stdout', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const env = nodeEnvironment(fakeProcess({}).proc);
    env.log('info', '안내');
    env.log('debug', '자세히');
    env.log('warn', '경고');
    env.log('error', '오류');
    expect(out.mock.calls).toEqual([
      ['[studio] info 안내'],
      ['[studio] debug 자세히'],
    ]);
    expect(err.mock.calls).toEqual([
      ['[studio] warn 경고'],
      ['[studio] error 오류'],
    ]);
  });

  it('IRIS_BOX_STUDIO 가 있으면 IPC 를 쓴다', () => {
    const env = nodeEnvironment(fakeProcess({ [BOT_ENV.managed]: '1' }).proc);
    expect(env.ipc).not.toBeNull();
  });
});
