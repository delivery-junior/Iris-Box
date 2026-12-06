// 파일 쓰기: 임시 폴더에서 실제 node:fs 로 확인한다. 원자적 바꿔치기, 심볼릭 링크 거절, 프로젝트 밖 경로 거절,
// 쓰기 직전 다시 판정, 실패하면 임시 파일을 지움.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createCodeGenerator,
  generateIndex,
} from '@iris-box/studio-core/codegen';
import {
  ManagedWriteError,
  checkRelativePath,
  stripHeader,
  writeFileIfAbsent,
  writeManagedFile,
  type ManagedFs,
} from '@iris-box/studio-core/managed';
import { hello } from '../fixtures.ts';
import { project } from '../codegen/support.ts';

/** node:fs 로 채운 ManagedFs — 백엔드(WP-09)가 쓸 것과 같은 모양 */
const nodeFs: ManagedFs = {
  join,
  async kind(path) {
    try {
      const stat = await lstat(path);
      if (stat.isSymbolicLink()) return 'symlink';
      if (stat.isDirectory()) return 'directory';
      return stat.isFile() ? 'file' : 'other';
    } catch {
      return null;
    }
  },
  mkdir: (path) => mkdir(path),
  read: async (path) => new Uint8Array(await readFile(path)),
  writeNew: (path, data) => writeFile(path, data, { flag: 'wx' }),
  rename,
  remove: (path) => rm(path, { force: true }),
};

const generator = createCodeGenerator();
const file = generator.feature(hello, project);
const newer = generator.feature({ ...hello, name: '새 이름' }, project);
let root = '';
const at = (path: string) => join(root, path);
const options = () => ({ root, unique: 'test1' });
const leftovers = () =>
  readdirSync(at('src/studio/generated')).filter((name) =>
    name.endsWith('.tmp')
  );

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'iris-box-write-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('writeManagedFile', () => {
  it('없으면 폴더를 만들고 쓴다 → 같으면 건드리지 않는다 → 원본 구조가 바뀌면 덮어쓴다', async () => {
    expect(await writeManagedFile(nodeFs, file, options())).toEqual({
      featureId: 'hello',
      path: file.path,
      before: 'missing',
      action: 'written',
    });
    expect(readFileSync(at(file.path), 'utf8')).toBe(file.text);
    expect((await writeManagedFile(nodeFs, file, options())).action).toBe(
      'unchanged'
    );
    expect(await writeManagedFile(nodeFs, newer, options())).toMatchObject({
      before: 'stale',
      action: 'written',
    });
    expect(readFileSync(at(file.path), 'utf8')).toBe(newer.text);
    expect(leftovers()).toEqual([]);
  });

  it('서식만 바뀐 managed 파일(CRLF)은 그대로 둔다', async () => {
    mkdirSync(at('src/studio/generated'), { recursive: true });
    writeFileSync(at(file.path), file.text.replace(/\n/g, '\r\n'));
    expect((await writeManagedFile(nodeFs, file, options())).action).toBe(
      'unchanged'
    );
    expect(readFileSync(at(file.path), 'utf8')).toContain('\r\n');
  });

  it('손으로 고친 파일·머리 없는 파일·UTF-8 이 아닌 파일은 바이트 하나 바꾸지 않는다', async () => {
    mkdirSync(at('src/studio/generated'), { recursive: true });
    const human = [
      Buffer.from(file.text.replace('return;', 'return; // 사람')),
      Buffer.from(stripHeader(file.text)),
      Buffer.from([0xff, 0xfe, 0x00]),
    ];
    for (const bytes of human) {
      writeFileSync(at(file.path), bytes);
      const decision = await writeManagedFile(nodeFs, newer, options());
      expect(decision.action).toBe('skipped');
      expect(readFileSync(at(file.path))).toEqual(bytes);
    }
    expect(leftovers()).toEqual([]);
  });

  it('판정과 바꿔치기 사이에 사람이 고치면 쓰지 않는다 (쓰기 직전 다시 읽음)', async () => {
    mkdirSync(at('src/studio/generated'), { recursive: true });
    writeFileSync(at(file.path), file.text);
    const racing: ManagedFs = {
      ...nodeFs,
      async writeNew(path, data) {
        await nodeFs.writeNew(path, data);
        writeFileSync(at(file.path), `${file.text}// 방금 사람이 더함\n`);
      },
    };
    expect(await writeManagedFile(racing, newer, options())).toMatchObject({
      before: 'modified',
      action: 'skipped',
    });
    expect(readFileSync(at(file.path), 'utf8')).toContain('방금 사람이 더함');
    expect(leftovers()).toEqual([]);
  });

  it('바꿔치기가 실패하면 원래 파일은 그대로이고 임시 파일은 지운다', async () => {
    mkdirSync(at('src/studio/generated'), { recursive: true });
    writeFileSync(at(file.path), file.text);
    const failing: ManagedFs = {
      ...nodeFs,
      rename: () => Promise.reject(new Error('디스크 가득')),
    };
    await expect(writeManagedFile(failing, newer, options())).rejects.toThrow(
      '디스크 가득'
    );
    expect(readFileSync(at(file.path), 'utf8')).toBe(file.text);
    expect(leftovers()).toEqual([]);
    // 지우기마저 실패해도 원래 오류를 알린다
    const worse: ManagedFs = {
      ...failing,
      remove: () => Promise.reject(new Error('못 지움')),
    };
    await expect(writeManagedFile(worse, newer, options())).rejects.toThrow(
      '디스크 가득'
    );
  });

  it('심볼릭 링크: 경로 중간의 폴더 링크와 파일 자리의 링크를 따라가지 않는다', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'iris-box-outside-'));
    try {
      mkdirSync(at('src/studio'), { recursive: true });
      symlinkSync(outside, at('src/studio/generated'), 'dir');
      await expect(writeManagedFile(nodeFs, file, options())).rejects.toThrow(
        /심볼릭 링크를 거쳐서는 쓰지 않습니다/
      );
      expect(readdirSync(outside)).toEqual([]);

      rmSync(at('src/studio/generated'));
      mkdirSync(at('src/studio/generated'));
      writeFileSync(join(outside, 'target.ts'), file.text);
      symlinkSync(join(outside, 'target.ts'), at(file.path));
      expect(await writeManagedFile(nodeFs, newer, options())).toMatchObject({
        before: 'unmarked',
        action: 'skipped',
      });
      expect(readFileSync(join(outside, 'target.ts'), 'utf8')).toBe(file.text);
      expect(lstatSync(at(file.path)).isSymbolicLink()).toBe(true);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('경로에 폴더 대신 파일이 있거나, 파일 자리에 폴더가 있으면', async () => {
    mkdirSync(at('src'), { recursive: true });
    writeFileSync(at('src/studio'), '');
    await expect(writeManagedFile(nodeFs, file, options())).rejects.toThrow(
      /폴더가 아닙니다/
    );
    rmSync(at('src/studio'));
    mkdirSync(at(file.path), { recursive: true });
    expect((await writeManagedFile(nodeFs, file, options())).action).toBe(
      'skipped'
    );
  });

  it('기능 ID 와 경로가 맞지 않거나, 임시 이름에 이상한 글자가 있으면 아무것도 만들지 않는다', async () => {
    await expect(
      writeManagedFile(nodeFs, { ...file, path: 'src/app.ts' }, options())
    ).rejects.toThrow(ManagedWriteError);
    await expect(
      writeManagedFile(nodeFs, { ...file, featureId: '../x' }, options())
    ).rejects.toThrow(RangeError);
    await expect(
      writeManagedFile(nodeFs, file, { root, unique: '../x' })
    ).rejects.toThrow(/영문과 숫자/);
    expect(existsSync(at('src'))).toBe(false);
  });

  it('index.ts 도 같은 길로 쓴다', async () => {
    const index = generateIndex(['hello']);
    expect((await writeManagedFile(nodeFs, index, options())).action).toBe(
      'written'
    );
    expect(readFileSync(at('src/studio/generated/index.ts'), 'utf8')).toBe(
      index.text
    );
  });
});

describe('writeFileIfAbsent (처음 한 번만 쓰는 사람의 파일)', () => {
  it('없으면 쓰고, 있으면(무엇이든) 건드리지 않는다', async () => {
    expect(
      await writeFileIfAbsent(nodeFs, 'src/hooks/a/b.ts', 'x', options())
    ).toBe(true);
    expect(readFileSync(at('src/hooks/a/b.ts'), 'utf8')).toBe('x');
    expect(
      await writeFileIfAbsent(nodeFs, 'src/hooks/a/b.ts', 'y', options())
    ).toBe(false);
    expect(readFileSync(at('src/hooks/a/b.ts'), 'utf8')).toBe('x');
    symlinkSync(at('nowhere'), at('src/hooks/link.ts'));
    expect(
      await writeFileIfAbsent(nodeFs, 'src/hooks/link.ts', 'y', options())
    ).toBe(false);
    expect(existsSync(at('nowhere'))).toBe(false);
  });

  it('쓰는 사이에 생기면 쓰지 않고 임시 파일을 지운다', async () => {
    const racing: ManagedFs = {
      ...nodeFs,
      async writeNew(path, data) {
        await nodeFs.writeNew(path, data);
        writeFileSync(at('package.json'), '사람');
      },
    };
    expect(
      await writeFileIfAbsent(racing, 'package.json', '{}', options())
    ).toBe(false);
    expect(readFileSync(at('package.json'), 'utf8')).toBe('사람');
    expect(readdirSync(root)).toEqual(['package.json']);
  });

  it('실패하면 임시 파일을 지우고 오류를 알린다', async () => {
    const failing: ManagedFs = {
      ...nodeFs,
      rename: () => Promise.reject(new Error('실패')),
    };
    await expect(
      writeFileIfAbsent(failing, 'a.txt', 'x', options())
    ).rejects.toThrow('실패');
    expect(readdirSync(root)).toEqual([]);
    const worse: ManagedFs = {
      ...failing,
      remove: () => Promise.reject(new Error('못 지움')),
    };
    await expect(
      writeFileIfAbsent(worse, 'a.txt', 'x', options())
    ).rejects.toThrow('실패');
  });

  it('심볼릭 링크 폴더를 거쳐 밖으로 쓰지 않는다', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'iris-box-outside-'));
    try {
      symlinkSync(outside, at('src'), 'dir');
      await expect(
        writeFileIfAbsent(nodeFs, 'src/hooks/a.ts', 'x', options())
      ).rejects.toThrow(/심볼릭 링크/);
      expect(readdirSync(outside)).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('checkRelativePath (프로젝트 밖을 가리키는 경로는 한국어 오류)', () => {
  it('보통 경로는 조각으로 나눈다', () => {
    expect(checkRelativePath('src/hooks/a-b_c.ts')).toEqual([
      'src',
      'hooks',
      'a-b_c.ts',
    ]);
    expect(checkRelativePath('.env.example')).toEqual(['.env.example']);
    expect(checkRelativePath('studio/한글.json')).toEqual([
      'studio',
      '한글.json',
    ]);
  });

  it.each([
    '../x',
    'a/../../x',
    './x',
    '/etc/passwd',
    'a//b',
    'a/',
    '',
    '..',
    'a\\..\\b',
    'C:/x',
    'c:x',
    'a\u0000b',
    'a\nb',
    'a/\u202e/b',
    'a*b',
    'a?b',
    'a"b',
    'a<b',
    'a|b',
    '.. /x',
    '... /x',
    'a/b.',
    'a /b',
  ])('%j 는 거절', async (path) => {
    expect(() => checkRelativePath(path)).toThrow(
      /프로젝트 폴더 밖이나 쓸 수 없는 곳/
    );
    await expect(
      writeFileIfAbsent(nodeFs, path, 'x', options())
    ).rejects.toThrow(ManagedWriteError);
    expect(readdirSync(root)).toEqual([]);
  });
});
