// 전송 계층: 계약의 봉투(ClientFrame / ServerFrame)를 NestJS 의 패턴 처리기(@MessagePattern)에 잇는다.
// 포트(BackendPort)가 무엇으로 만들어졌는지는 모른다 — 데스크톱은 Electron MessagePort, 테스트는 메모리 포트.
import {
  EVENTS,
  METHODS,
  PROTOCOL_VERSION,
  isClientFrame,
  type EventDef,
  type MethodDef,
  type RpcError,
} from '@iris-box/contract';
import { isIrisBoxError } from '@iris-box/core';
import { Server, type CustomTransportStrategy } from '@nestjs/microservices';
import { Subscription, firstValueFrom } from 'rxjs';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';
import type { BackendPort } from '../api/backend.ts';

const INTERNAL: RpcError = {
  code: 'internal',
  message: '문제가 생겼습니다. 로그를 확인해 주세요.',
};

const methods: Readonly<Record<string, MethodDef>> = METHODS;
const events: Readonly<Record<string, EventDef>> = EVENTS;

/** 계약에 있는 이름일 때만 스키마를 준다 (Object.prototype 의 이름에 속지 않게 자기 속성만 본다) */
function inputOf(method: string): TSchema | undefined {
  return Object.hasOwn(methods, method) ? methods[method]?.input : undefined;
}

function paramsOf(event: string): TSchema | undefined {
  return Object.hasOwn(events, event) ? events[event]?.params : undefined;
}

export class PortServer extends Server implements CustomTransportStrategy {
  private readonly backendVersion: string;
  private readonly report: (error: unknown) => void;
  /** 포트마다 걸려 있는 구독 (구독 id → 해지) */
  private readonly ports = new Map<BackendPort, Map<number, Subscription>>();

  /**
   * @param report 예상하지 못한 오류를 받는다 (로그로 보낸다). 화면에는 자세한 내용을 보내지 않는다
   */
  constructor(backendVersion: string, report: (error: unknown) => void) {
    super();
    this.backendVersion = backendVersion;
    this.report = report;
  }

  listen(callback: () => void): void {
    callback();
  }

  /** 계약에 있지만 아직 처리기가 없는 이름. 모든 영역이 채워지면 빈 배열이어야 한다 */
  missing(): string[] {
    return [...Object.keys(METHODS), ...Object.keys(EVENTS)].filter(
      (name) => this.getHandlerByPattern(name) === null
    );
  }

  /** 새 연결(창 하나)을 붙인다. 인사를 먼저 보낸다 */
  attach(port: BackendPort): void {
    const subscriptions = new Map<number, Subscription>();
    this.ports.set(port, subscriptions);
    port.onFrame((frame) => void this.handle(port, subscriptions, frame));
    port.onClose(() => this.detach(port));
    port.post({
      t: 'hello',
      protocol: PROTOCOL_VERSION,
      backendVersion: this.backendVersion,
    });
  }

  close(): void {
    for (const port of [...this.ports.keys()]) this.detach(port);
  }

  // Server 의 추상 메서드. 이 전송에는 바깥으로 내보낼 연결 객체도 상태 이벤트도 없다.
  on(): never {
    throw new Error('PortServer 는 이벤트를 내지 않습니다');
  }

  unwrap<T>(): T {
    throw new Error('PortServer 에는 꺼낼 연결 객체가 없습니다');
  }

  private detach(port: BackendPort): void {
    for (const subscription of this.ports.get(port)?.values() ?? []) {
      subscription.unsubscribe();
    }
    this.ports.delete(port);
  }

  private toError(error: unknown): RpcError {
    if (isIrisBoxError(error)) {
      return { code: error.code, message: error.message };
    }
    this.report(error);
    return INTERNAL;
  }

  /** 이름과 입력을 확인하고 처리기를 부른다. 확인에 걸리면 처리기를 부르지 않는다 */
  private async invoke(
    name: string,
    schema: TSchema | undefined,
    params: unknown
  ) {
    const handler = schema ? this.getHandlerByPattern(name) : null;
    if (!schema || !handler) {
      const known = schema !== undefined;
      const error: RpcError = {
        code: 'unknown-method',
        message: known
          ? `아직 만들지 않은 기능입니다: ${name}`
          : '모르는 요청입니다.',
      };
      return { ok: false as const, error };
    }
    if (!Value.Check(schema, params)) {
      const error: RpcError = {
        code: 'invalid',
        message: `요청의 모양이 올바르지 않습니다: ${name}`,
      };
      return { ok: false as const, error };
    }
    // NestJS 를 거친 처리기는 던진 예외도 "오류를 내는 스트림"으로 바꿔 돌려준다 (PassThroughFilter 가 원래 오류를 싣는다).
    // 그래도 처리기를 부르는 단계에서 던져지는 것이 있으면 같은 방식으로 바꿔 답한다 — 백엔드가 죽지 않게.
    try {
      const stream = this.transformToObservable(
        await handler(params, undefined)
      );
      return { ok: true as const, stream };
    } catch (error) {
      return { ok: false as const, error: this.toError(error) };
    }
  }

  private async handle(
    port: BackendPort,
    subscriptions: Map<number, Subscription>,
    frame: unknown
  ): Promise<void> {
    // 봉투의 모양이 아니면 버린다 (답할 번호도 알 수 없다)
    if (!isClientFrame(frame)) return;
    if (frame.t === 'unsub') {
      subscriptions.get(frame.id)?.unsubscribe();
      subscriptions.delete(frame.id);
      return;
    }
    const { id } = frame;
    if (frame.t === 'req') {
      const called = await this.invoke(
        frame.method,
        inputOf(frame.method),
        frame.params
      );
      if (!called.ok) {
        port.post({ t: 'res', id, ok: false, error: called.error });
        return;
      }
      try {
        const result: unknown = await firstValueFrom(called.stream);
        port.post({ t: 'res', id, ok: true, result });
      } catch (error) {
        port.post({ t: 'res', id, ok: false, error: this.toError(error) });
      }
      return;
    }

    // 구독: 처리기를 부르기 전에 자리를 먼저 잡아 둔다. 시작하는 사이에 해지되거나 포트가 닫히면
    // 자리가 이미 닫혀 있으므로, 뒤늦게 붙인 원천 구독은 붙는 즉시 끊긴다.
    // 같은 번호의 구독이 이미 있으면 그것부터 끊는다 (번호를 다시 쓴 클라이언트 때문에 원천이 남지 않게).
    subscriptions.get(id)?.unsubscribe();
    const slot = new Subscription();
    subscriptions.set(id, slot);
    const called = await this.invoke(
      frame.event,
      paramsOf(frame.event),
      frame.params
    );
    if (slot.closed) return;
    const finish = (error?: RpcError) => {
      subscriptions.delete(id);
      port.post(error ? { t: 'end', id, error } : { t: 'end', id });
    };
    if (!called.ok) {
      finish(called.error);
      return;
    }
    slot.add(
      called.stream.subscribe({
        next: (payload: unknown) => port.post({ t: 'evt', id, payload }),
        error: (error: unknown) => finish(this.toError(error)),
        complete: () => finish(),
      })
    );
  }
}
