// 백엔드를 조립해 띄운다. HTTP 서버는 없다 — 포트(BackendPort)로만 말한다.
// Electron 을 모른다: 데스크톱은 utilityProcess(apps/desktop/src/backend-host)가, headless 는 CLI 가 같은 함수를 부른다.
//
// 조립 순서
//   1. 기반: 가림 → 로그(파일·로그 탭) → 이벤트 버스 → 끝내기 순서 → 자식 프로세스 → 비밀값(가림에 자동 등록)
//   2. NestJS 모듈: FoundationModule(전역) + app 영역 + 주어진 영역 모듈(options.areas)
//   3. 확인: 계약의 이름마다 처리기가 정확히 하나. app 과 주어진 영역에 빈 이름이 있거나 같은 이름이 두 번이면 뜨지 않는다
//   4. 주어지지 않은 영역(runtime · iris · studio · bot)은 자리 표시: 모든 이름이 not-implemented 로 답한다
//
// 영역을 꽂는 곳(WP-08 · WP-09): createBackend(environment, { areas: { runtime: RuntimeModule } }).
// 데스크톱의 backend-host 가 진짜 영역 모듈과 core 구현(System, ProcessHost, SecretStore)을 넘긴다.
import 'reflect-metadata';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  DEFAULT_HOME_DIRNAME,
  type ProcessHost,
  type SecretStore,
  type System,
} from '@iris-box/core';
import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import {
  activityWatch,
  type ActivitySources,
  type BackendActivity,
} from './activity.ts';
import type { Backend, BackendEnvironment } from './api/backend.ts';
import { AppAreaModule } from './app/index.ts';
import { BOT_MANAGER } from './bot/tokens.ts';
import { nodeEditorHost, type EditorHost } from './app/editors.ts';
import { nodeFiles, type BackendFiles } from './config/files.ts';
import { EventBus } from './events/event-bus.ts';
import {
  FoundationModule,
  noProjects,
  unavailableProcessHost,
  type Foundation,
  type ProjectDirectory,
} from './foundation.ts';
import { Lifecycle, SHUTDOWN_ORDER } from './lifecycle/lifecycle.ts';
import { ChildSupervisor } from './lifecycle/supervisor.ts';
import { FileLogSink } from './logging/file-sink.ts';
import { LogHub } from './logging/log-hub.ts';
import { Logger, type LogLevel, type LogSink } from './logging/logger.ts';
import { Redactor } from './logging/redact.ts';
import { RuntimeService } from './runtime/runtime.service.ts';
import { rememberSecrets } from './secrets/remembering.ts';
import { unavailableSecretStore } from './secrets/unavailable.ts';
import {
  CONTRACT_NAMES,
  PassThroughFilter,
  PortServer,
  notImplemented,
} from './transport/index.ts';

/** app 밖의 영역. 각각 NestJS 모듈 하나 (WP-08: runtime · iris, WP-09: studio · bot) */
export const DOMAIN_AREAS = ['runtime', 'iris', 'studio', 'bot'] as const;
export type DomainArea = (typeof DOMAIN_AREAS)[number];
export type AreaModule = Type<unknown> | DynamicModule;

export interface BackendOptions {
  /** 지금 시각. 기본은 Date.now */
  clock?: () => number;
  /** 예상하지 못한 오류를 받는다. 기본은 백엔드 로그(transport, error) */
  report?: (error: unknown) => void;
  /** 비밀값 저장소. 데스크톱은 main 의 safeStorage 로 가는 통로(channelSecretStore). 없으면 쓰려 할 때 config 오류 */
  secrets?: SecretStore;
  /** @iris-box/core 의 System (WP-01). 없으면 TOKENS.system 을 주입하지 않는다 */
  system?: System;
  /** @iris-box/core 의 ProcessHost (WP-01). 없으면 자식 프로세스를 띄우려 할 때 host 오류 */
  processHost?: ProcessHost;
  /** 설정 폴더의 파일. 기본은 진짜 파일 시스템 */
  files?: BackendFiles;
  /** 기본 info */
  logLevel?: LogLevel;
  /** <homeDir>/logs/app-YYYYMMDD.log 에 쓴다. 기본 true */
  logToFile?: boolean;
  /** 로그를 더 받을 곳 (headless 의 표준 오류, 테스트의 기록) */
  logSinks?: LogSink[];
  /** 처리기의 출력을 계약으로 검사한다. 개발·테스트 빌드에서 켠다. 기본 false */
  checkOutput?: boolean;
  /** 꽂을 영역 모듈. 없는 영역은 자리 표시 */
  areas?: Partial<Record<DomainArea, AreaModule>>;
  /** 편집기 찾기·열기. 기본은 이 컴퓨터 */
  editorHost?: EditorHost;
  /** Studio 프로젝트 id → 폴더 (WP-09). 기본은 아무 프로젝트도 모름 */
  projects?: ProjectDirectory;
}

/** 떠 있는 백엔드 */
export interface RunningBackend extends Backend {
  /** 계약에 있지만 처리기가 없는 이름. 시작할 때 채우므로 늘 빈 배열이다 */
  missing(): string[];
  /** 자리 표시로 채운 영역 */
  readonly placeholders: readonly DomainArea[];
  readonly logger: Logger;
  readonly events: EventBus;
  /**
   * 지금 무엇이 실행 중인가 (안드로이드 단계, 실행 중인 봇 수). 드라이버에게 새로 묻는다 — 예전 실행이 남긴 VM·컨테이너도 찾는다.
   * 데스크톱 main 이 창을 닫거나 앱을 끝낼 때 묻는다 (activity.ts)
   */
  activity(): Promise<BackendActivity>;
  /** 실행 중인 것이 바뀔 때마다. 돌려준 함수로 그만 듣는다 */
  onActivity(listener: (activity: BackendActivity) => void): () => void;
  /** 안드로이드를 중지한다 (진행 중인 켜기를 기다리지 않는 runtime.down — RuntimeService.stopNow). runtime 영역이 없으면 아무 일도 하지 않는다 */
  stopAndroid(): Promise<void>;
}

@Module({})
export class BackendModule {
  static register(
    foundation: Foundation,
    editorHost: EditorHost,
    areas: AreaModule[]
  ): DynamicModule {
    return {
      module: BackendModule,
      imports: [
        FoundationModule.register(foundation),
        AppAreaModule.register(editorHost),
        ...areas,
      ],
      providers: [{ provide: APP_FILTER, useClass: PassThroughFilter }],
    };
  }
}

/** 표준 오류로 한 줄 (headless 에서 로그를 화면에도 보고 싶을 때의 report) */
export function reportToStderr(error: unknown): void {
  process.stderr.write(`[backend] ${String(error)}\n`);
}

const areaOf = (name: string) => name.slice(0, name.indexOf('.'));

export async function createBackend(
  environment: BackendEnvironment,
  options: BackendOptions = {}
): Promise<RunningBackend> {
  const clock = options.clock ?? Date.now;
  const redactor = new Redactor();
  const logger = new Logger({ clock, redactor, minLevel: options.logLevel });
  const logHub = new LogHub();
  logger.addSink(logHub);
  const files = options.files ?? nodeFiles(environment.homeDir);
  if (options.logToFile ?? true) {
    logger.addSink(new FileLogSink(join(environment.homeDir, 'logs'), files));
  }
  for (const sink of options.logSinks ?? []) logger.addSink(sink);
  const report =
    options.report ??
    ((error: unknown) =>
      logger.for('transport').error('예상하지 못한 오류', { error }));

  const events = new EventBus();
  const lifecycle = new Lifecycle(logger.for('lifecycle'));
  lifecycle.onShutdown({
    name: 'events',
    order: SHUTDOWN_ORDER.events,
    run: () => {
      events.complete();
      logHub.complete();
    },
  });
  const processHost = options.processHost ?? unavailableProcessHost;
  const foundation: Foundation = {
    environment,
    clock,
    secrets: rememberSecrets(
      options.secrets ?? unavailableSecretStore,
      redactor
    ),
    processHost,
    system: options.system,
    logger,
    redactor,
    events,
    lifecycle,
    supervisor: new ChildSupervisor(
      processHost,
      lifecycle,
      logger.for('process'),
      redactor
    ),
    files,
    logHub,
    projects: options.projects ?? noProjects,
  };

  const supplied = DOMAIN_AREAS.filter((area) => options.areas?.[area]);
  const server = new PortServer(environment.version, report, {
    checkOutput: options.checkOutput,
  });
  const app = await NestFactory.createMicroservice(
    BackendModule.register(
      foundation,
      options.editorHost ?? nodeEditorHost(),
      supplied.map((area) => options.areas![area]!)
    ),
    // abortOnError: false — 조립에 실패하면 프로세스를 끊지 않고 createBackend 가 거절된다 (부른 쪽이 로그를 남기고 끝낸다)
    { strategy: server, logger: false, abortOnError: false }
  );
  await app.listen();

  // 계약의 이름마다 처리기가 정확히 하나인지. 맡은 영역(app + 주어진 영역)에 빈 이름이 있으면 뜨지 않는다
  const owned = new Set<string>(['app', ...supplied]);
  const missing = new Set(server.missing());
  const unfilled = [...missing].filter((name) => owned.has(areaOf(name)));
  const duplicated = server.duplicated();
  // 맡지 않은 영역(자리 표시가 될 영역)의 이름을 다른 영역 모듈이 몰래 채운 것
  const trespassing = CONTRACT_NAMES.filter(
    (name) => !owned.has(areaOf(name)) && !missing.has(name)
  );
  if (unfilled.length > 0 || duplicated.length > 0 || trespassing.length > 0) {
    // 영역이 이미 등록한 정리할 일(자식 프로세스 등)을 먼저 밟고 닫는다
    await lifecycle.shutdown();
    await app.close();
    throw new Error(
      [
        '백엔드를 시작하지 않습니다. 계약의 이름마다 처리기가 정확히 하나여야 합니다.',
        unfilled.length > 0 ? `처리기 없음: ${unfilled.join(', ')}` : '',
        duplicated.length > 0 ? `두 번 등록: ${duplicated.join(', ')}` : '',
        trespassing.length > 0
          ? `맡지 않은 영역의 처리기: ${trespassing.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join(' ')
    );
  }
  // 주어지지 않은 영역은 자리 표시로 채운다
  for (const name of server.missing()) {
    server.addHandler(name, () => Promise.reject(notImplemented(name)));
  }
  const placeholders = DOMAIN_AREAS.filter((area) => !supplied.includes(area));
  // 꽂은 영역이 진짜 runtime·bot 모듈이면 그 서비스를 쓴다 (시험의 가짜 영역 모듈에는 없다)
  const optional = <T>(token: unknown): T | undefined => {
    try {
      return app.get<T>(token as never, { strict: false });
    } catch {
      return undefined;
    }
  };
  const activity = activityWatch({
    events,
    runtime: optional<ActivitySources['runtime']>(RuntimeService),
    bots: optional<ActivitySources['bots']>(BOT_MANAGER),
  });
  logger.for('app').info('백엔드를 시작했습니다', {
    version: environment.version,
    placeholders,
  });

  let closing: Promise<void> | undefined;
  return {
    attach: (port) => server.attach(port),
    missing: () => server.missing(),
    placeholders,
    logger,
    events,
    activity: () => activity.refresh(),
    onActivity: (listener) => activity.watch(listener),
    stopAndroid: () => activity.stopAndroid(),
    close: () =>
      (closing ??= (async () => {
        logger.for('app').info('백엔드를 종료합니다');
        await lifecycle.shutdown();
        await app.close();
      })()),
  };
}

/**
 * headless(CLI 가 띄우는 백엔드)의 실행 환경. 설정 폴더는 IRIS_BOX_HOME, 없으면 ~/.iris-box — 지금 CLI 와 같다.
 * 데스크톱은 이 함수를 쓰지 않는다 (main 이 운영체제의 앱 데이터 폴더를 준다).
 */
export function headlessEnvironment(input: {
  version: string;
  resourcesDir: string;
  env?: Readonly<Record<string, string | undefined>>;
  platform?: NodeJS.Platform;
  arch?: string;
  homeDir?: string;
}): BackendEnvironment {
  const env = input.env ?? process.env;
  return {
    version: input.version,
    resourcesDir: input.resourcesDir,
    // 상대 경로(IRIS_BOX_HOME=.box)는 지금 폴더 기준의 절대 경로로 고정한다
    homeDir: resolve(
      env.IRIS_BOX_HOME ||
        join(input.homeDir ?? homedir(), DEFAULT_HOME_DIRNAME)
    ),
    platform: input.platform ?? process.platform,
    arch: input.arch ?? process.arch,
  };
}
