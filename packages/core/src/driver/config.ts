// 드라이버가 함께 쓰는 것: 설정 파일(~/.iris-box/.env) 읽기, 바깥으로 열린 주소 경고, 한 줄 오류.
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { IrisBoxError, type ErrorCode } from '../api/errors.ts';
import { parseEnv, serializeEnv, type EnvValues } from '../host/envfile.ts';

export type { EnvValues };

/** 사용자에게 한 줄로 보여 줄 오류 (옛 CliError). CLI 는 "오류: …" 한 줄과 종료 코드 1 로 끝낸다 */
export function fail(message: string, code: ErrorCode = 'runtime'): never {
  throw new IrisBoxError(code, message);
}

export const envFileOf = (home: string): string => join(home, '.env');

/** 설정이 있으면 읽고 없으면 빈 값 (init 전에도 되는 명령용) */
export function peekConfig(home: string): EnvValues {
  const file = envFileOf(home);
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
}

export function loadConfig(home: string): EnvValues {
  const file = envFileOf(home);
  if (!existsSync(file))
    fail('설정이 없습니다. 먼저 `iris-box init` 을 실행하세요.', 'config');
  return parseEnv(readFileSync(file, 'utf8'));
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * IRIS_BOX_BIND 가 이 컴퓨터 밖에서도 닿는 주소(0.0.0.0 등)면 경고 글, 아니면 null.
 * Iris-EX 포트에는 토큰 하나만 걸려 있다 — 같은 네트워크의 다른 기기가 접속을 시도할 수 있다.
 */
export function bindWarning(config: Readonly<EnvValues>): string | null {
  const bind = config.IRIS_BOX_BIND || '127.0.0.1';
  if (LOOPBACK.has(bind)) return null;
  return `IRIS_BOX_BIND=${bind} — Iris-EX 포트가 이 컴퓨터 밖(같은 네트워크의 다른 기기)에서도 열립니다. 접속 토큰 하나만 막고 있습니다. 필요하지 않다면 설정(~/.iris-box/.env)에서 127.0.0.1 로 되돌리세요.`;
}

/** 설정에 빠진 값을 기본값으로 채우고 접속 토큰이 없으면 만든다 (init). 새로 만들었으면 created */
export function initConfig(
  home: string,
  driverFlag: string | null,
  options: { token?: boolean } = {}
): { envFile: string; created: boolean } {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const envFile = envFileOf(home);
  const env = peekConfig(home);
  // `iris-box init --driver vm` 처럼 고르면 설정에 남겨 다음 명령부터 그 드라이버를 쓴다.
  if (driverFlag) env.IRIS_BOX_DRIVER = driverFlag;
  env.IRIS_BOX_IMAGE ||= 'iris-box:local';
  env.IRIS_BOX_NAME ||= 'iris-box';
  env.IRIS_BOX_BIND ||= '127.0.0.1';
  // Iris-EX 포트는 적지 않는다 — 처음 켤 때 빈 포트를 골라 적는다 (host-ports.ts)
  env.IRIS_BOX_MEMORY ||= '4g';
  // token: false — 토큰은 설정 파일 밖(데스크톱의 SecretStore)에 둔다
  const created = options.token !== false && !env.IRIS_TOKEN;
  if (created) env.IRIS_TOKEN = randomBytes(32).toString('hex');
  writeFileSync(envFile, serializeEnv(env), { mode: 0o600 });
  return { envFile, created };
}

/**
 * 설정 파일의 값 하나를 바꾼다(value 가 undefined 면 그 줄을 지운다). 다른 값은 그대로, 권한 0600. 바뀐 설정을 돌려준다.
 * 설정 파일이 아직 없으면 먼저 init 의 기본값으로 만든다 — 토큰은 넣지 않는다 (데스크톱은 SecretStore, CLI 는 `iris-box init`).
 */
export function setConfigValue(
  home: string,
  key: string,
  value: string | undefined
): EnvValues {
  if (!existsSync(envFileOf(home))) initConfig(home, null, { token: false });
  const env = peekConfig(home);
  if (value === undefined) delete env[key];
  else env[key] = value;
  const file = envFileOf(home);
  writeFileSync(file, serializeEnv(env), { mode: 0o600 });
  chmodSync(file, 0o600);
  return env;
}

/**
 * 설정 파일에서 접속 토큰 줄을 지운다(다른 값은 그대로, 0600). 토큰이 없으면 파일을 건드리지 않는다.
 * 데스크톱이 CLI 방식의 토큰을 SecretStore 로 옮길 때 쓴다 — 저장소에 넣은 것을 확인한 뒤에 부른다.
 */
export function dropConfigToken(home: string): void {
  const env = peekConfig(home);
  if (!env.IRIS_TOKEN) return;
  delete env.IRIS_TOKEN;
  const file = envFileOf(home);
  writeFileSync(file, serializeEnv(env), { mode: 0o600 });
  chmodSync(file, 0o600);
}
