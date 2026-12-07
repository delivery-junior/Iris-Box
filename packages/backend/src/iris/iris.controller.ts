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
import { notImplemented } from '../transport/errors.ts';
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

  /** 전체 방 목록 — 처리기는 다음 PR 에서 채운다 (계약의 이름마다 처리기가 하나여야 백엔드가 뜬다) */
  @MessagePattern('iris.allRooms')
  allRooms(): Promise<MethodOutput<'iris.allRooms'>> {
    return Promise.reject(notImplemented('iris.allRooms'));
  }

  /** 닉네임 변경 이벤트 켜기·끄기 — 처리기는 다음 PR 에서 채운다 */
  @MessagePattern('iris.setMemberEvents')
  setMemberEvents(): Promise<MethodOutput<'iris.setMemberEvents'>> {
    return Promise.reject(notImplemented('iris.setMemberEvents'));
  }

  @MessagePattern('iris.members')
  members(
    params: MethodInput<'iris.members'>
  ): Promise<MethodOutput<'iris.members'>> {
    // 역할은 처리기가 들어오기 전까지 거절한다 — 조용히 빼고 돌려주면 "역할 없음"과 구별되지 않는다
    if (params.roles === true)
      return Promise.reject(notImplemented('iris.members 의 roles'));
    return this.iris.members(params.profileId, params.roomId);
  }

  /** Iris-EX 데몬 로그 — 처리기는 다음 PR 에서 채운다 (계약의 이름마다 처리기가 하나여야 백엔드가 뜬다) */
  @MessagePattern('iris.daemonLogs')
  daemonLogs(): Promise<MethodOutput<'iris.daemonLogs'>> {
    return Promise.reject(notImplemented('iris.daemonLogs'));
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
