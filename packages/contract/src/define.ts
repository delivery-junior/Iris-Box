// 계약을 적는 도우미. 메서드·이벤트마다 입력과 출력의 스키마(TypeBox)를 둔다.
// 형은 스키마에서 나오므로 화면과 백엔드가 어긋날 수 없고, 백엔드는 같은 스키마로 들어온 값을 검사한다.
import type { Static, TSchema } from 'typebox';

export interface MethodDef<
  I extends TSchema = TSchema,
  O extends TSchema = TSchema,
> {
  input: I;
  output: O;
}

export interface EventDef<
  P extends TSchema = TSchema,
  E extends TSchema = TSchema,
> {
  /** 구독할 때 주는 값 */
  params: P;
  /** 올 때마다 받는 값 */
  payload: E;
}

export function method<I extends TSchema, O extends TSchema>(
  input: I,
  output: O
): MethodDef<I, O> {
  return { input, output };
}

export function event<P extends TSchema, E extends TSchema>(
  params: P,
  payload: E
): EventDef<P, E> {
  return { params, payload };
}

export type InputOf<D> =
  D extends MethodDef<infer I, TSchema> ? Static<I> : never;
export type OutputOf<D> =
  D extends MethodDef<TSchema, infer O> ? Static<O> : never;
export type ParamsOf<D> =
  D extends EventDef<infer P, TSchema> ? Static<P> : never;
export type PayloadOf<D> =
  D extends EventDef<TSchema, infer E> ? Static<E> : never;
