// 화면(renderer) 빌드. 결과는 out/renderer — main 이 app:// 주소로 준다.
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [react()],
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
