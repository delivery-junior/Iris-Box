// 저장소의 실제 파일에 디자인 규칙을 건다 — 어긋나면 CI 의 test (N) 이 실패한다.
// (scripts/check-design-rules.mjs 와 같은 검사. 그 스크립트는 사람이 돌려 보는 용도)
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DESIGN_RULE_ROOTS,
  checkFiles,
  formatViolation,
} from '../src/design-rules.ts';

const root = join(import.meta.dirname, '..', '..', '..');
const SKIP = new Set(['node_modules', 'dist', 'out', 'coverage']);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) walk(path, out);
    } else out.push(path);
  }
  return out;
}

describe('저장소의 화면 코드와 부품', () => {
  const files = DESIGN_RULE_ROOTS.filter((d) => existsSync(join(root, d)))
    .flatMap((d) => walk(join(root, d)))
    .map((path) => ({
      path: relative(root, path).split(sep).join('/'),
      text: readFileSync(path, 'utf8'),
    }));

  it('검사할 파일을 찾았다', () => {
    expect(files.some((f) => f.path === 'packages/ui/src/base.css')).toBe(true);
    expect(
      files.some((f) => f.path.startsWith('apps/desktop/src/renderer/'))
    ).toBe(true);
  });

  it('"배차 전표" 규칙을 어긴 곳이 없다', () => {
    expect(checkFiles(files).map(formatViolation)).toEqual([]);
  });
});
