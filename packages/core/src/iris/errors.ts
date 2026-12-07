import { IrisBoxError } from '../api/errors.ts';

/** Iris-EX 연결·인증·응답 문제. 메시지는 사용자에게 그대로 보여 줄 수 있는 한 줄이고 토큰을 담지 않는다. */
export class IrisError extends IrisBoxError {
  /** Iris-EX 가 2xx 가 아닌 HTTP 상태로 답했으면 그 상태 (연결 실패·형식 오류는 없음) */
  readonly status?: number;

  constructor(message: string, options?: ErrorOptions & { status?: number }) {
    super('iris', message, options);
    if (options?.status !== undefined) this.status = options.status;
  }
}
