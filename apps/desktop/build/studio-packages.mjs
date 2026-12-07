// 새 봇 프로젝트에 함께 넣을 Studio 런타임 묶음을 만든다 (build/stage.mjs 와 시험이 쓴다 — 앱에는 들어가지 않는다).
// @iris-box/studio-runtime 은 아직 npm 에 없다(배포 이름은 소유자 결정, docs/ARCHITECTURE.md "배포 이름"). 그래서 앱이
// studio-core · studio-runtime 을 `npm pack` 한 파일을 resources/studio-packages 에 들고 다니고, Studio 가 새 프로젝트를 만들 때
// 그 프로젝트의 vendor/ 에 넣는다 (package.json 은 "file:vendor/…"). 목록은 packages.json 하나:
//   { "packages": [{ "name": "@iris-box/studio-core", "fileName": "iris-box-studio-core-0.0.1.tgz" }, …] }
// 저장소 최상위에서 `npm run build` 를 먼저 돌린다 (각 패키지의 dist).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** 묶는 패키지 (packages/ 아래 폴더). studio-runtime 이 studio-core 에 기댄다 */
export const STUDIO_PACKAGES = ['studio-core', 'studio-runtime'];
export const MANIFEST = 'packages.json';

/** 이 npm 으로 (npm run … 으로 돌면 그 npm-cli.js 를, 아니면 PATH 의 npm) */
function npm(args, cwd) {
  const cli = process.env.npm_execpath;
  const [command, prefix, shell] =
    cli !== undefined && basename(cli) === 'npm-cli.js'
      ? [process.execPath, [cli], false]
      : ['npm', [], process.platform === 'win32'];
  const result = spawnSync(command, [...prefix, ...args], {
    cwd,
    encoding: 'utf8',
    shell,
  });
  if (result.status !== 0) {
    throw new Error(
      `npm ${args[0]} 실패 (종료 코드 ${result.status}): ${result.stderr}`
    );
  }
  return result.stdout;
}

/** repo 의 packages/<이름> 을 outDir 에 묶고 packages.json 을 쓴다. 돌려주는 것은 그 목록 */
export function packStudioPackages(repo, outDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const packages = [];
  for (const name of STUDIO_PACKAGES) {
    const dir = join(repo, 'packages', name);
    if (!existsSync(join(dir, 'dist', 'index.js'))) {
      throw new Error(
        `packages/${name}/dist 가 없습니다. 먼저 저장소 최상위에서 npm run build 를 돌리세요.`
      );
    }
    const [packed] = JSON.parse(
      npm(
        [
          'pack',
          dir,
          '--pack-destination',
          outDir,
          '--json',
          '--ignore-scripts',
        ],
        outDir
      )
    );
    packages.push({ name: packed.name, fileName: packed.filename });
  }
  writeFileSync(
    join(outDir, MANIFEST),
    `${JSON.stringify({ packages }, null, 2)}\n`
  );
  return packages;
}
