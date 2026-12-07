// 새 패키지(packages/*, apps/*)의 테스트와 커버리지. 옛 CLI(bin/, lib/)는 옮기기 전까지 node:test 로 따로 잰다 (package.json 의 *:legacy).
//
// 커버리지에 들어가는 것: packages/*/src 와 apps/*/src 의 모든 .ts/.tsx — 테스트가 한 번도 불러오지 않은 파일도 0% 로 들어간다.
// 빼는 것: 없음 (형 선언 파일 *.d.ts 만 제외. 테스트는 src 밖의 test/ 에 있어 처음부터 대상이 아니다).
// 기준: 줄·분기·함수·문장 100%. 무시 주석(v8 ignore, istanbul ignore)은 쓰지 않는다 — CI 가 검사한다.
import { defineConfig } from 'vitest/config';

const conditions = ['@iris-box/source'];

export default defineConfig({
  resolve: { conditions },
  // 데스크톱 화면의 앱 판 (apps/desktop/src/renderer/shell/version.ts). 테스트에서는 고정 값
  define: { __IRIS_BOX_VERSION__: JSON.stringify('0.0.0-test') },
  // NestJS 의 데코레이터(옛 방식). 형 정보는 내보내지 않는다 — 주입은 항상 @Inject(토큰) 으로 한다
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: false } },
  ssr: { resolve: { conditions } },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: [
            'packages/*/test/**/*.test.tsx',
            'apps/*/test/**/*.test.tsx',
          ],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.{ts,tsx}', 'apps/*/src/**/*.{ts,tsx}'],
      exclude: ['**/*.d.ts'],
      reporter: ['text', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: {
        lines: 100,
        branches: 100,
        functions: 100,
        statements: 100,
      },
    },
  },
});
