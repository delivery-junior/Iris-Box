// runtime.* 처리기. 로직은 RuntimeService 에 있고, 여기는 계약의 이름을 잇기만 한다.
import type {
  EventParams,
  EventPayload,
  MethodInput,
  MethodOutput,
} from '@iris-box/contract';
import { Controller, Inject } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import type { Observable } from 'rxjs';
import { FOUNDATION } from '../foundation.ts';
import type { EventBus } from '../events/event-bus.ts';
import { notImplemented } from '../transport/errors.ts';
import { RuntimeService } from './runtime.service.ts';

@Controller()
export class RuntimeController {
  private readonly runtime: RuntimeService;
  private readonly events: EventBus;

  constructor(
    @Inject(RuntimeService) runtime: RuntimeService,
    @Inject(FOUNDATION.events) events: EventBus
  ) {
    this.runtime = runtime;
    this.events = events;
  }

  @MessagePattern('runtime.probe')
  probe(): Promise<MethodOutput<'runtime.probe'>> {
    return this.runtime.probe();
  }

  @MessagePattern('runtime.status')
  status(): Promise<MethodOutput<'runtime.status'>> {
    return this.runtime.status();
  }

  @MessagePattern('runtime.artifacts')
  artifacts(): Promise<MethodOutput<'runtime.artifacts'>> {
    return this.runtime.artifacts();
  }

  @MessagePattern('runtime.up')
  up(params: MethodInput<'runtime.up'>): Promise<MethodOutput<'runtime.up'>> {
    return this.runtime.up(params.driver);
  }

  @MessagePattern('runtime.down')
  down(): Promise<MethodOutput<'runtime.down'>> {
    return this.runtime.down();
  }

  @MessagePattern('runtime.installKakaoTalk')
  installKakaoTalk(
    params: MethodInput<'runtime.installKakaoTalk'>
  ): Promise<MethodOutput<'runtime.installKakaoTalk'>> {
    return this.runtime.installKakaoTalk(params.files);
  }

  @MessagePattern('runtime.openScreen')
  openScreen(): Promise<MethodOutput<'runtime.openScreen'>> {
    return this.runtime.openScreen();
  }

  @MessagePattern('runtime.accelerator')
  accelerator(): Promise<MethodOutput<'runtime.accelerator'>> {
    return this.runtime.accelerator();
  }

  /** 계약이 confirm: true 를 요구한다 (화면에서 누른 뒤에만) */
  @MessagePattern('runtime.enableAccelerator')
  enableAccelerator(): Promise<MethodOutput<'runtime.enableAccelerator'>> {
    return this.runtime.enableAccelerator();
  }

  /** 제어 채널 상태 — 처리기는 다음 PR 에서 채운다. 그때까지는 "아직 만들지 않은 기능" (계약의 이름마다 처리기가 하나여야 백엔드가 뜬다) */
  @MessagePattern('runtime.controlChannel')
  controlChannel(): Promise<MethodOutput<'runtime.controlChannel'>> {
    return Promise.reject(notImplemented('runtime.controlChannel'));
  }

  /** 제어 채널 허용 켜기·끄기 — 위와 같이 다음 PR 에서 채운다. 그때까지는 설정을 건드리지 않고 "아직 만들지 않은 기능" */
  @MessagePattern('runtime.setControlChannel')
  setControlChannel(): Promise<MethodOutput<'runtime.setControlChannel'>> {
    return Promise.reject(notImplemented('runtime.setControlChannel'));
  }

  @MessagePattern('runtime.progress')
  progress(): Observable<EventPayload<'runtime.progress'>> {
    return this.events.on('runtime.progress');
  }

  /** 늦게 구독한 화면도 마지막 상태를 바로 받는다 (retain) */
  @MessagePattern('runtime.statusChanged')
  statusChanged(): Observable<EventPayload<'runtime.statusChanged'>> {
    return this.events.on('runtime.statusChanged');
  }

  @MessagePattern('runtime.log')
  log(
    params: EventParams<'runtime.log'>
  ): Observable<EventPayload<'runtime.log'>> {
    return this.runtime.logs(params.source);
  }
}
