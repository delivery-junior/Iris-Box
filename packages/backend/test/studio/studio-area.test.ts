// studio · bot 영역을 createBackend 에 꽂고 계약의 이름으로 부른다 (메모리 포트, 임시 폴더, 가짜 ProcessHost).
// - 계약 단계의 거절: confirm: true 가 없는 revert · eject · testSend
// - 쓰는 곳은 studio/ 와 src/studio/generated/ 뿐 (명세가 정한 예외는 따로 확인)
// - 끝에서 끝: 예제 기능으로 프로젝트를 만들고 코드를 만든 뒤, 진짜 node-iris 의 형으로 형 검사 (WP-05 의 도우미)
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MethodOutput, ServerFrame } from '@iris-box/contract';
import { BotAreaModule, systemNode } from '../../src/bot/index.ts';
import { MemorySecretStore } from '../../src/secrets/index.ts';
import { memoryFiles } from '../memory-port.ts';
import {
  ProjectRegistry,
  StudioAreaModule,
  type TestSendRequest,
} from '../../src/studio/index.ts';
import { startArea, type AreaClient } from '../bot/area-client.ts';
import { FakeHost } from '../bot/fake-process-host.ts';
import {
  codeHook,
  features as fixtureFeatures,
  project as fixtureProject,
  rooms,
} from '../../../studio-core/test/fixtures.ts';
import { typecheck } from '../../../studio-core/test/codegen/support.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function start() {
  const root = mkdtempSync(join(tmpdir(), 'iris-box-studio-area-'));
  const dir = join(root, 'my-bot');
  mkdirSync(dir);
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const { files } = memoryFiles();
  const registry = new ProjectRegistry(files, '/home/test');
  const sent: TestSendRequest[] = [];
  const host = new FakeHost();
  const area = await startArea({
    processHost: host,
    secrets: new MemorySecretStore(),
    projects: registry,
    areas: {
      bot: BotAreaModule.register({
        runner: systemNode({
          nodePath: '/n/node',
          platform: 'linux',
          npmCli: '/n/npm.js',
        }),
        connections: {
          connection: async () => ({ url: 'http://127.0.0.1:9' }),
        },
      }),
      studio: StudioAreaModule.register({
        registry,
        resolveDirGrant: (grant) => (grant === 'g1' ? dir : undefined),
        testSender: {
          async sendTest(request) {
            sent.push(request);
            return { delivered: false };
          },
        },
        runtimeVersion: '0.0.1',
      }),
    },
  });
  cleanups.push(() => area.backend.close());
  return { area, dir, sent, host };
}

function snapshot(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const full = join(at, name);
      if (statSync(full).isDirectory()) walk(full);
      else
        out.set(
          relative(dir, full).split('\\').join('/'),
          readFileSync(full, 'utf8')
        );
    }
  };
  walk(dir);
  return out;
}

const project = { ...fixtureProject, id: 'my-bot' };

async function prepared(area: AreaClient) {
  const { projectId } = await area.ok<{ projectId: string }>(
    'studio.createProject',
    {
      dir: 'g1',
      name: '우리 방 봇',
      connectionProfile: 'local',
    }
  );
  await area.ok('studio.saveProject', { projectId, project });
  await area.ok('studio.saveRooms', { projectId, rooms });
  for (const feature of fixtureFeatures) {
    await area.ok('studio.saveFeature', { projectId, feature });
  }
  return projectId;
}

const refused = (frame: ServerFrame) =>
  frame.t === 'res' && !frame.ok ? frame.error.code : 'ok';

describe('studio 영역 (createBackend)', () => {
  it('studio.openProject · createProject 의 folder 는 처리기가 채워지기 전까지 not-implemented — 아무것도 쓰지 않는다', async () => {
    const { area, dir } = await start();
    expect(refused(await area.call('studio.openProject', { dir: 'g1' }))).toBe(
      'not-implemented'
    );
    expect(
      refused(
        await area.call('studio.createProject', {
          dir: 'g1',
          name: '내 봇',
          connectionProfile: 'local',
          folder: '내 봇',
        })
      )
    ).toBe('not-implemented');
    expect(snapshot(dir).size).toBe(0);
    // 폴더 이름이 아닌 것(경로)은 계약 단계에서 거절
    expect(
      refused(
        await area.call('studio.createProject', {
          dir: 'g1',
          name: '내 봇',
          connectionProfile: 'local',
          folder: '../밖',
        })
      )
    ).toBe('invalid');
  });

  it('모든 이름에 처리기가 있고, confirm: true 가 없는 revert · eject · testSend 는 계약 단계에서 거절된다', async () => {
    const { area, sent } = await start();
    expect(area.backend.placeholders).toEqual(['runtime', 'iris']);
    const projectId = await prepared(area);
    for (const [method, params] of [
      ['studio.revert', { projectId, featureId: 'hello' }],
      ['studio.revert', { projectId, featureId: 'hello', confirm: false }],
      ['studio.eject', { projectId, featureId: 'hello' }],
      ['studio.acknowledgeAllowedHosts', { projectId, allowedHosts: [] }],
      [
        'studio.testSend',
        { projectId, roomId: '18400000000000009', text: '시험' },
      ],
      [
        'studio.testSend',
        {
          projectId,
          roomId: '18400000000000009',
          text: '시험',
          confirm: 'yes',
        },
      ],
    ] as const) {
      expect(refused(await area.call(method, params))).toBe('invalid');
    }
    expect(sent).toEqual([]);
    expect(
      await area.ok('studio.testSend', {
        projectId,
        roomId: '18400000000000009',
        text: '시험',
        confirm: true,
      })
    ).toEqual({ delivered: false });
    expect(sent).toHaveLength(1);
  });

  it('쓰는 곳은 studio/ 와 src/studio/generated/ 뿐: 모든 studio.* 를 부른 뒤 그 밖의 파일이 글자까지 같다', async () => {
    const { area, dir } = await start();
    const projectId = await prepared(area);
    const before = snapshot(dir);

    const call = (method: string, params: unknown) => area.call(method, params);
    await call('studio.projects', {});
    await call('studio.project', { projectId });
    await call('studio.saveProject', { projectId, project });
    await call('studio.saveRooms', { projectId, rooms });
    await call('studio.acknowledgeAllowedHosts', {
      projectId,
      allowedHosts: [],
      confirm: true,
    });
    await call('studio.features', { projectId });
    await call('studio.feature', { projectId, featureId: 'hello' });
    await call('studio.saveFeature', {
      projectId,
      feature: { ...fixtureFeatures[0], name: '인사 2' },
    });
    await call('studio.generate', { projectId });
    // 생성 파일을 손으로 고쳐 diff · revert 가 할 일이 있게 한다
    const hello = join(dir, 'src/studio/generated/hello.ts');
    const { appendFileSync } = await import('node:fs');
    appendFileSync(hello, '// 손\n');
    await call('studio.diff', { projectId, featureId: 'hello' });
    await call('studio.revert', {
      projectId,
      featureId: 'hello',
      confirm: true,
    });
    await call('studio.deleteFeature', { projectId, featureId: 'welcome' });
    await call('studio.eject', {
      projectId,
      featureId: 'morning-notice',
      confirm: true,
    });
    await call('studio.sandbox', {
      projectId,
      input: {
        roomId: '1',
        roomName: '방',
        senderId: '2',
        senderName: '나',
        senderRole: 'NORMAL',
        kind: 'message',
        text: '안녕',
      },
    });
    await call('studio.testSend', {
      projectId,
      roomId: '18400000000000009',
      text: '시험',
      confirm: true,
    });
    await call('studio.generate', { projectId });

    const after = snapshot(dir);
    const studioOwned = (path: string) =>
      path.startsWith('studio/') || path.startsWith('src/studio/generated/');
    // 명세가 정한 예외: 코드 함수 틀(처음 한 번), 되돌리기 전 내용(.studio/trash), 코드로 넘긴 파일(src/features)
    const allowedNew = (path: string) =>
      path === 'src/hooks/settle.ts' ||
      /^\.studio\/trash\/hello-\d+\.ts$/.test(path) ||
      path === 'src/features/morning-notice.ts';
    for (const [path, text] of before) {
      if (!studioOwned(path)) expect(after.get(path), path).toBe(text);
    }
    const added = [...after.keys()].filter(
      (path) => !before.has(path) && !studioOwned(path)
    );
    expect(added.every(allowedNew), added.join(', ')).toBe(true);
    expect(added.sort()).toEqual([
      expect.stringMatching(/^\.studio\/trash\/hello-\d+\.ts$/),
      'src/features/morning-notice.ts',
      'src/hooks/settle.ts',
    ]);
  });

  it('코드 함수 틀은 파일이 없을 때 한 번만 쓰고, 그 뒤에는 사람의 것이다', async () => {
    const { area, dir } = await start();
    const projectId = await prepared(area);
    await area.ok('studio.generate', { projectId });
    const path = join(dir, 'src/hooks/settle.ts');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(path, '// 내가 고친 함수\n');
    await area.ok('studio.saveFeature', {
      projectId,
      feature: { ...codeHook, name: '정산 2' },
    });
    await area.ok('studio.generate', { projectId });
    expect(readFileSync(path, 'utf8')).toBe('// 내가 고친 함수\n');
  });

  it('studio.features 는 봇이 보고한 손코드 명령도 함께 (봇이 떠 있을 때)', async () => {
    const { area, host } = await start();
    const projectId = await prepared(area);
    host.onSpawn = (child) => {
      queueMicrotask(() => {
        if (
          child.spec.args.includes('build') ||
          child.spec.args.includes('install')
        )
          child.exit(0);
        else
          child.message({
            type: 'ready',
            runtimeVersion: '0.0.1',
            features: [],
            codeCommands: [{ names: ['ping'], controller: 'PingController' }],
          });
      });
    };
    await area.ok('bot.start', { projectId });
    for (let i = 0; i < 200; i += 1) {
      const status = await area.ok<{ state: string }>('bot.status', {
        projectId,
      });
      if (status.state === 'running') break;
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const { features } = await area.ok<MethodOutput<'studio.features'>>(
      'studio.features',
      {
        projectId,
      }
    );
    expect(features.at(-1)).toMatchObject({ origin: 'code', name: 'ping' });
    // 코드를 만들면 떠 있는 봇에 "다시 시작해야 반영" 이 표시된다
    await area.ok('studio.generate', { projectId });
    expect(await area.ok('bot.status', { projectId })).toMatchObject({
      restartPending: true,
    });
  });

  it('끝에서 끝: 예제 기능 다섯 개로 만든 프로젝트를 진짜 node-iris 1.8.3 의 형으로 검사한다 (app.ts 의 알려진 공백 하나 빼고)', async () => {
    const { area, dir } = await start();
    const projectId = await prepared(area);
    const { decisions } = await area.ok<MethodOutput<'studio.generate'>>(
      'studio.generate',
      {
        projectId,
      }
    );
    expect(
      decisions.filter((d) => d.action === 'written').map((d) => d.featureId)
    ).toEqual([
      'hello',
      'lookup-score',
      'morning-notice',
      'settle',
      'welcome',
      'index',
    ]);
    const files = [...snapshot(dir)].map(([path, text]) => ({ path, text }));
    const errors = typecheck(files);
    // WP-05 의 형 검사와 같은 알려진 공백: 배포된 node-iris 1.8.3 에 BotOptions.token 이 없다 (docs/STUDIO.md 9장의 7번)
    const gap =
      /^src\/app\.ts:\d+ Object literal may only specify known properties, and 'token' does not exist in type 'BotOptions'\.$/;
    expect(errors.filter((error) => !gap.test(error))).toEqual([]);
    expect(errors.filter((error) => gap.test(error))).toHaveLength(1);
    // 생성 폴더와 코드 함수 틀만 보면 오류가 하나도 없다
    expect(
      typecheck(
        files.filter(
          (file) =>
            file.path.startsWith('src/studio/') ||
            file.path.startsWith('src/hooks/') ||
            file.path === 'tsconfig.json'
        )
      )
    ).toEqual([]);
  }, 120_000);

  it('형 검사가 실제로 검사한다: 손으로 망가뜨린 생성 파일은 오류가 난다', async () => {
    const { area, dir } = await start();
    const projectId = await prepared(area);
    await area.ok('studio.generate', { projectId });
    const files = [...snapshot(dir)].map(([path, text]) => ({ path, text }));
    const hello = files.find(
      (file) => file.path === 'src/studio/generated/hello.ts'
    ) as {
      text: string;
    };
    hello.text = hello.text.replace('F.reply(context,', 'F.reply(null,');
    expect(typecheck(files).join('\n')).toContain(
      'src/studio/generated/hello.ts'
    );
  }, 120_000);
});
