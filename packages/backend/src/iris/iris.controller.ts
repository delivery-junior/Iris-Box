// iris.* 처리기. 로직은 IrisService 에 있고, 여기는 계약의 이름을 잇기만 한다.
import type {
  EventParams,
  EventPayload,
  MethodInput,
  MethodOutput,
} from '@iris-box/contract';
import { Controller, Inject } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import type { Observable } from 'rxjs';
import { IrisService } from './iris.service.ts';

@Controller()
export class IrisController {
  private readonly iris: IrisService;

  constructor(@Inject(IrisService) iris: IrisService) {
    this.iris = iris;
  }

  @MessagePattern('iris.connections')
  connections(): Promise<MethodOutput<'iris.connections'>> {
    return this.iris.connections();
  }

  @MessagePattern('iris.saveConnection')
  saveConnection(
    params: MethodInput<'iris.saveConnection'>
  ): Promise<MethodOutput<'iris.saveConnection'>> {
    return this.iris.saveConnection(params);
  }

  @MessagePattern('iris.rooms')
  rooms(
    params: MethodInput<'iris.rooms'>
  ): Promise<MethodOutput<'iris.rooms'>> {
    return this.iris.rooms(params.profileId);
  }

  @MessagePattern('iris.members')
  members(
    params: MethodInput<'iris.members'>
  ): Promise<MethodOutput<'iris.members'>> {
    return this.iris.members(params.profileId, params.roomId);
  }

  @MessagePattern('iris.recentMessages')
  recentMessages(
    params: MethodInput<'iris.recentMessages'>
  ): Promise<MethodOutput<'iris.recentMessages'>> {
    return this.iris.recentMessages(params);
  }

  @MessagePattern('iris.message')
  message(
    params: EventParams<'iris.message'>
  ): Observable<EventPayload<'iris.message'>> {
    return this.iris.messages(params.profileId);
  }
}
