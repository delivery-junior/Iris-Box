// Studio 화면 모음을 정적 파일로 묶는다: node apps/desktop/test/renderer/studio/gallery/build.mjs [출력 폴더]
// 화면 비교(apps/desktop/e2e/visual.mjs)가 부른다. 가짜 RpcClient(../fixtures.ts)로 그리므로 백엔드 · 네트워크가 없다.
import { resolve } from 'node:path';
import { build } from 'vite';

const root = import.meta.dirname;
const outDir = resolve(process.argv[2] ?? resolve(root, 'out'));

await build({
  root,
  base: './',
  logLevel: 'warn',
  configFile: false,
  resolve: { conditions: ['@iris-box/source'] },
  build: { outDir, emptyOutDir: true, modulePreload: { polyfill: false } },
});
console.log(outDir);
