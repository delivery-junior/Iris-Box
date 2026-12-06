// 샌드박스(보내지 않고 시험)와 봇 프로세스 ↔ 백엔드 사이 메시지의 모양.
// 봇은 항상 별도 자식 프로세스이고, 이 메시지는 Node IPC 채널로 오간다 (docs/STUDIO.md "실행 중인 봇").
// 백엔드(@iris-box/backend)와 런타임(@iris-box/studio-runtime)이 함께 쓴다.

/** 샌드박스에 넣을 가짜 수신 */
export interface SandboxInput {
  roomId: string;
  roomName: string;
  senderId: string;
  senderName: string;
  /** 시험할 사람의 역할 */
  senderRole: 'HOST' | 'MANAGER' | 'NORMAL' | 'REAL_PROFILE';
  kind: 'message' | 'join' | 'leave' | 'kicked';
  /** kind 가 message 일 때 보낸 글 */
  text?: string;
  /** 스케줄 기능을 지금 실행해 볼 때 */
  runScheduleOf?: string;
}

/** 봇이 보내려고 한 것. 샌드박스에서는 실제로 나가지 않는다 */
export interface RecordedSend {
  kind: 'text' | 'image' | 'kakaolink';
  roomId: string;
  /** 글 또는 이미지 주소 */
  body: string;
  /** kakaolink 일 때 */
  card?: { templateId: number; args: Record<string, string> };
}

export interface TraceStep {
  featureId: string;
  /** 'trigger', 'scope', 'guard:throttle', 'step:2:http' … */
  at: string;
  outcome: 'pass' | 'block' | 'ran' | 'error' | 'skipped';
  /** 사람이 읽을 한 줄 (왜 막혔는지 등) */
  note?: string;
  ms?: number;
}

export interface SandboxResult {
  /** 맞은 기능이 하나도 없으면 빈 배열 */
  matched: string[];
  trace: TraceStep[];
  sends: RecordedSend[];
  /** 손코드 핸들러도 함께 돌았는지 (node-iris 의 이벤트 주입 API 가 있어야 true) */
  codeHandlersRan: boolean;
}

/** 봇이 보고하는 손코드 명령 (node-iris 의 getRegisteredCommands 에서 이름·설명만) */
export interface CodeCommand {
  names: string[];
  controller: string;
  description?: string;
  category?: string;
}

/** 백엔드 → 봇 */
export type ToBot =
  | { type: 'reload'; reason: 'features' | 'rooms' | 'project' }
  | { type: 'sandbox'; id: number; input: SandboxInput }
  | { type: 'shutdown' };

/** 봇 → 백엔드 */
export type FromBot =
  | {
      type: 'ready';
      runtimeVersion: string;
      features: string[];
      codeCommands: CodeCommand[];
    }
  | { type: 'reloaded'; ok: boolean; message?: string }
  | { type: 'sandbox-result'; id: number; result: SandboxResult }
  | { type: 'trace'; steps: TraceStep[] }
  | {
      type: 'log';
      level: 'debug' | 'info' | 'warn' | 'error';
      message: string;
    };

export const BOT_ENV = {
  /** 이 값이 있으면 런타임이 부모(Studio 백엔드)와 IPC 로 이야기한다 */
  managed: 'IRIS_BOX_STUDIO',
} as const;
