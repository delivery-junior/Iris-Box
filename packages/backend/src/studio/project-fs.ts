// 봇 프로젝트 폴더를 다루는 파일 시스템의 좁은 모양과 그 node:fs 구현.
// studio-core 의 쓰기 절차(writeManagedFile · writeFileIfAbsent)가 받는 ManagedFs 에 읽기용 몇 가지를 더했다.
// 테스트는 이 모양을 감싸 "판정과 쓰기 사이에 파일이 바뀜" 같은 경우를 만든다.
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
} from 'node:fs/promises';
import { join } from 'node:path';
import type { EntryKind, ManagedFs } from '@iris-box/studio-core/managed';

export interface ProjectFs extends ManagedFs {
  /** 폴더 안의 이름 */
  list(path: string): Promise<string[]>;
  /** 심볼릭 링크를 푼 실제 경로 */
  realpath(path: string): Promise<string>;
  /** 폴더를 안의 것과 함께 지운다 (링크는 따라가지 않고 링크만 지운다). 방금 만든 새 폴더를 되돌릴 때만 쓴다 */
  removeTree(path: string): Promise<void>;
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** lstat 의 결과를 EntryKind 로 */
export function entryKind(stats: {
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
  isFile(): boolean;
}): EntryKind {
  if (stats.isSymbolicLink()) return 'symlink';
  if (stats.isDirectory()) return 'directory';
  return stats.isFile() ? 'file' : 'other';
}

export function nodeProjectFs(): ProjectFs {
  return {
    join,
    async kind(path) {
      try {
        return entryKind(await lstat(path));
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async mkdir(path) {
      await mkdir(path);
    },
    async read(path) {
      return new Uint8Array(await readFile(path));
    },
    async writeNew(path, data) {
      // 'wx' = O_CREAT | O_EXCL: 무엇이든(링크 포함) 이미 있으면 실패하고, 링크를 따라가지 않는다
      const handle = await open(path, 'wx', 0o644);
      try {
        await handle.writeFile(data);
      } finally {
        await handle.close();
      }
    },
    rename,
    async remove(path) {
      await rm(path, { force: true });
    },
    list: (path) => readdir(path),
    realpath: (path) => realpath(path),
    removeTree: (path) => rm(path, { recursive: true, force: true }),
  };
}
