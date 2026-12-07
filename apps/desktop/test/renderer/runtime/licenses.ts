// 설정 > 오픈 소스 라이선스의 "앱에 든 것" 목록을 패키지 정보에서 만든다.
//   node apps/desktop/test/renderer/runtime/licenses.ts   → apps/desktop/src/renderer/runtime/licenses.data.ts 를 다시 쓴다
// 대상: 데스크톱 앱의 dependencies 에서 시작해 따라 들어가는 모든 패키지(작업 공간 패키지는 건너뛰고 그 의존성을 따라간다).
// 버전·라이선스는 package-lock.json, 출처는 node_modules 의 package.json(repository → homepage → npm 주소 순).
// licenses.test.ts 가 같은 함수로 만든 글이 저장소의 파일과 같은지 본다 — 의존성이 바뀌면 이 스크립트를 다시 돌린다.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';

export const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
export const DATA_FILE = 'apps/desktop/src/renderer/runtime/licenses.data.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- package.json · lockfile 의 모양은 자유롭다
type Json = any;

function readJson(path: string): Json {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** git+https://github.com/a/b.git → https://github.com/a/b */
export function cleanUrl(url: string): string {
  return url
    .replace(/#.*$/, '')
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^ssh:\/\/git@/, 'https://')
    .replace(/\.git$/, '');
}

function sourceOf(repo: string, path: string, name: string): string {
  const file = join(repo, path, 'package.json');
  if (existsSync(file)) {
    const pkg = readJson(file);
    const repository =
      typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    if (repository) {
      // "github:owner/name" · "owner/name" 같은 줄임
      if (/^(github:)?[\w.-]+\/[\w.-]+$/.test(repository)) {
        return `https://github.com/${repository.replace(/^github:/, '')}`;
      }
      return cleanUrl(repository);
    }
    if (pkg.homepage) return cleanUrl(pkg.homepage);
  }
  return `https://www.npmjs.com/package/${name}`;
}

/**
 * 라이선스: package-lock.json 의 license. 없으면 package.json 의 옛 모양 `licenses: [{ type }]`
 * (예: npm 에 든 qrcode-terminal 의 "Apache 2.0" → Apache-2.0). 그것도 없으면 UNKNOWN.
 */
function licenseOf(repo: string, path: string, locked?: string): string {
  if (locked) return locked;
  const file = join(repo, path, 'package.json');
  const old = existsSync(file) ? readJson(file).licenses : undefined;
  const types = Array.isArray(old)
    ? old
        .map((l: Json) => l?.type)
        .filter((t: unknown) => typeof t === 'string')
    : [];
  return types.length > 0
    ? types.map((t: string) => t.trim().replace(/\s+/g, '-')).join(' OR ')
    : 'UNKNOWN';
}

/** 앱에 들어가는 npm 패키지 목록 (이름순) */
export interface Bundled {
  name: string;
  version: string;
  license: string;
  source: string;
}

export function collectBundled(repo = REPO): Bundled[] {
  const packages = readJson(join(repo, 'package-lock.json')).packages;
  const resolve = (from: string, name: string): string | null => {
    let base = from;
    for (;;) {
      const candidate = base
        ? `${base}/node_modules/${name}`
        : `node_modules/${name}`;
      if (packages[candidate]) return candidate;
      if (!base) return null;
      const cut = base.lastIndexOf('/node_modules/');
      base = cut >= 0 ? base.slice(0, cut) : '';
    }
  };
  const found = new Map<string, Bundled>();
  const visited = new Set<string>();
  const visit = (from: string): void => {
    const entry = packages[from];
    const deps = { ...entry.dependencies, ...entry.optionalDependencies };
    for (const name of Object.keys(deps)) {
      const path = resolve(from, name);
      if (path === null || visited.has(path)) continue;
      visited.add(path);
      const target = packages[path];
      if (target.link) {
        visit(target.resolved);
        continue;
      }
      const version = target.version;
      found.set(`${name}@${version}`, {
        name,
        version,
        license: licenseOf(repo, path, target.license),
        source: sourceOf(repo, path, name),
      });
      visit(path);
    }
  };
  visit('apps/desktop');
  return [...found.values()].sort((a, b) =>
    a.name === b.name
      ? a.version.localeCompare(b.version)
      : a.name < b.name
        ? -1
        : 1
  );
}

export function electronVersion(repo = REPO): string {
  return readJson(join(repo, 'package-lock.json')).packages[
    'node_modules/electron'
  ].version;
}

/** licenses.data.ts 의 글 (prettier 로 다듬은 것) */
export async function render(repo = REPO): Promise<string> {
  const text = [
    '// 만든 파일입니다 — 고치지 말고 `node apps/desktop/test/renderer/runtime/licenses.ts` 를 다시 돌리세요.',
    '// 앱에 든 npm 패키지(데스크톱 앱의 dependencies 를 따라간 것)와 Electron 판. 출처는 각 패키지의 package.json.',
    '',
    'export interface BundledPackage {',
    '  name: string;',
    '  version: string;',
    '  /** SPDX 식별자 (package-lock.json 의 license) */',
    '  license: string;',
    '  source: string;',
    '}',
    '',
    `export const ELECTRON_VERSION = ${JSON.stringify(electronVersion(repo))};`,
    '',
    `export const BUNDLED_PACKAGES: readonly BundledPackage[] = ${JSON.stringify(collectBundled(repo))};`,
    '',
  ].join('\n');
  const file = join(repo, DATA_FILE);
  const options = (await prettier.resolveConfig(file)) ?? {};
  return prettier.format(text, { ...options, filepath: file });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(REPO, DATA_FILE), await render());
  console.log(DATA_FILE);
}
