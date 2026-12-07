// 화면 비교용으로 실행 화면(WP-12)을 정적 파일로 묶는다: node apps/desktop/test/renderer/runtime/visual/build.mjs <출력 폴더>
// 진짜 화면 틀(Shell)에 고정된 가짜 백엔드 응답을 넣어 그린다 (main.tsx). e2e/visual.mjs 가 부품 모음과 함께 찍는다.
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
