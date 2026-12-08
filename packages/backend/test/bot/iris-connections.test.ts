// bot 영역의 접속 정보를 iris 영역의 IrisService 에서 받는다 (BotAreaModule 의 connections: { useExisting: IrisService }).
// 데스크톱 backend-host 가 이렇게 꽂는다. 자식은 가짜 ProcessHost — 아무것도 실행하지 않고 띄우려던 명령만 본다.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createIrisExClientFactory } from '@iris-box/core/iris';
import {
  IrisModule,
  IrisService,
  tlsFingerprintProbe,
  tokenSecretOf,
} from '../../src/iris/index.ts';
import {
  BOT_MESSAGES,
  BotAreaModule,
  CONNECTIONS,
  connectionsProvider,
  systemNode,
  type ConnectionResolver,
} from '../../src/bot/index.ts';
import { Redactor } from '../../src/logging/redact.ts';
import { MemorySecretStore } from '../../src/secrets/index.ts';
import { environment, memoryFiles } from '../memory-port.ts';
import { startArea } from './area-client.ts';
import { FakeHost, until } from './fake-process-host.ts';
import { PROJECT_ID, TOKEN, project, tempProject } from './harness.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const FINGERPRINT = `${'AB:'.repeat(31)}AB`;
const PROFILES = join(environment.homeDir, 'iris-connections.json');

/** 접속 정보 파일: local(토큰 있음), tls(지문 있음, 토큰 없음) */
function profilesFile() {
  const memory = memoryFiles();
  memory.files.writeAtomic(
    PROFILES,
    JSON.stringify({
      profiles: [
        {
          id: 'local',
          name: '이 컴퓨터',
          kind: 'local',
          url: 'http://127.0.0.1:3000',
          tokenSecret: tokenSecretOf('local'),
        },
        {
          id: 'tls',
          name: '원격',
          kind: 'remote',
          url: 'https://127.0.0.1:3443',
          tlsFingerprint: FINGERPRINT,
          tokenSecret: tokenSecretOf('tls'),
        },
      ],
    })
  );
  return memory;
}

const deps = () => ({
  clients: createIrisExClientFactory(),
  fingerprint: tlsFingerprintProbe(),
});

describe('IrisService.connection', () => {
  it('프로필의 주소·토큰·지문을 돌려주고, 토큰이 없으면 넣지 않고, 알 수 없는 프로필은 undefined', async () => {
    const log = { debug() {}, info() {}, warn() {}, error() {} };
    const service = new IrisService({
      deps: deps(),
      secrets: new MemorySecretStore({ [tokenSecretOf('local')]: TOKEN }),
      files: profilesFile().files,
      homeDir: environment.homeDir,
      clock: () => 0,
      redactor: new Redactor(),
      log,
    });
    expect(await service.connection('local')).toEqual({
      url: 'http://127.0.0.1:3000',
      token: TOKEN,
    });
    expect(await service.connection('tls')).toEqual({
      url: 'https://127.0.0.1:3443',
      tlsFingerprint: FINGERPRINT,
    });
    expect(await service.connection('nope')).toBeUndefined();
  });
});

describe('connectionsProvider', () => {
  it('값은 그대로, 토큰은 그 토큰의 것을 쓴다', () => {
    const value: ConnectionResolver = { connection: async () => undefined };
    expect(connectionsProvider(value)).toEqual({
      provide: CONNECTIONS,
      useValue: value,
    });
    expect(connectionsProvider({ useExisting: IrisService })).toEqual({
      provide: CONNECTIONS,
      useExisting: IrisService,
    });
  });
});

describe('bot 영역 + iris 영역 (connections: { useExisting: IrisService })', () => {
  async function start(profile: string) {
    const dir = tempProject({
      project: { ...project, connection: { profile } },
    });
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const host = new FakeHost();
    const area = await startArea({
      files: profilesFile().files,
      processHost: host,
      secrets: new MemorySecretStore({
        [tokenSecretOf('local')]: TOKEN,
        [`studio.${PROJECT_ID}.SCORE_API_KEY`]: 'k',
      }),
      projects: {
        resolve: async (id) => (id === PROJECT_ID ? dir : undefined),
      },
      areas: {
        iris: IrisModule.register(deps()),
        bot: BotAreaModule.register({
          runner: systemNode({
            nodePath: '/n/node',
            platform: 'linux',
            npmCli: '/n/npm.js',
          }),
          connections: { useExisting: IrisService },
          baseEnv: {},
          npmCache: () => undefined,
        }),
      },
    });
    cleanups.push(() => area.backend.close());
    return { area, host };
  }

  it('저장된 연결 정보의 주소·토큰이 봇의 환경 변수로 간다', async () => {
    const { area, host } = await start('local');
    expect(area.backend.placeholders).toEqual(['runtime', 'studio']);
    // 빌드는 곧바로 성공으로 끝내고, 봇(node dist/index.js)이 받은 환경을 본다
    host.onSpawn = (child) => {
      if (child.spec.args.includes('build'))
        queueMicrotask(() => child.exit(0));
    };
    await area.ok('bot.start', { projectId: PROJECT_ID });
    await until(() => host.find('dist/index.js').length > 0, '봇 자식');
    expect(host.find('dist/index.js')[0]!.spec.env).toMatchObject({
      IRIS_URL: 'http://127.0.0.1:3000',
      IRIS_TOKEN: TOKEN,
    });
  });

  it('알 수 없는 프로필이면 띄우지 않고 config 오류', async () => {
    const { area, host } = await start('nope');
    const frame = await area.call('bot.start', { projectId: PROJECT_ID });
    expect(frame).toMatchObject({
      ok: false,
      error: { code: 'config', message: BOT_MESSAGES.noConnection('nope') },
    });
    expect(host.children).toEqual([]);
  });
});
