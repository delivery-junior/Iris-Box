// 화면(renderer) ↔ 백엔드 사이를 오가는 봉투. 전송 수단(Electron MessagePort, 나중의 loopback 소켓)과 무관하다.
// 한 방향 요청-응답(req/res)과 구독(sub/evt/unsub) 두 가지만 있다.
import type { ErrorCode } from '@iris-box/core';

/** 이 값이 다르면 서로 말을 걸지 않는다 (앱을 갱신한 직후 옛 화면이 남아 있는 경우 등) */
export const PROTOCOL_VERSION = 1;

export type RpcErrorCode =
  | ErrorCode
  | 'invalid' // 요청이 계약의 모양과 다름
  | 'unknown-method'
  | 'internal'; // 예상하지 못한 오류. 자세한 내용은 백엔드 로그에만 남긴다

export interface RpcError {
  code: RpcErrorCode;
  /** 화면에 보여 줄 한국어 한 줄. 비밀값·경로 전체·스택을 넣지 않는다 */
  message: string;
}

export type ClientFrame =
  | { t: 'req'; id: number; method: string; params: unknown }
  | { t: 'sub'; id: number; event: string; params: unknown }
  | { t: 'unsub'; id: number };

export type ServerFrame =
  | { t: 'res'; id: number; ok: true; result: unknown }
  | { t: 'res'; id: number; ok: false; error: RpcError }
  | { t: 'evt'; id: number; payload: unknown }
  /** 구독이 끝남 (서버 쪽에서 닫았거나 오류) */
  | { t: 'end'; id: number; error?: RpcError };

/** 백엔드가 준비되면 가장 먼저 보내는 인사 */
export interface HelloFrame {
  t: 'hello';
  protocol: number;
  backendVersion: string;
}
