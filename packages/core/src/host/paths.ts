// 설정 폴더와 Iris-EX 주소. lib/cli.mjs 의 resolveHome · endpoint 를 옮겼다.
import { join } from 'node:path';
import { DEFAULT_HOME_DIRNAME } from '../api/config.ts';

/** 설정 폴더. IRIS_BOX_HOME 이 있으면 그것, 없으면 홈 폴더 아래 .iris-box */
export function resolveHome(
  env: Readonly<Record<string, string | undefined>>
): string {
  return (
    env.IRIS_BOX_HOME ||
    join(env.HOME || env.USERPROFILE || '.', DEFAULT_HOME_DIRNAME)
  );
}

export interface IrisEndpoint {
  host: string;
  port: string;
}

/** 이 컴퓨터에서 Iris-EX 에 접속할 주소. 모든 인터페이스(0.0.0.0)에 열었어도 접속은 127.0.0.1 로 안내한다. */
export function irisEndpoint(
  env: Readonly<Record<string, string | undefined>>
): IrisEndpoint {
  const bind = env.IRIS_BOX_BIND || '127.0.0.1';
  return {
    host: bind === '0.0.0.0' ? '127.0.0.1' : bind,
    port: env.IRIS_BOX_PORT || '3000',
  };
}
