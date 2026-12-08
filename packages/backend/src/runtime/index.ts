// runtime.* 영역: 드라이버, 내려받기, 화면. createBackend(environment, { areas: { runtime: RuntimeModule.register(deps) } })
//
// deps 는 core 의 구현이다 — DriverSelector(WP-02), ArtifactStore·ScreenViewer(WP-03), APK 표(main 의 파일 고르기),
// 이 앱이 띄우는 인스턴스의 설정(instance — 켠 뒤 iris 영역이 있으면 'local' 접속 정보로 등록).
// 진짜를 넣는 곳은 데스크톱의 backend-host 와 CLI 다 (이 폴더가 아니다).
import { Module, type DynamicModule } from '@nestjs/common';
import type { EventBus } from '../events/event-bus.ts';
import { FOUNDATION } from '../foundation.ts';
import type { Lifecycle } from '../lifecycle/lifecycle.ts';
import type { Logger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import { IrisService } from '../iris/iris.service.ts';
import { RuntimeController } from './runtime.controller.ts';
import { RuntimeService, type RuntimeDeps } from './runtime.service.ts';

export { ApkGrantTable, noApkGrants, type ApkGrants } from './grants.ts';
export {
  IRIS_CHECK_INTERVAL_MS,
  IRIS_UPDATE_MESSAGES,
  IrisUpdates,
  type IrisExUpdateState,
  type IrisUpdateDeps,
} from './iris-updates.ts';
export { RuntimeController } from './runtime.controller.ts';
export {
  MAX_LOG_LINE_CHARS,
  RUNTIME_MESSAGES,
  RUNTIME_SHUTDOWN_TIMEOUT_MS,
  RuntimeService,
  type AcceleratorControl,
  type ControlChannelControl,
  type LocalInstance,
  type LocalRegistrar,
  type RuntimeDeps,
} from './runtime.service.ts';

/** RuntimeDeps 의 주입 토큰 (runtime 영역 안에서만 쓴다) */
export const RUNTIME_DEPS = Symbol('iris-box.runtimeDeps');

@Module({})
export class RuntimeModule {
  static register(deps: RuntimeDeps): DynamicModule {
    return {
      module: RuntimeModule,
      controllers: [RuntimeController],
      providers: [
        { provide: RUNTIME_DEPS, useValue: deps },
        {
          provide: RuntimeService,
          inject: [
            RUNTIME_DEPS,
            FOUNDATION.events,
            FOUNDATION.logger,
            FOUNDATION.redactor,
            FOUNDATION.lifecycle,
            // iris 영역(전역)이 꽂혀 있으면 켠 인스턴스를 'local' 접속 정보로 등록한다
            { token: IrisService, optional: true },
          ],
          useFactory: (
            value: RuntimeDeps,
            events: EventBus,
            logger: Logger,
            redactor: Redactor,
            lifecycle: Lifecycle,
            iris: IrisService | undefined
          ) =>
            new RuntimeService(
              value,
              events,
              logger.for('runtime'),
              redactor,
              lifecycle,
              iris
            ),
        },
      ],
    };
  }
}
