// iris.* 영역: 접속 정보, 방·멤버·메시지. createBackend(environment, { areas: { iris: IrisModule.register(deps) } })
//
// deps.clients 는 core 의 createIrisExClientFactory() (WP-01), deps.fingerprint 는 tlsFingerprintProbe().
// IrisService 는 전역으로 내놓는다 — studio 영역(WP-09)의 studio.testSend 가 sendTest 를 부른다.
import type { SecretStore } from '@iris-box/core';
import { Module, type DynamicModule } from '@nestjs/common';
import type { BackendEnvironment } from '../api/backend.ts';
import { TOKENS } from '../api/tokens.ts';
import type { BackendFiles } from '../config/files.ts';
import { FOUNDATION } from '../foundation.ts';
import type { Logger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import { IrisController } from './iris.controller.ts';
import { IrisService, type IrisDeps } from './iris.service.ts';

export {
  FINGERPRINT_TIMEOUT_MS,
  tlsFingerprintProbe,
  type FingerprintProbe,
} from './fingerprint.ts';
export { IrisController } from './iris.controller.ts';
export {
  DEFAULT_CONFIRM_MS,
  DEFAULT_MESSAGES_LIMIT,
  IRIS_MESSAGES,
  IrisService,
  LOCAL_PROFILE_ID,
  LOCAL_PROFILE_NAME,
  MAX_TEST_ROOMS,
  MAX_TEST_SEND_CHARS,
  ROOMS_LIMIT,
  type IrisDeps,
  type TestSendRequest,
} from './iris.service.ts';
export {
  CONNECTIONS_FILE,
  MAX_PROFILES,
  normalizeUrl,
  tokenSecretOf,
} from './profiles.ts';
export { MAX_NAME_CHARS, MAX_TEXT_CHARS, clip } from './shape.ts';

/** IrisDeps 의 주입 토큰 (iris 영역 안에서만 쓴다) */
export const IRIS_DEPS = Symbol('iris-box.irisDeps');

@Module({})
export class IrisModule {
  static register(deps: IrisDeps): DynamicModule {
    return {
      module: IrisModule,
      global: true,
      controllers: [IrisController],
      providers: [
        { provide: IRIS_DEPS, useValue: deps },
        {
          provide: IrisService,
          inject: [
            IRIS_DEPS,
            TOKENS.secrets,
            TOKENS.environment,
            TOKENS.clock,
            FOUNDATION.files,
            FOUNDATION.redactor,
            FOUNDATION.logger,
          ],
          useFactory: (
            value: IrisDeps,
            secrets: SecretStore,
            environment: BackendEnvironment,
            clock: () => number,
            files: BackendFiles,
            redactor: Redactor,
            logger: Logger
          ) =>
            new IrisService({
              deps: value,
              secrets,
              files,
              homeDir: environment.homeDir,
              clock,
              redactor,
              log: logger.for('iris'),
            }),
        },
      ],
      exports: [IrisService],
    };
  }
}
