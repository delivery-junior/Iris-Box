// 봇을 무엇으로 실행하나 (docs/ARCHITECTURE.md "사용자 봇은 항상 별도 프로세스").
//
// 두 가지를 같은 모양 뒤에 둔다 — 어느 쪽을 기본으로 할지는 소유자 결정이다 (docs/WORK-BREAKDOWN.md "소유자가 정해야 하는 것"):
// - bundledNode: 앱에 든 Electron 을 Node 로 실행한다 (ELECTRON_RUN_AS_NODE=1). npm 도 앱에 함께 넣은 것을 그 Node 로 실행한다.
//   → 미확인 가정: 이 방식으로 node-iris 프로젝트의 설치·빌드·실행이 세 운영체제에서 되는지는 아직 확인하지 않았다.
// - systemNode: 이 컴퓨터에 설치된 Node.js 와 그 옆의 npm.
//
// npm 은 셸 스크립트(npm, npm.cmd)가 아니라 npm-cli.js 를 Node 로 직접 실행한다 — 셸을 쓰지 않고(Windows 의 .cmd 는
// 셸 없이 띄울 수 없다) 인자를 배열로만 넘기기 위해서다.
import { dirname, join } from 'node:path';

/** 띄울 명령 하나 (ProcessHost 의 ChildSpec 에 그대로 들어간다) */
export interface NodeCommand {
  cmd: string;
  args: string[];
  /** 기본 환경에 더할 값 */
  env: Record<string, string>;
}

export interface NodeRunner {
  readonly kind: 'bundled' | 'system';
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
}): NodeRunner {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  return {
    kind: 'bundled',
    node: (args) => ({ cmd: options.execPath, args: [...args], env }),
    npm: (args) => ({
      cmd: options.execPath,
      args: [options.npmCli, ...args],
      env,
    }),
  };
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
  return {
    kind: 'system',
    node: (args) => ({ cmd: options.nodePath, args: [...args], env: {} }),
    npm: (args) => ({
      cmd: options.nodePath,
      args: [npmCli, ...args],
      env: {},
    }),
  };
}
