// app.* 처리기. 지금은 왕복 확인(app.ping) 하나만 있다 — 나머지(app.editors, app.openInEditor, app.log)는 WP-07.
import type { MethodInput, MethodOutput } from '@iris-box/contract';
import { Controller, Inject } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import type { BackendEnvironment } from '../api/backend.ts';
import { TOKENS } from '../api/tokens.ts';

@Controller()
export class AppController {
  private readonly environment: BackendEnvironment;
  private readonly clock: () => number;
  private readonly startedAt: number;

  constructor(
    @Inject(TOKENS.environment) environment: BackendEnvironment,
    @Inject(TOKENS.clock) clock: () => number
  ) {
    this.environment = environment;
    this.clock = clock;
    this.startedAt = clock();
  }

  @MessagePattern('app.ping')
  ping(params: MethodInput<'app.ping'>): MethodOutput<'app.ping'> {
    return {
      nonce: params.nonce,
      backendVersion: this.environment.version,
      uptimeMs: this.clock() - this.startedAt,
    };
  }
}
