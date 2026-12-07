// 프로젝트 폴더의 파일: 경로 검사, 심볼릭 링크 거절, 원자적 쓰기, 생성 파일 쓰기 (임시 폴더에서).
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCodeGenerator } from '@iris-box/studio-core/codegen';
import {
  ProjectFiles,
  FILE_MESSAGES,
  uniqueToken,
} from '../../src/studio/project-files.ts';
import {
  entryKind,
  nodeProjectFs,
  type ProjectFs,
} from '../../src/studio/project-fs.ts';
import {
  MODEL_MESSAGES,
  loadProject,
  loadRooms,
  parseJson,
} from '../../src/studio/project-model.ts';
import { hello, project, rooms } from '../../../studio-core/test/fixtures.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-files-'));
  dirs.push(dir);
  return dir;
}

const fs = nodeProjectFs();
const open = (dir: string, with_: ProjectFs = fs) =>
  ProjectFiles.open(with_, dir);

describe('ProjectFiles.open', () => {
  it('없는 폴더·파일은 input', async () => {
    const dir = temp();
    await expect(open(join(dir, 'nope'))).rejects.toMatchObject({
      code: 'input',
      message: FILE_MESSAGES.noDir,
    });
    writeFileSync(join(dir, 'file'), '');
    await expect(open(join(dir, 'file'))).rejects.toMatchObject({
      code: 'input',
    });
  });

  it('폴더 자체가 링크면 실제 폴더를 뿌리로 쓴다', async () => {
    const dir = temp();
    mkdirSync(join(dir, 'real'));
    symlinkSync(join(dir, 'real'), join(dir, 'link'));
    const files = await open(join(dir, 'link'));
    expect(files.root).toBe(join(dir, 'real'));
  });
});

describe('읽기', () => {
  it('있는 파일, 없는 파일, 없는 폴더 아래', async () => {
    const dir = temp();
    mkdirSync(join(dir, 'studio'));
    writeFileSync(join(dir, 'studio', 'a.json'), '\uFEFF{"a":1}');
    const files = await open(dir);
    expect(await files.readText('studio/a.json')).toBe('{"a":1}');
    expect(await files.readText('studio/b.json')).toBeNull();
    expect(await files.entry('none/b.json')).toEqual({ kind: 'absent' });
  });

  it('링크·폴더는 읽지 않는다 (가는 길에 있어도)', async () => {
    const dir = temp();
    const outside = temp();
    writeFileSync(join(outside, 'secret.json'), '{"s":1}');
    mkdirSync(join(dir, 'studio'));
    symlinkSync(join(outside, 'secret.json'), join(dir, 'studio', 'link.json'));
    symlinkSync(outside, join(dir, 'linked'));
    writeFileSync(join(dir, 'plain'), 'x');
    const files = await open(dir);
    expect(await files.entry('studio/link.json')).toEqual({ kind: 'other' });
    expect(await files.entry('linked/secret.json')).toEqual({ kind: 'other' });
    expect(await files.entry('plain/x')).toEqual({ kind: 'other' });
    expect(await files.entry('studio')).toEqual({ kind: 'other' });
    await expect(files.readText('linked/secret.json')).rejects.toMatchObject({
      code: 'denied',
      message: FILE_MESSAGES.notFile('linked/secret.json'),
    });
  });

  it('프로젝트 밖을 가리키는 경로는 거절한다', async () => {
    const files = await open(temp());
    for (const path of ['../x', '/etc/passwd', 'a//b', 'C:/x', 'a/../b', '.']) {
      await expect(files.readText(path)).rejects.toMatchObject({
        code: 'denied',
        message: FILE_MESSAGES.outside(path),
      });
    }
  });

  it('폴더 안의 일반 파일 이름만 (이름 순)', async () => {
    const dir = temp();
    const outside = temp();
    mkdirSync(join(dir, 'studio', 'features', 'sub'), { recursive: true });
    writeFileSync(join(dir, 'studio', 'features', 'b.json'), '');
    writeFileSync(join(dir, 'studio', 'features', 'a.json'), '');
    symlinkSync(join(outside), join(dir, 'studio', 'features', 'l.json'));
    symlinkSync(outside, join(dir, 'linkdir'));
    const files = await open(dir);
    expect(await files.files('studio/features')).toEqual(['a.json', 'b.json']);
    expect(await files.files('nothing/here')).toEqual([]);
    expect(await files.files('linkdir')).toEqual([]);
    expect(await files.hasDirectory('studio/features')).toBe(true);
    expect(await files.hasDirectory('linkdir')).toBe(false);
    expect(await files.hasDirectory('nope')).toBe(false);
  });
});

describe('쓰기', () => {
  it('폴더를 만들며 쓰고, 덮어쓴다. 임시 파일은 남지 않는다', async () => {
    const dir = temp();
    const files = await open(dir);
    await files.writeText('studio/features/a.json', '1');
    await files.writeText('studio/features/a.json', '2');
    expect(readFileSync(join(dir, 'studio/features/a.json'), 'utf8')).toBe('2');
    expect(readdirSync(join(dir, 'studio/features'))).toEqual(['a.json']);
  });

  it('자리에 폴더나 링크가 있거나 가는 길이 링크면 쓰지 않는다', async () => {
    const dir = temp();
    const outside = temp();
    mkdirSync(join(dir, 'studio', 'a.json'), { recursive: true });
    symlinkSync(outside, join(dir, 'gen'));
    const files = await open(dir);
    await expect(files.writeText('studio/a.json', 'x')).rejects.toMatchObject({
      code: 'denied',
    });
    await expect(files.writeText('gen/x.ts', 'x')).rejects.toMatchObject({
      code: 'denied',
      message: FILE_MESSAGES.refused,
    });
    expect(readdirSync(outside)).toEqual([]);
  });

  it('이름 바꾸기에 실패하면 임시 파일을 지우고 오류를 그대로', async () => {
    const dir = temp();
    const broken: ProjectFs = {
      ...fs,
      rename: async () => {
        throw new Error('EBUSY');
      },
    };
    const files = await open(dir, broken);
    await expect(files.writeText('a.json', 'x')).rejects.toThrow('EBUSY');
    expect(readdirSync(dir)).toEqual([]);
    const worse: ProjectFs = {
      ...broken,
      remove: async () => {
        throw new Error('EPERM');
      },
    };
    await expect(
      (await open(dir, worse)).writeText('a.json', 'x')
    ).rejects.toThrow('EBUSY');
  });

  it('생성 파일: 새로 쓰고, 같으면 그대로, 손으로 고쳤으면 건너뛴다', async () => {
    const dir = temp();
    const files = await open(dir);
    const generated = createCodeGenerator().feature(hello, project);
    expect((await files.writeManaged(generated)).action).toBe('written');
    expect((await files.writeManaged(generated)).action).toBe('unchanged');
    writeFileSync(join(dir, generated.path), `${generated.text}// 손\n`);
    expect(await files.writeManaged(generated)).toMatchObject({
      before: 'modified',
      action: 'skipped',
    });
  });

  it('생성 파일 폴더가 링크면 denied (전체 경로를 문구에 넣지 않는다)', async () => {
    const dir = temp();
    const outside = temp();
    mkdirSync(join(dir, 'src', 'studio'), { recursive: true });
    symlinkSync(outside, join(dir, 'src', 'studio', 'generated'));
    const files = await open(dir);
    const generated = createCodeGenerator().feature(hello, project);
    const error = await files.writeManaged(generated).catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: 'denied',
      message: FILE_MESSAGES.refused,
    });
    expect(String((error as Error).message)).not.toContain(dir);
    await expect(
      files.writeManaged({
        ...generated,
        featureId: '../x',
        path: 'src/studio/generated/../x.ts',
      })
    ).rejects.toMatchObject({ code: 'denied' });
    expect(readdirSync(outside)).toEqual([]);
  });

  it('그 밖의 파일 시스템 오류는 그대로', async () => {
    const dir = temp();
    const files = await open(dir, {
      ...fs,
      writeNew: async () => {
        throw new Error('ENOSPC');
      },
    });
    const generated = createCodeGenerator().feature(hello, project);
    await expect(files.writeManaged(generated)).rejects.toThrow('ENOSPC');
  });

  it('처음 한 번만 쓰는 파일', async () => {
    const dir = temp();
    const files = await open(dir);
    expect(await files.writeIfAbsent('src/hooks/a.ts', 'a')).toBe(true);
    expect(await files.writeIfAbsent('src/hooks/a.ts', 'b')).toBe(false);
    expect(readFileSync(join(dir, 'src/hooks/a.ts'), 'utf8')).toBe('a');
  });

  it('처음 한 번만 쓰는 이진 파일: 폴더를 만들며 쓰고, 자리에 무엇이든 있으면 그대로 둔다. 가는 길이 링크면 denied', async () => {
    const dir = temp();
    const outside = temp();
    const files = await open(dir);
    const bytes = new Uint8Array([0x1f, 0x8b, 0, 255]);
    expect(await files.writeBytesIfAbsent('vendor/a.tgz', bytes)).toBe(true);
    expect(
      await files.writeBytesIfAbsent('vendor/a.tgz', new Uint8Array([1]))
    ).toBe(false);
    expect([...readFileSync(join(dir, 'vendor/a.tgz'))]).toEqual([
      0x1f, 0x8b, 0, 255,
    ]);
    symlinkSync(outside, join(dir, 'linked'));
    await expect(
      files.writeBytesIfAbsent('linked/a.tgz', bytes)
    ).rejects.toMatchObject({ code: 'denied' });
    expect(readdirSync(outside)).toEqual([]);
  });
});

describe('옮기기·지우기', () => {
  it('일반 파일만 옮기고, 받는 자리에 무엇이 있으면 거절한다', async () => {
    const dir = temp();
    const outside = temp();
    mkdirSync(join(dir, 'studio', 'features'), { recursive: true });
    writeFileSync(join(dir, 'studio', 'features', 'a.json'), 'A');
    writeFileSync(join(dir, 'taken.json'), 'T');
    symlinkSync(join(outside), join(dir, 'link.json'));
    const files = await open(dir);
    await files.move('studio/features/a.json', 'studio/ejected/a.json');
    expect(readFileSync(join(dir, 'studio/ejected/a.json'), 'utf8')).toBe('A');
    expect(existsSync(join(dir, 'studio/features/a.json'))).toBe(false);
    await expect(
      files.move('studio/features/a.json', 'b.json')
    ).rejects.toMatchObject({
      code: 'denied',
    });
    await expect(files.move('nowhere/a.json', 'b.json')).rejects.toMatchObject({
      code: 'denied',
    });
    await expect(files.move('link.json', 'b.json')).rejects.toMatchObject({
      code: 'denied',
    });
    await expect(files.move('studio', 'b.json')).rejects.toMatchObject({
      code: 'denied',
    });
    await expect(
      files.move('studio/ejected/a.json', 'taken.json')
    ).rejects.toMatchObject({
      code: 'denied',
      message: FILE_MESSAGES.exists('taken.json'),
    });
  });

  it('지우기: 없으면 그대로, 파일이 아닌 것은 거절', async () => {
    const dir = temp();
    const outside = temp();
    writeFileSync(join(outside, 'keep'), 'k');
    writeFileSync(join(dir, 'a'), 'a');
    mkdirSync(join(dir, 'd'));
    symlinkSync(outside, join(dir, 'l'));
    const files = await open(dir);
    await files.remove('a');
    expect(existsSync(join(dir, 'a'))).toBe(false);
    await files.remove('a');
    await files.remove('none/a');
    await expect(files.remove('d')).rejects.toMatchObject({ code: 'denied' });
    await expect(files.remove('l/keep')).rejects.toMatchObject({
      code: 'denied',
    });
    expect(existsSync(join(outside, 'keep'))).toBe(true);
  });

  it('임시 파일 이름은 영문·숫자', () => {
    expect(uniqueToken()).toMatch(/^[A-Za-z0-9]+$/);
    expect(uniqueToken()).not.toBe(uniqueToken());
  });
});

describe('node:fs 구현', () => {
  it('종류: 파일·폴더·링크·그 밖, 없으면 null, 그 밖의 오류는 던진다', async () => {
    const dir = temp();
    writeFileSync(join(dir, 'f'), '');
    symlinkSync(join(dir, 'f'), join(dir, 'l'));
    expect(await fs.kind(join(dir, 'f'))).toBe('file');
    expect(await fs.kind(dir)).toBe('directory');
    expect(await fs.kind(join(dir, 'l'))).toBe('symlink');
    expect(await fs.kind(join(dir, 'none'))).toBeNull();
    expect(await fs.kind(join(dir, 'f', 'under-file'))).toBeNull();
    await expect(fs.kind('bad\0path')).rejects.toThrow();
    const stats = (kind: 'link' | 'dir' | 'file' | 'other') => ({
      isSymbolicLink: () => kind === 'link',
      isDirectory: () => kind === 'dir',
      isFile: () => kind === 'file',
    });
    expect(entryKind(stats('other'))).toBe('other');
  });

  it('새 파일로만 쓴다 (있으면 실패)', async () => {
    const dir = temp();
    await fs.writeNew(join(dir, 'n'), new TextEncoder().encode('1'));
    await expect(
      fs.writeNew(join(dir, 'n'), new TextEncoder().encode('2'))
    ).rejects.toThrow();
    expect(readFileSync(join(dir, 'n'), 'utf8')).toBe('1');
    await fs.mkdir(join(dir, 'd'));
    expect(await fs.list(dir)).toEqual(['d', 'n']);
    await fs.remove(join(dir, 'n'));
    await fs.remove(join(dir, 'n'));
    expect(await fs.realpath(dir)).toBe(dir);
  });
});

describe('원본 JSON 읽기', () => {
  it('프로젝트: 없음, JSON 아님, 모양이 틀림, 맞음', async () => {
    const dir = temp();
    const files = await open(dir);
    expect(await loadProject(files)).toEqual({
      value: null,
      raw: undefined,
      issues: [
        {
          code: 'S001',
          severity: 'error',
          path: '',
          message: MODEL_MESSAGES.missing('studio/project.json'),
        },
      ],
    });
    mkdirSync(join(dir, 'studio'));
    writeFileSync(join(dir, 'studio/project.json'), '{');
    expect((await loadProject(files)).issues[0]?.message).toBe(
      MODEL_MESSAGES.notJson('studio/project.json')
    );
    writeFileSync(join(dir, 'studio/project.json'), '{"schemaVersion":9}');
    expect((await loadProject(files)).issues[0]?.code).toBe('S002');
    writeFileSync(join(dir, 'studio/project.json'), JSON.stringify(project));
    expect(await loadProject(files)).toMatchObject({
      value: project,
      issues: [],
    });
    // 옛 버전(v1)은 올려서 돌려준다 (읽은 그대로의 값은 raw)
    const v1 = { ...project, schemaVersion: 1 };
    writeFileSync(join(dir, 'studio/project.json'), JSON.stringify(v1));
    expect(await loadProject(files)).toMatchObject({
      value: { ...project, schemaVersion: 2 },
      raw: v1,
      issues: [],
    });
  });

  it('방별 설정', async () => {
    const dir = temp();
    const files = await open(dir);
    expect((await loadRooms(files, [])).value).toBeNull();
    mkdirSync(join(dir, 'studio'));
    writeFileSync(join(dir, 'studio/rooms.json'), JSON.stringify(rooms));
    const loaded = await loadRooms(files, ['hello']);
    expect(loaded.value).toEqual(rooms);
    writeFileSync(join(dir, 'studio/rooms.json'), '[]');
    expect((await loadRooms(files, [])).value).toBeNull();
    expect(parseJson('nope')).toBeUndefined();
  });
});
