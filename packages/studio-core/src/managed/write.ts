// 프로젝트 폴더에 파일을 쓰는 절차 (docs/STUDIO.md 4.4 의 마지막 문단, 3장의 "처음 한 번만 쓰는 파일").
// 이 패키지는 Node 내장 모듈을 쓰지 않으므로 파일 시스템은 밖에서 받는다(ManagedFs). 백엔드(WP-09)가 node:fs 로 채운다.
//
// 지키는 것:
// - 경로는 프로젝트 폴더 기준의 '/' 경로만 받는다. 절대 경로, `..`, `.`, 빈 조각, 역슬래시, 드라이브 문자, 제어 글자,
//   점·공백으로 끝나는 조각(Windows 가 떼어 내 `.. ` 이 `..` 이 된다)은 거절한다.
// - 프로젝트 폴더에서 파일까지 가는 길에 심볼릭 링크가 있으면 쓰지 않는다 (프로젝트 밖으로 새지 않게).
// - 생성 파일은 쓰기 직전에 디스크에서 다시 읽어 상태를 다시 판정한다. managed · stale · missing 이 아니면 쓰지 않는다.
// - 임시 파일에 다 쓰고 이름을 바꾼다. 도중에 실패하면 원래 파일은 그대로이고 임시 파일은 지운다.
//
// 남는 한계: 마지막 다시 읽기와 이름 바꾸기(rename 은 대상을 덮어쓴다) 사이의 아주 짧은 틈에 사람이 저장하면 그 저장은
// 덮어써진다. 이미 있는 파일을 고쳐 쓰는 경우라 "있으면 실패하는 이름 바꾸기"(Linux renameat2 RENAME_NOREPLACE 등)로는
// 막을 수 없다 — 대상이 늘 있기 때문이다. 막으려면 "마지막에 읽은 내용과 같을 때만 바꾸기"(조건부 바꿔치기) 나
// 편집기와의 잠금 같은 조율이 필요한데, ManagedFs 와 운영체제 어디에도 그런 원자적 수단이 없다. 같은 컴퓨터에서
// Studio 의 "코드 만들기"와 편집기 저장이 같은 순간에 겹칠 때만 생긴다.
import type { GeneratedFile, WriteDecision } from '../api/codegen.ts';
import { generatedFile } from '../api/layout.ts';
import { planWriteBytes } from './inspect.ts';
import { utf8Bytes } from './sha256.ts';

export type EntryKind = 'file' | 'directory' | 'symlink' | 'other';

/** 이 모듈이 쓰는 파일 시스템. 모든 경로는 root 에서 join 으로 만든 것이다 */
export interface ManagedFs {
  /** 경로 한 칸을 잇는다 (node:path 의 join) */
  join(directory: string, name: string): string;
  /** 무엇이 있는지 — 심볼릭 링크를 **따라가지 않고** 본다(lstat). 없으면 null */
  kind(path: string): Promise<EntryKind | null>;
  /** 폴더 하나를 만든다 (부모는 이미 있다) */
  mkdir(path: string): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  /** 새 파일로만 쓴다. 이미 무엇이든 있으면 실패해야 한다 (O_CREAT | O_EXCL — 링크를 따라가지 않는다) */
  writeNew(path: string, data: Uint8Array): Promise<void>;
  /** 같은 폴더 안에서 이름을 바꾼다 (있던 파일을 한 번에 바꿔치기) */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/** 쓰기를 거절한 이유를 사람이 읽을 문장으로 담는다 */
export class ManagedWriteError extends Error {
  override readonly name = 'ManagedWriteError';
}

export interface WriteOptions {
  /** 프로젝트 폴더의 실제 경로 (호출하는 쪽이 realpath 로 풀어서 준다) */
  root: string;
  /** 임시 파일 이름에 넣을, 호출마다 다른 값 (영문·숫자). 예: 프로세스 ID + 난수 */
  unique: string;
}

/** 경로 조각 하나. Windows 가 끝의 점·공백을 떼어 `.. ` 이 `..` 이 되는 것도 막는다 */
const SEGMENT = /^[^\\/:*?"<>|\p{C}]*[^\\/:*?"<>|\p{C}. ]$/u;

/**
 * 프로젝트 폴더 기준 경로를 조각으로 나눈다. 프로젝트 밖을 가리킬 수 있거나 OS 마다 뜻이 다른 경로는 거절한다.
 */
export function checkRelativePath(path: string): string[] {
  const parts = path.split('/');
  for (const part of parts) {
    if (!SEGMENT.test(part)) {
      throw new ManagedWriteError(
        `프로젝트 폴더 밖이나 사용할 수 없는 곳을 가리키는 경로입니다: ${JSON.stringify(path)}`
      );
    }
  }
  return parts;
}

/** root 아래 폴더들을 하나씩 확인하며(없으면 만들며) 내려간다. 링크나 파일을 만나면 거절 */
async function prepareDirectory(
  fs: ManagedFs,
  root: string,
  names: readonly string[]
): Promise<string> {
  let directory = root;
  for (const name of names) {
    directory = fs.join(directory, name);
    const kind = await fs.kind(directory);
    if (kind === null) {
      await fs.mkdir(directory);
    } else if (kind === 'symlink') {
      throw new ManagedWriteError(
        `심볼릭 링크를 거쳐서는 쓰지 않습니다: ${directory}`
      );
    } else if (kind !== 'directory') {
      throw new ManagedWriteError(`폴더가 아닙니다: ${directory}`);
    }
  }
  return directory;
}

async function locate(
  fs: ManagedFs,
  path: string,
  options: WriteOptions
): Promise<{ directory: string; target: string; temporary: string }> {
  if (!/^[A-Za-z0-9]{1,64}$/.test(options.unique)) {
    throw new ManagedWriteError(
      '임시 파일 이름에는 영문과 숫자만 사용할 수 있습니다.'
    );
  }
  const names = checkRelativePath(path);
  const fileName = names.pop() as string;
  const directory = await prepareDirectory(fs, options.root, names);
  return {
    directory,
    target: fs.join(directory, fileName),
    temporary: fs.join(directory, `.${fileName}.${options.unique}.tmp`),
  };
}

/**
 * 생성 파일 하나를 안전하게 쓴다. 무엇을 했는지(written · unchanged · skipped) 돌려준다.
 * 손으로 고친 파일(modified · unmarked)과, 그 자리의 파일이 아닌 것(링크·폴더)은 건드리지 않는다.
 */
export async function writeManagedFile(
  fs: ManagedFs,
  generated: GeneratedFile,
  options: WriteOptions
): Promise<WriteDecision> {
  // 기능 ID 가 경로를 벗어나는 값이면 여기서 RangeError
  if (generated.path !== generatedFile(generated.featureId)) {
    throw new ManagedWriteError(
      `생성 파일의 경로가 기능 ID와 맞지 않습니다: ${generated.path}`
    );
  }
  const { target, temporary } = await locate(fs, generated.path, options);

  const decide = async (): Promise<{
    decision: WriteDecision;
    write: boolean;
  }> => {
    const kind = await fs.kind(target);
    if (kind !== null && kind !== 'file') {
      return {
        decision: {
          featureId: generated.featureId,
          path: generated.path,
          before: 'unmarked',
          action: 'skipped',
        },
        write: false,
      };
    }
    const plan = planWriteBytes(
      generated,
      kind === null ? null : await fs.read(target)
    );
    return { decision: plan.decision, write: plan.text !== null };
  };

  // 1. 쓸 필요가 없거나 쓰면 안 되면 아무것도 만들지 않고 끝낸다
  const first = await decide();
  if (!first.write) return first.decision;

  // 2. 임시 파일에 다 쓰고, 3. 바꿔치기 직전에 디스크에서 다시 읽어 다시 판정한다
  await fs.writeNew(temporary, utf8Bytes(generated.text));
  try {
    const second = await decide();
    if (second.write) {
      await fs.rename(temporary, target);
    } else {
      await fs.remove(temporary);
    }
    return second.decision;
  } catch (error) {
    await fs.remove(temporary).catch(() => undefined);
    throw error;
  }
}

/**
 * 사람의 파일이 될 것을 처음 한 번만 쓴다 (프로젝트 틀, src/hooks 의 함수 틀). 그 자리에 무엇이든 있으면
 * 건드리지 않고 false. 쓰면 true. 임시 파일에 쓴 뒤 이름을 바꾸기 직전에 다시 확인한다.
 */
export async function writeFileIfAbsent(
  fs: ManagedFs,
  path: string,
  text: string,
  options: WriteOptions
): Promise<boolean> {
  const { target, temporary } = await locate(fs, path, options);
  if ((await fs.kind(target)) !== null) return false;
  await fs.writeNew(temporary, utf8Bytes(text));
  try {
    if ((await fs.kind(target)) !== null) {
      await fs.remove(temporary);
      return false;
    }
    await fs.rename(temporary, target);
    return true;
  } catch (error) {
    await fs.remove(temporary).catch(() => undefined);
    throw error;
  }
}
