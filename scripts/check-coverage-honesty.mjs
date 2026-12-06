// 커버리지를 숨기는 수단이 들어오지 않았는지 확인한다: `npm run check:coverage-honesty`
// 1. 소스에 커버리지 무시 주석이 없다.
// 2. vitest.config.ts 의 coverage.exclude 가 형 선언 파일(*.d.ts) 하나뿐이다.
// 3. 옛 CLI 의 커버리지 명령에 --test-coverage-exclude 가 없다.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const IGNORE = /(?:v8|c8|istanbul|node:coverage)\s+(?:ignore|disable)/;
const SOURCE = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;
const SKIP = new Set(['node_modules', 'dist', 'out', 'coverage', '.git']);

export function findIgnoreComments(
  dir,
  read = readFileSync,
  list = readdirSync
) {
  const found = [];
  for (const entry of list(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name))
        found.push(...findIgnoreComments(path, read, list));
    } else if (SOURCE.test(entry.name)) {
      read(path, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (IGNORE.test(line)) found.push(`${path}:${i + 1}`);
        });
    }
  }
  return found;
}

const problems = [];
for (const dir of ['packages', 'apps', 'lib', 'bin']) {
  problems.push(
    ...findIgnoreComments(join(root, dir)).map(
      (at) => `커버리지 무시 주석: ${at}`
    )
  );
}

const vitestConfig = readFileSync(join(root, 'vitest.config.ts'), 'utf8');
const exclude = /exclude:\s*\[([^\]]*)\]/.exec(vitestConfig)?.[1].trim();
if (exclude !== "'**/*.d.ts'") {
  problems.push(
    `vitest.config.ts 의 coverage.exclude 는 '**/*.d.ts' 하나여야 합니다 (지금: ${exclude})`
  );
}

const scripts = JSON.parse(
  readFileSync(join(root, 'package.json'), 'utf8')
).scripts;
for (const [name, command] of Object.entries(scripts)) {
  if (
    /test-coverage-exclude|coverage\.exclude|--coverage\.include/.test(command)
  ) {
    problems.push(`package.json scripts.${name} 이 커버리지 대상을 바꿉니다`);
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log('커버리지 대상을 숨기는 설정·주석이 없습니다.');
}
