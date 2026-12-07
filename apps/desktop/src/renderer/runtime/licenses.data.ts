// 만든 파일입니다 — 고치지 말고 `node apps/desktop/test/renderer/runtime/licenses.ts` 를 다시 돌리세요.
// 앱에 든 npm 패키지(데스크톱 앱의 dependencies 를 따라간 것)와 Electron 판. 출처는 각 패키지의 package.json.

export interface BundledPackage {
  name: string;
  version: string;
  /** SPDX 식별자 (package-lock.json 의 license) */
  license: string;
  source: string;
}

export const ELECTRON_VERSION = '45.6.1';

export const BUNDLED_PACKAGES: readonly BundledPackage[] = [
  {
    name: '@borewit/text-codec',
    version: '0.2.3',
    license: 'MIT',
    source: 'https://github.com/Borewit/text-codec',
  },
  {
    name: '@lukeed/csprng',
    version: '1.1.0',
    license: 'MIT',
    source: 'https://github.com/lukeed/csprng',
  },
  {
    name: '@nestjs/common',
    version: '12.6.3',
    license: 'MIT',
    source: 'https://github.com/nestjs/nest',
  },
  {
    name: '@nestjs/core',
    version: '12.6.3',
    license: 'MIT',
    source: 'https://github.com/nestjs/nest',
  },
  {
    name: '@nestjs/microservices',
    version: '12.6.3',
    license: 'MIT',
    source: 'https://github.com/nestjs/nest',
  },
  {
    name: '@standard-schema/spec',
    version: '1.1.0',
    license: 'MIT',
    source: 'https://github.com/standard-schema/standard-schema',
  },
  {
    name: '@tokenizer/inflate',
    version: '0.6.1',
    license: 'MIT',
    source: 'https://github.com/Borewit/tokenizer-inflate',
  },
  {
    name: '@tokenizer/token',
    version: '0.3.0',
    license: 'MIT',
    source: 'https://github.com/Borewit/tokenizer-token',
  },
  {
    name: 'debug',
    version: '4.4.3',
    license: 'MIT',
    source: 'https://github.com/debug-js/debug',
  },
  {
    name: 'fast-safe-stringify',
    version: '2.1.1',
    license: 'MIT',
    source: 'https://github.com/davidmarkclements/fast-safe-stringify',
  },
  {
    name: 'file-type',
    version: '22.3.0',
    license: 'MIT',
    source: 'https://github.com/sindresorhus/file-type',
  },
  {
    name: 'ieee754',
    version: '1.2.1',
    license: 'BSD-3-Clause',
    source: 'https://github.com/feross/ieee754',
  },
  {
    name: 'iterare',
    version: '1.2.1',
    license: 'ISC',
    source: 'https://github.com/felixfbecker/iterare',
  },
  {
    name: 'js-tokens',
    version: '10.0.2',
    license: 'MIT',
    source: 'https://github.com/lydell/js-tokens',
  },
  {
    name: 'load-esm',
    version: '1.0.3',
    license: 'MIT',
    source: 'https://github.com/Borewit/load-esm',
  },
  {
    name: 'ms',
    version: '2.1.3',
    license: 'MIT',
    source: 'https://github.com/vercel/ms',
  },
  {
    name: 'path-to-regexp',
    version: '8.4.2',
    license: 'MIT',
    source: 'https://github.com/pillarjs/path-to-regexp',
  },
  {
    name: 'react',
    version: '19.3.1',
    license: 'MIT',
    source: 'https://github.com/react/react',
  },
  {
    name: 'react-dom',
    version: '19.3.1',
    license: 'MIT',
    source: 'https://github.com/react/react',
  },
  {
    name: 'reflect-metadata',
    version: '0.2.2',
    license: 'Apache-2.0',
    source: 'https://github.com/rbuckton/reflect-metadata',
  },
  {
    name: 'rxjs',
    version: '7.8.2',
    license: 'Apache-2.0',
    source: 'https://github.com/reactivex/rxjs',
  },
  {
    name: 'scheduler',
    version: '0.28.0',
    license: 'MIT',
    source: 'https://github.com/react/react',
  },
  {
    name: 'strtok3',
    version: '10.8.0',
    license: 'MIT',
    source: 'https://github.com/Borewit/strtok3',
  },
  {
    name: 'token-types',
    version: '6.2.0',
    license: 'MIT',
    source: 'https://github.com/Borewit/token-types',
  },
  {
    name: 'tslib',
    version: '2.9.1',
    license: '0BSD',
    source: 'https://github.com/Microsoft/tslib',
  },
  {
    name: 'typebox',
    version: '1.4.8',
    license: 'MIT',
    source: 'https://github.com/sinclairzx81/typebox',
  },
  {
    name: 'uid',
    version: '2.0.2',
    license: 'MIT',
    source: 'https://github.com/lukeed/uid',
  },
  {
    name: 'uint8array-extras',
    version: '1.6.0',
    license: 'MIT',
    source: 'https://github.com/sindresorhus/uint8array-extras',
  },
];
