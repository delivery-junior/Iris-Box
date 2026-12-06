// 백엔드가 설정 폴더(BackendEnvironment.homeDir)에 쓰는 파일의 좁은 모양: 로그, 상태 파일.
// 영역 코드는 node:fs 를 직접 쓰지 않고 이 모양을 주입받는다 — 테스트는 임시 폴더나 가짜로 바꾼다.
// 비밀값은 여기로 쓰지 않는다 (SecretStore 의 일이다. 상태 저장소가 쓰기 전에 막는다).
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { IrisBoxError } from '@iris-box/core';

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

function isWithin(root: string, path: string): boolean {
  const prefix = root.endsWith(sep) ? root : root + sep;
  return path === root || path.startsWith(prefix);
}

/** 있는 가장 가까운 조상까지 심볼릭 링크를 풀고, 아직 없는 나머지 이름을 붙인다 */
function realOf(path: string): string {
  const rest: string[] = [];
  let current = path;
  for (;;) {
    try {
      return join(realpathSync(current), ...rest);
    } catch (error) {
      if (!isMissing(error)) throw error;
      rest.unshift(basename(current));
      current = dirname(current);
    }
  }
}

function outside(): never {
  throw new IrisBoxError('denied', '설정 폴더 밖의 경로는 쓸 수 없습니다.');
}

/**
 * 진짜 파일 시스템. 모든 경로는 root(보통 BackendEnvironment.homeDir) 안이어야 한다 —
 * `..` 로 나가거나, 밖을 가리키는 절대 경로이거나, 심볼릭 링크로 밖으로 이어지면 거절한다.
 * root 와 폴더는 처음 쓸 때 0700 으로 만든다 (만들기만 해서는 파일 시스템을 건드리지 않는다).
 */
export function nodeFiles(root: string): BackendFiles {
  const base = resolve(root);
  let realBase: string | undefined;
  const checked = (path: string): string => {
    const full = resolve(base, path);
    if (!isWithin(base, full)) outside();
    if (realBase === undefined) {
      mkdirSync(base, { recursive: true, mode: 0o700 });
      realBase = realpathSync(base);
    }
    if (!isWithin(realBase, realOf(full))) outside();
    return full;
  };
  let serial = 0;
  const ensureDir = (path: string) =>
    void mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  return {
    read(path) {
      try {
        return readFileSync(checked(path), 'utf8');
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
    },
    writeAtomic(path, text) {
      const full = checked(path);
      ensureDir(full);
      serial += 1;
      const temporary = `${full}.${process.pid}.${serial}.tmp`;
      try {
        writeFileSync(temporary, text, { mode: 0o600 });
        renameSync(temporary, full);
      } finally {
        rmSync(temporary, { force: true });
      }
    },
    append(path, text) {
      const full = checked(path);
      ensureDir(full);
      appendFileSync(full, text, { mode: 0o600 });
    },
    list(dir) {
      try {
        return readdirSync(checked(dir));
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
    },
    remove(path) {
      rmSync(checked(path), { force: true });
    },
  };
}
