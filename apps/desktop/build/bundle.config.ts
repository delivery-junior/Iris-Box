// 포장용 묶음: main 과 backend-host 를 의존성(@iris-box/*, NestJS …)까지 넣어 파일 하나씩으로 만든다.
// 포장한 앱에는 node_modules 를 넣지 않는다 — 이 두 파일과 화면(out/renderer), preload(out/preload)만 들어간다.
// 입력은 `npm run build` 가 만든 JS(out/main, out/backend-host, packages/*/dist)이고 결과는 out/app/ (electron-builder.yml 의 files).
import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

const external = [
  'electron',
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
];

export default defineConfig({
  root: import.meta.dirname,
  logLevel: 'warn',
  build: {
    ssr: true,
    outDir: '../out/app',
    emptyOutDir: false,
    sourcemap: false,
    minify: false,
    target: 'node22',
    rollupOptions: {
      input: {
        'main/main': '../out/main/main.js',
        'backend-host/main': '../out/backend-host/main.js',
      },
      external,
      output: { format: 'es', entryFileNames: '[name].js' },
    },
  },
  ssr: { noExternal: true, target: 'node' },
});
