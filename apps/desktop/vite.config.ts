// 화면(renderer) 빌드. 결과는 out/renderer — main 이 app:// 주소로 준다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// 사이드바에 적는 앱 판 (src/renderer/shell/version.ts). 릴리스 빌드는 태그의 판을 IRIS_BOX_VERSION 으로 넘긴다
// (release.yml — 설치 파일의 판과 같은 값). 없으면 package.json 의 판
const packageVersion = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, 'package.json'), 'utf8')
  ) as { version: string }
).version;
const appVersion = process.env.IRIS_BOX_VERSION || packageVersion;

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react()],
  define: { __IRIS_BOX_VERSION__: JSON.stringify(appVersion) },
  // 워크스페이스 패키지는 빌드 결과(dist)가 아니라 원본을 바로 묶는다
  resolve: { conditions: ['@iris-box/source'] },
  build: {
    outDir: 'out/renderer',
    emptyOutDir: true,
    sourcemap: false,
    // 인라인 스크립트를 만들지 않는다 (CSP: script-src 'self')
    modulePreload: { polyfill: false },
  },
});
