import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { IrisBoxError } from '@iris-box/core';
import {
  SYSTEM_EDITOR_NAME,
  editorArgs,
  fileManager,
  findEditors,
  nodeEditorHost,
  resolveInside,
  type EditorHost,
} from '../../src/app/index.ts';
import { fakeHost } from './fake-editor-host.ts';

const ids = (host: EditorHost) =>
  findEditors(host).map(({ id, command }) => `${id}=${command}`);

describe('findEditors — STUDIO.md 6장의 표', () => {
  it('Windows: 설치 폴더의 .exe, 그다음 PATH 의 .exe (PATH 키의 대소문자는 가리지 않는다)', () => {
    const host = fakeHost({
      platform: 'win32',
      env: {
        LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
        ProgramFiles: 'C:\\Program Files',
        Path: ';relative\\bin;C:\\tools',
      },
      files: [
        'C:\\Program Files\\Microsoft VS Code\\Code.exe',
        'C:\\Users\\u\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
        'C:\\tools\\windsurf.exe',
        'C:\\tools\\zed.exe',
        'relative\\bin\\code.exe',
      ],
    });
    expect(ids(host)).toEqual([
      'vscode=C:\\Program Files\\Microsoft VS Code\\Code.exe',
      'cursor=C:\\Users\\u\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
      'windsurf=C:\\tools\\windsurf.exe',
      'zed=C:\\tools\\zed.exe',
    ]);
    expect(findEditors(host)[0]?.name).toBe('VS Code');
  });

  it('Windows: 설치 폴더 변수와 PATH 가 없으면 아무것도 없다. 배치 파일은 찾지 않는다', () => {
    expect(
      ids(fakeHost({ platform: 'win32', files: ['C:\\x\\code.cmd'] }))
    ).toEqual([]);
    expect(
      ids(
        fakeHost({
          platform: 'win32',
          env: { PATH: 'C:\\x' },
          files: ['C:\\x\\code.cmd'],
        })
      )
    ).toEqual([]);
    expect(
      ids(
        fakeHost({
          platform: 'win32',
          env: {
            LOCALAPPDATA: 'C:\\L',
            PATH: 'C:\\x',
          },
          files: ['C:\\L\\Programs\\Microsoft VS Code\\Code.exe'],
        })
      )
    ).toEqual(['vscode=C:\\L\\Programs\\Microsoft VS Code\\Code.exe']);
  });

  it('macOS: /Applications, ~/Applications 의 앱 묶음 안 명령줄 도구, 그다음 PATH', () => {
    const host = fakeHost({
      platform: 'darwin',
      homeDir: '/Users/u',
      env: { PATH: '/usr/local/bin' },
      files: [
        '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
        '/Users/u/Applications/Cursor.app/Contents/Resources/app/bin/cursor',
        '/usr/local/bin/windsurf',
        '/Applications/Zed.app/Contents/MacOS/cli',
      ],
    });
    expect(ids(host)).toEqual([
      'vscode=/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
      'cursor=/Users/u/Applications/Cursor.app/Contents/Resources/app/bin/cursor',
      'windsurf=/usr/local/bin/windsurf',
      'zed=/Applications/Zed.app/Contents/MacOS/cli',
    ]);
  });

  it('Linux: PATH 먼저, 그다음 /usr/bin/code, /snap/bin/code. 빈 칸·상대 경로는 보지 않는다', () => {
    expect(
      ids(
        fakeHost({
          platform: 'linux',
          env: { PATH: '::.:bin:/opt/bin' },
          files: [
            '/opt/bin/code',
            '/opt/bin/zed',
            '/usr/bin/code',
            'bin/cursor',
          ],
        })
      )
    ).toEqual(['vscode=/opt/bin/code', 'zed=/opt/bin/zed']);
    expect(
      ids(fakeHost({ platform: 'linux', files: ['/snap/bin/code'] }))
    ).toEqual(['vscode=/snap/bin/code']);
    expect(ids(fakeHost({ platform: 'linux', env: { PATH: '' } }))).toEqual([]);
  });
});

describe('여는 방법', () => {
  it('파일 관리자는 운영체제마다 하나', () => {
    expect(fileManager('win32')).toBe('explorer.exe');
    expect(fileManager('darwin')).toBe('open');
    expect(fileManager('linux')).toBe('xdg-open');
    expect(SYSTEM_EDITOR_NAME).toBe('파일 관리자');
  });

  it('인자: 폴더만, 폴더 + --goto 파일:줄, Zed 는 폴더 + 파일:줄', () => {
    const code = { id: 'vscode', name: 'VS Code', command: '/c' } as const;
    const zed = { id: 'zed', name: 'Zed', command: '/z' } as const;
    expect(editorArgs(code, '/proj')).toEqual(['/proj']);
    expect(editorArgs(code, '/proj', { file: '/proj/a.ts', line: 3 })).toEqual([
      '/proj',
      '--goto',
      '/proj/a.ts:3',
    ]);
    expect(editorArgs(zed, '/proj', { file: '/proj/a.ts', line: 1 })).toEqual([
      '/proj',
      '/proj/a.ts:1',
    ]);
  });
});

describe('resolveInside — 프로젝트 폴더 밖은 거절', () => {
  const code = async (work: Promise<unknown>) => {
    try {
      await work;
    } catch (error) {
      expect(error).toBeInstanceOf(IrisBoxError);
      return (error as IrisBoxError).code;
    }
    return 'ok';
  };

  it('안의 파일은 링크를 푼 절대 경로로 바꾼다', async () => {
    const host = fakeHost({
      platform: 'linux',
      links: { '/proj/link.ts': '/proj/src/real.ts' },
    });
    expect(await resolveInside(host, '/proj', 'src/a.ts')).toBe(
      '/proj/src/a.ts'
    );
    expect(await resolveInside(host, '/proj', 'link.ts')).toBe(
      '/proj/src/real.ts'
    );
  });

  it('절대 경로, .., 밖으로 가는 링크, 널 문자는 denied. 없는 파일·폴더 자체는 input', async () => {
    const host = fakeHost({
      platform: 'linux',
      files: ['/etc/passwd'],
      links: { '/proj/out': '/etc/passwd', '/': '/' },
    });
    expect(await code(resolveInside(host, '/proj', '/etc/passwd'))).toBe(
      'denied'
    );
    expect(await code(resolveInside(host, '/proj', 'C:\\x'))).toBe('denied');
    expect(await code(resolveInside(host, '/proj', 'a\0b'))).toBe('denied');
    expect(await code(resolveInside(host, '/proj', '../etc/passwd'))).toBe(
      'denied'
    );
    expect(await code(resolveInside(host, '/proj', 'out'))).toBe('denied');
    expect(await code(resolveInside(host, '/proj', '..'))).toBe('denied'); // 뿌리 폴더
    expect(await code(resolveInside(host, '/proj', '.'))).toBe('input');
    const missing = fakeHost({ platform: 'linux' });
    missing.realpath = async () => {
      throw new Error('ENOENT');
    };
    expect(await code(resolveInside(missing, '/proj', 'none.ts'))).toBe(
      'input'
    );
  });

  it('Windows: 다른 드라이브로 가는 링크도 거절한다', async () => {
    const host = fakeHost({
      platform: 'win32',
      links: { 'C:\\proj\\out': 'D:\\secret.txt' },
    });
    expect(await code(resolveInside(host, 'C:\\proj', 'out'))).toBe('denied');
  });
});

describe('nodeEditorHost — 이 컴퓨터', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'iris-box-editors-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('운영체제·환경·홈을 그대로 보이고, 파일만 파일로 본다', async () => {
    const host = nodeEditorHost();
    expect(host.platform).toBe(process.platform);
    expect(host.env).toBe(process.env);
    expect(host.homeDir).toBe(homedir());
    const file = join(dir, 'a');
    writeFileSync(file, 'x', { mode: 0o755 });
    expect(host.isFile(file)).toBe(true);
    if (process.platform !== 'win32') {
      const plain = join(dir, 'plain');
      writeFileSync(plain, 'x', { mode: 0o644 });
      expect(host.isFile(plain)).toBe(false); // 실행 권한이 없다
    }
    expect(host.isFile(dir)).toBe(false);
    expect(host.isFile(join(dir, 'none'))).toBe(false);
    expect(await host.realpath(file)).toMatch(/a$/);
  });

  it('셸 없이 떼어 놓고 띄운다. 띄우지 못하면 onError 로 알린다', async () => {
    const host = nodeEditorHost();
    const errors: unknown[] = [];
    host.launch(process.execPath, ['-e', ''], (error) => errors.push(error));
    const failed = new Promise<unknown>((resolve) => {
      host.launch(join(dir, 'no-such-editor'), [], resolve);
    });
    expect(String(await failed)).toContain('ENOENT');
    expect(errors).toEqual([]);
  });
});
