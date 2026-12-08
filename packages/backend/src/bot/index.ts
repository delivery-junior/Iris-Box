// bot.* 영역: 사용자 봇 프로세스. createBackend(environment, { areas: { bot: BotAreaModule.register(options) } })
//
// options.runner: 기본 실행기 — 보통 bundledNode({ execPath, npmCli, platform }) (앱에 든 Electron 을 Node 로. 소유자 결정
//   2026-12-07: 기본은 이것). 설정(bot.setRunner)에서 이 컴퓨터의 Node.js 를 고르면 RunnerChoice 가 그쪽으로 띄운다.
// options.findNode: 이 컴퓨터의 Node.js 찾기. 기본은 PATH 와 공식 설치 자리(nodeCandidates)를 본다.
// options.connections: 프로젝트의 connection.profile → Iris 주소·토큰·지문. 값이거나, 다른 영역 모듈이 내놓은 것의 토큰
//   ({ useExisting: IrisService } — iris 영역의 접속 정보 저장소).
//
// 전역 모듈이다: studio 영역이 BOT_MANAGER 로 BotManager 를 주입받는다.
import type { ProcessHost, SecretStore } from '@iris-box/core';
import {
  Global,
  Module,
  type DynamicModule,
  type InjectionToken,
  type Provider,
} from '@nestjs/common';
import type { BackendEnvironment } from '../api/backend.ts';
import { TOKENS } from '../api/tokens.ts';
import type { BackendFiles } from '../config/files.ts';
import type { EventBus } from '../events/event-bus.ts';
import { FOUNDATION, type ProjectDirectory } from '../foundation.ts';
import type { Lifecycle } from '../lifecycle/lifecycle.ts';
import type { Logger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import type { ProjectFs } from '../studio/project-fs.ts';
import { BotController } from './bot.controller.ts';
import {
  BotManager,
  type BotTiming,
  type ConnectionResolver,
} from './bot-manager.ts';
import type { NodeRunner } from './node-runner.ts';
import {
  RunnerChoice,
  findSystemNode,
  nodeCandidates,
  nodeProbe,
  type SystemNodeInfo,
} from './runner-choice.ts';
import { BOT_MANAGER, CONNECTIONS, RUNNER_CHOICE } from './tokens.ts';

export {
  BOT_ENTRY,
  BOT_LOG_LINES,
  BOT_MESSAGES,
  BotManager,
  DEFAULT_TIMING,
  SANDBOX_SCRIPT,
  projectSecretName,
  type BotConnection,
  type BotLink,
  type BotLogLine,
  type BotManagerDeps,
  type BotStatus,
  type BotTiming,
  type ConnectionResolver,
} from './bot-manager.ts';
export { BotController } from './bot.controller.ts';
export {
  ACKS_FILE,
  AllowedHostsAcks,
  allowedHostsHash,
} from './allowed-hosts.ts';
export {
  bundledNode,
  nodeShim,
  nodeShimDir,
  npmCliBeside,
  systemNode,
  withNodeFirst,
  type NodeCommand,
  type NodeRunner,
} from './node-runner.ts';
export {
  MIN_SYSTEM_NODE,
  RUNNER_FILE,
  RUNNER_MESSAGES,
  RunnerChoice,
  findSystemNode,
  nodeCandidates,
  nodeProbe,
  usableVersion,
  type NodeProbe,
  type RunnerInfo,
  type SystemNodeInfo,
} from './runner-choice.ts';
export { BOT_MANAGER, CONNECTIONS, RUNNER_CHOICE } from './tokens.ts';

export interface BotAreaOptions {
  runner: NodeRunner;
  findNode?: () => Promise<SystemNodeInfo | undefined>;
  /** 값이거나, 다른 영역 모듈이 내놓은 것의 토큰 ({ useExisting: IrisService }) */
  connections: ConnectionResolver | { useExisting: InjectionToken };
  /** 자식에게 물려줄 환경 변수. 기본 process.env */
  baseEnv?: Readonly<Record<string, string | undefined>>;
  timing?: Partial<BotTiming>;
  /** 프로젝트 폴더의 파일 시스템. 기본 node:fs */
  fs?: ProjectFs;
  /** 앱의 npm 캐시 폴더를 만든다. 기본 ensureNpmCache — 테스트는 진짜 설정 폴더를 건드리지 않게 바꾼다 */
  npmCache?: (homeDir: string) => void;
}

export function connectionsProvider(
  connections: BotAreaOptions['connections']
): Provider {
  return 'useExisting' in connections
    ? { provide: CONNECTIONS, useExisting: connections.useExisting }
    : { provide: CONNECTIONS, useValue: connections };
}

@Global()
@Module({})
export class BotAreaModule {
  static register(options: BotAreaOptions): DynamicModule {
    return {
      module: BotAreaModule,
      controllers: [BotController],
      providers: [
        connectionsProvider(options.connections),
        {
          provide: RUNNER_CHOICE,
          inject: [
            FOUNDATION.files,
            TOKENS.environment,
            FOUNDATION.redactor,
            FOUNDATION.logger,
          ],
          useFactory: (
            files: BackendFiles,
            environment: BackendEnvironment,
            redactor: Redactor,
            logger: Logger
          ) => {
            const probe = nodeProbe(options.runner.platform);
            return new RunnerChoice({
              bundled: options.runner,
              find:
                options.findNode ??
                (() =>
                  findSystemNode(
                    nodeCandidates(
                      options.baseEnv ?? process.env,
                      options.runner.platform
                    ),
                    probe
                  )),
              inspect: (path) => findSystemNode([path], probe),
              trusted: probe.isFile,
              files,
              homeDir: environment.homeDir,
              redactor,
              log: logger.for('bot'),
            });
          },
        },
        {
          provide: BOT_MANAGER,
          inject: [
            RUNNER_CHOICE,
            CONNECTIONS,
            TOKENS.environment,
            TOKENS.clock,
            TOKENS.secrets,
            TOKENS.processHost,
            FOUNDATION.logger,
            FOUNDATION.redactor,
            FOUNDATION.events,
            FOUNDATION.lifecycle,
            FOUNDATION.files,
            FOUNDATION.projects,
          ],
          useFactory: (
            runner: RunnerChoice,
            connections: ConnectionResolver,
            environment: BackendEnvironment,
            clock: () => number,
            secrets: SecretStore,
            processHost: ProcessHost,
            logger: Logger,
            redactor: Redactor,
            events: EventBus,
            lifecycle: Lifecycle,
            files: BackendFiles,
            projects: ProjectDirectory
          ) =>
            new BotManager({
              ...options,
              runner,
              connections,
              homeDir: environment.homeDir,
              clock,
              secrets,
              processHost,
              logger,
              redactor,
              events,
              lifecycle,
              files,
              projects,
            }),
        },
      ],
      exports: [BOT_MANAGER, RUNNER_CHOICE],
    };
  }
}
