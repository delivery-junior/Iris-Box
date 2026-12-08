import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Controller, Inject, Module, type Type } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import type { ServerFrame } from '@iris-box/contract';
import {
  IrisBoxError,
  type ProcessHost,
  type SecretStore,
  type System,
} from '@iris-box/core';
import {
  DOMAIN_AREAS,
  TOKENS,
  createBackend,
  headlessEnvironment,
  reportToStderr,
  type BackendOptions,
} from '@iris-box/backend';
import { CONTRACT_NAMES, RPC_MESSAGES } from '@iris-box/backend/transport';
import {
  FOUNDATION,
  noProjects,
  unavailableProcessHost,
} from '../../src/foundation.ts';
import type { Lifecycle } from '../../src/lifecycle/index.ts';
import type { LogRecord } from '../../src/logging/index.ts';
import { environment, memoryFiles, memoryPort } from '../memory-port.ts';
import { fakeHost } from './fake-editor-host.ts';

const TOKEN = 'fake-token-for-tests-9f8e7d';

/** 계약에서 area.* 이름 모두에 처리기를 다는 영역 모듈 (메타데이터 없이 @MessagePattern 을 손으로 붙인다) */
function fullArea(
  area: string,
  answer: (name: string, deps: unknown[]) => unknown,
  inject: (string | symbol)[] = []
): Type {
  class Area {
    readonly deps: unknown[];
    constructor(...deps: unknown[]) {
      this.deps = deps;
    }
  }
  inject.forEach((token, index) => Inject(token)(Area, undefined, index));
  for (const name of CONTRACT_NAMES.filter((n) => n.startsWith(`${area}.`))) {
    const key = name.replace('.', '_');
    const descriptor: PropertyDescriptor = {
      value(this: Area) {
        return answer(name, this.deps);
      },
      writable: true,
      configurable: true,
    };
    Object.defineProperty(Area.prototype, key, descriptor);
    MessagePattern(name)(Area.prototype, key, descriptor);
  }
  Controller()(Area);
  class AreaModule {}
  Module({ controllers: [Area] })(AreaModule);
  return AreaModule;
}

async function start(options: BackendOptions = {}) {
  const records: LogRecord[] = [];
  const { files, written } = memoryFiles();
  const editorHost = options.editorHost ?? fakeHost({ platform: 'linux' });
  const backend = await createBackend(environment, {
    clock: () => 1_000,
    files,
    editorHost,
    logSinks: [{ write: (record) => void records.push(record) }],
    checkOutput: true,
    ...options,
  });
  const client = memoryPort();
  backend.attach(client.port);
  let next = 1;
  /** 요청 하나를 보내고 그 답을 기다린다 */
  const call = async (method: string, params: unknown = {}) => {
    const id = next++;
    client.send({ t: 'req', id, method, params } as never);
    while (client.byId(id) === undefined) {
      await client.until(client.sent.length + 1);
    }
    return client.byId(id) as ServerFrame;
  };
  return { backend, client, call, records, written, editorHost };
}

describe('createBackend — 조립', () => {
  it('app.ping이 메모리 포트로 왕복하고, 모든 이름이 채워져 missing()은 비어 있다', async () => {
    const { backend, client, call } = await start();
    expect(client.sent[0]).toEqual({
      t: 'hello',
      protocol: expect.any(Number),
      backendVersion: '9.9.9',
    });
    expect(await call('app.ping', { nonce: 'n1' })).toMatchObject({
      ok: true,
      result: { nonce: 'n1', backendVersion: '9.9.9' },
    });
    expect(backend.missing()).toEqual([]);
    expect(backend.placeholders).toEqual(DOMAIN_AREAS);
    await backend.close();
  });

  it('주어지지 않은 영역은 not-implemented로 답한다 (unknown-method가 아니다)', async () => {
    const { backend, call } = await start();
    expect(await call('runtime.status')).toMatchObject({
      ok: false,
      error: {
        code: 'not-implemented',
        message: RPC_MESSAGES.notImplemented('runtime.status'),
      },
    });
    expect(await call('no.such')).toMatchObject({
      ok: false,
      error: { code: 'unknown-method' },
    });
    await backend.close();
  });

  it('영역 모듈을 꽂으면 그 영역은 자리 표시가 아니다', async () => {
    const { backend, call } = await start({
      areas: {
        iris: fullArea('iris', (name) => {
          if (name === 'iris.connections') return { connections: [] };
          throw new IrisBoxError('input', '연결이 없습니다.');
        }),
      },
    });
    expect(backend.placeholders).toEqual(['runtime', 'studio', 'bot']);
    expect(await call('iris.connections')).toMatchObject({
      ok: true,
      result: { connections: [] },
    });
    await backend.close();
  });

  it('꽂은 영역에 빈 이름이 있거나 같은 이름이 두 번이면 뜨지 않는다', async () => {
    class Partial {
      @MessagePattern('iris.connections')
      connections() {
        return { connections: [] };
      }
    }
    Controller()(Partial);
    class PartialModule {}
    // 영역이 이미 등록한 정리할 일은 거절하기 전에 돈다
    const cleaned: string[] = [];
    class Cleanup {
      constructor(lifecycle: Lifecycle) {
        lifecycle.onShutdown({
          name: 'area',
          order: 10,
          run: () => void cleaned.push('area'),
        });
      }
    }
    Inject(FOUNDATION.lifecycle)(Cleanup, undefined, 0);
    Module({ controllers: [Partial], providers: [Cleanup] })(PartialModule);
    await expect(start({ areas: { iris: PartialModule } })).rejects.toThrow(
      /처리기 없음: .*iris\.rooms/
    );
    expect(cleaned).toEqual(['area']);
    // 빈 이름 없이 같은 이름만 두 번: bot 영역이 app.* 도 등록한다
    class BotWithApp {}
    Module({
      imports: [fullArea('bot', () => ({})), fullArea('app', () => ({}))],
    })(BotWithApp);
    // 맡지 않은 영역의 이름: bot 모듈이 runtime.* 를 채운다 (runtime 은 자리 표시가 될 영역)
    class BotWithRuntime {}
    Module({
      imports: [fullArea('bot', () => ({})), fullArea('runtime', () => ({}))],
    })(BotWithRuntime);
    await expect(start({ areas: { bot: BotWithRuntime } })).rejects.toThrow(
      /맡지 않은 영역의 처리기: runtime\.probe/
    );
    const duplicated = start({ areas: { bot: BotWithApp } });
    await expect(duplicated).rejects.toThrow(/두 번 등록: app\.ping/);
    await expect(duplicated).rejects.not.toThrow(/처리기 없음/);
  });

  it('처리기의 예상하지 못한 오류는 internal로 답하고 transport 로그에 남긴다. 읽은 비밀값은 어느 로그에도 글자 그대로 나오지 않는다', async () => {
    const system = { fake: 'system' } as unknown as System;
    const processHost: ProcessHost = { spawn: vi.fn() as never };
    let injected: unknown[] = [];
    const { backend, call, records, written } = await start({
      secrets: memorySecrets({ 'iris.token': TOKEN }),
      system,
      processHost,
      areas: {
        studio: fullArea(
          'studio',
          async (_name, deps) => {
            injected = deps;
            const [secrets, logger] = deps as [
              SecretStore,
              { for(source: string): { info(m: string, f?: object): void } },
            ];
            const token = await secrets.get('iris.token');
            logger.for('studio').info(`토큰 ${token}`, { token });
            throw new Error(`boom ${token}`);
          },
          [
            TOKENS.secrets,
            FOUNDATION.logger,
            TOKENS.system,
            TOKENS.processHost,
            TOKENS.environment,
            FOUNDATION.events,
            FOUNDATION.files,
          ]
        ),
      },
    });
    const answer = await call('studio.projects');
    expect(answer).toMatchObject({ ok: false, error: { code: 'internal' } });
    expect(JSON.stringify(answer)).not.toContain('boom');
    expect(injected[2]).toBe(system);
    expect(injected[3]).toBe(processHost);
    expect(injected[4]).toBe(environment);
    expect(injected[5]).toBe(backend.events);
    const transport = records.find((r) => r.source === 'transport');
    expect(transport?.level).toBe('error');
    expect(JSON.stringify(transport?.fields)).toContain('boom ***');
    expect(records.some((r) => r.message === '토큰 ***')).toBe(true);
    await backend.close();
    const everything = JSON.stringify(records) + [...written.values()].join('');
    expect(everything.length).toBeGreaterThan(0);
    expect(everything).not.toContain(TOKEN);
  });

  it('주입하지 않은 것은 기본값: 비밀값은 config 오류, 자식 프로세스는 host 오류, 프로젝트는 모름, System은 없음', async () => {
    expect(() => unavailableProcessHost.spawn({ cmd: 'x', args: [] })).toThrow(
      expect.objectContaining({ code: 'host' })
    );
    expect(await noProjects.resolve('p')).toBeUndefined();
    let caught: unknown;
    const { backend, call } = await start({
      areas: {
        studio: fullArea(
          'studio',
          async (_name, deps) => {
            const [secrets] = deps as [SecretStore];
            try {
              await secrets.get('x');
            } catch (error) {
              caught = error;
            }
            return { projects: [] };
          },
          [TOKENS.secrets]
        ),
      },
    });
    await call('studio.projects');
    expect(caught).toMatchObject({ code: 'config' });
    await backend.close();
    const needsSystem = fullArea('bot', () => ({}), [TOKENS.system]);
    await expect(start({ areas: { bot: needsSystem } })).rejects.toThrow();
  });

  it('close는 한 번만 끝내고, 이벤트 구독(로그 탭)에 end를 보낸다', async () => {
    const { backend, client } = await start();
    client.send({ t: 'sub', id: 9, event: 'app.log', params: {} } as never);
    await client.until(2); // hello + 지금까지의 로그 줄 ('백엔드가 떴습니다')
    expect(client.sent[1]).toMatchObject({
      t: 'evt',
      id: 9,
      payload: { source: 'app', message: '백엔드를 시작했습니다' },
    });
    const closing = backend.close();
    expect(backend.close()).toBe(closing);
    await closing;
    expect(client.sent.at(-1)).toEqual({ t: 'end', id: 9 });
  });

  it('기본값: 파일 로그는 <homeDir>/logs에, 기본 report·편집기·프로젝트·비밀값', async () => {
    const home = mkdtempSync(join(tmpdir(), 'iris-box-backend-'));
    try {
      const backend = await createBackend({ ...environment, homeDir: home });
      expect(backend.missing()).toEqual([]);
      await backend.close();
      const logs = readdirSync(join(home, 'logs'));
      expect(logs).toHaveLength(1);
      expect(readFileSync(join(home, 'logs', logs[0]!), 'utf8')).toContain(
        '백엔드를 시작했습니다'
      );
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('logToFile: false면 파일에 쓰지 않는다', async () => {
    const { backend, written } = await start({ logToFile: false });
    await backend.close();
    expect(written.size).toBe(0);
  });
});

/** 메모리 비밀값 저장소 (테스트용) */
function memorySecrets(initial: Record<string, string>): SecretStore {
  const values = new Map(Object.entries(initial));
  return {
    get: async (name) => values.get(name),
    set: async (name, value) => void values.set(name, value),
    delete: async (name) => void values.delete(name),
    list: async () => [...values.keys()],
  };
}

describe('app 영역 — 편집기', () => {
  const projects = {
    resolve: async (id: string) =>
      ({ p: '/proj', gone: '/gone' })[id] as string | undefined,
  };
  const linuxWith = (...names: string[]) =>
    fakeHost({
      platform: 'linux',
      env: { PATH: '/bin' },
      files: names.map((name) => `/bin/${name}`),
    });

  it('app.editors: 찾은 편집기 + 마지막에 파일 관리자', async () => {
    const { backend, call } = await start({
      editorHost: linuxWith('zed', 'code'),
    });
    expect(await call('app.editors')).toMatchObject({
      ok: true,
      result: {
        editors: [
          { id: 'vscode', name: 'VS Code' },
          { id: 'zed', name: 'Zed' },
          { id: 'system', name: '파일 관리자' },
        ],
      },
    });
    await backend.close();
  });

  it('app.openInEditor: 고른 편집기, 없으면 처음 찾은 것, system이나 찾은 것이 없으면 파일 관리자', async () => {
    const host = linuxWith('zed', 'code');
    const { backend, call } = await start({ editorHost: host, projects });
    const open = (params: object) =>
      call('app.openInEditor', { projectId: 'p', ...params });
    expect(await open({ file: 'src/a.ts' })).toMatchObject({
      result: { opened: 'editor' },
    });
    expect(await open({ editor: 'zed', file: 'a.ts', line: 5 })).toMatchObject({
      result: { opened: 'editor' },
    });
    expect(await open({ editor: 'cursor' })).toMatchObject({
      result: { opened: 'editor' },
    });
    expect(await open({ editor: 'system' })).toMatchObject({
      result: { opened: 'folder' },
    });
    expect(host.launched).toEqual([
      ['/bin/code', ['/proj', '--goto', '/proj/src/a.ts:1']],
      ['/bin/zed', ['/proj', '/proj/a.ts:5']],
      ['/bin/code', ['/proj']],
      ['xdg-open', ['/proj']],
    ]);
    await backend.close();

    const none = fakeHost({ platform: 'darwin' });
    const second = await start({ editorHost: none, projects });
    expect(
      await second.call('app.openInEditor', { projectId: 'p' })
    ).toMatchObject({ result: { opened: 'folder' } });
    expect(none.launched).toEqual([['open', ['/proj']]]);
    await second.backend.close();
  });

  it('알 수 없는 프로젝트·없는 폴더는 input, 폴더 밖 파일은 denied. 띄우기 실패는 경고 로그', async () => {
    const host = fakeHost({
      platform: 'linux',
      env: { PATH: '/bin' },
      files: ['/bin/code', '/etc/passwd'],
      failLaunch: true,
    });
    const { backend, call, records } = await start({
      editorHost: host,
      projects,
    });
    const codeOf = async (params: object) => {
      const frame = await call('app.openInEditor', params);
      return 'error' in frame ? frame.error?.code : 'ok';
    };
    expect(await codeOf({ projectId: 'nope' })).toBe('input');
    expect(await codeOf({ projectId: 'gone' })).toBe('input');
    expect(await codeOf({ projectId: 'p', file: '../etc/passwd' })).toBe(
      'denied'
    );
    expect(host.launched).toEqual([]);
    expect(await codeOf({ projectId: 'p' })).toBe('ok');
    expect(
      records.some(
        (r) => r.level === 'warn' && r.message === '편집기를 열지 못했습니다'
      )
    ).toBe(true);
    await backend.close();
  });

  it('주어지지 않으면 프로젝트를 모른다', async () => {
    const { backend, call } = await start();
    expect(await call('app.openInEditor', { projectId: 'p' })).toMatchObject({
      ok: false,
      error: { code: 'input' },
    });
    await backend.close();
  });
});

describe('headless와 기본 보고', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('설정 폴더는 IRIS_BOX_HOME, 없으면 ~/.iris-box', () => {
    const base = { version: '1.0.0', resourcesDir: '/r' };
    expect(
      headlessEnvironment({
        ...base,
        env: { IRIS_BOX_HOME: '/custom' },
        platform: 'darwin',
        arch: 'arm64',
        homeDir: '/Users/u',
      })
    ).toEqual({
      version: '1.0.0',
      resourcesDir: '/r',
      homeDir: '/custom',
      platform: 'darwin',
      arch: 'arm64',
    });
    expect(
      headlessEnvironment({
        ...base,
        env: { IRIS_BOX_HOME: '' },
        homeDir: '/h',
      }).homeDir
    ).toBe(join('/h', '.iris-box'));
    expect(
      headlessEnvironment({ ...base, env: { IRIS_BOX_HOME: 'rel/box' } })
        .homeDir
    ).toBe(join(process.cwd(), 'rel', 'box'));
    vi.stubEnv('IRIS_BOX_HOME', '/from-process');
    const defaults = headlessEnvironment(base);
    expect(defaults.homeDir).toBe('/from-process');
    expect(defaults.platform).toBe(process.platform);
    expect(defaults.arch).toBe(process.arch);
    vi.stubEnv('IRIS_BOX_HOME', undefined);
    expect(headlessEnvironment(base).homeDir).toBe(
      join(homedir(), '.iris-box')
    );
  });

  it('reportToStderr는 표준 오류로 한 줄', () => {
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    reportToStderr(new Error('x'));
    expect(write).toHaveBeenCalledWith('[backend] Error: x\n');
  });

  it('report를 주면 그리로 간다', async () => {
    const reported: unknown[] = [];
    const { backend, call } = await start({
      report: (error) => reported.push(error),
      logLevel: 'debug',
      areas: {
        bot: fullArea('bot', () => {
          throw new Error('bad');
        }),
      },
    });
    await call('bot.status', { projectId: 'p' });
    expect(reported).toEqual([new Error('bad')]);
    await backend.close();
  });
});

describe('실행 중인 것 (activity)', () => {
  it('runtime·bot 영역이 없거나 가짜 모듈이면 안드로이드는 null, 봇은 0, 중지는 아무 일도 하지 않는다', async () => {
    for (const areas of [
      {},
      {
        runtime: fullArea('runtime', () => ({})),
        bot: fullArea('bot', () => ({})),
      },
    ]) {
      const { backend } = await start({ areas });
      expect(await backend.activity()).toEqual({ android: null, bots: 0 });
      await expect(backend.stopAndroid()).resolves.toBeUndefined();
      await backend.close();
    }
  });
});
