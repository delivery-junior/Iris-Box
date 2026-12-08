// 봇 프로젝트의 npm 환경: 앱의 캐시 폴더 (사용자의 ~/.npm 권한과 상관없이 설치되게)
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, it } from 'vitest';
import { IrisBoxError } from '../../src/api/errors.ts';
import {
  NPM_CACHE_DIRNAME,
  ensureNpmCache,
  npmCacheDir,
  npmEnv,
  withAppNpm,
} from '../../src/host/index.ts';

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-npm-'));
  temps.push(dir);
  return dir;
}

it('npmEnv: 설정 폴더 아래 npm-cache, 업데이트 알림·후원·감사 끔', () => {
  assert.equal(NPM_CACHE_DIRNAME, 'npm-cache');
  assert.equal(npmCacheDir('/h'), join('/h', 'npm-cache'));
  assert.deepEqual(npmEnv('/h'), {
    npm_config_cache: join('/h', 'npm-cache'),
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
  });
});

it('withAppNpm: 같은 설정의 다른 표기는 빼고 넣는다. 다른 값은 그대로', () => {
  const env = {
    PATH: '/usr/bin',
    NPM_CONFIG_CACHE: '/root-owned',
    Npm_Config_Fund: 'true',
    npm_config_registry: 'https://r.example',
    EMPTY: undefined,
  };
  assert.deepEqual(withAppNpm(env, '/h'), {
    PATH: '/usr/bin',
    npm_config_registry: 'https://r.example',
    EMPTY: undefined,
    ...npmEnv('/h'),
  });
  // 받은 것은 바꾸지 않는다
  assert.equal(env.NPM_CONFIG_CACHE, '/root-owned');
});

it('ensureNpmCache: 없으면 0700 으로 만들고, 있으면 그대로, 폴더가 아니면 거절', () => {
  const home = join(temp(), 'nested', 'home');
  const dir = ensureNpmCache(home);
  assert.equal(dir, npmCacheDir(home));
  assert.ok(statSync(dir).isDirectory());
  if (process.platform !== 'win32') {
    assert.equal(statSync(dir).mode & 0o777, 0o700);
  }
  writeFileSync(join(dir, 'keep'), 'x');
  assert.equal(ensureNpmCache(home), dir);
  assert.ok(statSync(join(dir, 'keep')).isFile());

  const file = temp();
  writeFileSync(npmCacheDir(file), 'not a dir');
  assert.throws(
    () => ensureNpmCache(file),
    (e: unknown) =>
      e instanceof IrisBoxError &&
      e.code === 'host' &&
      /폴더가 아닌 항목이 있습니다/.test(e.message)
  );

  if (process.platform !== 'win32') {
    const linked = temp();
    const elsewhere = join(temp(), 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, npmCacheDir(linked));
    assert.throws(() => ensureNpmCache(linked), IrisBoxError);
  }
});
