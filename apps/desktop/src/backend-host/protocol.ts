// main ↔ 백엔드 프로세스(utilityProcess)의 제어 통로(process.parentPort)에 오가는 메시지.
// 화면은 이 통로를 보지 못한다 — 비밀값과 고른 경로는 이 통로로만 오간다 (docs/ARCHITECTURE.md "프로세스 구성").
import type { BackendActivity, BackendEnvironment } from '@iris-box/backend';

export type { BackendActivity } from '@iris-box/backend';

/** 파일·폴더 고르기 창의 종류 (preload 의 iris-box:pick 인자) */
export const PICK_KINDS = ['apk', 'project-dir', 'backup-file'] as const;
export type PickKind = (typeof PICK_KINDS)[number];

/** main 과 백엔드가 기억하는 고른 경로의 수. 넘으면 오래된 것부터 잊는다 (두 쪽이 같은 순서로) */
export const GRANT_LIMIT = 200;

/**
 * 백엔드 → main 의 비밀값 요청. @iris-box/backend 의 channelSecretStore 가 보내는 모양과 같다.
 * 답: get → { value?: string }, set · delete → {}, list → { names: string[] }
 */
export type SecretRequest =
  | { op: 'get'; name: string }
  | { op: 'set'; name: string; value: string }
  | { op: 'delete'; name: string }
  | { op: 'list' };

/** main → 백엔드 프로세스 */
export type HostMessage =
  | { type: 'init'; environment: BackendEnvironment }
  /** 함께 온 포트 하나를 새 연결로 붙인다 */
  | { type: 'attach' }
  /** 끝낸다. stopAndroid 면 안드로이드(VM·컨테이너)도 중지한다 ("모두 중지하고 종료"). 아니면 켜 둔다 */
  | { type: 'shutdown'; stopAndroid?: boolean }
  /** 지금 실행 중인 것을 새로 물어 activity 로 답하게 한다 */
  | { type: 'activity' }
  /** 안드로이드만 중지한다 (트레이의 "안드로이드 중지") */
  | { type: 'stop-android' }
  /** 사용자가 고르기 창에서 고른 경로. 화면은 grant 만 안다 */
  | { type: 'grant'; grant: string; kind: PickKind; path: string }
  /** 비밀값 요청의 답. 실패면 error (값을 담지 않은 한 문장) */
  | { type: 'secret-answer'; id: number; answer: unknown }
  | { type: 'secret-answer'; id: number; error: string };

/** 백엔드 프로세스 → main */
export type HostReport =
  | { type: 'ready' }
  | { type: 'secret'; id: number; request: SecretRequest }
  /** 실행 중인 것 (안드로이드 단계, 봇 수). 바뀔 때마다, 그리고 activity 요청에 답할 때 */
  | { type: 'activity'; activity: BackendActivity };
