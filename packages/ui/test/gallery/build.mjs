// 부품 모음을 정적 파일로 묶는다: node packages/ui/test/gallery/build.mjs [출력 폴더]
// 기본 출력은 packages/ui/test/gallery/out (git 이 무시한다). 데스크톱 화면과 같은 CSP 로 연다(index.html).
// vite 는 데스크톱 앱의 개발 의존성을 그대로 쓴다 — 저장소 도구라 배포물에 들어가지 않는다.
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
