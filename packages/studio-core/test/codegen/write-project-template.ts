// templates/ 의 파일을 src/codegen/project-template.ts 에 글자로 넣는다 (studio-core 는 파일을 읽지 않는 순수 패키지라서).
// templates/ 를 고친 뒤 실행한다: node --experimental-strip-types packages/studio-core/test/codegen/write-project-template.ts
// scaffold.test.ts 가 두 쪽이 같은지 확인한다.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const TEMPLATES_DIR = join(root, 'templates');
export const TARGET = join(root, 'src/codegen/project-template.ts');

/** 폴더 안의 파일 (틀의 서식 설정 .prettierrc.json 은 빼고), 경로 순 */
export function readTree(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      const name = relative(dir, path).split(sep).join('/');
      if (entry.isDirectory()) walk(path);
      else if (name !== '.prettierrc.json')
        files[name] = readFileSync(path, 'utf8');
    }
  };
  walk(dir);
  return Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((key) => [key, files[key] as string])
  );
}

/** project-template.ts 가 가져야 할 글자 */
export async function render(): Promise<string> {
  const source = [
    '// 새 봇 프로젝트의 틀 — packages/studio-core/templates/ 에서 만든 파일입니다. 직접 고치지 마세요.',
    '// 다시 만들기: node --experimental-strip-types packages/studio-core/test/codegen/write-project-template.ts',
    `export const PROJECT_TEMPLATE: Readonly<Record<string, string>> = ${JSON.stringify(readTree(TEMPLATES_DIR), null, 2)};`,
    '',
  ].join('\n');
  const options = await prettier.resolveConfig(TARGET);
  return prettier.format(source, { ...options, filepath: TARGET });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(TARGET, await render());
}
