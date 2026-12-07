// bot.* 영역: 사용자 봇 프로세스. createBackend(environment, { areas: { bot: BotAreaModule.register(options) } })
//
// options.runner: 봇을 무엇으로 실행하나 — bundledNode({ execPath, npmCli, platform }) (앱에 든 Electron 을 Node 로) 또는
//   systemNode({ nodePath, platform }) (이 컴퓨터의 Node.js). 어느 쪽을 기본으로 할지는 소유자 결정이다.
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
import { BOT_MANAGER, CONNECTIONS } from './tokens.ts';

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
export { BOT_RUNNER_NOT_YET, BotController } from './bot.controller.ts';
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
export { BOT_MANAGER, CONNECTIONS } from './tokens.ts';

export interface BotAreaOptions {
  runner: NodeRunner;
  /** 값이거나, 다른 영역 모듈이 내놓은 것의 토큰 ({ useExisting: IrisService }) */
  connections: ConnectionResolver | { useExisting: InjectionToken };
  /** 자식에게 물려줄 환경 변수. 기본 process.env */
  baseEnv?: Readonly<Record<string, string | undefined>>;
  timing?: Partial<BotTiming>;
  /** 프로젝트 폴더의 파일 시스템. 기본 node:fs */
  fs?: ProjectFs;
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
          provide: BOT_MANAGER,
          inject: [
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
      exports: [BOT_MANAGER],
    };
  }
}
