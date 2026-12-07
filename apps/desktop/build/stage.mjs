#!/usr/bin/env node
// 포장할 앱 폴더(out/app)를 만든다. `npm run build` 뒤에 돌린다 (docs/RELEASING.md).
//   out/app/main/main.js          main — 의존성까지 묶은 파일 하나 (build/bundle.config.ts)
//   out/app/backend-host/main.js  백엔드 — 같은 방식 (NestJS, @iris-box/* 포함)
//   out/app/preload/preload.cjs   out/preload 그대로
//   out/app/renderer/             out/renderer 그대로 (app:// 로 읽는 화면)
// main.ts 는 자기 위치에서 ../renderer, ../preload, ../backend-host 를 찾으므로 이 배치를 바꾸지 않는다.
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';

const desktop = join(import.meta.dirname, '..');
const out = join(desktop, 'out');
const app = join(out, 'app');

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
