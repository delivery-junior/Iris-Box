#!/usr/bin/env node
// 설치 파일 만들기: out/app 준비(stage.mjs) → electron-builder. 저장소 최상위에서 `npm run build` 를 먼저 돌린다.
//   node apps/desktop/build/package.mjs --linux --x64            (뒤의 인자는 electron-builder 에 그대로 넘긴다)
//   IRIS_BOX_VERSION=0.1.0 node apps/desktop/build/package.mjs …  설치 파일의 버전 (릴리스 태그 app-v0.1.0 에서 옴)
// electron 은 package.json 에 범위(^45…)로 적혀 있어 electron-builder 가 판을 정하지 못한다 — 설치된 판을 넘긴다.
// 결과: apps/desktop/out/release/
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const desktop = join(import.meta.dirname, '..');
const require = createRequire(join(desktop, 'package.json'));
const electronVersion = require('electron/package.json').version;
const builderCli = require.resolve('electron-builder/cli.js');

const version = process.env.IRIS_BOX_VERSION;
if (
  version !== undefined &&
  !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)
) {
  console.error(`IRIS_BOX_VERSION 이 판 번호 모양이 아닙니다: ${version}`);
  process.exit(1);
}

const run = (args) => {
  const r = spawnSync(process.execPath, args, {
    cwd: desktop,
    stdio: 'inherit',
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run([join(import.meta.dirname, 'stage.mjs')]);
run([
  builderCli,
  '--config',
  'electron-builder.yml',
  '--publish',
  'never',
  `-c.electronVersion=${electronVersion}`,
  ...(version ? [`-c.extraMetadata.version=${version}`] : []),
  ...process.argv.slice(2),
]);
