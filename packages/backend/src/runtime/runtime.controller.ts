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

  @MessagePattern('runtime.inspectKakaoTalk')
  inspectKakaoTalk(
    params: MethodInput<'runtime.inspectKakaoTalk'>
  ): Promise<MethodOutput<'runtime.inspectKakaoTalk'>> {
    return this.runtime.inspectKakaoTalk(params.files);
  }

  @MessagePattern('runtime.installKakaoTalk')
  installKakaoTalk(
    params: MethodInput<'runtime.installKakaoTalk'>
  ): Promise<MethodOutput<'runtime.installKakaoTalk'>> {
    return this.runtime.installKakaoTalk(
      params.files,
      params.reinstall === true
    );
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

  @MessagePattern('runtime.controlChannel')
  controlChannel(): Promise<MethodOutput<'runtime.controlChannel'>> {
    return this.runtime.controlChannel();
  }

  /** 화면에서 사용자가 고른 뒤에만 부른다 */
  @MessagePattern('runtime.setControlChannel')
  setControlChannel(
    params: MethodInput<'runtime.setControlChannel'>
  ): Promise<MethodOutput<'runtime.setControlChannel'>> {
    return this.runtime.setControlChannel(params.allowed);
  }

  /** 계약이 confirm: true 를 요구한다 (봇이 잠시 멈추므로 화면에서 확인한 뒤에만) */
  @MessagePattern('runtime.restart')
  restart(): Promise<MethodOutput<'runtime.restart'>> {
    return this.runtime.restart();
  }

  @MessagePattern('runtime.irisExUpdate')
  irisExUpdate(
    params: MethodInput<'runtime.irisExUpdate'>
  ): Promise<MethodOutput<'runtime.irisExUpdate'>> {
    return this.runtime.irisExUpdate(params.refresh);
  }

  /** 화면에서 사용자가 고른 뒤에만 부른다 */
  @MessagePattern('runtime.setIrisExUpdateMode')
  setIrisExUpdateMode(
    params: MethodInput<'runtime.setIrisExUpdateMode'>
  ): Promise<MethodOutput<'runtime.setIrisExUpdateMode'>> {
    return this.runtime.setIrisExUpdateMode(params.mode);
  }

  /** 계약이 confirm: true 를 요구한다 (실행 중이면 안드로이드를 다시 시작한다) */
  @MessagePattern('runtime.updateIrisEx')
  updateIrisEx(
    params: MethodInput<'runtime.updateIrisEx'>
  ): Promise<MethodOutput<'runtime.updateIrisEx'>> {
    return this.runtime.updateIrisEx(params.version);
  }

  /** 늦게 구독한 화면·트레이도 마지막 상태를 바로 받는다 (retain) */
  @MessagePattern('runtime.irisExUpdateChanged')
  irisExUpdateChanged(): Observable<
    EventPayload<'runtime.irisExUpdateChanged'>
  > {
    return this.events.on('runtime.irisExUpdateChanged');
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
