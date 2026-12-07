// studio.* 영역: 프로젝트 파일, 코드 생성, 샌드박스·시험 전송 중계. bot 영역(BotAreaModule)이 함께 꽂혀 있어야 한다.
//
//   const projects = new ProjectRegistry(nodeFiles(environment.homeDir), environment.homeDir);
//   createBackend(environment, {
//     projects, // app.openInEditor 도 같은 표로 폴더를 찾는다
//     areas: {
//       bot: BotAreaModule.register({ runner, connections: { useExisting: IrisService } }),
//       studio: StudioAreaModule.register({
//         registry: projects,
//         resolveDirGrant: (grant) => services.resolveGrant(grant, 'project-dir'),
//         testSender: { useExisting: IrisService }, // iris 영역(WP-08)의 시험 전송
//         runtimeVersion,
//       }),
//     },
//   });
// 데스크톱의 조립: apps/desktop/src/backend-host/assemble.ts
import {
  Module,
  type DynamicModule,
  type InjectionToken,
  type Provider,
} from '@nestjs/common';
import { TOKENS } from '../api/tokens.ts';
import type { BotManager } from '../bot/bot-manager.ts';
import { BOT_MANAGER } from '../bot/tokens.ts';
import { FOUNDATION } from '../foundation.ts';
import type { Logger } from '../logging/logger.ts';
import type { ProjectFs } from './project-fs.ts';
import type { ProjectRegistry } from './registry.ts';
import { StudioController } from './studio.controller.ts';
import {
  StudioService,
  type RuntimePackage,
  type TestSender,
} from './studio.service.ts';
import { STUDIO_SERVICE, TEST_SENDER } from './tokens.ts';

export { unifiedDiff } from './diff.ts';
export { triggerLabel } from './labels.ts';
export { nodeProjectFs, type ProjectFs } from './project-fs.ts';
export { FILE_MESSAGES, ProjectFiles, type Entry } from './project-files.ts';
export {
  MAX_PROJECTS,
  ProjectRegistry,
  REGISTRY_FILE,
  slugOf,
  type RegisteredProject,
} from './registry.ts';
export { StudioController } from './studio.controller.ts';
export {
  RUNTIME_PACKAGE_NAMES,
  STUDIO_MESSAGES,
  StudioService,
  VENDOR_DIR,
  type RuntimePackage,
  type StudioBots,
  type StudioDeps,
  type TestSendRequest,
  type TestSender,
} from './studio.service.ts';
export { STUDIO_SERVICE, TEST_SENDER } from './tokens.ts';

export interface StudioAreaOptions {
  /** createBackend 의 projects 로도 넘기는 같은 표 */
  registry: ProjectRegistry;
  /** main 의 폴더 고르기 창이 준 표(grant) → 경로 */
  resolveDirGrant(grant: string): string | undefined;
  /** 시험 전송. 값이거나, 다른 영역 모듈이 내놓은 것의 토큰 ({ useExisting: IrisService }) */
  testSender: TestSender | { useExisting: InjectionToken };
  /** 새 프로젝트의 package.json 에 적을 @iris-box/studio-runtime 의 판 (runtimePackages 가 없을 때) */
  runtimeVersion: string;
  /** 새 프로젝트에 함께 넣을 런타임 묶음 (StudioDeps.runtimePackages) */
  runtimePackages?: () => Promise<readonly RuntimePackage[]>;
  fs?: ProjectFs;
}

export function testSenderProvider(
  testSender: StudioAreaOptions['testSender']
): Provider {
  return 'useExisting' in testSender
    ? { provide: TEST_SENDER, useExisting: testSender.useExisting }
    : { provide: TEST_SENDER, useValue: testSender };
}

@Module({})
export class StudioAreaModule {
  static register(options: StudioAreaOptions): DynamicModule {
    return {
      module: StudioAreaModule,
      controllers: [StudioController],
      providers: [
        testSenderProvider(options.testSender),
        {
          provide: STUDIO_SERVICE,
          inject: [BOT_MANAGER, TEST_SENDER, TOKENS.clock, FOUNDATION.logger],
          useFactory: (
            bots: BotManager,
            testSender: TestSender,
            clock: () => number,
            logger: Logger
          ) =>
            new StudioService({
              registry: options.registry,
              bots,
              testSender,
              // 받은 함수를 this 없이 부르도록 감싼다 (메서드를 넘겨도 같은 결과)
              resolveDirGrant: (grant) => options.resolveDirGrant(grant),
              clock,
              log: logger.for('studio'),
              runtimeVersion: options.runtimeVersion,
              runtimePackages: options.runtimePackages,
              fs: options.fs,
            }),
        },
      ],
    };
  }
}
