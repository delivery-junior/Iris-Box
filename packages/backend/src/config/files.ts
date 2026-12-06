// 백엔드가 설정 폴더(BackendEnvironment.homeDir)에 쓰는 파일의 좁은 모양: 로그, 상태 파일.
// 영역 코드는 node:fs 를 직접 쓰지 않고 이 모양을 주입받는다 — 테스트는 임시 폴더나 가짜로 바꾼다.
// 비밀값은 여기로 쓰지 않는다 (SecretStore 의 일이다. 상태 저장소가 쓰기 전에 막는다).
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

export interface BackendFiles {
  /** 파일 내용. 없으면 undefined (그 밖의 실패는 던진다) */
  read(path: string): string | undefined;
  /** 같은 폴더의 임시 파일에 쓰고 이름을 바꾼다 — 쓰는 도중에 꺼져도 반쯤 쓴 파일이 남지 않는다. 권한 0600 */
  writeAtomic(path: string, text: string): void;
  /** 끝에 덧붙인다. 새로 만들면 권한 0600 */
  append(path: string, text: string): void;
  /** 폴더 안의 이름. 폴더가 없으면 빈 배열 */
  list(dir: string): string[];
  /** 없어도 던지지 않는다 */
  remove(path: string): void;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** 진짜 파일 시스템. 폴더는 필요할 때 0700 으로 만든다 */
export function nodeFiles(): BackendFiles {
  let serial = 0;
  const ensureDir = (path: string) =>
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  return {
    read(path) {
      try {
        return readFileSync(path, 'utf8');
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
    },
    writeAtomic(path, text) {
      ensureDir(path);
      serial += 1;
      const temporary = `${path}.${process.pid}.${serial}.tmp`;
      try {
        writeFileSync(temporary, text, { mode: 0o600 });
        renameSync(temporary, path);
      } finally {
        rmSync(temporary, { force: true });
      }
    },
    append(path, text) {
      ensureDir(path);
      appendFileSync(path, text, { mode: 0o600 });
    },
    list(dir) {
      try {
        return readdirSync(dir);
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
    },
    remove(path) {
      rmSync(path, { force: true });
    },
  };
}
