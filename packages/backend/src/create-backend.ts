// 백엔드를 조립해 띄운다. HTTP 서버는 없다 — 포트(BackendPort)로만 말한다.
import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import type { Backend, BackendEnvironment } from './api/backend.ts';
import { TOKENS } from './api/tokens.ts';
import { AppController } from './app/index.ts';
import { PassThroughFilter, PortServer } from './transport/index.ts';

export interface BackendOptions {
  /** 지금 시각. 기본은 Date.now */
  clock?: () => number;
  /** 예상하지 못한 오류를 받는다. 기본은 표준 오류로 한 줄 */
  report?: (error: unknown) => void;
}

@Module({})
export class BackendModule {
  static register(
    environment: BackendEnvironment,
    clock: () => number
  ): DynamicModule {
    return {
      module: BackendModule,
      controllers: [AppController],
      providers: [
        { provide: TOKENS.environment, useValue: environment },
        { provide: TOKENS.clock, useValue: clock },
        { provide: APP_FILTER, useClass: PassThroughFilter },
      ],
    };
  }
}

/** 기본 오류 보고: 표준 오류로 한 줄 */
export function reportToStderr(error: unknown): void {
  process.stderr.write(`[backend] ${String(error)}\n`);
}

export async function createBackend(
  environment: BackendEnvironment,
  options: BackendOptions = {}
): Promise<Backend & { missing(): string[] }> {
  const server = new PortServer(
    environment.version,
    options.report ?? reportToStderr
  );
  const app = await NestFactory.createMicroservice(
    BackendModule.register(environment, options.clock ?? Date.now),
    { strategy: server, logger: false }
  );
  await app.listen();
  return {
    attach: (port) => server.attach(port),
    missing: () => server.missing(),
    close: () => app.close(),
  };
}
