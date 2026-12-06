// ESLint 10 flat config. 새 TypeScript 패키지(packages/*, apps/*)가 대상이다.
// 옛 CLI(bin/, lib/, test/)는 packages 로 옮길 때 함께 대상이 된다 (docs/ARCHITECTURE.md "옮기는 순서").
//
// 두 가지를 한다:
// 1. 일반 규칙 — node-iris 저장소와 같은 기준(typescript-eslint recommended + 몇 가지).
// 2. 의존 방향 — 패키지마다 import 해도 되는 것을 막아 둔다. 표는 docs/ARCHITECTURE.md "의존 방향".
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const ELECTRON = {
  group: ['electron', 'electron/*'],
  message: 'Electron 은 apps/desktop 의 main·preload 에서만 씁니다.',
};
const NEST = {
  group: ['@nestjs/*', 'rxjs', 'rxjs/*', 'reflect-metadata'],
  message: 'NestJS 는 packages/backend 에서만 씁니다.',
};
const REACT = {
  group: ['react', 'react/*', 'react-dom', 'react-dom/*'],
  message: 'React 는 packages/ui 와 화면(renderer)에서만 씁니다.',
};
const NODE_IRIS = {
  group: ['@delivery-junior/node-iris'],
  message:
    'node-iris 는 packages/studio-runtime 에서만 씁니다 (봇 프로세스 안).',
};
const NODE_BUILTINS = {
  group: [
    'node:*',
    'fs',
    'path',
    'child_process',
    'os',
    'crypto',
    'net',
    'http',
    'https',
  ],
  message:
    '이 패키지는 브라우저에서도 돌아야 합니다. Node 내장 모듈을 쓰지 않습니다.',
};
const internal = (...names) => ({
  group: names.flatMap((n) => [`@iris-box/${n}`, `@iris-box/${n}/*`]),
  message:
    '의존 방향 위반입니다. docs/ARCHITECTURE.md "의존 방향" 표를 보세요.',
});
/** 다른 패키지의 src 를 경로로 직접 가져오지 않는다 (공개 진입점만) */
const DEEP = {
  group: ['**/packages/*/src/**', '@iris-box/*/src/*', '@iris-box/*/dist/*'],
  message: '다른 패키지는 이름(@iris-box/…)으로만 가져옵니다.',
};

const restrict = (files, ...patterns) => ({
  files,
  rules: {
    'no-restricted-imports': ['error', { patterns: [DEEP, ...patterns] }],
  },
});

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/out/**',
      'coverage/**',
      'node_modules/**',
      'bin/**',
      'lib/**',
      'test/**',
      '.github/**',
      'image/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mjs}'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { caughtErrors: 'none', argsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      'prefer-const': 'error',
      'no-var': 'error',
      eqeqeq: ['error', 'always'],
      // 화면에 HTML 을 문자열로 넣지 않는다 (대화 내용은 신뢰할 수 없는 데이터)
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: '문자열을 HTML 로 넣지 않습니다.' },
        { property: 'outerHTML', message: '문자열을 HTML 로 넣지 않습니다.' },
        {
          property: 'insertAdjacentHTML',
          message: '문자열을 HTML 로 넣지 않습니다.',
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML 을 쓰지 않습니다.',
        },
        {
          selector: "CallExpression[callee.name='eval']",
          message: 'eval 을 쓰지 않습니다.',
        },
        {
          selector: "NewExpression[callee.name='Function']",
          message: 'new Function 을 쓰지 않습니다.',
        },
      ],
    },
  },
  {
    files: [
      'packages/ui/**/*.{ts,tsx}',
      'apps/desktop/src/renderer/**/*.{ts,tsx}',
      '**/*.test.tsx',
    ],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },

  // ── 의존 방향 (src 만. 테스트는 가짜를 만들기 위해 더 넓게 가져올 수 있다) ──
  restrict(
    ['packages/core/src/**'],
    ELECTRON,
    NEST,
    REACT,
    NODE_IRIS,
    internal(
      'contract',
      'studio-core',
      'studio-runtime',
      'backend',
      'ui',
      'cli',
      'desktop'
    )
  ),
  restrict(
    ['packages/studio-core/src/**'],
    ELECTRON,
    NEST,
    REACT,
    NODE_IRIS,
    NODE_BUILTINS,
    internal(
      'core',
      'contract',
      'studio-runtime',
      'backend',
      'ui',
      'cli',
      'desktop'
    )
  ),
  restrict(
    ['packages/contract/src/**'],
    ELECTRON,
    NEST,
    REACT,
    NODE_IRIS,
    NODE_BUILTINS,
    internal('studio-runtime', 'backend', 'ui', 'cli', 'desktop')
  ),
  restrict(
    ['packages/studio-runtime/src/**'],
    ELECTRON,
    NEST,
    REACT,
    internal('core', 'contract', 'backend', 'ui', 'cli', 'desktop')
  ),
  restrict(
    ['packages/backend/src/**'],
    ELECTRON,
    REACT,
    NODE_IRIS,
    internal('studio-runtime', 'ui', 'cli', 'desktop')
  ),
  restrict(
    ['packages/ui/src/**'],
    ELECTRON,
    NEST,
    NODE_IRIS,
    NODE_BUILTINS,
    internal(
      'core',
      'contract',
      'studio-core',
      'studio-runtime',
      'backend',
      'cli',
      'desktop'
    )
  ),
  restrict(
    ['packages/cli/src/**'],
    ELECTRON,
    NEST,
    REACT,
    NODE_IRIS,
    internal(
      'contract',
      'studio-core',
      'studio-runtime',
      'backend',
      'ui',
      'desktop'
    )
  ),
  restrict(
    ['apps/desktop/src/renderer/**'],
    ELECTRON,
    NEST,
    NODE_IRIS,
    NODE_BUILTINS,
    internal('core', 'studio-runtime', 'backend', 'cli')
  ),
  restrict(
    ['apps/desktop/src/preload/**'],
    NEST,
    REACT,
    NODE_IRIS,
    NODE_BUILTINS,
    internal('core', 'studio-core', 'studio-runtime', 'backend', 'ui', 'cli')
  ),
  restrict(
    ['apps/desktop/src/main/**'],
    NEST,
    REACT,
    NODE_IRIS,
    internal('studio-core', 'studio-runtime', 'ui', 'cli')
  ),
  restrict(
    ['apps/desktop/src/backend-host/**'],
    REACT,
    NODE_IRIS,
    internal('studio-runtime', 'ui', 'cli')
  )
);
