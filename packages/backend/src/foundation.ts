// 모든 영역이 함께 쓰는 기반 서비스와 그 주입 토큰. 전역(@Global) 모듈이라 영역 모듈은 import 없이 주입받는다.
//
//   constructor(
//     @Inject(FOUNDATION.logger) logger: Logger,          // logger.for('runtime')
//     @Inject(FOUNDATION.events) events: EventBus,
//     @Inject(TOKENS.secrets) secrets: SecretStore,       // 읽고 쓴 값은 로그에서 자동으로 가려진다
//   ) {}
//
// 공유 약속(src/api/tokens.ts)의 TOKENS 도 여기서 채운다: environment, clock, secrets, processHost, (주어졌을 때) system.
import { Global, Module, type DynamicModule } from '@nestjs/common';
import {
  IrisBoxError,
  type ProcessHost,
  type SecretStore,
  type System,
} from '@iris-box/core';
import type { BackendEnvironment } from './api/backend.ts';
import { TOKENS } from './api/tokens.ts';
import type { BackendFiles } from './config/files.ts';
import type { EventBus } from './events/event-bus.ts';
import type { ChildSupervisor } from './lifecycle/supervisor.ts';
import type { Lifecycle } from './lifecycle/lifecycle.ts';
import type { LogHub } from './logging/log-hub.ts';
import type { Logger } from './logging/logger.ts';
import type { Redactor } from './logging/redact.ts';

export const FOUNDATION = {
  /** Logger. 영역은 logger.for('영역') 으로 출처를 붙여 쓴다 */
  logger: Symbol('iris-box.logger'),
  /** Redactor. 보통은 직접 쓸 일이 없다 (SecretStore 가 자동으로 등록한다) */
  redactor: Symbol('iris-box.redactor'),
  /** EventBus — 계약의 이벤트를 낸다 */
  events: Symbol('iris-box.events'),
  /** Lifecycle — 끝낼 때 정리할 일을 등록한다 */
  lifecycle: Symbol('iris-box.lifecycle'),
  /** ChildSupervisor — 오래 사는 자식 프로세스 */
  supervisor: Symbol('iris-box.supervisor'),
  /** BackendFiles — 설정 폴더의 파일 */
  files: Symbol('iris-box.files'),
  /** LogHub — 화면의 로그 탭 */
  logHub: Symbol('iris-box.logHub'),
  /** ProjectDirectory — Studio 프로젝트 id → 폴더 (WP-09 가 채운다) */
  projects: Symbol('iris-box.projects'),
} as const;

/** Studio 프로젝트 id 를 폴더로 바꾼다. 모르는 id 는 undefined. 구현은 WP-09(studio 영역) */
export interface ProjectDirectory {
  resolve(projectId: string): Promise<string | undefined>;
}

/** 아직 프로젝트를 다루는 영역이 없을 때 */
export const noProjects: ProjectDirectory = {
  resolve: async () => undefined,
};

/** ProcessHost 가 주입되지 않았을 때. 조용히 Node 의 spawn 으로 대신하지 않는다 */
export const unavailableProcessHost: ProcessHost = {
  spawn() {
    throw new IrisBoxError(
      'host',
      '이 실행 환경에서는 프로그램을 실행할 수 없습니다.'
    );
  },
};

export interface Foundation {
  environment: BackendEnvironment;
  clock: () => number;
  /** 이미 rememberSecrets 로 감싼 것 */
  secrets: SecretStore;
  processHost: ProcessHost;
  system?: System;
  logger: Logger;
  redactor: Redactor;
  events: EventBus;
  lifecycle: Lifecycle;
  supervisor: ChildSupervisor;
  files: BackendFiles;
  logHub: LogHub;
  projects: ProjectDirectory;
}

@Global()
@Module({})
export class FoundationModule {
  static register(foundation: Foundation): DynamicModule {
    const values: [symbol, unknown][] = [
      [TOKENS.environment, foundation.environment],
      [TOKENS.clock, foundation.clock],
      [TOKENS.secrets, foundation.secrets],
      [TOKENS.processHost, foundation.processHost],
      [FOUNDATION.logger, foundation.logger],
      [FOUNDATION.redactor, foundation.redactor],
      [FOUNDATION.events, foundation.events],
      [FOUNDATION.lifecycle, foundation.lifecycle],
      [FOUNDATION.supervisor, foundation.supervisor],
      [FOUNDATION.files, foundation.files],
      [FOUNDATION.logHub, foundation.logHub],
      [FOUNDATION.projects, foundation.projects],
    ];
    // System 은 WP-01 의 createSystem 이 생긴 뒤 주입된다. 없을 때 기대는 모듈은 시작할 때 NestJS 가 거절한다
    if (foundation.system) values.push([TOKENS.system, foundation.system]);
    return {
      module: FoundationModule,
      providers: values.map(([provide, useValue]) => ({ provide, useValue })),
      exports: values.map(([token]) => token),
    };
  }
}
