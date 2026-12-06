// 사용자에게 한 줄로 보여 줄 오류. 그 밖의 예외는 버그로 보고 삼키지 않는다 (lib/errors.mjs 의 CliError 와 같은 역할).

/** 오류 종류. 화면·CLI·MCP 가 같은 값으로 분기한다. 새 값은 여기에만 더한다. */
export const ERROR_CODES = [
  'config', // 설정이 없거나 잘못됨
  'host', // 이 컴퓨터에서 실행할 수 없음 (doctor 가 설명)
  'runtime', // 안드로이드·VM·컨테이너 실행 문제
  'iris', // Iris-EX 연결·인증·응답 문제
  'download', // 내려받기·무결성 검사 실패
  'denied', // 허용하지 않은 동작 (허용 목록 밖 전송 등)
  'input', // 사용자가 준 값이 잘못됨
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class IrisBoxError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'IrisBoxError';
    this.code = code;
  }
}

/** 값이 IrisBoxError 인지. 다른 프로세스에서 넘어온(직렬화된) 오류는 계약(@iris-box/contract)의 형으로 다룬다. */
export function isIrisBoxError(value: unknown): value is IrisBoxError {
  return value instanceof IrisBoxError;
}
