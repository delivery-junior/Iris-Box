// preload 빌드. sandbox 안의 preload 는 CommonJS 파일 하나여야 하고 electron 만 require 할 수 있다.
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  build: {
    outDir: 'out/preload',
    // tsc 가 같은 폴더에 형 선언(.d.ts)을 둔다. 비우지 않는다
    emptyOutDir: false,
    sourcemap: false,
    minify: false,
    lib: {
      entry: 'src/preload/preload.ts',
      formats: ['cjs'],
      fileName: () => 'preload.cjs',
    },
    rollupOptions: { external: ['electron'] },
  },
});
