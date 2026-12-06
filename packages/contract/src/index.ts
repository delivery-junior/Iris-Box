// @iris-box/contract — 화면(renderer)과 백엔드가 주고받는 호출 계약.
// 스키마(TypeBox)와 형만 있다. Node 전용 모듈, Electron, NestJS, React 를 import 하지 않는다 (화면이 그대로 가져다 쓴다).
import { appEvents, appMethods } from './app.ts';
import { botEvents, botMethods } from './bot.ts';
import type { InputOf, OutputOf, ParamsOf, PayloadOf } from './define.ts';
import { irisEvents, irisMethods } from './iris.ts';
import { runtimeEvents, runtimeMethods } from './runtime.ts';
import { studioMethods } from './studio.ts';

export * from './app.ts';
export * from './bot.ts';
export * from './define.ts';
export * from './envelope.ts';
export * from './iris.ts';
export * from './runtime.ts';
export * from './studio.ts';

/** 계약 전체. 영역마다 파일이 하나씩이고 여기서 합친다 */
export const METHODS = {
  ...appMethods,
  ...runtimeMethods,
  ...irisMethods,
  ...studioMethods,
  ...botMethods,
} as const;

export const EVENTS = {
  ...appEvents,
  ...runtimeEvents,
  ...irisEvents,
  ...botEvents,
} as const;

export type MethodName = keyof typeof METHODS;
export type EventName = keyof typeof EVENTS;
export type MethodInput<M extends MethodName> = InputOf<(typeof METHODS)[M]>;
export type MethodOutput<M extends MethodName> = OutputOf<(typeof METHODS)[M]>;
export type EventParams<E extends EventName> = ParamsOf<(typeof EVENTS)[E]>;
export type EventPayload<E extends EventName> = PayloadOf<(typeof EVENTS)[E]>;

/** 화면이 쓰는 호출 객체의 모양. 구현은 전송 수단마다 하나 (apps/desktop 의 MessagePort 클라이언트) */
export interface RpcClient {
  call<M extends MethodName>(
    method: M,
    params: MethodInput<M>
  ): Promise<MethodOutput<M>>;
  /** 돌려주는 함수를 부르면 구독을 끊는다 */
  subscribe<E extends EventName>(
    event: E,
    params: EventParams<E>,
    onPayload: (payload: EventPayload<E>) => void
  ): () => void;
}
