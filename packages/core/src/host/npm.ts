// 봇 프로젝트에 npm 을 실행할 때의 환경 (앱의 봇 설치·빌드, CLI 의 `iris-box bot`).
//
// npm 캐시는 앱의 설정 폴더 아래 npm-cache/ 를 쓴다. 사용자의 ~/.npm 에 root 가 만든 파일이 섞여 있으면(예전에 sudo 로
// npm 을 실행한 경우 흔하다) npm 이 EACCES 로 멈추고 봇을 시작할 수 없다 — 앱이 가진 캐시를 쓰면 그 상태와 상관없다.
// 환경 변수(npm_config_*)로만 바꾸므로 사용자의 전역 npm 설정(~/.npmrc)은 건드리지 않는다.
// 업데이트 알림·후원·감사(audit) 안내도 끈다: 봇 로그에서 오류처럼 보이는 줄을 줄인다.
import { lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { IrisBoxError } from '../api/errors.ts';

/** 설정 폴더 아래 npm 캐시 폴더의 이름 */
export const NPM_CACHE_DIRNAME = 'npm-cache';

/** 앱이 쓰는 npm 캐시 폴더 */
export function npmCacheDir(home: string): string {
  return join(home, NPM_CACHE_DIRNAME);
}

/** 봇 프로젝트의 npm 에 주는 설정 (값) */
export function npmEnv(home: string): Record<string, string> {
  return {
    npm_config_cache: npmCacheDir(home),
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
  };
}

/**
 * env 에 npmEnv 를 더한다 (새 객체). npm 은 npm_config_* 의 대소문자를 가리지 않으므로 같은 이름의 다른 표기
 * (NPM_CONFIG_CACHE 등)는 빼고 넣는다 — 둘이 함께 있으면 어느 것이 이길지 정해져 있지 않다.
 */
export function withAppNpm(
  env: Readonly<Record<string, string | undefined>>,
  home: string
): Record<string, string | undefined> {
  const values = npmEnv(home);
  const names = new Set(Object.keys(values));
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (!names.has(key.toLowerCase())) out[key] = value;
  }
  return { ...out, ...values };
}

/**
 * npm 캐시 폴더를 이 사용자만 쓰는 폴더(0700)로 만든다. 이미 폴더가 있으면 그대로 둔다.
 * 그 자리에 파일·심볼릭 링크가 있으면 따라가지 않고 IrisBoxError('host').
 */
export function ensureNpmCache(home: string): string {
  const dir = npmCacheDir(home);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  let isDir: boolean;
  try {
    isDir = lstatSync(dir).isDirectory();
  } catch {
    mkdirSync(dir, { mode: 0o700 });
    return dir;
  }
  if (!isDir) {
    throw new IrisBoxError(
      'host',
      `npm 캐시 폴더 자리에 폴더가 아닌 항목이 있습니다: ${dir}. 이 항목을 삭제한 뒤 다시 시도해 주세요.`
    );
  }
  return dir;
}
