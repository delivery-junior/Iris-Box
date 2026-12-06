// 화면(renderer) ↔ 백엔드 사이를 오가는 봉투. 전송 수단(Electron MessagePort, 나중의 loopback 소켓)과 무관하다.
// 한 방향 요청-응답(req/res)과 구독(sub/evt/unsub) 두 가지만 있다.
import type { ErrorCode } from '@iris-box/core';

/** 이 값이 다르면 서로 말을 걸지 않는다 (앱을 갱신한 직후 옛 화면이 남아 있는 경우 등) */
export const PROTOCOL_VERSION = 1;

export type RpcErrorCode =
  | ErrorCode
  | 'invalid' // 요청이 계약의 모양과 다름
  | 'unknown-method' // 계약에 없는 이름
  | 'not-implemented' // 계약에는 있지만 이 판의 백엔드가 아직 처리하지 않는 이름 (자리 표시 영역)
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

/**
 * 포트로 들어온 값이 봉투의 모양인지. 화면에서 온 값은 그대로 믿지 않는다 —
 * 모양이 아니면 전송 계층이 버린다 (params 의 내용은 그 뒤에 계약의 스키마로 따로 검사한다).
 */
export function isClientFrame(value: unknown): value is ClientFrame {
  if (typeof value !== 'object' || value === null) return false;
  const frame = value as Record<string, unknown>;
  if (!Number.isSafeInteger(frame.id)) return false;
  if (frame.t === 'req') return typeof frame.method === 'string';
  if (frame.t === 'sub') return typeof frame.event === 'string';
  return frame.t === 'unsub';
}

/** 백엔드가 준비되면 가장 먼저 보내는 인사 */
export interface HelloFrame {
  t: 'hello';
  protocol: number;
  backendVersion: string;
}
