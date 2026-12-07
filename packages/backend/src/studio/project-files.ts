// 봇 프로젝트 폴더 하나의 파일. Studio 가 읽고 쓰는 길은 모두 여기를 지난다.
//
// 지키는 것 (docs/STUDIO.md 4.4, docs/WORK-BREAKDOWN.md WP-09):
// - 경로는 프로젝트 폴더 기준의 '/' 경로만 받는다 (studio-core 의 checkRelativePath: `..`, 절대 경로, 드라이브 문자 … 거절).
// - 프로젝트 폴더에서 파일까지 가는 길에 심볼릭 링크가 있으면 읽지도 쓰지도 않는다. 파일 자리의 링크도 마찬가지.
// - 쓰기는 임시 파일 + 이름 바꾸기. 생성 파일은 studio-core 의 writeManagedFile (쓰기 직전 다시 판정)로만 쓴다.
// - 오류 문구에 전체 경로를 넣지 않는다 (화면으로 간다). 프로젝트 기준 경로만.
import { randomBytes } from 'node:crypto';
import { IrisBoxError } from '@iris-box/core';
import type { GeneratedFile, WriteDecision } from '@iris-box/studio-core';
import {
  ManagedWriteError,
  checkRelativePath,
  writeFileIfAbsent,
  writeManagedFile,
} from '@iris-box/studio-core/managed';
import type { ProjectFs } from './project-fs.ts';

/** 파일 하나를 읽은 결과. other: 링크·폴더 등 파일이 아닌 것이 있거나, 가는 길에 링크가 있다 */
export type Entry =
  { kind: 'file'; bytes: Uint8Array } | { kind: 'absent' } | { kind: 'other' };

export const FILE_MESSAGES = {
  outside: (path: string) =>
    `프로젝트 폴더 밖이나 사용할 수 없는 곳을 가리키는 경로입니다: ${JSON.stringify(path)}`,
  notFile: (path: string) =>
    `${path}는 일반 파일이 아니거나 심볼릭 링크를 거쳐 있어 다루지 않습니다.`,
  exists: (path: string) => `${path}가 이미 있어 건드리지 않습니다.`,
  refused: '프로젝트 폴더 밖이나 심볼릭 링크를 거치는 곳에는 쓰지 않습니다.',
  noDir: '프로젝트 폴더를 찾을 수 없습니다.',
} as const;

const textDecoder = new TextDecoder('utf-8', { ignoreBOM: false });
const textEncoder = new TextEncoder();

/** 임시 파일 이름에 넣을 값 (영문·숫자) */
export function uniqueToken(): string {
  return `${String(process.pid)}${randomBytes(6).toString('hex')}`;
}

function parts(path: string): string[] {
  try {
    return checkRelativePath(path);
  } catch {
    throw new IrisBoxError('denied', FILE_MESSAGES.outside(path));
  }
}

/** studio-core 의 쓰기 절차가 던진 거절을 화면에 보낼 한 줄로 (그 오류의 글에는 전체 경로가 있다) */
async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ManagedWriteError || error instanceof RangeError) {
      throw new IrisBoxError('denied', FILE_MESSAGES.refused, {
        cause: error,
      });
    }
    throw error;
  }
}

export class ProjectFiles {
  readonly fs: ProjectFs;
  /** 링크를 푼 프로젝트 폴더 */
  readonly root: string;

  private constructor(fs: ProjectFs, root: string) {
    this.fs = fs;
    this.root = root;
  }

  /** 프로젝트 폴더를 연다. 없거나 폴더가 아니면 input 오류 */
  static async open(fs: ProjectFs, dir: string): Promise<ProjectFiles> {
    let root: string;
    try {
      root = await fs.realpath(dir);
    } catch {
      throw new IrisBoxError('input', FILE_MESSAGES.noDir);
    }
    if ((await fs.kind(root)) !== 'directory') {
      throw new IrisBoxError('input', FILE_MESSAGES.noDir);
    }
    return new ProjectFiles(fs, root);
  }

  /** 이름들을 따라 폴더로 내려간다. 모두 진짜 폴더면 그 경로, 없는 것이 있으면 'absent', 링크·파일을 만나면 null */
  private async walk(
    names: readonly string[]
  ): Promise<string | null | 'absent'> {
    let current = this.root;
    for (const name of names) {
      current = this.fs.join(current, name);
      const kind = await this.fs.kind(current);
      if (kind === null) return 'absent';
      if (kind !== 'directory') return null;
    }
    return current;
  }

  /** 프로젝트 기준 경로의 실제 경로. 가는 길(마지막 이름 앞)에 링크·파일이 있으면 null, 폴더가 없으면 'absent' */
  private async locate(path: string): Promise<string | null | 'absent'> {
    const names = parts(path);
    const directory = await this.walk(names.slice(0, -1));
    if (typeof directory !== 'string' || directory === 'absent')
      return directory;
    return this.fs.join(directory, names[names.length - 1] as string);
  }

  async entry(path: string): Promise<Entry> {
    const target = await this.locate(path);
    if (target === 'absent') return { kind: 'absent' };
    if (target === null) return { kind: 'other' };
    const kind = await this.fs.kind(target);
    if (kind === null) return { kind: 'absent' };
    if (kind !== 'file') return { kind: 'other' };
    return { kind: 'file', bytes: await this.fs.read(target) };
  }

  /** UTF-8 글자. 없으면 null. 파일이 아닌 것이면 denied */
  async readText(path: string): Promise<string | null> {
    const found = await this.entry(path);
    if (found.kind === 'absent') return null;
    if (found.kind === 'other') {
      throw new IrisBoxError('denied', FILE_MESSAGES.notFile(path));
    }
    return textDecoder.decode(found.bytes);
  }

  /** 폴더 안의 보통 파일 이름 (이름 순). 폴더가 없으면 빈 배열. 링크·하위 폴더는 빼고 돌려준다 */
  async files(dir: string): Promise<string[]> {
    const directory = await this.walk(parts(dir));
    if (directory === null || directory === 'absent') return [];
    const names: string[] = [];
    for (const name of await this.fs.list(directory)) {
      if ((await this.fs.kind(this.fs.join(directory, name))) === 'file') {
        names.push(name);
      }
    }
    return names.sort();
  }

  /** 폴더가 있는지 (가는 길과 그 자리에 링크가 없을 때만 true) */
  async hasDirectory(path: string): Promise<boolean> {
    const directory = await this.walk(parts(path));
    return directory !== null && directory !== 'absent';
  }

  /** 폴더를 만들며 내려간다. 링크나 파일을 만나면 denied */
  private async prepare(path: string): Promise<string> {
    const names = parts(path);
    let current = this.root;
    for (const name of names.slice(0, -1)) {
      current = this.fs.join(current, name);
      const kind = await this.fs.kind(current);
      if (kind === null) await this.fs.mkdir(current);
      else if (kind !== 'directory') {
        throw new IrisBoxError('denied', FILE_MESSAGES.refused);
      }
    }
    return this.fs.join(current, names[names.length - 1] as string);
  }

  /** 덮어쓰기 (Studio 의 원본 JSON 용). 자리에 파일이 아닌 것이 있으면 denied */
  async writeText(path: string, text: string): Promise<void> {
    const target = await this.prepare(path);
    const kind = await this.fs.kind(target);
    if (kind !== null && kind !== 'file') {
      throw new IrisBoxError('denied', FILE_MESSAGES.notFile(path));
    }
    const temporary = `${target}.${uniqueToken()}.tmp`;
    await this.fs.writeNew(temporary, textEncoder.encode(text));
    try {
      await this.fs.rename(temporary, target);
    } catch (error) {
      await this.fs.remove(temporary).catch(() => undefined);
      throw error;
    }
  }

  /** 생성 파일 하나 (손으로 고친 파일은 건드리지 않는다 — 판정은 studio-core) */
  writeManaged(generated: GeneratedFile): Promise<WriteDecision> {
    return guarded(() =>
      writeManagedFile(this.fs, generated, {
        root: this.root,
        unique: uniqueToken(),
      })
    );
  }

  /** 처음 한 번만 쓰는 사람의 파일. 썼으면 true */
  writeIfAbsent(path: string, text: string): Promise<boolean> {
    return guarded(() =>
      writeFileIfAbsent(this.fs, path, text, {
        root: this.root,
        unique: uniqueToken(),
      })
    );
  }

  /**
   * 처음 한 번만 쓰는 이진 파일 (새 프로젝트의 런타임 묶음). 썼으면 true. 자리에 무엇이든 있으면 쓰지 않는다.
   * 가는 길에 링크·파일이 있으면 denied. 쓰기는 O_EXCL 이라 판정과 쓰기 사이에 생긴 것도 덮어쓰지 않는다(그때는 오류).
   */
  async writeBytesIfAbsent(path: string, bytes: Uint8Array): Promise<boolean> {
    const target = await this.prepare(path);
    if ((await this.fs.kind(target)) !== null) return false;
    await this.fs.writeNew(target, bytes);
    return true;
  }

  /** 보통 파일 하나를 옮긴다. 받는 자리에 무엇이든 있으면 denied (덮어쓰지 않는다) */
  async move(from: string, to: string): Promise<void> {
    const source = await this.locate(from);
    if (
      source === 'absent' ||
      source === null ||
      (await this.fs.kind(source)) !== 'file'
    ) {
      throw new IrisBoxError('denied', FILE_MESSAGES.notFile(from));
    }
    const target = await this.prepare(to);
    if ((await this.fs.kind(target)) !== null) {
      throw new IrisBoxError('denied', FILE_MESSAGES.exists(to));
    }
    await this.fs.rename(source, target);
  }

  /** 보통 파일이면 지운다. 없으면 아무것도 하지 않는다. 파일이 아닌 것이면 denied */
  async remove(path: string): Promise<void> {
    const target = await this.locate(path);
    if (target === 'absent') return;
    const kind = target === null ? 'other' : await this.fs.kind(target);
    if (kind === null) return;
    if (kind !== 'file') {
      throw new IrisBoxError('denied', FILE_MESSAGES.notFile(path));
    }
    await this.fs.remove(target as string);
  }
}
