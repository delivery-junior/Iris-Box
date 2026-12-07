// iris 영역: 127.0.0.1 의 가짜 Iris-EX(testkit) 와 진짜 core 클라이언트(createIrisExClientFactory)로 시험한다.
// 진짜 카카오톡·Iris 에는 연결하지 않는다.
import { afterEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  IRIS_EX_FEATURE_NAMES,
  MEMBER_ROLES,
  type MethodOutput,
} from '@iris-box/contract';
import {
  IRIS_EX_FEATURES,
  IRIS_MEMBER_ROLES,
  type IrisExClientFactory,
} from '@iris-box/core';
import { createIrisExClientFactory } from '@iris-box/core/iris';
import {
  BOT_ID,
  ROOM,
  TOKEN,
  createSelfSignedCert,
  defaultRoutes,
  frame,
  startFakeIris,
  type FakeIrisServer,
  type RouteHandler,
} from '@iris-box/testkit';
import {
  CONNECTIONS_FILE,
  IRIS_MESSAGES,
  IrisModule,
  MAX_PROFILES,
  MAX_TEXT_CHARS,
  tlsFingerprintProbe,
  tokenSecretOf,
  type IrisDeps,
} from '@iris-box/backend/iris';
import { environment, memoryFiles } from '../memory-port.ts';
import {
  errorOf,
  resultOf,
  startArea,
  type Harness,
} from '../runtime/harness.ts';

const servers: FakeIrisServer[] = [];
const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.backend.close();
  for (const server of servers.splice(0)) {
    // 어떤 경우에도 계정 세션(/aot)이나 금지 경로를 부르지 않았다
    for (const r of server.requests) {
      expect(r.path).not.toMatch(/^\/(aot|query|decrypt|process-command)/);
    }
    await server.close();
  }
});

const membersRoute: RouteHandler = () => ({
  raw: `{"payload":{"members":[{"user_id":400000001,"nickname":"홍길동","profile_image_url":"https://k.kakaocdn.net/p/1.jpg"},{"user_id":"bad","nickname":"x"},{"user_id":"${BOT_ID}","nickname":"${'봇'.repeat(150)}","original_profile_image_url":"https://k.kakaocdn.net/p/2.jpg"}]}}`,
});

const messagesRoute: RouteHandler = () => ({
  json: {
    payload: {
      items: [
        frame({ id: '11', msg: '안녕' }),
        frame({ id: '12', user: BOT_ID, msg: 'a'.repeat(2500), at: 'x' }),
        { ...frame({ id: '13' }), extension: { type_name: 'photo' } },
        { ...frame({ id: '14' }), extension: { is_mine: true } },
        frame({ id: 'not-an-id' }),
      ],
      has_more: false,
    },
  },
});

async function fake(
  routes: Record<string, RouteHandler> = {},
  tls?: { key: string; cert: string }
) {
  const server = await startFakeIris({
    routes: defaultRoutes({
      'GET /config': () => ({ json: { include_system_events: false } }),
      [`GET /room/${ROOM}/members`]: membersRoute,
      [`GET /chat/${ROOM}/messages`]: messagesRoute,
      ...routes,
    }),
    tls,
  });
  servers.push(server);
  return server;
}

async function start(
  over: Partial<IrisDeps> = {},
  files = memoryFiles()
): Promise<Harness & { deps: IrisDeps }> {
  let n = 0;
  const deps: IrisDeps = {
    clients: createIrisExClientFactory(),
    fingerprint: tlsFingerprintProbe(),
    newId: () => `p${++n}`,
    ...over,
  };
  const h = await startArea({
    areas: { iris: IrisModule.register(deps) },
    files: files.files,
  });
  harnesses.push(h);
  return { ...h, written: files.written, deps };
}

const PROFILES_PATH = join(environment.homeDir, CONNECTIONS_FILE);

/** 화면으로 간 것, 로그, 쓴 파일 전부에 이 글자가 없다 */
function expectNowhere(h: Harness, secret: string) {
  expect(JSON.stringify(h.client.sent)).not.toContain(secret);
  expect(JSON.stringify(h.records)).not.toContain(secret);
  expect(JSON.stringify([...h.written])).not.toContain(secret);
}

describe('iris 영역 — 조립', () => {
  it('꽂으면 iris는 자리 표시가 아니고 계약의 이름이 모두 채워진다. 서비스는 전역으로 내놓는다', async () => {
    const h = await start();
    expect(h.backend.placeholders).not.toContain('iris');
    expect(h.backend.missing()).toEqual([]);
    const module = IrisModule.register(h.deps);
    expect(module.global).toBe(true);
    expect(module.exports).toHaveLength(1);
  });
});

describe('iris.saveConnection — http', () => {
  it('토큰은 SecretStore로만 간다: 응답·이벤트·로그·프로필 파일에 없다', async () => {
    const server = await fake();
    const h = await start();
    const result = resultOf(
      await h.call('iris.saveConnection', {
        name: '집 Iris',
        url: `${server.url}/`,
        token: TOKEN,
      })
    );
    expect(result).toEqual({
      saved: true,
      connection: {
        profileId: 'p1',
        name: '집 Iris',
        kind: 'remote',
        origin: new URL(server.url).host,
        state: 'connected',
        serverName: 'Iris-EX',
        serverVersion: '0.1.0',
        botId: BOT_ID,
        realtimeMode: 'inotify',
        features: [],
        systemEvents: false,
      },
    });
    expect(await h.secrets.get(tokenSecretOf('p1'))).toBe(TOKEN);
    expect(JSON.parse(h.written.get(PROFILES_PATH) as string)).toEqual({
      profiles: [
        {
          id: 'p1',
          name: '집 Iris',
          kind: 'remote',
          url: server.url,
          tokenSecret: 'iris.p1.token',
        },
      ],
    });
    // 이 뒤의 호출들도 토큰을 내보내지 않는다
    await h.call('iris.connections');
    await h.call('iris.rooms', { profileId: 'p1' });
    expectNowhere(h, TOKEN);
    // 토큰은 Authorization 머리글로만 갔다
    expect(server.requests.every((r) => r.auth === `Bearer ${TOKEN}`)).toBe(
      true
    );
  });

  it('클라이언트 오류 글에 토큰이 들어 있어도 로그에는 ***로 남는다', async () => {
    const server = await fake();
    const leaky: IrisExClientFactory = {
      create: (connection) => ({
        ...createIrisExClientFactory().create(connection, 'studio'),
        info: () => Promise.reject(new Error(`boom token=${connection.token}`)),
      }),
    };
    const h = await start({ clients: leaky });
    const result = resultOf(
      await h.call('iris.saveConnection', {
        name: 'x',
        url: server.url,
        token: TOKEN,
      })
    );
    expect(result).toMatchObject({ connection: { state: 'unreachable' } });
    const warned = h.records.find(
      (r) => r.message === 'Iris-EX에 연결하지 못했습니다'
    );
    expect(JSON.stringify(warned?.fields)).toContain('token=***');
    expectNowhere(h, TOKEN);
  });

  it('profileId를 주지 않으면 겹치지 않는 새 id를 짓는다', async () => {
    const h = await start({ newId: undefined });
    const ids = [];
    for (const name of ['a', 'b']) {
      const result = resultOf(
        await h.call('iris.saveConnection', { name, url: 'http://127.0.0.1:1' })
      ) as { connection: { profileId: string } };
      ids.push(result.connection.profileId);
    }
    expect(ids[0]).toMatch(/^[a-z0-9][a-z0-9-]{11}$/);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('토큰이 틀리면 unauthorized, 없으면 저장은 하되 unauthorized', async () => {
    const server = await fake();
    const h = await start();
    expect(
      resultOf(
        await h.call('iris.saveConnection', {
          name: 'a',
          url: server.url,
          token: 'wrong-token',
        })
      )
    ).toMatchObject({ saved: true, connection: { state: 'unauthorized' } });
    expect(
      resultOf(
        await h.call('iris.saveConnection', { name: 'b', url: server.url })
      )
    ).toMatchObject({ saved: true, connection: { state: 'unauthorized' } });
    expect(await h.secrets.get(tokenSecretOf('p2'))).toBeUndefined();
  });

  it('닿지 않으면 unreachable', async () => {
    const h = await start();
    expect(
      resultOf(
        await h.call('iris.saveConnection', {
          name: 'a',
          url: 'http://127.0.0.1:1',
          token: 'some-long-token-value',
        })
      )
    ).toMatchObject({
      connection: { state: 'unreachable', origin: '127.0.0.1:1' },
    });
  });

  it('설정을 읽지 못하면 systemEvents 없이 connected이고 경고만 남긴다', async () => {
    const server = await fake({ 'GET /config': () => ({ status: 500 }) });
    const h = await start();
    const result = resultOf(
      await h.call('iris.saveConnection', {
        name: 'a',
        url: server.url,
        token: TOKEN,
      })
    ) as { connection: Record<string, unknown> };
    expect(result.connection.state).toBe('connected');
    expect(result.connection).not.toHaveProperty('systemEvents');
    expect(
      h.records.some((r) => r.message === 'Iris-EX 설정을 읽지 못했습니다')
    ).toBe(true);
  });

  it('봇 ID가 아직 없으면(빈 값) botId를 넣지 않는다', async () => {
    const server = await fake({
      'GET /ex/info': () => ({
        json: { name: 'Iris-EX', version: '0.1.0', bot_id: null, realtime: {} },
      }),
    });
    const h = await start();
    const result = resultOf(
      await h.call('iris.saveConnection', {
        name: 'a',
        url: server.url,
        token: TOKEN,
      })
    ) as { connection: Record<string, unknown> };
    expect(result.connection).not.toHaveProperty('botId');
  });

  it('잘못된 주소·지문은 input 오류이고, 문구에 받은 값을 그대로 넣지 않는다', async () => {
    const h = await start();
    const cases = [
      'not a url',
      'ftp://127.0.0.1:3000',
      'http://user:pw@127.0.0.1:3000',
      'http://127.0.0.1:3000/?token=SECRET-IN-URL',
      'http://127.0.0.1:3000/#frag',
    ];
    for (const url of cases) {
      const error = errorOf(
        await h.call('iris.saveConnection', { name: 'a', url })
      );
      expect(error.code).toBe('input');
      expect(error.message).not.toContain('SECRET-IN-URL');
    }
    expect(
      errorOf(
        await h.call('iris.saveConnection', {
          name: 'a',
          url: 'http://127.0.0.1:3000',
          tlsFingerprint: 'AB'.repeat(32),
        })
      )
    ).toEqual({ code: 'input', message: IRIS_MESSAGES.fingerprintOnHttp });
    expect(
      errorOf(
        await h.call('iris.saveConnection', {
          name: 'a',
          url: 'https://127.0.0.1:3000',
          tlsFingerprint: 'zz',
        })
      ).code
    ).toBe('input');
    expect(
      errorOf(
        await h.call('iris.saveConnection', {
          profileId: 'nope',
          name: 'a',
          url: 'http://127.0.0.1:3000',
        })
      )
    ).toEqual({ code: 'input', message: IRIS_MESSAGES.noProfile });
    expect(h.written.has(PROFILES_PATH)).toBe(false);
  });

  it('profileId로 고치면 같은 프로필을 바꾸고, 토큰을 주지 않으면 있던 토큰을 그대로 쓴다', async () => {
    const server = await fake();
    const h = await start();
    await h.call('iris.saveConnection', {
      name: 'a',
      url: server.url,
      token: TOKEN,
    });
    await h.call('iris.saveConnection', {
      name: 'other',
      url: 'http://127.0.0.1:1',
    });
    const result = resultOf(
      await h.call('iris.saveConnection', {
        profileId: 'p1',
        name: '새 이름',
        url: server.url,
      })
    );
    expect(result).toMatchObject({
      saved: true,
      connection: { profileId: 'p1', name: '새 이름', state: 'connected' },
    });
    const saved = JSON.parse(h.written.get(PROFILES_PATH) as string);
    expect(saved.profiles.map((p: { name: string }) => p.name)).toEqual([
      '새 이름',
      'other',
    ]);
  });

  it('주소를 다른 곳(호스트·포트·방식)으로 바꾸면서 토큰을 주지 않으면 저장하지 않는다 — 저장된 토큰을 새 곳으로 보내지 않는다', async () => {
    const server = await fake();
    const moved = await fake();
    const h = await start();
    await h.call('iris.saveConnection', {
      name: 'a',
      url: server.url,
      token: TOKEN,
    });
    expect(
      errorOf(
        await h.call('iris.saveConnection', {
          profileId: 'p1',
          name: 'a',
          url: moved.url,
        })
      )
    ).toEqual({ code: 'input', message: IRIS_MESSAGES.tokenForNewOrigin });
    expect(moved.requests).toEqual([]);
    // 같은 곳의 다른 경로는 괜찮고, 토큰을 다시 주면 옮길 수 있다
    resultOf(
      await h.call('iris.saveConnection', {
        profileId: 'p1',
        name: 'a',
        url: `${server.url}/`,
      })
    );
    expect(
      resultOf(
        await h.call('iris.saveConnection', {
          profileId: 'p1',
          name: 'a',
          url: moved.url,
          token: TOKEN,
        })
      )
    ).toMatchObject({ saved: true, connection: { state: 'connected' } });
  });

  it('새 토큰이 이름·주소에 들어 있으면 아무것도 쓰지 않는다', async () => {
    const server = await fake();
    const h = await start();
    for (const params of [
      { name: `집 ${TOKEN}`, url: server.url, token: TOKEN },
      { name: '집', url: `${server.url}/${TOKEN}`, token: TOKEN },
    ]) {
      expect(errorOf(await h.call('iris.saveConnection', params))).toEqual({
        code: 'input',
        message: IRIS_MESSAGES.tokenInField,
      });
    }
    expect(h.written.has(PROFILES_PATH)).toBe(false);
    expect(await h.secrets.list()).toEqual([]);
    expectNowhere(h, TOKEN);
  });

  it('겹쳐 온 저장은 하나씩 한다 (주소와 토큰이 어긋나지 않는다)', async () => {
    const server = await fake();
    const other = await fake();
    const h = await start();
    await h.call('iris.saveConnection', {
      name: 'a',
      url: server.url,
      token: TOKEN,
    });
    const sets: string[] = [];
    const set = h.secrets.set.bind(h.secrets);
    h.secrets.set = async (name, value) => {
      sets.push(`start:${value}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      await set(name, value);
      sets.push(`end:${value}`);
    };
    const [first, second] = await Promise.all([
      h.call('iris.saveConnection', {
        profileId: 'p1',
        name: 'a',
        url: other.url,
        token: 'token-two-2222',
      }),
      h.call('iris.saveConnection', {
        profileId: 'p1',
        name: 'a',
        url: server.url,
        token: TOKEN,
      }),
    ]);
    resultOf(first);
    resultOf(second);
    expect(sets).toEqual([
      'start:token-two-2222',
      'end:token-two-2222',
      `start:${TOKEN}`,
      `end:${TOKEN}`,
    ]);
    const saved = JSON.parse(h.written.get(PROFILES_PATH) as string);
    expect(saved.profiles[0].url).toBe(server.url);
    expect(await h.secrets.get(tokenSecretOf('p1'))).toBe(TOKEN);
  });

  it(`프로필은 ${MAX_PROFILES}개까지`, async () => {
    const files = memoryFiles();
    files.written.set(
      PROFILES_PATH,
      JSON.stringify({
        profiles: Array.from({ length: MAX_PROFILES }, (_, i) => ({
          id: `q${i}`,
          name: `n${i}`,
          kind: 'remote',
          url: 'http://127.0.0.1:1',
          tokenSecret: `iris.q${i}.token`,
        })),
      })
    );
    const h = await start({}, files);
    expect(
      errorOf(
        await h.call('iris.saveConnection', {
          name: 'a',
          url: 'http://127.0.0.1:1',
        })
      )
    ).toEqual({ code: 'input', message: IRIS_MESSAGES.tooMany });
    // 있는 것을 고치는 것은 된다
    expect(
      resultOf(
        await h.call('iris.saveConnection', {
          profileId: 'q0',
          name: 'b',
          url: 'http://127.0.0.1:1',
        })
      )
    ).toMatchObject({ saved: true });
  });
});

describe('iris.saveConnection — https는 지문을 고정한다', () => {
  it('지문이 없으면 저장하지 않고 지문을 돌려준다. 그때 토큰을 보내지 않는다', async () => {
    const cert = createSelfSignedCert();
    const server = await fake({}, cert);
    const h = await start();
    const result = resultOf(
      await h.call('iris.saveConnection', {
        name: 'tls',
        url: server.url,
        token: TOKEN,
      })
    );
    expect(result).toEqual({
      saved: false,
      confirmFingerprint: cert.fingerprint256,
    });
    expect(server.requests).toEqual([]);
    expect(h.written.has(PROFILES_PATH)).toBe(false);
    expect(await h.secrets.list()).toEqual([]);

    // 확인받은 지문으로 다시: 고정 연결로 connected
    const saved = resultOf(
      await h.call('iris.saveConnection', {
        name: 'tls',
        url: server.url,
        token: TOKEN,
        tlsFingerprint: cert.fingerprint256.replaceAll(':', '').toLowerCase(),
      })
    );
    expect(saved).toMatchObject({
      saved: true,
      connection: { profileId: 'p1', state: 'connected' },
    });
    const profile = JSON.parse(h.written.get(PROFILES_PATH) as string)
      .profiles[0];
    expect(profile.tlsFingerprint).toBe(cert.fingerprint256);

    // 같은 주소로 고칠 때는 지문을 다시 묻지 않는다
    expect(
      resultOf(
        await h.call('iris.saveConnection', {
          profileId: 'p1',
          name: '이름만',
          url: server.url,
        })
      )
    ).toMatchObject({ saved: true, connection: { state: 'connected' } });
    // 주소가 바뀌면 다시 묻는다
    expect(
      resultOf(
        await h.call('iris.saveConnection', {
          profileId: 'p1',
          name: '이름만',
          url: `${server.url}/sub`,
        })
      )
    ).toEqual({ saved: false, confirmFingerprint: cert.fingerprint256 });
    expectNowhere(h, TOKEN);
  });

  it('지문이 다르면 tls-mismatch (요청을 보내지 않는다)', async () => {
    const server = await fake({}, createSelfSignedCert());
    const h = await start();
    const result = resultOf(
      await h.call('iris.saveConnection', {
        name: 'tls',
        url: server.url,
        token: TOKEN,
        tlsFingerprint: 'AB'.repeat(32),
      })
    );
    expect(result).toMatchObject({ connection: { state: 'tls-mismatch' } });
    expect(server.requests).toEqual([]);
  });

  it('인증서를 읽지 못하면 iris 오류', async () => {
    const h = await start();
    const error = errorOf(
      await h.call('iris.saveConnection', {
        name: 'x',
        url: 'https://127.0.0.1:1',
      })
    );
    expect(error.code).toBe('iris');
  });
});

describe('iris.connections', () => {
  it('저장한 프로필마다 지금 상태', async () => {
    const server = await fake();
    const h = await start();
    expect(resultOf(await h.call('iris.connections'))).toEqual({
      connections: [],
    });
    await h.call('iris.saveConnection', {
      name: 'a',
      url: server.url,
      token: TOKEN,
    });
    await h.call('iris.saveConnection', {
      name: 'b',
      url: 'http://127.0.0.1:1',
    });
    const result = resultOf(await h.call('iris.connections')) as {
      connections: { name: string; state: string }[];
    };
    expect(result.connections.map((c) => [c.name, c.state])).toEqual([
      ['a', 'connected'],
      ['b', 'unreachable'],
    ]);
  });
});

async function connected(routes: Record<string, RouteHandler> = {}) {
  const server = await fake(routes);
  const h = await start();
  await h.call('iris.saveConnection', {
    name: 'a',
    url: server.url,
    token: TOKEN,
  });
  return { server, h };
}

describe('iris.rooms · iris.members', () => {
  it('방: ID 모양이 아닌 것은 버리고, 빈 시각은 넣지 않고, 이름은 자른다', async () => {
    const { h } = await connected({
      'GET /rooms': () => ({
        raw: `{"rooms":[{"id":${ROOM},"name":"우리 팀","updated_at":"1796551234"},{"id":"x","name":"bad"},{"id":"18400000000000002","name":"${'긴'.repeat(150)}","updated_at":null}]}`,
      }),
    });
    const result = resultOf(await h.call('iris.rooms', { profileId: 'p1' }));
    expect(result).toEqual({
      rooms: [
        { id: ROOM, name: '우리 팀', updatedAt: '1796551234' },
        { id: '18400000000000002', name: '긴'.repeat(100) },
      ],
    });
  });

  it('멤버: 프로필 사진 주소는 응답에 없다', async () => {
    const { h, server } = await connected();
    const frameOut = await h.call('iris.members', {
      profileId: 'p1',
      roomId: ROOM,
    });
    expect(resultOf(frameOut)).toEqual({
      members: [
        { userId: '400000001', nickname: '홍길동' },
        { userId: BOT_ID, nickname: '봇'.repeat(100) },
      ],
    });
    expect(JSON.stringify(h.client.sent)).not.toContain('kakaocdn');
    expect(server.requests.at(-1)?.path).toBe(`/room/${ROOM}/members`);
  });

  it('알 수 없는 프로필은 input, Iris-EX 오류는 iris', async () => {
    const { h, server } = await connected();
    expect(errorOf(await h.call('iris.rooms', { profileId: 'nope' }))).toEqual({
      code: 'input',
      message: IRIS_MESSAGES.noProfile,
    });
    server.state.routes['GET /rooms'] = () => ({ status: 500 });
    expect(errorOf(await h.call('iris.rooms', { profileId: 'p1' })).code).toBe(
      'iris'
    );
  });
});

/** /ex/info 가 이 버전을 알리는 Iris-EX (send·member_events 는 0.2·0.3 에만) */
function infoOf(
  version: string,
  extra: Record<string, unknown> = {}
): RouteHandler {
  return () => ({
    json: {
      name: 'Iris-EX',
      version,
      auth: { enabled: true, source: 'file' },
      tls: { enabled: false },
      bot_id: BOT_ID,
      realtime: { mode: 'inotify', active: true },
      ...extra,
    },
  });
}

describe('Iris-EX 0.2·0.3 기능 — 버전으로 판단', () => {
  it('연결 상태에 기능·텍스트 답장 상태·닉네임 변경 이벤트 여부를 싣는다', async () => {
    const { h } = await connected({
      'GET /ex/info': infoOf('0.3.0', {
        send: {
          text: { status: 'degraded' },
          media: { status: 'ok' },
          queue_length: 0,
        },
        member_events: { enabled: false, running: false, events: 0 },
      }),
    });
    const { connections } = resultOf(
      await h.call('iris.connections', {})
    ) as MethodOutput<'iris.connections'>;
    expect(connections[0]).toMatchObject({
      serverVersion: '0.3.0',
      features: [...IRIS_EX_FEATURES],
      textReply: 'degraded',
      memberEvents: false,
    });
  });

  it('기능이 없는 판이면 input 오류로 필요한 판을 알리고 Iris-EX 의 새 경로를 부르지 않는다', async () => {
    const { h, server } = await connected();
    const calls: [string, Record<string, unknown>, string][] = [
      ['iris.allRooms', { profileId: 'p1' }, '0.3.0'],
      ['iris.setMemberEvents', { profileId: 'p1', enable: true }, '0.3.0'],
      ['iris.members', { profileId: 'p1', roomId: ROOM, roles: true }, '0.3.0'],
      ['iris.daemonLogs', { profileId: 'p1' }, '0.2.0'],
    ];
    for (const [name, params, since] of calls) {
      const error = errorOf(
        await h.call(name as 'iris.allRooms', params as never)
      );
      expect(error.code).toBe('input');
      expect(error.message).toBe(IRIS_MESSAGES.needsVersion(since));
    }
    expect(
      server.requests.filter(
        (r) =>
          r.path.startsWith('/ex/logs') ||
          r.path.startsWith('/config/') ||
          r.path.startsWith('/room/') ||
          'all' in r.query
      )
    ).toEqual([]);
  });

  it('판은 맞아도 클라이언트에 그 메서드가 없으면(선택 메서드) 같은 input 오류로 거절한다', async () => {
    const server = await fake({ 'GET /ex/info': infoOf('0.3.0') });
    const real = createIrisExClientFactory();
    const h = await start({
      clients: {
        create: (connection, policy) => ({
          ...real.create(connection, policy),
          allRooms: undefined,
          setMemberEvents: undefined,
          exLogs: undefined,
        }),
      },
    });
    await h.call('iris.saveConnection', {
      name: 'a',
      url: server.url,
      token: TOKEN,
    });
    const calls: [string, Record<string, unknown>, string][] = [
      ['iris.allRooms', { profileId: 'p1' }, '0.3.0'],
      ['iris.setMemberEvents', { profileId: 'p1', enable: true }, '0.3.0'],
      ['iris.daemonLogs', { profileId: 'p1' }, '0.2.0'],
    ];
    for (const [name, params, since] of calls) {
      const error = errorOf(
        await h.call(name as 'iris.allRooms', params as never)
      );
      expect(error.code).toBe('input');
      expect(error.message).toBe(IRIS_MESSAGES.needsVersion(since));
    }
  });

  it('전체 방 목록: ?all=true 한 페이지, type·memberCount·nextCursor', async () => {
    const { h, server } = await connected({
      'GET /ex/info': infoOf('0.3.0'),
      'GET /rooms': () => ({
        raw: `{"rooms":[{"id":${ROOM},"name":"팀","updated_at":"1796551234","type":"OM","member_count":12},{"id":"x","name":"bad"},{"id":"18400000000000002","name":"조용한 방","updated_at":null,"type":"${'T'.repeat(60)}","member_count":null}],"next_cursor":"18400000000000002","has_more":true}`,
      }),
    });
    const page = resultOf(
      await h.call('iris.allRooms', {
        profileId: 'p1',
        cursor: '100',
        limit: 50,
      })
    );
    expect(server.requests.at(-1)?.query).toEqual({
      all: 'true',
      limit: '50',
      cursor: '100',
    });
    // 마지막 페이지(next_cursor null)와 첫 페이지(cursor 없음, limit 기본 100)
    server.state.routes['GET /rooms'] = () => ({
      json: { rooms: [], next_cursor: null, has_more: false },
    });
    expect(
      resultOf(await h.call('iris.allRooms', { profileId: 'p1' }))
    ).toEqual({ rooms: [], hasMore: false });
    expect(server.requests.at(-1)?.query).toEqual({
      all: 'true',
      limit: '100',
    });
    expect(page).toEqual({
      rooms: [
        {
          id: ROOM,
          name: '팀',
          updatedAt: '1796551234',
          type: 'OM',
          memberCount: 12,
        },
        { id: '18400000000000002', name: '조용한 방', type: 'T'.repeat(40) },
      ],
      nextCursor: '18400000000000002',
      hasMore: true,
    });
  });

  it('멤버 역할: roles:true 면 ?roles=true 로 묻고 role 을 싣는다 (없으면 빼고)', async () => {
    const { h, server } = await connected({
      'GET /ex/info': infoOf('0.3.0'),
      [`GET /room/${ROOM}/members`]: () => ({
        json: {
          payload: {
            members: [
              {
                user_id: '1',
                nickname: '방장',
                role: 'HOST',
                profile_image_url: 'https://x',
              },
              { user_id: '2', nickname: '일반', role: 'NORMAL' },
              { user_id: '3', nickname: '모름', role: null },
            ],
          },
        },
      }),
    });
    const result = resultOf(
      await h.call('iris.members', {
        profileId: 'p1',
        roomId: ROOM,
        roles: true,
      })
    );
    expect(server.requests.at(-1)?.query).toEqual({ roles: 'true' });
    expect(result).toEqual({
      members: [
        { userId: '1', nickname: '방장', role: 'HOST' },
        { userId: '2', nickname: '일반', role: 'NORMAL' },
        { userId: '3', nickname: '모름' },
      ],
    });
  });

  it('닉네임 변경 이벤트 켜기·끄기: POST /config/memberevents, 저장하지 못했으면 saved:false', async () => {
    let message = 'success';
    const { h, server } = await connected({
      'GET /ex/info': infoOf('0.3.0'),
      'POST /config/memberevents': () => ({ json: { success: true, message } }),
    });
    expect(
      resultOf(
        await h.call('iris.setMemberEvents', { profileId: 'p1', enable: true })
      )
    ).toEqual({ enabled: true, saved: true });
    expect(JSON.parse(server.requests.at(-1)?.body ?? '')).toEqual({
      enable: true,
    });
    message = 'applied (not saved)';
    expect(
      resultOf(
        await h.call('iris.setMemberEvents', { profileId: 'p1', enable: false })
      )
    ).toEqual({ enabled: false, saved: false });
  });

  it('데몬 로그: since·limit 로 읽고, 줄은 2,000자로 자른다', async () => {
    const { h, server } = await connected({
      'GET /ex/info': infoOf('0.2.0'),
      'GET /ex/logs': () => ({
        json: {
          entries: [
            { seq: 5, time_ms: 1796551234567, level: 'INFO', message: '시작' },
            {
              seq: 6,
              time_ms: 1796551234568,
              level: 'ERROR',
              message: '가'.repeat(2500),
            },
          ],
          next: 6,
          more: false,
          gap: true,
        },
      }),
    });
    const logs = resultOf(
      await h.call('iris.daemonLogs', { profileId: 'p1', since: 4 })
    ) as MethodOutput<'iris.daemonLogs'>;
    expect(server.requests.at(-1)?.query).toEqual({ since: '4', limit: '200' });
    expect(logs.entries[0]).toEqual({
      seq: 5,
      atMs: 1796551234567,
      level: 'INFO',
      message: '시작',
    });
    expect(Array.from(logs.entries[1]?.message ?? '').length).toBe(2000);
    expect(logs).toMatchObject({ next: 6, more: false, gap: true });
    // since 없이 처음부터. 숫자가 아닌·음수 seq 는 0 으로
    server.state.routes['GET /ex/logs'] = () => ({
      json: {
        entries: [{ seq: -1, time_ms: 1.5, level: 'INFO', message: '' }],
        next: 'x',
      },
    });
    expect(
      resultOf(await h.call('iris.daemonLogs', { profileId: 'p1' }))
    ).toEqual({
      entries: [{ seq: 0, atMs: 0, level: 'INFO', message: '' }],
      next: 0,
      more: false,
      gap: false,
    });
    expect(server.requests.at(-1)?.query).toEqual({ limit: '200' });
  });
});

describe('계약과 core 의 이름', () => {
  it('계약의 기능 이름·역할은 core 의 것과 같다 (화면이 받는 이름과 판단하는 이름이 어긋나지 않게)', () => {
    expect([...IRIS_EX_FEATURE_NAMES]).toEqual([...IRIS_EX_FEATURES]);
    expect([...MEMBER_ROLES]).toEqual([...IRIS_MEMBER_ROLES]);
  });
});

describe('iris.recentMessages', () => {
  it('글은 2,000자로 자르고, 계약의 필드만, 봇 자신의 것은 mine', async () => {
    const { h, server } = await connected();
    const result = resultOf(
      await h.call('iris.recentMessages', { profileId: 'p1', roomId: ROOM })
    ) as { messages: Record<string, unknown>[] };
    expect(server.requests.at(-1)?.query).toEqual({ limit: '30' });
    expect(result.messages).toHaveLength(4);
    expect(result.messages[0]).toEqual({
      id: '11',
      roomId: ROOM,
      senderId: '400000001',
      senderName: '홍길동',
      text: '안녕',
      typeName: 'text',
      atMs: 1796551234000,
      mine: false,
    });
    expect(result.messages[1]).toMatchObject({
      mine: true,
      atMs: 0,
      text: 'a'.repeat(MAX_TEXT_CHARS),
    });
    expect(result.messages[2]).toMatchObject({ typeName: 'photo' });
    expect(result.messages[3]).toMatchObject({ mine: true });
    expectNowhere(h, TOKEN);
  });

  it('limit를 넘기고, 봇 ID를 모르면 extension.is_mine으로만 mine', async () => {
    const server = await fake();
    const h = await start();
    await h.call('iris.saveConnection', {
      name: 'a',
      url: server.url,
      token: TOKEN,
    });
    // 저장할 때 알게 된 봇 ID 를 지우려고 다시 저장 (그 사이 /ex/info 가 실패)
    server.state.routes['GET /ex/info'] = () => ({ status: 500 });
    await h.call('iris.saveConnection', {
      profileId: 'p1',
      name: 'a',
      url: server.url,
    });
    const result = resultOf(
      await h.call('iris.recentMessages', {
        profileId: 'p1',
        roomId: ROOM,
        limit: 5,
      })
    ) as { messages: { mine: boolean }[] };
    expect(server.requests.at(-1)?.query).toEqual({ limit: '5' });
    expect(result.messages.map((m) => m.mine)).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });
});

describe('iris.message', () => {
  it('실시간 메시지를 요약해서 보내고, 구독을 끊으면 /ws 연결도 닫는다', async () => {
    const { h, server } = await connected();
    const id = await h.subscribe('iris.message', { profileId: 'p1' });
    await server.waitWs();
    expect(server.wsClients).toBe(1);
    server.broadcast(frame({ id: '21', msg: '실시간' }));
    server.broadcast(frame({ id: 'bad' }));
    server.broadcast(frame({ id: '22', user: BOT_ID }));
    await h.until(() => h.events(id).length === 2);
    expect(h.events(id)).toMatchObject([
      { id: '21', text: '실시간', mine: false },
      { id: '22', mine: true },
    ]);
    h.unsubscribe(id);
    await h.until(() => server.wsClients === 0);
    expect(h.ended(id)).toBeUndefined();
  });

  it('포트가 닫혀도 /ws를 닫는다', async () => {
    const { h, server } = await connected();
    await h.subscribe('iris.message', { profileId: 'p1' });
    await server.waitWs();
    h.client.close();
    await h.until(() => server.wsClients === 0);
  });

  it('Iris-EX 쪽에서 끊기면 iris 오류로 끝난다', async () => {
    const { h, server } = await connected();
    const id = await h.subscribe('iris.message', { profileId: 'p1' });
    await server.waitWs();
    server.dropWs();
    await h.until(() => h.ended(id) !== undefined);
    expect(h.ended(id)).toEqual({
      t: 'end',
      id,
      error: { code: 'iris', message: IRIS_MESSAGES.wsClosed },
    });
  });

  it('알 수 없는 프로필이면 input 오류로 끝난다', async () => {
    const h = await start();
    const id = await h.subscribe('iris.message', { profileId: 'nope' });
    await h.until(() => h.ended(id) !== undefined);
    expect(h.ended(id)).toMatchObject({ error: { code: 'input' } });
  });

  it('붙기 전에 끊으면 /ws를 열지 않는다', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const server = await fake();
    const h = await start();
    // 봇 ID 를 모르게 저장 (/ex/info 실패) → 구독이 /ex/info 를 다시 묻는다
    server.state.routes['GET /ex/info'] = () => ({ status: 500 });
    await h.call('iris.saveConnection', {
      name: 'a',
      url: server.url,
      token: TOKEN,
    });
    server.state.routes['GET /ex/info'] = async () => {
      await hold;
      return { json: { bot_id: BOT_ID } };
    };
    const id = await h.subscribe('iris.message', { profileId: 'p1' });
    h.unsubscribe(id);
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.requests.some((r) => r.method === 'WS')).toBe(false);
  });
});
