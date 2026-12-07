#!/usr/bin/env node
// 확인 도구 (CI 의 Release 워크플로와 개발자용 — 앱에는 들어가지 않는다). Node.js 를 설치하지 않은 컴퓨터처럼 PATH 에서
// node 를 모두 뺀 채로, 포장한 앱에 든 Electron(ELECTRON_RUN_AS_NODE=1)과 resources/npm 만으로 작은 TypeScript 봇 프로젝트를
//   npm install → (node_modules 지우고) npm ci → npm run build(tsc) → node dist/index.js → npm start
// 까지 돌려 본다. 봇 영역과 같은 실행기(@iris-box/backend/bot 의 bundledNode · withNodeFirst)를 쓴다.
//
//   node apps/desktop/build/packaged-bot-smoke.mjs <실행 파일> <resources 폴더> [--online]
//   예) node apps/desktop/build/packaged-bot-smoke.mjs apps/desktop/out/release/linux-unpacked/iris-box apps/desktop/out/release/linux-unpacked/resources
//
// 네트워크: 기본은 받지 않는다. 의존성은 저장소의 node_modules 에 이미 있는 typescript 를 `npm pack` 으로 묶은 파일과,
// 설치 스크립트에서 node 를 부르는 작은 가짜 패키지다 (npm 에는 --offline). --online 을 주면 npm 저장소에서 작은 패키지
// 하나(is-number@7.0.0)를 더 받아, 앱에 든 Node 로 npm 이 저장소에 닿는지도 본다 (CI 에서만 쓴다).
// 저장소 최상위에서 `npm run build` 를 먼저 돌린다 (@iris-box/backend 의 dist).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { bundledNode, withNodeFirst } from '@iris-box/backend/bot';

const [executable, resourcesDir, ...flags] = process.argv.slice(2);
if (!executable || !resourcesDir) {
  console.error(
    '쓰는 법: node packaged-bot-smoke.mjs <실행 파일> <resources 폴더> [--online]'
  );
  process.exit(2);
}
const online = flags.includes('--online');
const platform = process.platform;
const windows = platform === 'win32';
const npmCli = join(resolve(resourcesDir), 'npm', 'bin', 'npm-cli.js');
assert.ok(existsSync(npmCli), `앱에 npm 이 없습니다: ${npmCli}`);
// 새 봇 프로젝트에 넣을 Studio 런타임 묶음 (build/studio-packages.mjs). 설치·빌드는 시험 apps/desktop/test/studio-project.e2e.test.ts 가 본다
const studioPackages = join(resolve(resourcesDir), 'studio-packages');
const studioManifest = JSON.parse(
  readFileSync(join(studioPackages, 'packages.json'), 'utf8')
);
assert.deepEqual(
  studioManifest.packages.map((p) => p.name).sort(),
  ['@iris-box/studio-core', '@iris-box/studio-runtime'],
  '앱의 Studio 런타임 묶음 목록이 다릅니다'
);
for (const p of studioManifest.packages) {
  assert.ok(
    existsSync(join(studioPackages, p.fileName)),
    `앱에 Studio 런타임 묶음이 없습니다: ${p.fileName}`
  );
}
console.log('ok  앱에 Studio 런타임 묶음이 있다');
const execPath = resolve(executable);

// 빈칸이 든 설정 폴더 (macOS 의 "Application Support", Windows 의 사용자 이름처럼)
const root = mkdtempSync(join(tmpdir(), 'iris-box bot smoke '));
const dataDir = join(root, 'app data');
const project = join(root, 'my bot');
const packs = join(root, 'packs');

const hasNode = (dir) =>
  ['node', 'node.exe', 'node.cmd'].some((n) => existsSync(join(dir, n)));

/**
 * PATH 에서 node 실행 파일이 있는 폴더를 모두 뺀 환경 (Node.js 를 설치하지 않은 컴퓨터).
 * node 가 /usr/bin 에 있는 컴퓨터에서는 sh 까지 빠지므로, 그때는 sh 하나만 링크한 폴더를 더한다 (npm 이 스크립트를 sh 로 돌린다).
 */
function withoutNode(env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === 'PATH') {
      if (out.PATH === undefined) {
        const dirs = (value ?? '')
          .split(delimiter)
          .filter((dir) => dir !== '' && !hasNode(dir));
        if (!windows && !dirs.some((dir) => existsSync(join(dir, 'sh')))) {
          const tools = join(root, 'tools');
          mkdirSync(tools, { recursive: true });
          symlinkSync('/bin/sh', join(tools, 'sh'));
          dirs.push(tools);
        }
        out.PATH = dirs.join(delimiter);
      }
    } else if (!/^(npm_|NODE|ELECTRON_RUN_AS_NODE$)/i.test(key)) {
      out[key] = value;
    }
  }
  // 이 컴퓨터의 npm 설정이 끼어들지 않게
  out.npm_config_userconfig = join(root, 'npmrc');
  out.npm_config_cache = join(root, 'npm-cache');
  out.npm_config_update_notifier = 'false';
  return out;
}

const runner = bundledNode({ execPath, npmCli, platform });
const bare = withoutNode(process.env);
writeFileSync(bare.npm_config_userconfig, '');

function run(label, command, cwd) {
  const env = withNodeFirst(
    { ...bare, ...command.env },
    runner.nodeDir(dataDir),
    platform
  );
  const r = spawnSync(command.cmd, command.args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 300_000,
  });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (r.status !== 0) {
    console.error(output);
    assert.fail(
      `${label} 실패 (종료 코드 ${r.status}${r.error ? `, ${r.error.message}` : ''})`
    );
  }
  console.log(`ok  ${label}`);
  return output;
}

let passed = false;
try {
  // 0. 정말 node 가 없는가
  const probe = windows
    ? spawnSync('where.exe', ['node'], { env: bare, encoding: 'utf8' })
    : spawnSync('/bin/sh', ['-c', 'command -v node'], {
        env: bare,
        encoding: 'utf8',
      });
  assert.notEqual(
    probe.status,
    0,
    `PATH 에서 node 를 빼지 못했습니다: ${probe.stdout}`
  );
  console.log('ok  PATH 에 node 가 없다');

  // 1. 받을 것: 저장소의 typescript 를 묶은 파일, 설치 스크립트에서 node 를 부르는 가짜 패키지
  mkdirSync(packs, { recursive: true });
  const require = createRequire(import.meta.url);
  const typescriptDir = dirname(require.resolve('typescript/package.json'));
  const typescriptVersion = JSON.parse(
    readFileSync(join(typescriptDir, 'package.json'), 'utf8')
  ).version;
  run(
    `npm pack typescript@${typescriptVersion} (저장소의 node_modules)`,
    runner.npm([
      'pack',
      typescriptDir,
      '--pack-destination',
      packs,
      '--ignore-scripts',
    ]),
    packs
  );
  const helper = join(root, 'helper');
  mkdirSync(helper);
  writeFileSync(
    join(helper, 'package.json'),
    JSON.stringify({
      name: 'smoke-install-helper',
      version: '1.0.0',
      scripts: { install: 'node install.js' },
    })
  );
  writeFileSync(
    join(helper, 'install.js'),
    "require('fs').writeFileSync('installed-by.txt', String(process.versions.electron));\n"
  );
  run(
    'npm pack 가짜 패키지',
    runner.npm(['pack', helper, '--pack-destination', packs]),
    packs
  );
  const tarball = (prefix) =>
    `file:${join(
      packs,
      readdirSync(packs).find((f) => f.startsWith(prefix))
    )}`;

  // 2. node-iris 프로젝트 틀(packages/studio-core/templates)과 같은 모양의 작은 프로젝트
  mkdirSync(join(project, 'src'), { recursive: true });
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify(
      {
        name: 'smoke-bot',
        version: '1.0.0',
        private: true,
        type: 'commonjs',
        main: 'dist/index.js',
        scripts: {
          build: 'tsc',
          start: 'node dist/index.js',
          postinstall:
            "node -e \"require('fs').writeFileSync('postinstall.txt', 'ok')\"",
        },
        dependencies: {
          'smoke-install-helper': tarball('smoke-install-helper-'),
          ...(online ? { 'is-number': '7.0.0' } : {}),
        },
        devDependencies: { typescript: tarball('typescript-') },
      },
      null,
      2
    )
  );
  writeFileSync(
    join(project, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2020',
        module: 'commonjs',
        lib: ['ES2020'],
        outDir: './dist',
        rootDir: './src',
        strict: true,
        skipLibCheck: true,
      },
      include: ['src/**/*'],
    })
  );
  writeFileSync(
    join(project, 'src', 'index.ts'),
    [
      'declare const process: { versions: Record<string, string | undefined>; env: Record<string, string | undefined> };',
      'declare const console: { log(...args: unknown[]): void };',
      'const electron: string = process.versions.electron ?? "none";',
      'console.log(`smoke bot running on electron ${electron}`);',
      '',
    ].join('\n')
  );

  // 3. 설치 → 잠금 파일로 다시 설치 → 빌드 → 실행 (봇 영역과 같은 순서·같은 명령)
  const offline = online ? [] : ['--offline'];
  run(
    'npm install',
    runner.npm(['install', '--no-audit', '--no-fund', ...offline]),
    project
  );
  assert.equal(
    readFileSync(join(project, 'postinstall.txt'), 'utf8'),
    'ok',
    '프로젝트의 postinstall 이 node 를 찾아야 합니다'
  );
  const installedBy = join(
    project,
    'node_modules',
    'smoke-install-helper',
    'installed-by.txt'
  );
  assert.notEqual(
    readFileSync(installedBy, 'utf8'),
    'undefined',
    '의존성의 설치 스크립트가 앱에 든 Electron 으로 돌아야 합니다'
  );
  console.log('ok  설치 스크립트의 node = 앱에 든 Electron');

  rmSync(join(project, 'node_modules'), { recursive: true, force: true });
  run(
    'npm ci',
    runner.npm(['ci', '--no-audit', '--no-fund', ...offline]),
    project
  );
  run('npm run build (tsc)', runner.npm(['run', 'build']), project);
  assert.ok(existsSync(join(project, 'dist', 'index.js')));
  const direct = run(
    'node dist/index.js',
    runner.node(['dist/index.js']),
    project
  );
  assert.match(direct, /smoke bot running on electron \d+\./);
  const started = run('npm start', runner.npm(['start']), project);
  assert.match(started, /smoke bot running on electron \d+\./);
  passed = true;
} catch (error) {
  console.error(`실패: ${error.message}`);
} finally {
  try {
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 500,
    });
  } catch (error) {
    console.error(`임시 폴더를 지우지 못했습니다: ${root} (${error.message})`);
  }
}
console.log(
  passed
    ? '포장한 앱의 봇 설치·빌드·실행 확인 통과 (시스템 Node 없이)'
    : '포장한 앱의 봇 설치·빌드·실행 확인 실패'
);
process.exit(passed ? 0 : 1);
