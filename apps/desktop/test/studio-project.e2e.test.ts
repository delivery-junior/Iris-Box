// 끝에서 끝 — 앱의 길 그대로 "간단한 봇을 만들어 돌려 보기"를 네트워크 없이 확인한다.
//   진짜 묶음(build/studio-packages.mjs 가 studio-core · studio-runtime 을 npm pack)을 resources/studio-packages 에 두고
//   → backendOptions 로 조립한 백엔드에 studio.createProject(folder) → 기능 "!핑 → 퐁" 저장 → 코드 만들기
//   → 봇 시작(bot.start: 빌드 → 실행, 내장 Node 와 같은 bundledNode 실행기) → running → 샌드박스에 "!핑" → 보내려 한 글 "퐁".
//
// 네트워크를 쓰지 않으려고 설치(npm install) 단계 대신 node_modules 를 직접 채운다: vendor/ 의 묶음은 tar 로 풀고,
// 나머지(node-iris, dotenv, typebox …)는 저장소의 node_modules 를 가리키는 링크다. 프로젝트의 TypeScript 는 5.9 인데
// 저장소에는 6 이 있어, commonjs 의 기본 모듈 해석이 "곧 없어짐" 으로 막히는 것만 푸는 tsc 대리를 .bin 에 둔다.
// 카카오톡에는 아무것도 보내지 않는다 (Iris 주소는 닫힌 127.0.0.1 포트, 샌드박스는 보내지 않는다).
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ServerFrame } from '@iris-box/contract';
import {
  createBackend,
  type BackendEnvironment,
  type BackendPort,
} from '@iris-box/backend';
import { bundledNode } from '@iris-box/backend/bot';
import type { Feature } from '@iris-box/studio-core';
import type { ProcessLike } from '@iris-box/core/host';
import {
  STUDIO_PACKAGES_DIR,
  backendOptions,
} from '../src/backend-host/assemble.ts';
import type { HostServices } from '../src/backend-host/host.ts';
import type { SecretRequest } from '../src/backend-host/protocol.ts';
// @ts-expect-error — 형 선언이 없는 빌드 도구 (.mjs)
import { packStudioPackages } from '../build/studio-packages.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(import.meta.url);
const ROOM = '18470000000000001';

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-studio-e2e-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(cmd: string, args: string[], cwd: string): string {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(' ')}: ${result.stdout}${result.stderr}`
    );
  }
  return result.stdout;
}

const proc: ProcessLike = {
  env: {},
  platform: process.platform,
  arch: process.arch,
  stdout: { write: () => true },
  stderr: { write: () => true },
};

/** get · set · list 를 기억하는 main(safeStorage) 대신 */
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

function client(backendPort: (port: BackendPort) => void) {
  const sent: ServerFrame[] = [];
  let deliver: (frame: unknown) => void = () => {};
  backendPort({
    post: (frame) => void sent.push(frame as ServerFrame),
    onFrame: (listener) => void (deliver = listener),
    onClose: () => {},
  });
  let next = 1;
  return async function call<T>(method: string, params: unknown = {}) {
    const id = next++;
    deliver({ t: 'req', id, method, params });
    await vi.waitFor(
      () => {
        if (!sent.some((f) => f.t === 'res' && f.id === id)) throw new Error();
      },
      { timeout: 60_000, interval: 10 }
    );
    const frame = sent.find(
      (f) => f.t === 'res' && f.id === id
    ) as ServerFrame & {
      t: 'res';
    };
    if (!frame.ok) {
      throw new Error(`${method}: ${frame.error.code} ${frame.error.message}`);
    }
    return frame.result as T;
  };
}

/** "!핑" 에 "퐁" 으로 답하는 기능 (처음 쓰는 사람이 화면에서 만드는 것과 같은 모양) */
const ping: Feature = {
  schemaVersion: 1,
  id: 'ping',
  name: '핑',
  enabledByDefault: true,
  trigger: { type: 'command', names: ['핑'], prefix: '!', args: 'none' },
  scope: { rooms: 'list', roomIds: [ROOM] },
  guards: [],
  steps: [{ type: 'reply', template: 'reply' }],
  templates: { reply: '퐁' },
};

/** 설치 단계 대신: vendor/ 의 묶음을 풀고, 나머지 의존성은 저장소의 것을 가리킨다 */
function fillNodeModules(project: string): void {
  const modules = join(project, 'node_modules');
  const manifest = JSON.parse(
    readFileSync(join(project, 'package.json'), 'utf8')
  ) as { dependencies: Record<string, string> };
  for (const [name, spec] of Object.entries(manifest.dependencies)) {
    const target = join(modules, ...name.split('/'));
    mkdirSync(join(target, '..'), { recursive: true });
    if (spec.startsWith('file:')) {
      mkdirSync(target);
      run(
        'tar',
        [
          '-xzf',
          join(project, spec.slice('file:'.length)),
          '-C',
          target,
          '--strip-components=1',
        ],
        project
      );
    } else {
      symlinkSync(
        join(repo, 'node_modules', ...name.split('/')),
        target,
        'junction'
      );
    }
  }
  // studio-core·studio-runtime 이 기대는 것, 그리고 tsc 가 볼 Node 형
  for (const name of ['typebox', 'js-tokens', 'ws', '@types/node']) {
    const target = join(modules, ...name.split('/'));
    mkdirSync(join(target, '..'), { recursive: true });
    symlinkSync(
      join(repo, 'node_modules', ...name.split('/')),
      target,
      'junction'
    );
  }
  // npm run build 가 부르는 tsc (저장소의 TypeScript 6 + 옛 모듈 해석 허용)
  mkdirSync(join(modules, '.bin'));
  const tsc = join(modules, '.bin', 'tsc');
  writeFileSync(
    tsc,
    `#!/usr/bin/env node\nprocess.argv.push('--ignoreDeprecations', '6.0');\nrequire(${JSON.stringify(require.resolve('typescript/bin/tsc'))});\n`
  );
  chmodSync(tsc, 0o755);
}

describe.skipIf(process.platform === 'win32')(
  '끝에서 끝: 앱으로 봇 만들기 → 기능 → 시작 → 샌드박스',
  () => {
    it('묶음으로 만든 프로젝트가 빌드되고 떠서, "!핑"에 "퐁"을 보내려 한다 (실제로는 보내지 않는다)', async () => {
      // 묶음은 각 패키지의 dist 로 만든다 — 이 시험만 돌려도 되게 먼저 빌드한다 (최신이면 곧 끝난다)
      run(
        process.execPath,
        [
          require.resolve('typescript/bin/tsc'),
          '-b',
          'packages/studio-runtime',
        ],
        repo
      );
      const root = scratch();
      const home = join(root, 'app data');
      const parent = join(root, 'Documents', 'Iris-Box');
      mkdirSync(parent, { recursive: true });
      const environment: BackendEnvironment = {
        version: '1.2.3',
        homeDir: home,
        resourcesDir: join(root, 'resources'),
        platform: process.platform,
        arch: process.arch,
      };
      packStudioPackages(
        repo,
        join(environment.resourcesDir, STUDIO_PACKAGES_DIR)
      );
      const services: HostServices = {
        requestSecret: rememberingMain(),
        resolveGrant: (grant, kind) =>
          grant === 'parent' && kind === 'project-dir' ? parent : undefined,
        consumeGrant: () => {},
        stopAndroidOnShutdown: () => false,
      };
      const backend = await createBackend(
        environment,
        backendOptions(environment, services, {
          proc,
          root: home,
          // 앱과 같은 실행기 모양 (앱에서는 Electron, 여기서는 이 Node), npm 은 데스크톱 앱이 싣는 그 판
          runner: bundledNode({
            execPath: process.execPath,
            npmCli: join(
              dirname(require.resolve('npm/package.json')),
              'bin',
              'npm-cli.js'
            ),
            platform: process.platform,
          }),
        })
      );
      onTestFinished(() => backend.close());
      const call = client((port) => backend.attach(port));

      const saved = await call<{ connection: { profileId: string } }>(
        'iris.saveConnection',
        {
          name: '테스트',
          url: 'http://127.0.0.1:1',
          token: 'tok-e2e-0123456789abcdef',
        }
      );
      const { projectId } = await call<{ projectId: string }>(
        'studio.createProject',
        {
          dir: 'parent',
          name: '핑 봇',
          connectionProfile: saved.connection.profileId,
          folder: '핑 봇',
        }
      );
      const project = join(parent, '핑 봇');
      expect(readdirSync(join(project, 'vendor')).sort()).toEqual([
        'iris-box-studio-core-0.0.1.tgz',
        'iris-box-studio-runtime-0.0.1.tgz',
      ]);
      expect(
        await call<{ issues: unknown[] }>('studio.saveFeature', {
          projectId,
          feature: ping,
        })
      ).toMatchObject({ issues: [] });
      const generated = await call<{
        decisions: { featureId: string; action: string }[];
      }>('studio.generate', { projectId });
      expect(generated.decisions.map((d) => [d.featureId, d.action])).toEqual([
        ['ping', 'written'],
        ['index', 'written'],
      ]);

      fillNodeModules(project);
      await call('bot.start', { projectId });
      let status: { state: string; lastError?: string } = { state: 'starting' };
      await vi.waitFor(
        async () => {
          status = await call('bot.status', { projectId });
          if (status.state === 'crashed') return;
          if (status.state !== 'running') throw new Error(status.state);
        },
        { timeout: 90_000, interval: 250 }
      );
      expect(status).toMatchObject({ state: 'running' });
      expect(status.lastError).toBeUndefined();

      const result = await call<{
        matched: string[];
        sends: { kind: string; roomId: string; body: string }[];
      }>('studio.sandbox', {
        projectId,
        input: {
          roomId: ROOM,
          roomName: '테스트 방',
          senderId: '1',
          senderName: '나',
          senderRole: 'NORMAL',
          kind: 'message',
          text: '!핑',
        },
      });
      expect(result.matched).toEqual(['ping']);
      expect(result.sends).toEqual([
        { kind: 'text', roomId: ROOM, body: '퐁' },
      ]);

      expect(await call('bot.stop', { projectId })).toMatchObject({});
      await vi.waitFor(
        async () => {
          const now = await call<{ state: string }>('bot.status', {
            projectId,
          });
          if (now.state !== 'stopped') throw new Error(now.state);
        },
        { timeout: 30_000, interval: 100 }
      );
    }, 180_000);
  }
);
