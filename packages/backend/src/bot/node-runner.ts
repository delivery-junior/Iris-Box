// 봇을 무엇으로 실행하나 (docs/ARCHITECTURE.md "사용자 봇은 항상 별도 프로세스").
//
// 두 가지를 같은 모양 뒤에 둔다 — 어느 쪽을 기본으로 할지는 소유자 결정이다 (docs/WORK-BREAKDOWN.md "소유자가 정해야 하는 것"):
// - bundledNode: 앱에 든 Electron 을 Node 로 실행한다 (ELECTRON_RUN_AS_NODE=1). npm 도 앱에 함께 넣은 것을 그 Node 로 실행한다.
//   → 미확인 가정: 이 방식으로 node-iris 프로젝트의 설치·빌드·실행이 세 운영체제에서 되는지는 아직 확인하지 않았다.
// - systemNode: 이 컴퓨터에 설치된 Node.js 와 그 옆의 npm.
//
// npm 은 셸 스크립트(npm, npm.cmd)가 아니라 npm-cli.js 를 Node 로 직접 실행한다 — 셸을 쓰지 않고(Windows 의 .cmd 는
// 셸 없이 띄울 수 없다) 인자를 배열로만 넘기기 위해서다.
//
// `npm run build` 가 부르는 node_modules/.bin/tsc(`#!/usr/bin/env node`, Windows 는 tsc.cmd)나 의존성의 설치 스크립트는
// PATH 에서 `node` 를 찾는다. Node.js 를 설치하지 않은 컴퓨터에서도 되도록, 모든 자식(설치·빌드·실행)의 PATH 맨 앞에
// 이 실행기의 `node` 가 있는 폴더를 둔다 (nodeDir). 앱에 든 Electron 은 이름이 node 가 아니므로, 설정 폴더 아래에
// Electron 을 ELECTRON_RUN_AS_NODE=1 로 실행하는 작은 대리 스크립트(POSIX `node`, Windows `node.cmd`)를 만든다.
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix, win32 } from 'node:path';

/** 띄울 명령 하나 (ProcessHost 의 ChildSpec 에 그대로 들어간다) */
export interface NodeCommand {
  cmd: string;
  args: string[];
  /** 기본 환경에 더할 값 */
  env: Record<string, string>;
}

export interface NodeRunner {
  readonly kind: 'bundled' | 'system';
  /** 자식이 도는 운영체제 (PATH 의 이름·구분자, 대리 스크립트의 모양) */
  readonly platform: NodeJS.Platform;
  /**
   * 자식의 PATH 맨 앞에 둘 폴더 — 그 안의 `node` 가 이 실행기의 Node 다. bundled 는 dataDir(앱의 설정 폴더) 아래에
   * 대리 스크립트를 만들고(이미 같은 것이 있으면 그대로) 그 폴더를, system 은 node 실행 파일이 있는 폴더를 돌려준다.
   */
  nodeDir(dataDir: string): string;
  /** 지금 쓸 실행기 그대로 (설정으로 바뀌는 실행기는 지금 고른 것을 돌려준다) — 봇 하나를 시작하는 동안 같은 것을 쓰려고 */
  current(): NodeRunner;
  /** node <args> */
  node(args: readonly string[]): NodeCommand;
  /** npm <args> */
  npm(args: readonly string[]): NodeCommand;
}

/**
 * 앱에 든 Electron 을 Node 로. execPath 는 Electron 실행 파일(process.execPath), npmCli 는 앱에 함께 넣은
 * npm 의 bin/npm-cli.js. Electron 의 RunAsNode fuse 가 켜져 있어야 한다 (WP-14).
 */
export function bundledNode(options: {
  execPath: string;
  npmCli: string;
  platform: NodeJS.Platform;
}): NodeRunner {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  const runner: NodeRunner = {
    kind: 'bundled',
    current: () => runner,
    platform: options.platform,
    nodeDir: (dataDir) =>
      writeNodeShim(dataDir, options.execPath, options.platform),
    node: (args) => ({ cmd: options.execPath, args: [...args], env }),
    npm: (args) => ({
      cmd: options.execPath,
      args: [options.npmCli, ...args],
      env,
    }),
  };
  return runner;
}

/** Node.js 설치 폴더 안에서 npm-cli.js 가 있는 곳 (공식 설치 파일의 배치) */
export function npmCliBeside(
  nodePath: string,
  platform: NodeJS.Platform
): string {
  const bin = dirname(nodePath);
  return platform === 'win32'
    ? join(bin, 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : join(bin, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
}

/**
 * 이 컴퓨터의 Node.js. nodePath 는 node 실행 파일의 절대 경로(찾는 것은 부르는 쪽의 일), npmCli 를 주지 않으면
 * 공식 설치 파일의 배치에서 찾는다.
 */
export function systemNode(options: {
  nodePath: string;
  platform: NodeJS.Platform;
  npmCli?: string;
}): NodeRunner {
  const npmCli =
    options.npmCli ?? npmCliBeside(options.nodePath, options.platform);
  const runner: NodeRunner = {
    kind: 'system',
    current: () => runner,
    platform: options.platform,
    nodeDir: (dataDir) => {
      // 이름이 node(.exe) 이면 그 폴더를 그대로. 아니면(Debian 의 nodejs 처럼) 그 실행 파일을 부르는 node 대리를 만든다
      // (대리의 ELECTRON_RUN_AS_NODE=1 은 Electron 이 아닌 Node.js 에는 아무 뜻이 없다)
      const windows = options.platform === 'win32';
      const path = windows ? win32 : posix;
      const name = path.basename(options.nodePath);
      return (windows ? name.toLowerCase() === 'node.exe' : name === 'node')
        ? path.dirname(options.nodePath)
        : writeNodeShim(dataDir, options.nodePath, options.platform);
    },
    node: (args) => ({ cmd: options.nodePath, args: [...args], env: {} }),
    npm: (args) => ({
      cmd: options.nodePath,
      args: [npmCli, ...args],
      env: {},
    }),
  };
  return runner;
}

/** 대리 스크립트를 두는 곳: <dataDir>/node-shim/<execPath 의 해시> — 설치마다(실행 파일 경로마다) 따로 */
export function nodeShimDir(dataDir: string, execPath: string): string {
  const id = createHash('sha256').update(execPath).digest('hex').slice(0, 16);
  return join(dataDir, 'node-shim', id);
}

/**
 * `node` 대리 스크립트의 이름과 내용. 실행 파일 경로만 들어간다 (비밀값·환경 변수 값은 넣지 않는다).
 * - POSIX: sh 스크립트. 경로는 작은따옴표로 감싸고 안의 작은따옴표는 '\'' 로 — 빈칸·$·` 가 있어도 글자 그대로다.
 * - Windows: node.cmd. 경로는 큰따옴표로 감싼다(Windows 경로에는 " 가 올 수 없다). cmd 는 따옴표 안에서도 % 를 풀므로 %% 로.
 *   tsc.cmd 같은 shim 과 npm 이 cmd.exe 로 돌리는 스크립트는 "node" 를 PATH·PATHEXT 로 찾아 이것을 부른다.
 *   알려진 한계: 셸 없이 `spawn('node')` 하는 코드는 .cmd 를 찾지 못한다(Windows 는 .exe 만). Electron 실행 파일을
 *   node.exe 로 복사할 수는 없어(옆의 DLL·자원이 필요) 그런 패키지에는 "이 컴퓨터의 Node.js 사용"을 쓴다.
 *   `process.execPath` 로 띄우는 코드는 물려받은 ELECTRON_RUN_AS_NODE=1 때문에 그대로 된다.
 */
export function nodeShim(
  execPath: string,
  platform: NodeJS.Platform
): { name: string; text: string } {
  if (platform === 'win32') {
    return {
      name: 'node.cmd',
      text: [
        '@ECHO OFF',
        'SETLOCAL',
        'SET "ELECTRON_RUN_AS_NODE=1"',
        `"${execPath.replaceAll('%', '%%')}" %*`,
        'EXIT /B %ERRORLEVEL%',
        '',
      ].join('\r\n'),
    };
  }
  return {
    name: 'node',
    text: [
      '#!/bin/sh',
      'ELECTRON_RUN_AS_NODE=1',
      'export ELECTRON_RUN_AS_NODE',
      `exec '${execPath.replaceAll("'", "'\\''")}' "$@"`,
      '',
    ].join('\n'),
  };
}

/**
 * 대리 스크립트를 만든다. 폴더는 0700, 파일은 0700(POSIX 에서 주인만 실행). 같은 내용이 이미 있으면 건드리지 않는다.
 * - dataDir 아래의 node-shim/ 과 해시 폴더는 하나씩 lstat 으로 보고, 없으면 그 자리에 하나만 만든다(재귀로 만들지 않는다).
 *   있는데 심볼릭 링크·파일이면 따라가지 않고 거절한다.
 * - 임시 파일은 아무도 모르는 이름으로 새로만(wx) 만든다 — 미리 놓인 링크나 파일에 쓰지 않는다. 다 쓴 뒤 이름을 바꿔,
 *   쓰는 도중의 반쪽 파일을 자식이 실행하지 않게 한다.
 * dataDir 자체는 앱의 설정 폴더(이 사용자만 쓰는 0700 폴더)라 믿는다.
 */
function writeNodeShim(
  dataDir: string,
  execPath: string,
  platform: NodeJS.Platform
): string {
  const dir = nodeShimDir(dataDir, execPath);
  const shim = nodeShim(execPath, platform);
  const file = join(dir, shim.name);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  for (const path of [dirname(dir), dir]) ensureOwnDir(path);
  if (readIfFile(file) === shim.text) return dir;
  const temporary = join(dir, `.node-${randomBytes(8).toString('hex')}.tmp`);
  try {
    writeFileSync(temporary, shim.text, { mode: 0o700, flag: 'wx' });
    chmodSync(temporary, 0o700);
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
  return dir;
}

/** path 가 진짜 폴더인지 본다. 없으면 0700 으로 하나 만든다. 링크·파일이면 던진다 */
function ensureOwnDir(path: string): void {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    mkdirSync(path, { mode: 0o700 });
    return;
  }
  if (!stat.isDirectory()) {
    throw new Error(`node 대리 스크립트 자리가 폴더가 아닙니다: ${path}`);
  }
}

/** 보통 파일의 내용. 읽을 수 없으면 undefined(새로 쓰다가 까닭이 드러난다), 심볼릭 링크·폴더면 던진다 */
function readIfFile(path: string): string | undefined {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return undefined;
  }
  if (!stat.isFile()) {
    throw new Error(`node 대리 스크립트 자리가 일반 파일이 아닙니다: ${path}`);
  }
  return readFileSync(path, 'utf8');
}

/**
 * env 의 PATH 맨 앞에 dir 을 둔다 (새 객체). Windows 는 이름의 대소문자를 가리지 않으므로 Path·PATH 를 하나로 모아
 * 처음 있던 이름으로 둔다 — 둘이 함께 있으면 자식이 어느 것을 볼지 정해져 있지 않다.
 */
export function withNodeFirst(
  env: Readonly<Record<string, string | undefined>>,
  dir: string,
  platform: NodeJS.Platform
): Record<string, string | undefined> {
  const windows = platform === 'win32';
  const isPath = (key: string) =>
    windows ? key.toUpperCase() === 'PATH' : key === 'PATH';
  const out: Record<string, string | undefined> = {};
  let name: string | undefined;
  let rest: string | undefined;
  for (const [key, value] of Object.entries(env)) {
    if (!isPath(key)) {
      out[key] = value;
    } else if (name === undefined) {
      name = key;
      rest = value;
    }
  }
  const delimiter = windows ? ';' : ':';
  out[name ?? 'PATH'] = rest ? `${dir}${delimiter}${rest}` : dir;
  return out;
}
