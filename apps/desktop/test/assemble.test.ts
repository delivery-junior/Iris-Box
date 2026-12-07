// backend-host/assemble.ts: 진짜 createBackend 에 진짜 구현을 꽂아 조립되는지, 비밀값이 통로로만 가는지,
// 고른 경로 표가 이어지는지. 드라이버를 부르는 호출(runtime.status 등)은 하지 않는다 — docker 를 부르지 않게.
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ServerFrame } from '@iris-box/contract';
import {
  createBackend,
  type BackendEnvironment,
  type BackendPort,
} from '@iris-box/backend';
import { IrisBoxError } from '@iris-box/core';
import type { ProcessLike } from '@iris-box/core/host';
import {
  backendOptions,
  hostApkGrants,
  localInstance,
  systemRoot,
} from '../src/backend-host/assemble.ts';
import type { HostServices } from '../src/backend-host/host.ts';
import type { SecretRequest } from '../src/backend-host/protocol.ts';

const TOKEN = 'tok-assemble-0123456789abcdef';

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-assemble-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const proc: ProcessLike = {
  env: {},
  platform: 'linux',
  arch: 'x64',
  stdout: { write: () => true },
  stderr: { write: () => true },
};

describe('systemRoot', () => {
  it('포장한 앱의 resources/iris-box 에 compose.yaml 이 있으면 거기, 없으면 저장소 최상위', () => {
    const seen: string[] = [];
    expect(
      systemRoot('/r', '/dev', (path) => {
        seen.push(path);
        return true;
      })
    ).toBe(join('/r', 'iris-box'));
    expect(seen).toEqual([join('/r', 'iris-box', 'compose.yaml')]);
    expect(systemRoot('/r', '/dev', () => false)).toBe('/dev');
    expect(systemRoot(scratch(), '/dev')).toBe('/dev');
  });
});

describe('hostApkGrants', () => {
  function services(known: Record<string, string>) {
    const consumed: string[] = [];
    return {
      consumed,
      value: {
        resolveGrant: (grant: string, kind: string) =>
          kind === 'apk' ? known[grant] : undefined,
        consumeGrant: (grant: string) => {
          consumed.push(grant);
          delete known[grant];
        },
      },
    };
  }

  it('모두 아는 표면 경로를 같은 순서로 돌려주고 쓴 표를 잊는다', () => {
    const s = services({ a: '/x/base.apk', b: '/x/split.apk' });
    const grants = hostApkGrants(s.value);
    expect(grants.take(['b', 'a'])).toEqual(['/x/split.apk', '/x/base.apk']);
    expect(s.consumed).toEqual(['b', 'a']);
    expect(grants.take(['a'])).toBeUndefined();
  });

  it('모르는 표·같은 표 두 번이면 undefined 이고 아무것도 잊지 않는다', () => {
    const s = services({ a: '/x/base.apk' });
    const grants = hostApkGrants(s.value);
    expect(grants.take(['a', 'nope'])).toBeUndefined();
    expect(grants.take(['a', 'a'])).toBeUndefined();
    expect(s.consumed).toEqual([]);
    expect(grants.take(['a'])).toEqual(['/x/base.apk']);
  });
});

describe('localInstance', () => {
  function memory(initial: Record<string, string> = {}) {
    const values = new Map(Object.entries(initial));
    const sets: string[] = [];
    const store = {
      get: async (name: string) => values.get(name),
      set: async (name: string, value: string) => {
        sets.push(name);
        values.set(name, value);
      },
      delete: async (name: string) => void values.delete(name),
      list: async () => [...values.keys()],
    };
    return { store, values, sets };
  }

  it('처음이면 토큰 없는 설정(0600)을 만들고, 토큰은 SecretStore 에만 둔다', async () => {
    const home = join(scratch(), 'home');
    const secrets = memory();
    const instance = localInstance(home, secrets.store);
    const token = await instance.ensure();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(secrets.values.get('iris.local.token')).toBe(token);
    const file = join(home, '.env');
    const text = readFileSync(file, 'utf8');
    expect(text).not.toContain('IRIS_TOKEN');
    expect(text).not.toContain(token);
    expect(text).toContain('IRIS_BOX_BIND=127.0.0.1');
    if (process.platform !== 'win32') {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    // 두 번째부터는 같은 토큰, 다시 쓰지 않는다
    expect(await instance.ensure()).toBe(token);
    expect(secrets.sets).toEqual(['iris.local.token']);
    expect(readFileSync(file, 'utf8')).toBe(text);
  });

  it('.env 에 남은 토큰은 SecretStore 로 옮기고 .env 에서는 그 줄만 지운다', async () => {
    const home = scratch();
    writeFileSync(
      join(home, '.env'),
      `IRIS_BOX_PORT=3100\nIRIS_TOKEN=${TOKEN}\nIRIS_BOX_NAME=mine\n`
    );
    const secrets = memory();
    expect(await localInstance(home, secrets.store).ensure()).toBe(TOKEN);
    expect(secrets.values.get('iris.local.token')).toBe(TOKEN);
    const text = readFileSync(join(home, '.env'), 'utf8');
    expect(text).not.toContain(TOKEN);
    expect(text).toContain('IRIS_BOX_PORT=3100');
    expect(text).toContain('IRIS_BOX_NAME=mine');
  });

  it('저장소에 이미 토큰이 있으면 그것을 쓰고, .env 의 토큰은 지운다', async () => {
    const home = scratch();
    writeFileSync(join(home, '.env'), 'IRIS_TOKEN=from-file\n');
    const secrets = memory({ 'iris.local.token': TOKEN });
    expect(await localInstance(home, secrets.store).ensure()).toBe(TOKEN);
    expect(secrets.sets).toEqual([]);
    expect(readFileSync(join(home, '.env'), 'utf8')).not.toContain('from-file');
  });

  it('겹친 호출은 같은 준비를 기다려 토큰을 한 번만 만든다 (실패하면 다음 호출이 다시 해 본다)', async () => {
    const home = scratch();
    const secrets = memory();
    let fail = true;
    const store = {
      ...secrets.store,
      set: async (name: string, value: string) => {
        if (fail) throw new IrisBoxError('config', '암호화할 수 없습니다.');
        await secrets.store.set(name, value);
      },
    };
    const newToken = vi.fn(() => `token-${newToken.mock.calls.length}`);
    const instance = localInstance(home, store, newToken);
    const failed = await Promise.allSettled([
      instance.ensure(),
      instance.ensure(),
    ]);
    expect(failed.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(newToken).toHaveBeenCalledTimes(1);
    fail = false;
    const [a, b] = await Promise.all([instance.ensure(), instance.ensure()]);
    expect(a).toBe('token-2');
    expect(b).toBe(a);
    expect(newToken).toHaveBeenCalledTimes(2);
    expect(secrets.sets).toEqual(['iris.local.token']);
  });

  it('저장소에 넣지 못하면(암호화할 수 없음) .env 의 토큰을 지우지 않고 그 오류로 끝난다', async () => {
    const home = scratch();
    writeFileSync(join(home, '.env'), `IRIS_TOKEN=${TOKEN}\n`);
    const store = {
      ...memory().store,
      set: async () => {
        throw new IrisBoxError('config', '암호화할 수 없습니다.');
      },
    };
    await expect(localInstance(home, store).ensure()).rejects.toMatchObject({
      code: 'config',
    });
    expect(readFileSync(join(home, '.env'), 'utf8')).toBe(
      `IRIS_TOKEN=${TOKEN}\n`
    );
  });
});

/** main(safeStorage) 대신 요청을 기록하고 답하는 통로 */
function fakeServices(answer: (request: SecretRequest) => Promise<unknown>) {
  const requests: SecretRequest[] = [];
  const services: HostServices = {
    requestSecret: (request) => {
      requests.push(request);
      return answer(request);
    },
    resolveGrant: () => undefined,
    consumeGrant: () => {},
  };
  return { services, requests };
}

function port() {
  const sent: ServerFrame[] = [];
  let deliver: (frame: unknown) => void = () => {};
  const value: BackendPort = {
    post: (frame) => void sent.push(frame as ServerFrame),
    onFrame: (listener) => void (deliver = listener),
    onClose: () => {},
  };
  let next = 1;
  return {
    value,
    sent,
    async call(method: string, params: unknown = {}) {
      const id = next++;
      deliver({ t: 'req', id, method, params });
      await vi.waitFor(
        () => {
          if (!sent.some((f) => f.t === 'res' && f.id === id))
            throw new Error();
        },
        { timeout: 5000, interval: 5 }
      );
      return sent.find((f) => f.t === 'res' && f.id === id) as ServerFrame & {
        t: 'res';
      };
    },
  };
}

async function assembled(answer: (request: SecretRequest) => Promise<unknown>) {
  const home = scratch();
  const environment: BackendEnvironment = {
    version: '1.2.3',
    homeDir: home,
    resourcesDir: join(home, 'resources'),
    platform: process.platform,
    arch: process.arch,
  };
  const { services, requests } = fakeServices(answer);
  const backend = await createBackend(
    environment,
    backendOptions(environment, services, { proc, root: home })
  );
  onTestFinished(() => backend.close());
  const client = port();
  backend.attach(client.value);
  return { backend, client, requests, home };
}

describe('backendOptions + createBackend', () => {
  it('runtime · iris 를 꽂아 뜨고, 접속 토큰은 비밀값 통로로만 간다', async () => {
    const stored = new Map<string, string>();
    const { backend, client, requests, home } = await assembled(
      async (request) => {
        if (request.op === 'set') stored.set(request.name, request.value);
        if (request.op === 'get') {
          const value = stored.get(request.name);
          return value === undefined ? {} : { value };
        }
        return {};
      }
    );
    expect(backend.missing()).toEqual([]);
    expect(backend.placeholders).toEqual(['studio', 'bot']);

    // 닫힌 포트: 저장은 되고 상태는 unreachable
    const saved = await client.call('iris.saveConnection', {
      name: '집',
      url: 'http://127.0.0.1:1',
      token: TOKEN,
    });
    expect(saved).toMatchObject({
      ok: true,
      result: { saved: true, connection: { state: 'unreachable' } },
    });
    const name = requests.find((r) => r.op === 'set')?.name as string;
    expect(name).toMatch(/^iris\.[a-z0-9-]+\.token$/);
    expect(stored.get(name)).toBe(TOKEN);
    expect(JSON.stringify(client.sent)).not.toContain(TOKEN);
    await backend.close();
    const logs = readFileSync(
      join(home, 'logs', readdirSync(join(home, 'logs'))[0]!),
      'utf8'
    );
    expect(logs).not.toContain(TOKEN);
    expect(
      readFileSync(join(home, 'iris-connections.json'), 'utf8')
    ).not.toContain(TOKEN);
  });

  it('main 이 비밀값을 둘 수 없다고 답하면 그 한 문장이 config 오류로 화면에 간다 (값은 없다)', async () => {
    const message = '이 컴퓨터에서는 비밀값을 암호화해 저장할 수 없습니다.';
    const { client } = await assembled(async () => {
      throw new IrisBoxError('config', message);
    });
    const failed = await client.call('iris.saveConnection', {
      name: '집',
      url: 'http://127.0.0.1:1',
      token: TOKEN,
    });
    expect(failed).toMatchObject({
      ok: false,
      error: { code: 'config', message },
    });
    expect(JSON.stringify(client.sent)).not.toContain(TOKEN);
  });
});
