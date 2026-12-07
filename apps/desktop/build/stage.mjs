#!/usr/bin/env node
// 포장할 앱 폴더(out/app)를 만든다. `npm run build` 뒤에 돌린다 (docs/RELEASING.md).
//   out/app/main/main.js          main — 의존성까지 묶은 파일 하나 (build/bundle.config.ts)
//   out/app/backend-host/main.js  백엔드 — 같은 방식 (NestJS, @iris-box/* 포함)
//   out/app/preload/preload.cjs   out/preload 그대로
//   out/app/renderer/             out/renderer 그대로 (app:// 로 읽는 화면)
// main.ts 는 자기 위치에서 ../renderer, ../preload, ../backend-host 를 찾으므로 이 배치를 바꾸지 않는다.
//
// 앱 밖 자원(electron-builder.yml 의 extraResources)으로 넣을 것도 여기서 모은다:
//   out/vendor/npm/               봇 의존성 설치·빌드용 npm (resources/npm). package.json 의 dependencies 에 고정한 판을
//                                 package-lock.json 의 무결성 값으로 받은 그대로 — LICENSE(Artistic-2.0)와 함께 든 의존성의
//                                 고지문까지. 설치할 때 생기는 node_modules/.bin 링크만 뺀다 (공개 묶음에는 없다).
//   out/vendor/studio-packages/   새 봇 프로젝트에 넣을 Studio 런타임 묶음 (resources/studio-packages). studio-core ·
//                                 studio-runtime 을 npm pack 한 것과 packages.json (build/studio-packages.mjs)
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { build } from 'vite';
import { packStudioPackages } from './studio-packages.mjs';

const desktop = join(import.meta.dirname, '..');
const out = join(desktop, 'out');
const app = join(out, 'app');
const vendor = join(out, 'vendor');

for (const need of [
  'main/main.js',
  'backend-host/main.js',
  'preload/preload.cjs',
  'renderer/index.html',
]) {
  if (!existsSync(join(out, need))) {
    console.error(
      `out/${need} 이 없습니다. 먼저 저장소 최상위에서 npm run build 를 돌리세요.`
    );
    process.exit(1);
  }
}

rmSync(app, { recursive: true, force: true });
await build({ configFile: join(import.meta.dirname, 'bundle.config.ts') });
cpSync(
  join(out, 'preload', 'preload.cjs'),
  join(app, 'preload', 'preload.cjs')
);
cpSync(join(out, 'renderer'), join(app, 'renderer'), { recursive: true });
console.log('out/app 준비됨');

const pinned = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'))
  .dependencies.npm;
const npmDir = dirname(
  createRequire(join(desktop, 'package.json')).resolve('npm/package.json')
);
const npmVersion = JSON.parse(
  readFileSync(join(npmDir, 'package.json'), 'utf8')
).version;
if (npmVersion !== pinned) {
  console.error(
    `node_modules 의 npm(${npmVersion})이 package.json 의 판(${pinned})과 다릅니다. npm ci 를 다시 돌리세요.`
  );
  process.exit(1);
}
rmSync(vendor, { recursive: true, force: true });
cpSync(npmDir, join(vendor, 'npm'), {
  recursive: true,
  dereference: true,
  filter: (path) => basename(path) !== '.bin',
});
for (const need of ['bin/npm-cli.js', 'LICENSE']) {
  if (!existsSync(join(vendor, 'npm', need))) {
    console.error(`out/vendor/npm/${need} 이 없습니다.`);
    process.exit(1);
  }
}
console.log(`out/vendor/npm 준비됨 (npm ${npmVersion})`);

const studioPackages = packStudioPackages(
  join(desktop, '..', '..'),
  join(vendor, 'studio-packages')
);
console.log(
  `out/vendor/studio-packages 준비됨 (${studioPackages.map((p) => p.fileName).join(', ')})`
);
