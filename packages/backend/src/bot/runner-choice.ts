// 봇 실행기 고르기 (bot.runner · bot.setRunner).
// 소유자 결정(2026-12-07): 기본은 앱에 든 Node — 사용자가 Node.js 를 설치하지 않아도 된다. 이 컴퓨터에 설치한 Node.js 는
// 설정에서 고를 때만 쓰고, 그때 찾은 실행 파일의 경로를 상태 파일(<homeDir>/bot-runner.json)에 적어 둔다.
//
// RunnerChoice 는 NodeRunner 이기도 하다 — BotManager 는 지금 고른 쪽으로 띄운다(고른 것은 다음에 띄우는 자식부터).
import { execFile } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { DEFAULT_NODE_RUNNER, NODE_RUNNERS } from '@iris-box/contract';
import { IrisBoxError } from '@iris-box/core';
import { Type, type Static } from 'typebox';
import { JsonStateStore } from '../config/state-store.ts';
import type { BackendFiles } from '../config/files.ts';
import type { SourceLogger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import {
  npmCliBeside,
  systemNode,
  type NodeCommand,
  type NodeRunner,
} from './node-runner.ts';

export const RUNNER_FILE = 'bot-runner.json';

const RunnerSchema = Type.Object({
  runner: Type.Enum(NODE_RUNNERS),
  /** system 일 때 고른 node 실행 파일 */
  nodePath: Type.Optional(Type.String()),
});
type StoredRunner = Static<typeof RunnerSchema>;

/** 봇 프로젝트(node-iris 틀)가 요구하는 Node.js 의 가장 낮은 판 (packages/studio-core/templates/package.json 의 engines) */
export const MIN_SYSTEM_NODE: readonly [number, number, number] = [22, 12, 0];

export const RUNNER_MESSAGES = {
  storedNodeGone:
    '설정에서 고른 Node.js 를 찾을 수 없거나 믿을 수 없게 바뀌어(아무나 쓸 수 있음) 앱에 든 Node 로 실행합니다.',
  noNpm: (path: string) =>
    `찾은 Node.js 옆에 npm 이 없습니다 (${path}). npm 과 함께 설치한 Node.js 를 쓰거나 앱에 든 Node 를 쓰세요.`,
  noSystemNode:
    '이 컴퓨터에서 쓸 수 있는 Node.js(22.12 이상)를 찾지 못했습니다. 앱에 든 Node 를 그대로 쓰세요.',
} as const;

/** 이 컴퓨터에서 찾은 Node.js */
export interface SystemNodeInfo {
  path: string;
  version: string;
  /** 판이 MIN_SYSTEM_NODE 이상인지 */
  usable: boolean;
}

/** `node -v` 의 글(v22.12.0)이 MIN_SYSTEM_NODE 이상인지 */
export function usableVersion(version: string): boolean {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!m) return false;
  const [major, minor, patch] = MIN_SYSTEM_NODE;
  const got = [Number(m[1]), Number(m[2]), Number(m[3])] as const;
  if (got[0] !== major) return got[0] > major;
  if (got[1] !== minor) return got[1] > minor;
  return got[2] >= patch;
}

/**
 * node 실행 파일을 찾아볼 자리 (앞의 것이 먼저). PATH 의 폴더들, 그리고 화면 앱이 셸의 PATH 를 물려받지 못하는 경우
 * (macOS 의 Finder 로 띄운 앱)를 위해 공식 설치 파일·Homebrew 가 두는 곳. nvm 같은 판 관리자의 폴더는 찾지 않는다.
 */
export function nodeCandidates(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform
): string[] {
  const windows = platform === 'win32';
  const path = windows ? win32 : posix;
  const value = Object.entries(env).find(([key]) =>
    windows ? key.toUpperCase() === 'PATH' : key === 'PATH'
  )?.[1];
  // 상대 경로(빈 칸, `.`)는 그때의 작업 폴더를 뜻하므로 찾지 않는다
  const dirs = (value ?? '')
    .split(path.delimiter)
    .filter((d) => path.isAbsolute(d));
  if (windows) {
    for (const base of [env.ProgramFiles, env.LOCALAPPDATA]) {
      if (base) dirs.push(path.join(base, 'nodejs'));
    }
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  }
  const name = windows ? 'node.exe' : 'node';
  return [...new Set(dirs.map((dir) => path.join(dir, name)))];
}

/** 찾기에 쓰는 것: 믿을 만한 보통 파일인지, `<path> -v` 의 결과 */
export interface NodeProbe {
  isFile(path: string): boolean;
  version(path: string): Promise<string | undefined>;
}

/**
 * 진짜 파일 시스템과 프로세스. -v 는 셸 없이, 5초 안에, PATH 만 물려주고 실행한다.
 * 찾은 파일을 실행하므로(-v 와, 사용자가 고르면 봇) POSIX 에서는 아무나 쓸 수 있는(o+w) 자리의 것은 건너뛴다 — 다른 사용자가
 * 놓거나 바꿀 수 있는 node 를 실행하지 않게. 보는 것: 찾은 자리의 폴더, 링크를 푼 실제 파일, 그 파일의 모든 조상 폴더
 * (sticky 폴더는 남의 것을 바꿀 수 없으므로 괜찮다).
 * 사용자 자신이 쓸 수 있는 폴더(~/.local/bin 등)는 그 사용자의 것이라 막지 않는다. 고르기 전에 화면에 경로와 판을 보여 준다.
 */
export function nodeProbe(
  platform: NodeJS.Platform = process.platform
): NodeProbe {
  const posixPath = platform !== 'win32';
  // 아무나 쓸 수 있는 것: 파일은 o+w, 폴더는 o+w 이면서 sticky 가 아닌 것 (/tmp 같은 sticky 폴더에서는 남의 것을
  // 지우거나 바꿀 수 없다)
  const openToOthers = (path: string) => {
    const { mode } = statSync(path);
    return (mode & 0o002) !== 0 && (mode & 0o1000) === 0;
  };
  return {
    isFile: (path) => {
      try {
        if (!statSync(path).isFile()) return false;
        if (!posixPath) return true;
        const real = realpathSync(path);
        const checked = [posix.dirname(path), real];
        for (let dir = posix.dirname(real); ; dir = posix.dirname(dir)) {
          checked.push(dir);
          if (dir === posix.dirname(dir)) break;
        }
        return !checked.some(openToOthers);
      } catch {
        return false;
      }
    },
    version: (path) =>
      new Promise((resolve) => {
        execFile(
          path,
          ['-v'],
          {
            timeout: 5_000,
            windowsHide: true,
            env: { PATH: process.env.PATH },
          },
          (error, stdout) => {
            resolve(error ? undefined : stdout.trim());
          }
        );
      }),
  };
}

/** 자리를 차례로 보며 쓸 수 있는(판이 맞는) 첫 Node.js. 없으면 처음 찾은 것(usable: false), 그것도 없으면 undefined */
export async function findSystemNode(
  candidates: readonly string[],
  probe: NodeProbe
): Promise<SystemNodeInfo | undefined> {
  let first: SystemNodeInfo | undefined;
  for (const path of candidates) {
    if (!probe.isFile(path)) continue;
    const version = await probe.version(path);
    if (version === undefined) continue;
    const found = { path, version, usable: usableVersion(version) };
    if (found.usable) return found;
    first ??= found;
  }
  return first;
}

export interface RunnerChoiceOptions {
  /** 앱에 든 Node (기본) */
  bundled: NodeRunner;
  /** 이 컴퓨터의 Node.js 찾기. 부를 때마다 다시 찾는다 */
  find: () => Promise<SystemNodeInfo | undefined>;
  /** 경로 하나의 Node.js (판 포함). 고른 Node.js 를 화면에 보여 줄 때 — 보통 findSystemNode([path], probe) */
  inspect: (path: string) => Promise<SystemNodeInfo | undefined>;
  /**
   * 믿을 만한 보통 파일인지 (보통 nodeProbe 의 isFile: 아무나 쓸 수 있는 자리가 아닌지). 앱이 뜰 때 적어 둔 node 를,
   * 고를 때 그 옆의 npm(npm-cli.js)을 본다
   */
  trusted: (path: string) => boolean;
  files: BackendFiles;
  homeDir: string;
  redactor: Redactor;
  log: SourceLogger;
}

export interface RunnerInfo {
  selected: (typeof NODE_RUNNERS)[number];
  system?: SystemNodeInfo;
}

export class RunnerChoice implements NodeRunner {
  private readonly options: RunnerChoiceOptions;
  private readonly store: JsonStateStore<typeof RunnerSchema>;
  private active: NodeRunner;
  /** 지금 쓰는 이 컴퓨터의 node 경로 (앱에 든 Node 를 쓰면 없다) */
  private activePath: string | undefined;

  constructor(options: RunnerChoiceOptions) {
    this.options = options;
    this.store = new JsonStateStore({
      files: options.files,
      dir: options.homeDir,
      name: RUNNER_FILE,
      schema: RunnerSchema,
      defaults: { runner: DEFAULT_NODE_RUNNER },
      redactor: options.redactor,
      log: options.log,
    });
    const stored = this.store.read();
    // 적어 둔 Node.js 가 지워졌거나 아무나 쓸 수 있는 자리로 바뀌었으면 앱에 든 Node 로 띄운다
    // (고른 기록은 그대로 — 설정에서 다시 고른다). 판은 고를 때 확인했고, 화면에 보여 줄 때 다시 잰다
    const path = stored.runner === 'system' ? stored.nodePath : undefined;
    const trusted = path !== undefined && options.trusted(path);
    if (path !== undefined && !trusted) {
      options.log.warn(RUNNER_MESSAGES.storedNodeGone);
    }
    this.active = options.bundled;
    this.use(trusted ? path : undefined);
  }

  private use(nodePath: string | undefined): void {
    this.activePath = nodePath;
    this.active =
      nodePath === undefined
        ? this.options.bundled
        : systemNode({ nodePath, platform: this.options.bundled.platform });
  }

  get kind(): NodeRunner['kind'] {
    return this.active.kind;
  }

  get platform(): NodeJS.Platform {
    return this.active.platform;
  }

  current(): NodeRunner {
    return this.active;
  }

  nodeDir(dataDir: string): string {
    return this.active.nodeDir(dataDir);
  }

  node(args: readonly string[]): NodeCommand {
    return this.active.node(args);
  }

  npm(args: readonly string[]): NodeCommand {
    return this.active.npm(args);
  }

  /**
   * 지금 고른 것과 Node.js 하나. 이 컴퓨터의 Node.js 를 쓰고 있으면 그 실행 파일(봇이 실제로 쓰는 것)의 판을,
   * 아니면 새로 찾은 것을 알려 준다
   */
  async info(): Promise<RunnerInfo> {
    const system =
      this.activePath === undefined
        ? await this.options.find()
        : await this.options.inspect(this.activePath);
    return { selected: this.active.kind, ...(system ? { system } : {}) };
  }

  /** 고른다. system 은 쓸 수 있는 Node.js 와 그 옆의 npm 을 찾았을 때만 — 그 경로를 적어 둔다 */
  async select(runner: RunnerInfo['selected']): Promise<RunnerInfo> {
    const system = await this.options.find();
    let stored: StoredRunner = { runner: 'bundled' };
    if (runner === 'system') {
      if (!system?.usable) {
        throw new IrisBoxError('config', RUNNER_MESSAGES.noSystemNode);
      }
      const npmCli = npmCliBeside(system.path, this.options.bundled.platform);
      if (!this.options.trusted(npmCli)) {
        throw new IrisBoxError('config', RUNNER_MESSAGES.noNpm(npmCli));
      }
      stored = { runner: 'system', nodePath: system.path };
    }
    this.store.write(stored);
    this.use(stored.nodePath);
    this.options.log.info(
      runner === 'system'
        ? '봇 실행기: 이 컴퓨터의 Node.js'
        : '봇 실행기: 앱에 든 Node'
    );
    return { selected: this.active.kind, ...(system ? { system } : {}) };
  }
}
