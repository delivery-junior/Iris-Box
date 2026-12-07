// 편집기 찾기와 열기 (docs/STUDIO.md 6장).
// - 찾는 곳은 STUDIO.md 의 표 그대로다. 표의 경로는 각 편집기의 알려진 기본 설치 위치이며 이 저장소에서 실제 설치본으로 확인하지 않았다.
// - 실행은 인자 배열로, 셸 없이, 떼어 놓고(기다리지 않음). Windows 는 배치 파일(code.cmd)이 아니라 실행 파일(Code.exe)만 찾는다.
//   macOS 는 앱 묶음 안의 명령줄 도구를 실행한다.
// - 넘기는 경로는 프로젝트 폴더와 그 안의 파일뿐이다. 화면이 준 파일 경로는 심볼릭 링크를 풀어 폴더 안인지 확인한다.
import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import type { EDITOR_IDS } from '@iris-box/contract';
import { IrisBoxError } from '@iris-box/core';

export type EditorId = (typeof EDITOR_IDS)[number];

/** 편집기를 찾고 띄우는 데 쓰는 바깥 세계. 테스트는 운영체제별 가짜를 꽂는다 */
export interface EditorHost {
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 사용자 홈 폴더 (~/Applications) */
  readonly homeDir: string;
  /** 실행할 수 있는 파일이 있는지 */
  isFile(path: string): boolean;
  /** 심볼릭 링크를 푼 절대 경로. 없으면 던진다 */
  realpath(path: string): Promise<string>;
  /** 떼어 놓고 띄운다. 셸을 쓰지 않는다. 띄우지 못하면 onError 로 (이미 답한 뒤일 수 있다) */
  launch(
    cmd: string,
    args: readonly string[],
    onError: (error: unknown) => void
  ): void;
}

export function nodeEditorHost(): EditorHost {
  return {
    platform: process.platform,
    env: process.env,
    homeDir: homedir(),
    isFile(path) {
      try {
        // 실행 권한까지 본다 (Windows 에서 X_OK 는 있는지만 본다)
        if (!statSync(path).isFile()) return false;
        accessSync(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    },
    realpath: (path) => realpath(path),
    launch(cmd, args, onError) {
      const child = spawn(cmd, [...args], {
        detached: true,
        stdio: 'ignore',
        shell: false,
      });
      child.on('error', onError);
      child.unref();
    },
  };
}

export interface FoundEditor {
  id: Exclude<EditorId, 'system'>;
  name: string;
  /** 실행할 파일의 절대 경로 */
  command: string;
}

const NAMES: Record<FoundEditor['id'], string> = {
  vscode: 'VS Code',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  zed: 'Zed',
};

/** 파일 관리자로 여는 항목의 이름 (app.editors 의 마지막 줄) */
export const SYSTEM_EDITOR_NAME = '파일 관리자';

type Candidate = { abs: string } | { onPath: string };

function pathOf(host: EditorHost) {
  return host.platform === 'win32' ? win32 : posix;
}

/** 운영체제별 찾는 곳. STUDIO.md 6장의 표 */
function candidates(host: EditorHost): [FoundEditor['id'], Candidate[]][] {
  const { join } = pathOf(host);
  if (host.platform === 'win32') {
    const local = host.env.LOCALAPPDATA;
    const programFiles = host.env.ProgramFiles;
    const under = (base: string | undefined, ...parts: string[]) =>
      base ? [{ abs: join(base, ...parts) }] : [];
    return [
      [
        'vscode',
        [
          ...under(local, 'Programs', 'Microsoft VS Code', 'Code.exe'),
          ...under(programFiles, 'Microsoft VS Code', 'Code.exe'),
          { onPath: 'code' },
        ],
      ],
      [
        'cursor',
        [
          ...under(local, 'Programs', 'cursor', 'Cursor.exe'),
          { onPath: 'cursor' },
        ],
      ],
      [
        'windsurf',
        [
          ...under(local, 'Programs', 'Windsurf', 'Windsurf.exe'),
          { onPath: 'windsurf' },
        ],
      ],
      ['zed', [{ onPath: 'zed' }]],
    ];
  }
  if (host.platform === 'darwin') {
    // 앱 묶음 안의 명령줄 도구
    const bundle = (app: string, tool: string[]) => [
      { abs: join('/Applications', app, ...tool) },
      { abs: join(host.homeDir, 'Applications', app, ...tool) },
    ];
    const electronCli = (name: string) => [
      'Contents',
      'Resources',
      'app',
      'bin',
      name,
    ];
    return [
      [
        'vscode',
        [
          ...bundle('Visual Studio Code.app', electronCli('code')),
          { onPath: 'code' },
        ],
      ],
      [
        'cursor',
        [...bundle('Cursor.app', electronCli('cursor')), { onPath: 'cursor' }],
      ],
      [
        'windsurf',
        [
          ...bundle('Windsurf.app', electronCli('windsurf')),
          { onPath: 'windsurf' },
        ],
      ],
      [
        'zed',
        [...bundle('Zed.app', ['Contents', 'MacOS', 'cli']), { onPath: 'zed' }],
      ],
    ];
  }
  return [
    [
      'vscode',
      [{ onPath: 'code' }, { abs: '/usr/bin/code' }, { abs: '/snap/bin/code' }],
    ],
    ['cursor', [{ onPath: 'cursor' }]],
    ['windsurf', [{ onPath: 'windsurf' }]],
    ['zed', [{ onPath: 'zed' }]],
  ];
}

/** PATH 에서 찾는다. Windows 는 .exe 만 (배치 파일은 셸 없이 실행할 수 없다). PATH 의 키는 대소문자를 가리지 않는다 */
function onPath(host: EditorHost, name: string): string | undefined {
  const windows = host.platform === 'win32';
  const key = windows
    ? Object.keys(host.env).find((k) => k.toUpperCase() === 'PATH')
    : 'PATH';
  const value = key === undefined ? undefined : host.env[key];
  if (!value) return undefined;
  const { join, isAbsolute } = pathOf(host);
  for (const dir of value.split(windows ? ';' : ':')) {
    // 빈 칸·상대 경로(현재 폴더)는 보지 않는다 — 프로젝트 폴더에 놓인 같은 이름의 파일이 실행되지 않게
    if (!dir || !isAbsolute(dir)) continue;
    const file = join(dir, windows ? `${name}.exe` : name);
    if (host.isFile(file)) return file;
  }
  return undefined;
}

/** 이 컴퓨터에서 찾은 편집기 (표의 순서) */
export function findEditors(host: EditorHost): FoundEditor[] {
  const found: FoundEditor[] = [];
  for (const [id, places] of candidates(host)) {
    for (const place of places) {
      const command =
        'abs' in place
          ? host.isFile(place.abs)
            ? place.abs
            : undefined
          : onPath(host, place.onPath);
      if (command) {
        found.push({ id, name: NAMES[id], command });
        break;
      }
    }
  }
  return found;
}

/** 운영체제의 파일 관리자 */
export function fileManager(platform: NodeJS.Platform): string {
  if (platform === 'win32') return 'explorer.exe';
  if (platform === 'darwin') return 'open';
  return 'xdg-open';
}

/** 편집기에 넘길 인자. 경로는 모두 절대 경로라 '-' 로 시작하지 않는다 (옵션으로 읽히지 않는다) */
export function editorArgs(
  editor: FoundEditor,
  folder: string,
  target?: { file: string; line: number }
): string[] {
  if (!target) return [folder];
  const at = `${target.file}:${target.line}`;
  return editor.id === 'zed' ? [folder, at] : [folder, '--goto', at];
}

/**
 * 화면이 준 프로젝트 안의 파일 경로를 확인해 심볼릭 링크를 푼 절대 경로로 바꾼다.
 * 절대 경로, 폴더 밖을 가리키는 경로(`..`, 링크)는 denied. 없는 파일은 input.
 */
export async function resolveInside(
  host: EditorHost,
  root: string,
  file: string
): Promise<string> {
  const path = pathOf(host);
  if (file.includes('\0') || posix.isAbsolute(file) || win32.isAbsolute(file)) {
    throw new IrisBoxError(
      'denied',
      '프로젝트 폴더 밖의 파일은 열 수 없습니다.'
    );
  }
  let real: string;
  try {
    real = await host.realpath(path.resolve(root, file));
  } catch {
    throw new IrisBoxError('input', '파일을 찾을 수 없습니다.');
  }
  const relative = path.relative(root, real);
  if (relative === '') {
    throw new IrisBoxError('input', '폴더가 아니라 파일을 선택해 주세요.');
  }
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new IrisBoxError(
      'denied',
      '프로젝트 폴더 밖의 파일은 열 수 없습니다.'
    );
  }
  return real;
}
