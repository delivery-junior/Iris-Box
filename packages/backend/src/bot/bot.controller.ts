// bot.* 처리기: 사용자 봇 프로세스의 상태·시작·정지·다시 시작과 로그·실행 기록 흘려보내기.
import {
  DEFAULT_NODE_RUNNER,
  type EventPayload,
  type MethodInput,
  type MethodOutput,
} from '@iris-box/contract';
import { IrisBoxError } from '@iris-box/core';
import { Controller, Inject } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import type { Observable } from 'rxjs';
import { BOT_MANAGER, RUNNER_CHOICE } from './tokens.ts';
import type { BotManager, BotStatus } from './bot-manager.ts';
import type { RunnerChoice, RunnerInfo } from './runner-choice.ts';

type Ref = MethodInput<'bot.status'>;

export const BOT_RUNNER_NOT_YET =
  '아직 이 컴퓨터의 Node.js 를 고를 수 없습니다. 앱에 든 Node 로 실행합니다.';

@Controller()
export class BotController {
  private readonly bots: BotManager;
  private readonly runner: RunnerChoice;

  constructor(
    @Inject(BOT_MANAGER) bots: BotManager,
    @Inject(RUNNER_CHOICE) runner: RunnerChoice
  ) {
    this.bots = bots;
    this.runner = runner;
  }

  @MessagePattern('bot.runner')
  runnerInfo(): Promise<RunnerInfo> {
    return this.runner.info();
  }

  @MessagePattern('bot.setRunner')
  setRunner(params: MethodInput<'bot.setRunner'>): Promise<RunnerInfo> {
    return this.runner.select(params.runner);
  }

  /**
   * 봇 실행기: 지금은 늘 앱에 든 Node(기본)다. 이 컴퓨터의 Node.js 를 찾고 고르는 것은 다음 PR(bot 영역의 RunnerChoice)에서
   * 채운다 — 계약의 이름마다 처리기가 있어야 백엔드가 뜨므로 그때까지 기본값만 답한다.
   */
  @MessagePattern('bot.runner')
  runner(): MethodOutput<'bot.runner'> {
    return { selected: DEFAULT_NODE_RUNNER };
  }

  @MessagePattern('bot.setRunner')
  setRunner(
    params: MethodInput<'bot.setRunner'>
  ): MethodOutput<'bot.setRunner'> {
    if (params.runner !== DEFAULT_NODE_RUNNER) {
      throw new IrisBoxError('config', BOT_RUNNER_NOT_YET);
    }
    return { selected: DEFAULT_NODE_RUNNER };
  }

  @MessagePattern('bot.status')
  status(params: Ref): Promise<BotStatus> {
    return this.bots.status(params.projectId);
  }

  @MessagePattern('bot.start')
  start(params: Ref): Promise<BotStatus> {
    return this.bots.start(params.projectId);
  }

  @MessagePattern('bot.stop')
  stop(params: Ref): Promise<BotStatus> {
    return this.bots.stop(params.projectId);
  }

  @MessagePattern('bot.restart')
  restart(params: Ref): Promise<BotStatus> {
    return this.bots.restart(params.projectId);
  }

  @MessagePattern('bot.statusChanged')
  statusChanged(params: Ref): Observable<BotStatus> {
    return this.bots.statusChanges(params.projectId);
  }

  /** 최근 5,000줄을 먼저, 그 뒤로 새 줄. 비밀값은 가렸지만 대화 내용은 들어 있다 */
  @MessagePattern('bot.log')
  log(params: Ref): Observable<EventPayload<'bot.log'>> {
    return this.bots.logs(params.projectId);
  }

  @MessagePattern('bot.trace')
  trace(params: Ref): Observable<EventPayload<'bot.trace'>> {
    return this.bots.traces(params.projectId);
  }
}
