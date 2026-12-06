// 손수정 감지: 정규화 해시와 상태 판정 (api/managed.ts 의 구현). 명세는 docs/STUDIO.md 4.2–4.4.
import type { ManagedFiles } from '../api/managed.ts';
import { readHeader } from './header.ts';
import { inspect } from './inspect.ts';
import { bodyHash } from './normalize.ts';

export { isHash, readHeader, renderHeader, stripHeader } from './header.ts';
export {
  inspect,
  inspectBytes,
  inspectUnsupported,
  isWritable,
  planWrite,
  planWriteBytes,
  summarize,
  type WritePlan,
} from './inspect.ts';
export {
  BREAK_AFTER,
  BREAK_BEFORE,
  HEADER_LINE_PREFIX,
  bodyHash,
  hashPieces,
  normalizedPieces,
  splitHeader,
  type Piece,
} from './normalize.ts';
export { sha256Hex, sha256Text, utf8Bytes } from './sha256.ts';
export {
  ManagedWriteError,
  checkRelativePath,
  writeFileIfAbsent,
  writeManagedFile,
  type EntryKind,
  type ManagedFs,
  type WriteOptions,
} from './write.ts';

/** api/managed.ts 의 ManagedFiles */
export function createManagedFiles(): ManagedFiles {
  return { bodyHash, readHeader, inspect };
}
