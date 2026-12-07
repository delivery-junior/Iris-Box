// 봇 실행기 고르기 (bot.runner · bot.setRunner).
// 소유자 결정(2026-12-07): 기본은 앱에 든 Node — 사용자가 Node.js 를 설치하지 않아도 된다. 이 컴퓨터에 설치한 Node.js 는
// 설정에서 고를 때만 쓰고, 그때 찾은 실행 파일의 경로를 상태 파일(<homeDir>/bot-runner.json)에 적어 둔다.
//
// RunnerChoice 는 NodeRunner 이기도 하다 — BotManager 는 지금 고른 쪽으로 띄운다(고른 것은 다음에 띄우는 자식부터).
import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { DEFAULT_NODE_RUNNER, NODE_RUNNERS } from '@iris-box/contract';
import { IrisBoxError } from '@iris-box/core';
import { Type, type Static } from 'typebox';
import { JsonStateStore } from '../config/state-store.ts';
import type { BackendFiles } from '../config/files.ts';
import type { SourceLogger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import {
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
  const got = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i += 1) {
    if (got[i] !== MIN_SYSTEM_NODE[i]) return got[i]! > MIN_SYSTEM_NODE[i]!;
  }
  return true;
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
  const dirs = (value ?? '').split(path.delimiter).filter((d) => d !== '');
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
 * 찾은 파일을 실행하므로(-v 와, 사용자가 고르면 봇) POSIX 에서는 파일이나 그 폴더가 아무나 쓸 수 있는(o+w) 것이면
 * 건너뛴다 — 다른 사용자가 놓은 node 를 실행하지 않게. 사용자 자신이 쓸 수 있는 PATH 폴더(~/.local/bin 등)는 그 사용자의
 * 것이라 막지 않는다. 고르기 전에 화면에 경로와 판을 보여 준다.
 */
export function nodeProbe(
  platform: NodeJS.Platform = process.platform
): NodeProbe {
  const posixPath = platform !== 'win32';
  return {
    isFile: (path) => {
      try {
        const file = statSync(path);
        if (!file.isFile()) return false;
        if (!posixPath) return true;
        const dir = statSync(posix.dirname(path));
        return ((file.mode | dir.mode) & 0o002) === 0;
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
  /** 적어 둔 node 경로를 앱이 뜰 때 다시 볼 것 (보통 nodeProbe 의 isFile: 보통 파일이고 아무나 쓸 수 없는지) */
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
    // 적어 둔 Node.js 가 지워졌거나 아무나 쓸 수 있게 바뀌었으면 앱에 든 Node 로 띄운다 (고른 기록은 그대로 — 설정에서 다시 고른다)
    if (
      stored.nodePath !== undefined &&
      stored.runner === 'system' &&
      !options.trusted(stored.nodePath)
    ) {
      options.log.warn(RUNNER_MESSAGES.storedNodeGone);
      this.active = options.bundled;
    } else {
      this.active = this.runnerOf(stored);
    }
  }

  private runnerOf(stored: StoredRunner): NodeRunner {
    return stored.runner === 'system' && stored.nodePath !== undefined
      ? systemNode({
          nodePath: stored.nodePath,
          platform: this.options.bundled.platform,
        })
      : this.options.bundled;
  }

  get kind(): NodeRunner['kind'] {
    return this.active.kind;
  }

  get platform(): NodeJS.Platform {
    return this.active.platform;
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

  /** 지금 고른 것과 이 컴퓨터에서 찾은 Node.js */
  async info(): Promise<RunnerInfo> {
    const system = await this.options.find();
    return { selected: this.active.kind, ...(system ? { system } : {}) };
  }

  /** 고른다. system 은 쓸 수 있는 Node.js 를 찾았을 때만 — 그 경로를 적어 둔다 */
  async select(runner: RunnerInfo['selected']): Promise<RunnerInfo> {
    const system = await this.options.find();
    let stored: StoredRunner = { runner: 'bundled' };
    if (runner === 'system') {
      if (!system?.usable) {
        throw new IrisBoxError('config', RUNNER_MESSAGES.noSystemNode);
      }
      stored = { runner: 'system', nodePath: system.path };
    }
    this.store.write(stored);
    this.active = this.runnerOf(stored);
    this.options.log.info(
      runner === 'system'
        ? '봇 실행기: 이 컴퓨터의 Node.js'
        : '봇 실행기: 앱에 든 Node'
    );
    return { selected: this.active.kind, ...(system ? { system } : {}) };
  }
}
