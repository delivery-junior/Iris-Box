// backend-host/assemble.ts: 진짜 createBackend 에 진짜 구현을 꽂아 조립되는지, 비밀값이 통로로만 가는지,
// 고른 경로 표가 이어지는지. 드라이버를 부르는 호출(runtime.status 등)은 하지 않는다 — docker 를 부르지 않게.
import {
  mkdirSync,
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
import { bundledNode } from '@iris-box/backend/bot';
import { STUDIO_MESSAGES } from '@iris-box/backend/studio';
import {
  STUDIO_PACKAGES_DIR,
  STUDIO_RUNTIME_VERSION,
  backendOptions,
  botRunner,
  bundledNpmCli,
  hostApkGrants,
  irisChecksAllowed,
  localInstance,
  studioRuntimePackages,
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
  it('포장한 앱의 resources/iris-box에 compose.yaml이 있으면 거기, 없으면 저장소 최상위', () => {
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

describe('botRunner', () => {
  const base = {
    execPath: '/app/iris-box',
    resourcesDir: '/app/resources',
    platform: 'linux' as const,
  };
  const packagedNpm = bundledNpmCli('/app/resources');

  it('앱에 든 Electron을 Node 로(ELECTRON_RUN_AS_NODE=1), npm은 resources/npm의 npm-cli.js', () => {
    expect(packagedNpm).toBe(
      join('/app/resources', 'npm', 'bin', 'npm-cli.js')
    );
    const seen: string[] = [];
    const runner = botRunner({
      ...base,
      env: { npm_execpath: '/usr/lib/node_modules/npm/bin/npm-cli.js' },
      exists: (path) => {
        seen.push(path);
        return true;
      },
    });
    expect(seen).toEqual([packagedNpm]);
    expect(runner.kind).toBe('bundled');
    expect(runner.platform).toBe('linux');
    expect(runner.node(['dist/index.js'])).toEqual({
      cmd: '/app/iris-box',
      args: ['dist/index.js'],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    });
    expect(runner.npm(['run', 'build'])).toEqual(
      bundledNode({
        execPath: '/app/iris-box',
        npmCli: packagedNpm,
        platform: 'linux',
      }).npm(['run', 'build'])
    );
  });

  it('포장 전 실행에서 resources에 npm이 없으면 npm start의 npm-cli.js를, 그것도 아니면 resources의 자리를 쓴다', () => {
    const missing = () => false;
    const devNpm = '/usr/lib/node_modules/npm/bin/npm-cli.js';
    expect(
      botRunner({
        ...base,
        env: { npm_execpath: devNpm },
        exists: missing,
      }).npm(['ci']).args
    ).toEqual([devNpm, 'ci']);
    // npm 이 아닌 도구(npx-cli.js, pnpm 등)나 없음 → resources 의 자리 (설치 단계가 실패하고 봇 로그에 남는다)
    for (const env of [
      { npm_execpath: '/usr/lib/node_modules/npm/bin/npx-cli.js' },
      {},
    ]) {
      expect(
        botRunner({ ...base, env, exists: missing }).npm(['ci']).args
      ).toEqual([packagedNpm, 'ci']);
    }
    // 기본 exists 는 진짜 파일 시스템
    expect(botRunner({ ...base, resourcesDir: scratch(), env: {} }).kind).toBe(
      'bundled'
    );
  });

  it('nodePath를 주면 이 컴퓨터의 Node.js와 그 옆의 npm', () => {
    const runner = botRunner({
      ...base,
      env: {},
      nodePath: '/usr/local/bin/node',
    });
    expect(runner.kind).toBe('system');
    expect(runner.node(['x.js'])).toEqual({
      cmd: '/usr/local/bin/node',
      args: ['x.js'],
      env: {},
    });
    expect(runner.npm(['ci']).args).toEqual([
      join(
        '/usr/local/bin',
        '..',
        'lib',
        'node_modules',
        'npm',
        'bin',
        'npm-cli.js'
      ),
      'ci',
    ]);
  });
});

describe('STUDIO_RUNTIME_VERSION', () => {
  it('packages/studio-runtime의 판과 같다', () => {
    const pkg = JSON.parse(
      readFileSync(
        new URL(
          '../../../packages/studio-runtime/package.json',
          import.meta.url
        ),
        'utf8'
      )
    ) as { version: string };
    expect(STUDIO_RUNTIME_VERSION).toBe(pkg.version);
  });
});

/** build/studio-packages.mjs 가 만드는 모양 (내용은 가짜 바이트) */
function fakePackages(dir: string, packages: unknown = undefined): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'iris-box-studio-runtime-0.0.1.tgz'), 'runtime');
  writeFileSync(join(dir, 'iris-box-studio-core-0.0.1.tgz'), 'core');
  writeFileSync(
    join(dir, 'packages.json'),
    JSON.stringify(
      packages === undefined
        ? {
            packages: [
              {
                name: '@iris-box/studio-core',
                fileName: 'iris-box-studio-core-0.0.1.tgz',
              },
              {
                name: '@iris-box/studio-runtime',
                fileName: 'iris-box-studio-runtime-0.0.1.tgz',
              },
            ],
          }
        : packages
    )
  );
}

describe('studioRuntimePackages', () => {
  it('packages.json이 있는 첫 폴더의 묶음을 읽는다. 없으면 빈 목록', async () => {
    const root = scratch();
    const first = join(root, 'resources', STUDIO_PACKAGES_DIR);
    const second = join(root, 'dev', STUDIO_PACKAGES_DIR);
    expect(await studioRuntimePackages([first, second])()).toEqual([]);
    fakePackages(second);
    const read = await studioRuntimePackages([first, second])();
    expect(
      read.map((p) => [p.name, p.fileName, Buffer.from(p.bytes).toString()])
    ).toEqual([
      ['@iris-box/studio-core', 'iris-box-studio-core-0.0.1.tgz', 'core'],
      [
        '@iris-box/studio-runtime',
        'iris-box-studio-runtime-0.0.1.tgz',
        'runtime',
      ],
    ]);
    // 부를 때마다 다시 읽는다 — 첫 폴더가 생기면 그것을
    fakePackages(first, {
      packages: [
        {
          name: '@iris-box/studio-core',
          fileName: 'iris-box-studio-core-0.0.1.tgz',
        },
      ],
    });
    const again = await studioRuntimePackages([first, second])();
    expect(again.map((p) => p.fileName)).toEqual([
      'iris-box-studio-core-0.0.1.tgz',
    ]);
  });

  it.each([
    ['모양이 틀림', { packages: 'x' }, 'packages.json'],
    ['null', null, 'packages.json'],
    ['항목이 null', { packages: [null] }, 'undefined'],
    ['이름이 없음', { packages: [{ fileName: 'a.tgz' }] }, 'a.tgz'],
    [
      '폴더 밖을 가리킴',
      { packages: [{ name: 'n', fileName: '../x/a.tgz' }] },
      '../x/a.tgz',
    ],
    ['tgz가 아님', { packages: [{ name: 'n', fileName: 'a.txt' }] }, 'a.txt'],
    [
      '파일이 없음',
      { packages: [{ name: 'n', fileName: 'none.tgz' }] },
      'none.tgz',
    ],
  ])('packages.json이 %s이면 config 오류', async (_, manifest, what) => {
    const dir = join(scratch(), STUDIO_PACKAGES_DIR);
    fakePackages(dir, manifest);
    await expect(studioRuntimePackages([dir])()).rejects.toMatchObject({
      code: 'config',
      message: STUDIO_MESSAGES.badRuntimePackage(what),
    });
  });

  it('깨진 JSON, 폴더인 묶음도 config 오류 (날 오류를 그대로 올리지 않는다)', async () => {
    const dir = join(scratch(), STUDIO_PACKAGES_DIR);
    fakePackages(dir);
    writeFileSync(join(dir, 'packages.json'), '{');
    await expect(studioRuntimePackages([dir])()).rejects.toMatchObject({
      code: 'config',
      message: STUDIO_MESSAGES.badRuntimePackage('packages.json'),
    });
    fakePackages(dir, { packages: [{ name: 'n', fileName: 'sub.tgz' }] });
    mkdirSync(join(dir, 'sub.tgz'));
    await expect(studioRuntimePackages([dir])()).rejects.toMatchObject({
      code: 'config',
      message: STUDIO_MESSAGES.badRuntimePackage('sub.tgz'),
    });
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

  it('모르는 표·같은 표 두 번이면 undefined이고 아무것도 잊지 않는다', () => {
    const s = services({ a: '/x/base.apk' });
    const grants = hostApkGrants(s.value);
    expect(grants.take(['a', 'nope'])).toBeUndefined();
    expect(grants.take(['a', 'a'])).toBeUndefined();
    expect(s.consumed).toEqual([]);
    expect(grants.take(['a'])).toEqual(['/x/base.apk']);
  });

  it('peek 은 경로를 돌려주되 잊지 않는다 (설치 전에 버전을 볼 때)', () => {
    const s = services({ a: '/x/k.apkm' });
    const grants = hostApkGrants(s.value);
    expect(grants.peek(['a'])).toEqual(['/x/k.apkm']);
    expect(grants.peek(['a', 'a'])).toBeUndefined();
    expect(grants.peek(['nope'])).toBeUndefined();
    expect(s.consumed).toEqual([]);
    expect(grants.take(['a'])).toEqual(['/x/k.apkm']);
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

  it('처음이면 토큰 없는 설정(0600)을 만들고, 토큰은 SecretStore에만 둔다', async () => {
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

  it('.env에 남은 토큰은 SecretStore로 옮기고 .env에서는 그 줄만 지운다', async () => {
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

  it('저장소에 이미 토큰이 있으면 그것을 쓰고, .env의 토큰은 지운다', async () => {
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

  it('저장소에 넣지 못하면(암호화할 수 없음) .env의 토큰을 지우지 않고 그 오류로 끝난다', async () => {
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
function fakeServices(
  answer: (request: SecretRequest) => Promise<unknown>,
  resolveGrant: HostServices['resolveGrant'] = () => undefined
) {
  const requests: SecretRequest[] = [];
  const services: HostServices = {
    requestSecret: (request) => {
      requests.push(request);
      return answer(request);
    },
    resolveGrant,
    consumeGrant: () => {},
    stopAndroidOnShutdown: vi.fn(() => false),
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

async function assembled(
  answer: (request: SecretRequest) => Promise<unknown>,
  resolveGrant?: HostServices['resolveGrant']
) {
  const home = scratch();
  const environment: BackendEnvironment = {
    version: '1.2.3',
    homeDir: home,
    resourcesDir: join(home, 'resources'),
    platform: process.platform,
    arch: process.arch,
  };
  const { services, requests } = fakeServices(answer, resolveGrant);
  const backend = await createBackend(
    environment,
    backendOptions(environment, services, {
      proc,
      root: home,
      runner: botRunner({
        execPath: process.execPath,
        resourcesDir: environment.resourcesDir,
        platform: process.platform,
        env: {},
      }),
    })
  );
  onTestFinished(() => backend.close());
  const client = port();
  backend.attach(client.value);
  return { backend, client, requests, home, services };
}

describe('irisChecksAllowed', () => {
  it('포장한 앱이고 새 버전 확인(update.json)이 켜져 있을 때만', async () => {
    const home = scratch();
    expect(await irisChecksAllowed(home, true)()).toBe(true);
    expect(await irisChecksAllowed(home, false)()).toBe(false);
    writeFileSync(join(home, 'update.json'), '{"enabled":false}');
    expect(await irisChecksAllowed(home, true)()).toBe(false);
  });
});

describe('backendOptions + createBackend', () => {
  it('Iris-EX 업데이트 상태: 포장 전 실행은 묻지 않는다 (checks: false)', async () => {
    const { client } = await assembled(async () => ({}));
    const res = await client.call('runtime.irisExUpdate', { refresh: true });
    expect(res).toMatchObject({
      ok: true,
      result: { mode: 'notify', checks: false },
    });
  });

  it('runtime · iris · studio · bot을 꽂아 뜨고, 접속 토큰은 비밀값 통로로만 간다', async () => {
    const stored = new Map<string, string>();
    const { backend, client, requests, home, services } = await assembled(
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
    expect(backend.placeholders).toEqual([]);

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
    // 끝낼 때 안드로이드도 중지할지는 main 이 shutdown 에 실어 보낸 값으로 (runtime 영역의 stopOnShutdown)
    expect(services.stopAndroidOnShutdown).toHaveBeenCalled();
    const logs = readFileSync(
      join(home, 'logs', readdirSync(join(home, 'logs'))[0]!),
      'utf8'
    );
    expect(logs).not.toContain(TOKEN);
    expect(
      readFileSync(join(home, 'iris-connections.json'), 'utf8')
    ).not.toContain(TOKEN);
  });

  it('main이 비밀값을 둘 수 없다고 답하면 그 한 문장이 config 오류로 화면에 간다 (값은 없다)', async () => {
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

/** get · set 을 기억하는 main(safeStorage) 대신 */
function rememberingMain() {
  const stored = new Map<string, string>();
  return async (request: SecretRequest) => {
    if (request.op === 'set') stored.set(request.name, request.value);
    if (request.op === 'get') {
      const value = stored.get(request.name);
      return value === undefined ? {} : { value };
    }
    if (request.op === 'list') return { names: [...stored.keys()] };
    return {};
  };
}

describe('studio · bot 영역 (backendOptions)', () => {
  it('폴더 고르기 표(project-dir)로 프로젝트를 만들고, 프로젝트 표·허용 주소 확인은 설정 폴더에 남는다', async () => {
    const dir = join(scratch(), 'my-bot');
    mkdirSync(dir);
    const kinds: string[] = [];
    const { client, home } = await assembled(
      rememberingMain(),
      (grant, kind) => {
        kinds.push(kind);
        return grant === 'g1' && kind === 'project-dir' ? dir : undefined;
      }
    );
    // 모르는 표는 만들지 않는다
    expect(
      await client.call('studio.createProject', {
        dir: 'nope',
        name: '봇',
        connectionProfile: 'local',
      })
    ).toMatchObject({ ok: false });
    const created = await client.call('studio.createProject', {
      dir: 'g1',
      name: '우리 방 봇',
      connectionProfile: 'local',
    });
    expect(created).toMatchObject({ ok: true });
    expect(kinds).toEqual(['project-dir', 'project-dir']);
    const { projectId } = (created as { result: { projectId: string } }).result;
    const registry = JSON.parse(
      readFileSync(join(home, 'studio-projects.json'), 'utf8')
    ) as { projects: { id: string; dir: string }[] };
    expect(registry.projects).toEqual([{ id: projectId, dir }]);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies['@iris-box/studio-runtime']).toBe(
      STUDIO_RUNTIME_VERSION
    );
    // 허용 주소: 저장 → 확인 → <설정 폴더>/studio-allowed-hosts.json
    const opened = (await client.call('studio.project', { projectId })) as {
      result: { project: Record<string, unknown> };
    };
    const allowedHosts = [{ host: '192.168.0.10', ports: [8080] }];
    const project = {
      ...opened.result.project,
      network: { allowedHosts },
    };
    expect(
      await client.call('studio.saveProject', { projectId, project })
    ).toMatchObject({ ok: true });
    expect(await client.call('studio.project', { projectId })).toMatchObject({
      result: { allowedHostsAcknowledged: false },
    });
    expect(
      await client.call('studio.acknowledgeAllowedHosts', {
        projectId,
        allowedHosts,
        confirm: true,
      })
    ).toMatchObject({ ok: true, result: { acknowledged: true } });
    const acks = JSON.parse(
      readFileSync(join(home, 'studio-allowed-hosts.json'), 'utf8')
    ) as Record<string, string>;
    expect(Object.keys(acks)).toEqual([projectId]);
    expect(await client.call('studio.project', { projectId })).toMatchObject({
      result: { allowedHostsAcknowledged: true },
    });

    // 봇 영역이 떠 있다 (실행하지는 않는다 — npm 을 부르지 않게)
    expect(await client.call('bot.status', { projectId })).toMatchObject({
      ok: true,
      result: { state: 'stopped' },
    });
  });

  it('새 폴더에 만들기: 앱의 resources/studio-packages의 묶음을 vendor/에 넣고, 열기는 Studio 프로젝트만 받는다', async () => {
    const parent = scratch();
    const { client, home } = await assembled(rememberingMain(), (grant) =>
      grant === 'parent' ? parent : undefined
    );
    fakePackages(join(home, 'resources', STUDIO_PACKAGES_DIR));
    const created = (await client.call('studio.createProject', {
      dir: 'parent',
      name: '핑 봇',
      connectionProfile: 'local',
      folder: '핑 봇',
    })) as { ok: true; result: { projectId: string } };
    expect(created).toMatchObject({ ok: true, result: { projectId: 'bot' } });
    const dir = join(parent, '핑 봇');
    expect(readdirSync(join(dir, 'vendor')).sort()).toEqual([
      'iris-box-studio-core-0.0.1.tgz',
      'iris-box-studio-runtime-0.0.1.tgz',
    ]);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies).toMatchObject({
      '@iris-box/studio-runtime':
        'file:vendor/iris-box-studio-runtime-0.0.1.tgz',
      '@iris-box/studio-core': 'file:vendor/iris-box-studio-core-0.0.1.tgz',
    });
    // 같은 이름은 덮어쓰지 않는다
    expect(
      await client.call('studio.createProject', {
        dir: 'parent',
        name: '핑 봇',
        connectionProfile: 'local',
        folder: '핑 봇',
      })
    ).toMatchObject({ ok: false, error: { code: 'input' } });
    // 고른 폴더(만들 곳)는 Studio 프로젝트가 아니다
    expect(
      await client.call('studio.openProject', { dir: 'parent' })
    ).toMatchObject({ ok: false, error: { code: 'input' } });
  });

  it('시험 전송은 iris 영역의 IrisService로 간다 (닫힌 127.0.0.1 포트: iris 오류, 토큰은 응답에 없다)', async () => {
    const dir = join(scratch(), 'bot');
    mkdirSync(dir);
    const { client } = await assembled(rememberingMain(), () => dir);
    const saved = (await client.call('iris.saveConnection', {
      name: '집',
      url: 'http://127.0.0.1:1',
      token: TOKEN,
    })) as { result: { connection: { profileId: string } } };
    const profileId = saved.result.connection.profileId;
    const { result } = (await client.call('studio.createProject', {
      dir: 'g',
      name: '봇',
      connectionProfile: profileId,
    })) as { result: { projectId: string } };
    const projectId = result.projectId;
    const opened = (await client.call('studio.project', { projectId })) as {
      result: { project: { bot: Record<string, unknown> } };
    };
    const project = {
      ...opened.result.project,
      bot: { ...opened.result.project.bot, testRoomIds: ['18470000000000001'] },
    };
    await client.call('studio.saveProject', { projectId, project });
    const sent = await client.call('studio.testSend', {
      projectId,
      roomId: '18470000000000001',
      text: '안녕',
      confirm: true,
    });
    expect(sent).toMatchObject({ ok: false, error: { code: 'iris' } });
    expect(JSON.stringify(client.sent)).not.toContain(TOKEN);
  });
});
