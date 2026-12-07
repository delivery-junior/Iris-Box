// runtime.up 뒤 이 앱이 띄운 인스턴스를 iris 의 'local' 접속 정보로 등록하는 것.
// 가짜 드라이버 + 127.0.0.1 의 가짜 Iris-EX(testkit) + 진짜 core 클라이언트. 진짜 docker·카카오톡에는 닿지 않는다.
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createIrisExClientFactory } from '@iris-box/core/iris';
import {
  TOKEN,
  defaultRoutes,
  startFakeIris,
  type FakeIrisServer,
} from '@iris-box/testkit';
import {
  CONNECTIONS_FILE,
  IrisModule,
  LOCAL_PROFILE_ID,
  LOCAL_PROFILE_NAME,
  MAX_PROFILES,
  tlsFingerprintProbe,
  tokenSecretOf,
} from '@iris-box/backend/iris';
import {
  RuntimeModule,
  type LocalInstance,
  type RuntimeDeps,
} from '@iris-box/backend/runtime';
import type { BackendOptions } from '@iris-box/backend';
import { environment, memoryFiles } from '../memory-port.ts';
import {
  READY,
  fakeArtifacts,
  fakeDriver,
  fakeScreen,
  fakeSelector,
  type FakeDriver,
} from './fakes.ts';
import { resultOf, startArea, type Harness } from './harness.ts';

const servers: FakeIrisServer[] = [];
const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.backend.close();
  for (const server of servers.splice(0)) await server.close();
});

const PROFILES_PATH = join(environment.homeDir, CONNECTIONS_FILE);
const SECRET = tokenSecretOf(LOCAL_PROFILE_ID);

interface FakeInstance extends LocalInstance {
  calls: number;
}

function instance(
  token = TOKEN,
  log?: string[],
  failWith?: unknown
): FakeInstance {
  const value: FakeInstance = {
    calls: 0,
    async ensure() {
      value.calls++;
      log?.push('ensure');
      if (failWith) throw failWith;
      return token;
    },
  };
  return value;
}

async function iris() {
  const server = await startFakeIris({
    routes: defaultRoutes({
      'GET /config': () => ({ json: { include_system_events: true } }),
    }),
  });
  servers.push(server);
  return server;
}

/** driver 의 Iris-EX 주소를 가짜 서버로, 상태 읽기를 기록 */
function driverAt(url: string, log?: string[]): FakeDriver {
  const driver = fakeDriver();
  driver.endpoints = async () => ({ irisUrl: url });
  const status = driver.status.bind(driver);
  driver.status = async () => {
    log?.push('status');
    return status();
  };
  return driver;
}

async function start(
  driver: FakeDriver,
  over: Partial<RuntimeDeps> = {},
  options: BackendOptions & { withIris?: boolean } = {}
) {
  const { withIris = true, ...rest } = options;
  const deps: RuntimeDeps = {
    selector: fakeSelector(driver),
    artifacts: fakeArtifacts(),
    screen: fakeScreen(),
    ...over,
  };
  const h = await startArea({
    areas: {
      runtime: RuntimeModule.register(deps),
      ...(withIris
        ? {
            iris: IrisModule.register({
              clients: createIrisExClientFactory(),
              fingerprint: tlsFingerprintProbe(),
            }),
          }
        : {}),
    },
    ...rest,
  });
  harnesses.push(h);
  return h;
}

function connections(h: Harness) {
  return h
    .call('iris.connections')
    .then(
      (frame) =>
        (resultOf(frame) as { connections: Record<string, unknown>[] })
          .connections
    );
}

describe("runtime.up → 'local' 연결 정보", () => {
  it('드라이버를 처음 쓰기 전에 설정을 마련하고, 켠 뒤 토큰은 SecretStore로만 둔다', async () => {
    const server = await iris();
    const order: string[] = [];
    const local = instance(TOKEN, order);
    const files = memoryFiles();
    const h = await start(
      driverAt(server.url, order),
      { instance: local },
      { files: files.files }
    );

    expect(resultOf(await h.call('runtime.up'))).toMatchObject({
      phase: 'ready',
    });
    // 설정 마련이 상태 읽기보다 먼저
    expect(order.slice(0, 2)).toEqual(['ensure', 'status']);
    expect(await h.secrets.get(SECRET)).toBe(TOKEN);
    expect(JSON.parse(files.written.get(PROFILES_PATH) as string)).toEqual({
      profiles: [
        {
          id: LOCAL_PROFILE_ID,
          name: LOCAL_PROFILE_NAME,
          kind: 'local',
          url: server.url,
          tokenSecret: SECRET,
        },
      ],
    });
    expect(await connections(h)).toEqual([
      expect.objectContaining({
        profileId: LOCAL_PROFILE_ID,
        kind: 'local',
        state: 'connected',
        systemEvents: true,
      }),
    ]);
    // 가짜 Iris-EX 가 받은 토큰이 이 값이다 (안드로이드에 넣은 값과 같은 것)
    expect(
      server.requests.length > 0 &&
        server.requests.every((r) => r.auth === `Bearer ${TOKEN}`)
    ).toBe(true);
    // 화면으로 간 것·로그·쓴 파일 어디에도 토큰이 없다
    expect(JSON.stringify(h.client.sent)).not.toContain(TOKEN);
    expect(JSON.stringify(h.records)).not.toContain(TOKEN);
    expect(JSON.stringify([...files.written])).not.toContain(TOKEN);
  });

  it('이미 켜져 있어도 등록하고, 바뀐 것이 없으면 다시 쓰지 않는다. 사용자가 바꾼 이름은 둔다', async () => {
    const server = await iris();
    const driver = driverAt(server.url);
    driver.current = READY;
    const local = instance();
    const files = memoryFiles();
    const h = await start(driver, { instance: local }, { files: files.files });

    await h.call('runtime.up');
    expect(driver.calls).not.toContain('up');
    expect(await h.secrets.get(SECRET)).toBe(TOKEN);

    // 사용자가 이름을 바꾼다 (토큰은 다시 주지 않는다)
    resultOf(
      await h.call('iris.saveConnection', {
        profileId: LOCAL_PROFILE_ID,
        name: '내 노트북',
        url: server.url,
      })
    );
    const before = files.written.get(PROFILES_PATH);
    const sets: string[] = [];
    const set = h.secrets.set.bind(h.secrets);
    h.secrets.set = async (name, value) => {
      sets.push(name);
      return set(name, value);
    };
    await h.call('runtime.up');
    expect(files.written.get(PROFILES_PATH)).toBe(before);
    expect(sets).toEqual([]);
    expect(await connections(h)).toEqual([
      expect.objectContaining({ name: '내 노트북', kind: 'local' }),
    ]);
  });

  it('주소나 토큰이 바뀌면 고쳐 쓴다', async () => {
    const server = await iris();
    const driver = driverAt(server.url);
    const files = memoryFiles();
    let token = 'old-token-123456';
    const local: LocalInstance = { ensure: async () => token };
    const h = await start(driver, { instance: local }, { files: files.files });
    // 사용자가 넣은 다른 접속 정보는 그대로 남는다
    resultOf(
      await h.call('iris.saveConnection', {
        name: '다른 곳',
        url: server.url,
        token: 'remote-token-1',
      })
    );
    await h.call('runtime.up');
    expect(await h.secrets.get(SECRET)).toBe('old-token-123456');
    await h.call('runtime.down');
    const moved = server.url.replace('127.0.0.1', 'localhost');
    driver.endpoints = async () => ({ irisUrl: moved });
    token = TOKEN;
    await h.call('runtime.up');
    const profiles = JSON.parse(files.written.get(PROFILES_PATH) as string)
      .profiles as { kind: string; url: string }[];
    expect(profiles.map((p) => [p.kind, p.url])).toEqual([
      ['remote', server.url],
      ['local', moved],
    ]);
    expect(await h.secrets.get(SECRET)).toBe(TOKEN);
  });

  it('등록에 실패해도 켜기는 성공이고, 원인은 로그에만 남는다', async () => {
    const server = await iris();
    const h = await start(driverAt(server.url), { instance: instance() });
    h.secrets.set = async () => {
      throw new Error('이 컴퓨터에서는 비밀값을 암호화해 저장할 수 없습니다.');
    };
    expect(resultOf(await h.call('runtime.up'))).toMatchObject({
      phase: 'ready',
    });
    expect(
      h.records.some(
        (r) =>
          r.level === 'warn' &&
          r.message.includes('연결 정보로 등록하지 못했습니다')
      )
    ).toBe(true);
    expect(JSON.stringify(h.client.sent)).not.toContain(TOKEN);
  });

  it(`연결 정보가 이미 ${MAX_PROFILES}개면 등록하지 않는다 (켜기는 성공)`, async () => {
    const server = await iris();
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
    const h = await start(
      driverAt(server.url),
      { instance: instance() },
      { files: files.files }
    );
    expect(resultOf(await h.call('runtime.up'))).toMatchObject({
      phase: 'ready',
    });
    expect(await h.secrets.get(SECRET)).toBeUndefined();
  });

  it('켜기에 실패하면 등록하지 않는다', async () => {
    const server = await iris();
    const driver = driverAt(server.url);
    driver.fail.up = new Error('compose');
    const h = await start(driver, { instance: instance() });
    expect(resultOf(await h.call('runtime.up'))).toMatchObject({
      phase: 'error',
    });
    expect(await h.secrets.get(SECRET)).toBeUndefined();
  });

  it('설정을 마련하지 못하면 켜기가 그 오류로 끝나고, 다음에 다시 해 본다. 점검·상태 묻기는 설정을 마련하지 않는다', async () => {
    const server = await iris();
    const { IrisBoxError } = await import('@iris-box/core');
    const local = instance(
      TOKEN,
      undefined,
      new IrisBoxError('config', '설정 폴더에 사용할 수 없습니다.')
    );
    const h = await start(driverAt(server.url), { instance: local });
    // probe·status 는 설정 없이도 된다 — 읽기만 하는 질문이 설정 파일·접속 토큰을 만들지 않는다
    resultOf(await h.call('runtime.probe'));
    expect(resultOf(await h.call('runtime.status'))).toMatchObject({
      phase: 'stopped',
    });
    expect(local.calls).toBe(0);
    const frame = await h.call('runtime.up');
    expect(frame).toMatchObject({
      ok: false,
      error: { code: 'config', message: '설정 폴더에 사용할 수 없습니다.' },
    });
    await h.call('runtime.up');
    expect(local.calls).toBe(2);
  });

  it('겹친 호출도 설정은 한 번만 마련한다 (토큰을 두 번 만들지 않는다)', async () => {
    const server = await iris();
    let calls = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const local: LocalInstance = {
      ensure: async () => {
        calls++;
        await held;
        return TOKEN;
      },
    };
    const h = await start(driverAt(server.url), { instance: local });
    // 켜기와 화면 열기가 함께 설정을 기다린다 (화면 열기는 켜지기 전이라 notReady 로 끝나도 된다)
    const both = Promise.all([
      h.call('runtime.up'),
      h.call('runtime.openScreen'),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    const [up] = await both;
    resultOf(up);
    // 설정 마련 한 번 + 켠 뒤 'local' 등록에서 같은 토큰을 한 번 더 읽는다
    expect(calls).toBe(2);
  });

  it('켠 뒤 상태를 읽지 못하면 starting에 머물지 않고 error', async () => {
    const server = await iris();
    const driver = driverAt(server.url);
    const read = driver.status;
    driver.status = async () => {
      if (driver.calls.includes('up')) throw new Error('docker gone');
      return read();
    };
    const h = await start(driver, { instance: instance() });
    expect(resultOf(await h.call('runtime.up'))).toMatchObject({
      phase: 'error',
      message:
        '안드로이드를 시작하지 못했습니다 (단계: status). 로그를 확인해 주세요.',
    });
  });

  it('설정은 한 번만 마련한다 (probe로 드라이버를 고른 뒤에도)', async () => {
    const server = await iris();
    const local = instance();
    const h = await start(driverAt(server.url), { instance: local });
    await h.call('runtime.probe');
    await h.call('runtime.status');
    expect(local.calls).toBe(0);
    resultOf(await h.call('runtime.up'));
    // 설정 마련 한 번 + 'local' 등록
    expect(local.calls).toBe(2);
    resultOf(await h.call('runtime.down'));
    await h.call('runtime.status');
    expect(local.calls).toBe(2);
  });

  it('instance가 없으면 설정을 만들지도 등록하지도 않는다', async () => {
    const server = await iris();
    const h = await start(driverAt(server.url));
    await h.call('runtime.up');
    expect(await h.secrets.list()).toEqual([]);
    expect(await connections(h)).toEqual([]);
  });

  it('iris 영역이 없으면 설정만 마련하고 등록하지 않는다', async () => {
    const server = await iris();
    const local = instance();
    const h = await start(
      driverAt(server.url),
      { instance: local },
      { withIris: false }
    );
    expect(resultOf(await h.call('runtime.up'))).toMatchObject({
      phase: 'ready',
    });
    expect(local.calls).toBe(1);
    expect(await h.secrets.list()).toEqual([]);
  });
});
