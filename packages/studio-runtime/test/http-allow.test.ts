// docs/STUDIO.md 2.6 — 실행할 때의 허용 주소 판정. 실제 네트워크 없이: 가짜 이름 풀이 + 127.0.0.1 시험 서버.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProjectNetwork } from '@iris-box/studio-core';
import { ADDRESS_MESSAGES } from '../src/address.ts';
import {
  HTTP_ALLOW_MESSAGES,
  addressCheck,
  httpTargetPolicy,
  nodeResolveAll,
  resolveIrisHosts,
} from '../src/http-allow.ts';
import { guardedLookup, sendRequest } from '../src/node-environment.ts';

const network: ProjectNetwork = {
  allowedHosts: [
    { host: 'nas.home.arpa', ports: [5000] },
    { host: '192.168.0.0/24', ports: [8080] },
    { host: 'fd00::10' },
    // 아래 둘은 오류가 있는 줄이라 아무것도 열지 않는다
    { host: '127.0.0.1' },
    { host: '169.254.169.254' },
  ],
};
const policy = httpTargetPolicy(network, {
  hosts: ['phone.home.arpa', '192.168.0.5'],
  resolved: true,
});
const check = (url: string, address: string) =>
  addressCheck(new URL(url), policy)(address);

describe('addressCheck — 연결할 주소 하나의 판정', () => {
  it('공개 주소는 허용 목록과 무관하게 통과', () => {
    expect(check('https://api.example.com/', '8.8.8.8')).toBeNull();
    expect(check('https://api.example.com/', '2606:4700::1111')).toBeNull();
  });

  it('허용한 이름이 풀린 사설 주소는 적은 포트에서만 통과', () => {
    expect(check('http://nas.home.arpa:5000/', '192.168.7.7')).toBeNull();
    expect(check('http://nas.home.arpa/', '192.168.7.7')).toBe(
      ADDRESS_MESSAGES.private
    );
  });

  it('IP·범위로 적은 줄은 URL 에 IP 를 적었을 때만', () => {
    expect(check('http://192.168.0.9:8080/', '192.168.0.9')).toBeNull();
    expect(check('http://[fd00::10]/', 'fd00::10')).toBeNull();
    // 공개 이름이 허용한 범위로 풀려도(DNS 바꿔치기) 막는다
    expect(check('http://api.example.com:8080/', '192.168.0.9')).toBe(
      ADDRESS_MESSAGES.private
    );
  });

  it('이 컴퓨터·링크 로컬은 허용 목록에 적어도 막는다', () => {
    expect(check('http://127.0.0.1/', '127.0.0.1')).toBe(
      ADDRESS_MESSAGES.private
    );
    expect(check('http://169.254.169.254/', '169.254.169.254')).toBe(
      ADDRESS_MESSAGES.private
    );
    // 허용한 이름이 이 컴퓨터로 풀려도
    expect(check('http://nas.home.arpa:5000/', '127.0.0.1')).toBe(
      ADDRESS_MESSAGES.private
    );
    expect(check('http://nas.home.arpa:5000/', '::1')).toBe(
      ADDRESS_MESSAGES.private
    );
    expect(check('http://nas.home.arpa:5000/', 'fe80::1')).toBe(
      ADDRESS_MESSAGES.private
    );
  });

  it('Iris 는 이름으로도, 풀린 주소로도, 공개 주소여도 막는다', () => {
    const iris = httpTargetPolicy(
      { allowedHosts: [{ host: '192.168.0.5', ports: [3000] }] },
      {
        hosts: ['phone.home.arpa', '192.168.0.5', '203.0.114.9'],
        resolved: true,
      }
    );
    const irisCheck = (url: string, address: string) =>
      addressCheck(new URL(url), iris)(address);
    expect(irisCheck('http://192.168.0.5:3000/aot', '192.168.0.5')).toBe(
      HTTP_ALLOW_MESSAGES.iris
    );
    expect(irisCheck('http://PHONE.home.arpa.:3000/', '8.8.8.8')).toBe(
      HTTP_ALLOW_MESSAGES.iris
    );
    expect(irisCheck('https://other.example/', '203.0.114.9')).toBe(
      HTTP_ALLOW_MESSAGES.iris
    );
  });

  it('주소가 아닌 글자는 막는다', () => {
    expect(check('http://nas.home.arpa:5000/', 'nas.home.arpa')).toBe(
      ADDRESS_MESSAGES.unreadable
    );
  });

  it('허용 목록이 없으면 사설 주소는 모두 막는다', () => {
    const none = httpTargetPolicy(undefined, { hosts: [], resolved: true });
    expect(none).toEqual({ rules: [], irisHosts: [] });
    expect(
      addressCheck(new URL('http://192.168.0.9:8080/'), none)('192.168.0.9')
    ).toBe(ADDRESS_MESSAGES.private);
  });
});

describe('guardedLookup + addressCheck — 이름을 푼 뒤, 검사한 주소로만 연결', () => {
  type Resolve = NonNullable<Parameters<typeof guardedLookup>[1]>;
  /** 부를 때마다 다음 답을 주는 가짜 이름 풀이 (DNS 재바인딩 흉내) */
  const answers = (...lists: string[][]): Resolve => {
    let call = 0;
    return ((
      _host: string,
      _options: unknown,
      callback: (...args: unknown[]) => void
    ) =>
      callback(
        null,
        (lists[call++] as string[]).map((address) => ({
          address,
          family: address.includes(':') ? 6 : 4,
        }))
      )) as unknown as Resolve;
  };
  const lookupOnce = (url: string, resolve: Resolve) =>
    new Promise<unknown[]>((done) =>
      guardedLookup(addressCheck(new URL(url), policy), resolve)(
        new URL(url).hostname,
        { all: false },
        (...args: unknown[]) => done(args)
      )
    );

  it('허용한 이름이 사설 주소로 풀리면 그 주소를 넘긴다 (연결은 이 주소로만)', async () => {
    expect(
      await lookupOnce(
        'http://nas.home.arpa:5000/',
        answers(['192.168.7.7', '8.8.8.8'])
      )
    ).toEqual([null, '192.168.7.7', 4]);
  });

  it('풀린 주소 가운데 하나라도 막히면 연결하지 않는다', async () => {
    const [error] = await lookupOnce(
      'http://nas.home.arpa:5000/',
      answers(['192.168.7.7', '127.0.0.1'])
    );
    expect((error as Error).message).toBe(ADDRESS_MESSAGES.private);
  });

  it('재바인딩: 두 번째 풀이가 바뀌어도 매번 다시 검사한다', async () => {
    const resolve = answers(['8.8.8.8'], ['169.254.169.254']);
    expect(await lookupOnce('https://api.example.com/', resolve)).toEqual([
      null,
      '8.8.8.8',
      4,
    ]);
    const [error] = await lookupOnce('https://api.example.com/', resolve);
    expect((error as Error).message).toBe(ADDRESS_MESSAGES.private);
  });
});

describe('sendRequest + addressCheck — 127.0.0.1 의 시험 서버', () => {
  let server: Server | null = null;
  let hits = 0;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
    server = null;
    hits = 0;
  });

  async function serve(
    handler: Parameters<typeof createServer>[1]
  ): Promise<number> {
    server = createServer((req, res) => {
      hits += 1;
      handler?.(req, res);
    });
    await new Promise<void>((resolve) =>
      server?.listen(0, '127.0.0.1', resolve)
    );
    return (server.address() as AddressInfo).port;
  }

  const get = (url: string, checkAddress: (a: string) => string | null) =>
    sendRequest(
      {
        url: new URL(url),
        method: 'GET',
        headers: {},
        timeoutMs: 5000,
        maxBytes: 1024,
      },
      checkAddress
    );

  it('127.0.0.1 을 허용 목록에 적고 포트까지 맞춰도 요청은 서버에 닿지 않는다', async () => {
    const port = await serve((_req, res) => res.end('{}'));
    const url = `http://127.0.0.1:${port}/aot`;
    const listed = httpTargetPolicy(
      { allowedHosts: [{ host: '127.0.0.1', ports: [port] }] },
      { hosts: [], resolved: true }
    );
    await expect(get(url, addressCheck(new URL(url), listed))).rejects.toThrow(
      ADDRESS_MESSAGES.private
    );
    expect(hits).toBe(0);
  });

  it('리디렉션은 따르지 않는다: 3xx 를 그대로 돌려주고 Location 으로 가지 않는다', async () => {
    const port = await serve((_req, res) =>
      res.writeHead(302, { location: 'http://192.168.0.9:8080/' }).end()
    );
    // 시험 서버(127.0.0.1)에 닿으려고 이 테스트에서만 모든 주소를 통과시킨다 — 리디렉션 처리만 본다
    const response = await get(`http://127.0.0.1:${port}/`, () => null);
    expect(response.status).toBe(302);
    expect(hits).toBe(1);
  });
});

describe('resolveIrisHosts', () => {
  it('Iris 이름과 그 이름이 풀린 주소', async () => {
    expect(
      await resolveIrisHosts('phone.home.arpa', async (host) =>
        host === 'phone.home.arpa' ? ['192.168.0.5', 'fd00::5'] : []
      )
    ).toEqual({
      hosts: ['phone.home.arpa', '192.168.0.5', 'fd00::5'],
      resolved: true,
    });
  });

  it('IPv6 의 대괄호를 벗기고, 풀지 못하면 이름만', async () => {
    expect(await resolveIrisHosts('[fd00::5]', async (host) => [host])).toEqual(
      { hosts: ['fd00::5', 'fd00::5'], resolved: true }
    );
    expect(
      await resolveIrisHosts('phone.home.arpa', () =>
        Promise.reject(new Error('ENOTFOUND'))
      )
    ).toEqual({ hosts: ['phone.home.arpa'], resolved: false });
  });

  it('Iris 를 풀지 못하면 허용 목록은 아무것도 열지 않는다 (공개 주소는 그대로)', () => {
    const unknown = httpTargetPolicy(network, {
      hosts: ['phone.home.arpa'],
      resolved: false,
    });
    expect(unknown.rules).toEqual([]);
    const at = new URL('http://nas.home.arpa:5000/');
    expect(addressCheck(at, unknown)('192.168.7.7')).toBe(
      ADDRESS_MESSAGES.private
    );
    expect(addressCheck(at, unknown)('8.8.8.8')).toBeNull();
  });

  it('Iris 를 모르면 빈 목록', async () => {
    const none = { hosts: [], resolved: true };
    expect(await resolveIrisHosts(null, nodeResolveAll)).toEqual(none);
    expect(await resolveIrisHosts('', nodeResolveAll)).toEqual(none);
  });

  it('실제 이름 풀이: IP 글자는 네트워크 없이 그대로 나온다', async () => {
    expect(await nodeResolveAll('127.0.0.1')).toEqual(['127.0.0.1']);
    expect(await resolveIrisHosts('127.0.0.1')).toEqual({
      hosts: ['127.0.0.1', '127.0.0.1'],
      resolved: true,
    });
  });
});
