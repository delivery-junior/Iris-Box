// 전송 계층: 계약의 봉투(ClientFrame / ServerFrame)를 NestJS 의 패턴 처리기(@MessagePattern)에 잇는다.
// 포트(BackendPort)가 무엇으로 만들어졌는지는 모른다 — 데스크톱은 Electron MessagePort, 테스트는 메모리 포트,
// (v2) headless 는 loopback 소켓. 처리기는 전송을 모른다.
import {
  EVENTS,
  METHODS,
  PROTOCOL_VERSION,
  isClientFrame,
  type EventDef,
  type MethodDef,
  type RpcError,
} from '@iris-box/contract';
import {
  Server,
  type CustomTransportStrategy,
  type MessageHandler,
} from '@nestjs/microservices';
import { Subscription, firstValueFrom, type Observable } from 'rxjs';
import type { TSchema } from 'typebox';
import { Value } from 'typebox/value';
import type { BackendPort } from '../api/backend.ts';
import { INTERNAL, RPC_MESSAGES, toRpcError } from './errors.ts';

const methods: Readonly<Record<string, MethodDef>> = METHODS;
const events: Readonly<Record<string, EventDef>> = EVENTS;

/** 계약의 모든 이름 (메서드 + 이벤트) */
export const CONTRACT_NAMES: readonly string[] = [
  ...Object.keys(METHODS),
  ...Object.keys(EVENTS),
];

/** 계약에 있는 이름일 때만 스키마를 준다 (Object.prototype 의 이름에 속지 않게 자기 속성만 본다) */
function methodOf(name: string): MethodDef | undefined {
  return Object.hasOwn(methods, name) ? methods[name] : undefined;
}

function eventOf(name: string): EventDef | undefined {
  return Object.hasOwn(events, name) ? events[name] : undefined;
}

export interface PortServerOptions {
  /**
   * 처리기가 돌려준 값(응답·이벤트)도 계약의 출력 스키마로 검사한다. 개발·테스트 빌드에서 켠다.
   * 맞지 않으면 화면에는 internal, 백엔드 로그에는 어느 이름인지 남긴다.
   */
  checkOutput?: boolean;
}

/** 이름 하나의 입력·출력 스키마 (메서드: input·output, 이벤트: params·payload) */
interface Schemas {
  input: TSchema;
  output: TSchema;
}

type Invoked =
  | { ok: true; stream: Observable<unknown>; output: TSchema }
  | { ok: false; error: RpcError };

export class PortServer extends Server implements CustomTransportStrategy {
  private readonly backendVersion: string;
  private readonly report: (error: unknown) => void;
  private readonly checkOutput: boolean;
  /** 포트마다 걸려 있는 구독 (구독 id → 해지) */
  private readonly ports = new Map<BackendPort, Map<number, Subscription>>();
  /** 같은 이름에 처리기가 두 번 등록된 것 */
  private readonly duplicates = new Set<string>();

  /**
   * @param report 예상하지 못한 오류를 받는다 (로그로 보낸다). 화면에는 자세한 내용을 보내지 않는다
   */
  constructor(
    backendVersion: string,
    report: (error: unknown) => void,
    options: PortServerOptions = {}
  ) {
    super();
    this.backendVersion = backendVersion;
    this.report = report;
    this.checkOutput = options.checkOutput ?? false;
  }

  listen(callback: () => void): void {
    callback();
  }

  /** NestJS 가 처리기를 등록할 때 부른다. 같은 이름이 두 번 오면 기억해 두었다가 시작할 때 거절한다 */
  override addHandler(
    pattern: unknown,
    callback: MessageHandler,
    isEventHandler?: boolean,
    extras?: Record<string, unknown>
  ): void {
    const name = this.normalizePattern(pattern as string);
    if (this.getHandlerByPattern(name) !== null) this.duplicates.add(name);
    super.addHandler(pattern, callback, isEventHandler, extras);
  }

  /** 계약에 있지만 아직 처리기가 없는 이름 */
  missing(): string[] {
    return CONTRACT_NAMES.filter(
      (name) => this.getHandlerByPattern(name) === null
    );
  }

  /** 처리기가 두 번 이상 등록된 이름 */
  duplicated(): string[] {
    return [...this.duplicates];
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
    return toRpcError(error, this.report);
  }

  /** 개발 빌드에서 처리기의 출력을 계약과 맞춰 본다. 맞으면 true */
  private outputFits(name: string, schema: TSchema, value: unknown): boolean {
    if (!this.checkOutput || Value.Check(schema, value)) return true;
    this.report(new Error(`처리기의 출력이 계약과 다릅니다: ${name}`));
    return false;
  }

  /** 이름과 입력을 확인하고 처리기를 부른다. 확인에 걸리면 처리기를 부르지 않는다 */
  private async invoke(
    name: string,
    schemas: Schemas | undefined,
    params: unknown
  ): Promise<Invoked> {
    if (!schemas) {
      return {
        ok: false,
        error: { code: 'unknown-method', message: RPC_MESSAGES.unknown },
      };
    }
    const handler = this.getHandlerByPattern(name);
    if (!handler) {
      // 시작할 때 모든 이름이 채워지므로 보통은 오지 않는다 (PortServer 를 따로 쓰는 테스트·도구용)
      return {
        ok: false,
        error: {
          code: 'not-implemented',
          message: RPC_MESSAGES.notImplemented(name),
        },
      };
    }
    if (!Value.Check(schemas.input, params)) {
      return {
        ok: false,
        error: { code: 'invalid', message: RPC_MESSAGES.invalid(name) },
      };
    }
    // NestJS 를 거친 처리기는 던진 예외도 "오류를 내는 스트림"으로 바꿔 돌려준다 (PassThroughFilter 가 원래 오류를 싣는다).
    // 그래도 처리기를 부르는 단계에서 던져지는 것이 있으면 같은 방식으로 바꿔 답한다 — 백엔드가 죽지 않게.
    try {
      const stream = this.transformToObservable(
        await handler(params, undefined)
      );
      return { ok: true, stream, output: schemas.output };
    } catch (error) {
      return { ok: false, error: this.toError(error) };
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
      const def = methodOf(frame.method);
      const called = await this.invoke(
        frame.method,
        def && { input: def.input, output: def.output },
        frame.params
      );
      if (!called.ok) {
        port.post({ t: 'res', id, ok: false, error: called.error });
        return;
      }
      try {
        const result: unknown = await firstValueFrom(called.stream);
        if (this.outputFits(frame.method, called.output, result)) {
          port.post({ t: 'res', id, ok: true, result });
        } else {
          port.post({ t: 'res', id, ok: false, error: INTERNAL });
        }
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
    const def = eventOf(frame.event);
    const called = await this.invoke(
      frame.event,
      def && { input: def.params, output: def.payload },
      frame.params
    );
    if (slot.closed) return;
    // 한 번만 끝낸다 — 동기 원천은 slot.add 전에 틀린 값과 complete 를 연달아 낼 수 있다
    const finish = (error?: RpcError) => {
      if (slot.closed) return;
      slot.unsubscribe();
      subscriptions.delete(id);
      port.post(error ? { t: 'end', id, error } : { t: 'end', id });
    };
    if (!called.ok) {
      finish(called.error);
      return;
    }
    slot.add(
      called.stream.subscribe({
        next: (payload: unknown) => {
          if (slot.closed) return;
          if (this.outputFits(frame.event, called.output, payload)) {
            port.post({ t: 'evt', id, payload });
          } else {
            finish(INTERNAL);
          }
        },
        error: (error: unknown) => finish(this.toError(error)),
        complete: () => finish(),
      })
    );
  }
}
