// 처리기에서 나온 것을 화면에 보낼 오류({ code, message })로 바꾸는 한 곳.
//
// | 던진 것                          | 화면에 가는 것                                              |
// |----------------------------------|-------------------------------------------------------------|
// | IrisBoxError (core)              | 그 code 와 message 그대로 (영역 코드가 쓴 한국어 한 줄)      |
// | RpcFailure (전송 계층 전용 종류) | 그 code 와 message 그대로 (invalid, not-implemented, …)      |
// | 그 밖의 모든 것                  | internal + 정해진 문구. 원래 오류는 report(→ 백엔드 로그)로만 |
//
// 영역 코드(WP-08·09)는 사용자에게 보여 줄 실패를 IrisBoxError(code, '한국어 한 줄') 로 던진다.
// message 에는 비밀값·전체 경로·스택을 넣지 않는다 (docs/ARCHITECTURE.md "계약의 모양").
import type { RpcError, RpcErrorCode } from '@iris-box/contract';
import { isIrisBoxError } from '@iris-box/core';

/** 전송 계층이 정하는 문구. 화면·테스트가 같은 글자를 본다 */
export const RPC_MESSAGES = {
  internal: '오류가 발생했습니다. 로그를 확인해 주세요.',
  unknown: '알 수 없는 요청입니다.',
  invalid: (name: string) => `요청 형식이 올바르지 않습니다: ${name}`,
  notImplemented: (name: string) => `아직 지원하지 않는 기능입니다: ${name}`,
} as const;

/** core 의 ErrorCode 에 없는, 전송 계층의 오류 종류를 실어 나른다 */
export class RpcFailure extends Error {
  readonly code: RpcErrorCode;

  constructor(code: RpcErrorCode, message: string) {
    super(message);
    this.name = 'RpcFailure';
    this.code = code;
  }

  toRpcError(): RpcError {
    return { code: this.code, message: this.message };
  }
}

export const INTERNAL: RpcError = {
  code: 'internal',
  message: RPC_MESSAGES.internal,
};

/** 화면에 보낼 오류로 바꾼다. 예상하지 못한 것만 report 로 넘긴다 */
export function toRpcError(
  error: unknown,
  report: (error: unknown) => void
): RpcError {
  if (isIrisBoxError(error)) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof RpcFailure) return error.toRpcError();
  report(error);
  return INTERNAL;
}

/** 자리 표시 영역의 처리기가 던지는 것 */
export function notImplemented(name: string): RpcFailure {
  return new RpcFailure('not-implemented', RPC_MESSAGES.notImplemented(name));
}
