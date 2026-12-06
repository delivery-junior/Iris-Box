#!/usr/bin/env node
// "배차 전표" 디자인 규칙 검사: node scripts/check-design-rules.mjs
// 판정은 packages/ui/src/design-rules.ts 가 한다(커버리지 대상). 여기서는 파일을 모아 넘기고 결과를 적는다.
// 같은 검사를 packages/ui/test/design-rules-repo.test.ts 가 CI 의 테스트로 돌리므로, 어기면 test (N) 이 실패한다.
// 대상: docs/ARCHITECTURE.md "디자인 규칙 지키기" — packages/ui/src, apps/desktop/src/renderer, 부품 모음(packages/ui/test/gallery).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = join(import.meta.dirname, '..');
const { checkFiles, formatViolation, DESIGN_RULE_ROOTS } = await import(
  join(root, 'packages/ui/src/design-rules.ts')
);

const SKIP = new Set(['node_modules', 'dist', 'out', 'coverage']);
function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) walk(path, out);
    } else out.push(path);
  }
  return out;
}

const files = DESIGN_RULE_ROOTS.filter((d) => existsSync(join(root, d)))
  .flatMap((d) => walk(join(root, d)))
  .map((path) => ({
    path: relative(root, path).split(sep).join('/'),
    text: readFileSync(path, 'utf8'),
  }));

const found = checkFiles(files);
if (found.length > 0) {
  console.error(found.map(formatViolation).join('\n'));
  console.error(
    `\n디자인 규칙 위반 ${found.length}건 (파일 ${files.length}개 검사)`
  );
  process.exit(1);
}
console.log(`디자인 규칙: 위반 없음 (파일 ${files.length}개 검사)`);
