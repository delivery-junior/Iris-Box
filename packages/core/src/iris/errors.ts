import { IrisBoxError } from '../api/errors.ts';

/** Iris-EX 연결·인증·응답 문제. 메시지는 사용자에게 그대로 보여 줄 수 있는 한 줄이고 토큰을 담지 않는다. */
export class IrisError extends IrisBoxError {
  constructor(message: string, options?: ErrorOptions) {
    super('iris', message, options);
  }
}
