#!/usr/bin/env node
// iris-box — 진입점. 명령은 packages/cli 에 있고, TypeScript 원본을 빌드·설치 없이 실행한다.
// - Node 22.18+ 의 공식 배포판은 TypeScript 의 형을 지우고 바로 실행한다 (저장소는 지울 수 있는 문법만 쓴다).
// - 저장소 안의 패키지(@iris-box/*)는 package.json 의 exports 가운데 원본을 가리키는 조건(@iris-box/source)으로 찾는다.
//   npm ci 를 하지 않은 새 clone 에서도 돌게, node_modules 를 거치지 않고 packages/ 에서 바로 찾는다.
// - 배포판에 따라(예: Ubuntu 의 nodejs 패키지) TypeScript 지원을 빼고 빌드한 Node 가 있다. 그때는 빌드한 것(npm run build)을 쓴다.
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const root = new URL('../', import.meta.url);
const built = new URL('packages/cli/dist/bin.js', root);
const OURS = /^@iris-box\/([a-z-]+)(\/[a-z-]+)?$/;

/** @iris-box/<이름>[/<영역>] → 그 패키지의 원본 파일 주소. 저장소에 없는 이름이면 null */
function source(specifier) {
  const match = OURS.exec(specifier);
  if (!match) return null;
  const pkg = new URL(`packages/${match[1]}/`, root);
  const manifest = new URL('package.json', pkg);
  if (!existsSync(manifest)) return null;
  const target = JSON.parse(readFileSync(manifest, 'utf8')).exports?.[`.${match[2] ?? ''}`]?.['@iris-box/source'];
  return target ? new URL(target, pkg).href : null;
}

if (process.features.typescript) {
  registerHooks({
    resolve(specifier, context, next) {
      const url = source(specifier);
      return url ? { url, shortCircuit: true } : next(specifier, context);
    },
  });
  await import('../packages/cli/src/bin.ts');
} else if (existsSync(built)) {
  await import(built.href);
} else {
  process.stderr.write(
    '오류: 이 Node 는 TypeScript 원본을 바로 실행하지 못합니다 (배포판이 TypeScript 지원을 빼고 빌드함).\n' +
      'nodejs.org 의 Node 22.18 이상을 쓰거나, 저장소에서 `npm ci && npm run build` 를 한 번 실행하세요.\n'
  );
  process.exitCode = 1;
}
