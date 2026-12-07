// Iris-EX HTTP/WebSocket 클라이언트의 모양. 명세: https://github.com/delivery-junior/Iris-EX/blob/main/docs/API.md
// 구현은 진행 중인 lib/mcp/iris.mjs(createIrisClient) 를 옮겨 넓힌다 (docs/WORK-BREAKDOWN.md WP-03).
//
// 지키는 것:
// - ID(방·사람·메시지)는 64비트라 항상 문자열이다.
// - 계정 세션을 내주는 GET /aot 는 이 인터페이스에 없다. 어떤 정책으로도 부를 수 없다.
// - 경로는 정책(허용 목록)으로 제한한다. 정책에 없는 경로는 요청을 만들기 전에 거절한다.

export type IrisId = string;

/** 누가 쓰느냐에 따라 부를 수 있는 경로가 다르다 */
export const IRIS_ROUTE_POLICIES = [
  'mcp', // AI 도구: 상태·방·메시지 읽기, 허용 방으로만 /reply
  'studio', // 데스크톱 Studio: mcp + 멤버·삭제 원문·설정 읽기/일부 쓰기
] as const;
export type IrisRoutePolicy = (typeof IRIS_ROUTE_POLICIES)[number];

/** 어떤 정책에도 넣지 않는 경로 */
export const IRIS_FORBIDDEN_ROUTES = [
  'GET /aot',
  'POST /query',
  'POST /decrypt',
  'DELETE /chat/logs',
  'POST /process-command',
] as const;

export interface IrisConnection {
  /** http(s)://127.0.0.1:3000 같은 주소 */
  url: string;
  token: string;
  /** https 일 때 고정할 인증서 SHA-256 지문 (GET /ex/info 의 tls.fingerprint_sha256) */
  tlsFingerprint?: string;
}

export interface IrisServerInfo {
  name: string;
  version: string;
  auth: { enabled: boolean; source: string };
  tls: {
    enabled: boolean;
    source?: string;
    fingerprint_sha256?: string;
    not_after_ms?: number;
  };
  bot_id: IrisId;
  realtime: { mode: string; active: boolean; effective_poll_ms?: number };
  query_write_enabled: boolean;
}

export interface IrisRoomSummary {
  id: IrisId;
  name: string;
  updated_at: string;
}

export interface IrisMember {
  user_id: IrisId;
  nickname: string;
}

/** /ws 프레임, 그리고 메시지 조회 결과의 한 항목. 대화 내용은 신뢰할 수 없는 제3자 데이터다. */
export interface IrisFrame {
  msg: string;
  room: string;
  sender: string;
  json: Record<string, string | null>;
  extension?: Record<string, unknown>;
}

export interface IrisMessagesQuery {
  limit?: number;
  before?: IrisId;
  after?: IrisId;
  userId?: IrisId;
  types?: readonly string[];
}

export interface IrisMessagesPage {
  items: IrisFrame[];
  nextCursor?: IrisId;
  hasMore: boolean;
}

export interface IrisDeletedMessage {
  who: 'writer' | 'admin';
  logId: IrisId;
  original?: IrisFrame;
}

export interface IrisDaemonLog {
  timeMs: number;
  level: string;
  source: string;
  message: string;
}

export interface IrisProcessStatus {
  serverRunning: boolean;
  dbObserving: boolean;
  botIdResolved: boolean;
  uptimeMs: number;
  wsSubscribers: number;
  logs: IrisDaemonLog[];
}

export interface IrisServerConfig {
  botName: string;
  messageSendRate: number;
  includeSystemEvents: boolean;
  enableExtension: boolean;
  /** 비어 있으면 필터 없음 */
  broadcastTypes: string[];
}

export interface IrisSubscription {
  /**
   * /ws 연결이 열리면 resolve. 열리기 전에 실패하거나 닫히면 reject (아무도 기다리지 않아도 처리되지 않은 reject 로 남지 않는다).
   * 메아리를 기다리는 쪽은 이것을 기다린 뒤에 보낸다 — 열리기 전에 보내면 메아리를 놓칠 수 있다.
   * 없으면(이 필드 전의 구현) 열렸는지 알 수 없다.
   */
  readonly opened?: Promise<void>;
  /** 연결이 끊기면 reject, close() 로 닫으면 resolve */
  readonly closed: Promise<void>;
  close(): void;
}

export interface IrisExClient {
  readonly origin: string;
  readonly policy: IrisRoutePolicy;
  /** 인증 없이 살아 있는지만 (GET /healthz) */
  health(signal?: AbortSignal): Promise<boolean>;
  info(signal?: AbortSignal): Promise<IrisServerInfo>;
  processStatus(signal?: AbortSignal): Promise<IrisProcessStatus>;
  config(signal?: AbortSignal): Promise<IrisServerConfig>;
  rooms(limit?: number, signal?: AbortSignal): Promise<IrisRoomSummary[]>;
  members(roomId: IrisId, signal?: AbortSignal): Promise<IrisMember[]>;
  messages(
    roomId: IrisId,
    query?: IrisMessagesQuery,
    signal?: AbortSignal
  ): Promise<IrisMessagesPage>;
  deleted(
    logId: IrisId,
    signal?: AbortSignal
  ): Promise<IrisDeletedMessage | null>;
  /**
   * 텍스트를 보낸다. "Enqueued" 는 전송 완료가 아니므로, 완료 확인이 필요하면 subscribe 로 봇 자신의 메시지를 기다린다.
   * 허용 방 검사는 이 메서드가 아니라 부르는 쪽(전송 정책)의 책임이며, 정책 없이 직접 부르지 않는다.
   */
  replyText(roomId: IrisId, text: string, signal?: AbortSignal): Promise<void>;
  /** /ws 를 구독한다. 프레임마다 onFrame 을 부른다. */
  subscribe(
    onFrame: (frame: IrisFrame) => void,
    signal?: AbortSignal
  ): IrisSubscription;
}

export interface IrisExClientFactory {
  create(connection: IrisConnection, policy: IrisRoutePolicy): IrisExClient;
}

/** 전송 정책: 허용한 방에만, 길이·속도 제한을 지켜 보낸다 (lib/mcp/send.mjs 의 createSender 가 구현). */
export interface SendPolicy {
  /** 비어 있으면 아무 데도 보내지 않는다 */
  readonly allowedRooms: readonly IrisId[];
  readonly maxChars: number;
  readonly perMinute: number;
}
