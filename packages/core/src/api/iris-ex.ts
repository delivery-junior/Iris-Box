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

/**
 * 연결한 Iris-EX 의 버전으로 판단하는 기능. 버전은 GET /ex/info 의 name·version 으로 본다
 * (upstream Iris 는 /ex/info 가 없으므로 아무 기능도 없는 것으로 본다).
 */
export const IRIS_EX_FEATURES = [
  'replyStatus', // 0.2.0: /reply 의 ex_request_id, GET /ex/reply/{id} — 보낸 메시지가 실제로 방에 나갔는지
  'sendHealth', // 0.2.0: /ex/info 의 send, GET /healthz?deep=1 — 보내는 길의 상태
  'allRooms', // 0.3.0: GET /rooms?all=true — 조용한 방까지 전체 방 목록(페이지), type·member_count
  'memberRoles', // 0.3.0: GET /room/{id}/members?roles=true — 오픈채팅 역할
  'memberEvents', // 0.3.0: POST /config/memberevents, /ws 의 member_profile_changed — 닉네임 변경 이벤트
  'daemonLogs', // 0.2.0: GET /ex/logs — 데몬 로그 (비밀 값·본문은 데몬이 가림)
] as const;
export type IrisExFeature = (typeof IRIS_EX_FEATURES)[number];

/** 기능마다 처음 들어간 Iris-EX 버전 */
export const IRIS_EX_FEATURE_SINCE: Readonly<Record<IrisExFeature, string>> = {
  replyStatus: '0.2.0',
  sendHealth: '0.2.0',
  allRooms: '0.3.0',
  memberRoles: '0.3.0',
  memberEvents: '0.3.0',
  daemonLogs: '0.2.0',
};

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
  /** 보내는 길의 상태 (0.2.0 이상). 없으면 그 전 판이거나 구역을 만들지 못했다 */
  send?: IrisSendInfo;
  /** 닉네임 변경 이벤트 (0.3.0 이상) */
  member_events?: IrisMemberEventsInfo;
}

/** /ex/info 의 send.text · send.media */
export interface IrisSendPath {
  /** ok | degraded (모르는 값은 그대로) */
  status: string;
  /** 결과를 기다리는 요청 */
  pending: number;
  last_delivered_at_ms?: number;
  consecutive_timeouts: number;
  consecutive_failures: number;
  delivered: number;
  timeouts: number;
  failures: number;
  /** 마지막 오류의 이유 (메시지 본문은 들어 있지 않다) */
  last_error?: string;
  last_error_at_ms?: number;
}

export interface IrisSendInfo {
  text: IrisSendPath;
  media: IrisSendPath;
  /** 큐에 남은 요청 (텍스트·미디어 공용) */
  queue_length: number;
}

export interface IrisMemberEventsInfo {
  enabled: boolean;
  /** 지금 주기적으로 읽고 있는가 */
  running: boolean;
  /** 데몬이 시작된 뒤 보낸 이벤트 수 */
  events: number;
  /** 마지막 읽기가 실패했으면 그 종류 */
  error?: string;
}

export interface IrisRoomSummary {
  id: IrisId;
  name: string;
  updated_at: string;
  /** 전체 목록(allRooms)에만: chat_rooms.type 그대로 (DirectChat, MultiChat, MemoChat, OM, OD …) */
  type?: string;
  /** 전체 목록(allRooms)에만. 참고값 — 읽지 못했으면 없다 */
  member_count?: number;
}

/** GET /rooms?all=true 의 한 페이지 */
export interface IrisRoomsPage {
  rooms: IrisRoomSummary[];
  /** 다음 페이지를 부를 때 cursor 로 그대로. 마지막 페이지면 없다 */
  nextCursor?: IrisId;
  hasMore: boolean;
}

export interface IrisRoomsPageQuery {
  /** 1~100 */
  limit?: number;
  /** 앞 페이지의 nextCursor. 첫 페이지는 없다 */
  cursor?: IrisId;
}

/** 오픈채팅 역할 (Iris-EX 0.3.0 의 role). 오픈채팅이 아니면 역할이 없다 */
export const IRIS_MEMBER_ROLES = [
  'HOST',
  'MANAGER',
  'NORMAL',
  'BOT',
  'UNKNOWN',
] as const;
export type IrisMemberRole = (typeof IRIS_MEMBER_ROLES)[number];

export interface IrisMember {
  user_id: IrisId;
  nickname: string;
  /** roles 를 요청했고 오픈채팅일 때만. 그 밖에는 없다 (Iris-EX 의 null) */
  role?: IrisMemberRole;
}

export interface IrisMembersOptions {
  /** 오픈채팅 역할을 함께 (Iris-EX 0.3.0 이상의 ?roles=true) */
  roles?: boolean;
}

/** POST /reply 의 응답에서 읽는 것 */
export interface IrisReplyReceipt {
  /** Iris-EX 0.2.0 이상이 붙이는 요청 ID. 그 전 판·upstream 이면 없다 */
  exRequestId?: string;
}

export const IRIS_REPLY_STATES = [
  'pending',
  'delivered',
  'timeout',
  'failed',
] as const;
export type IrisReplyState = (typeof IRIS_REPLY_STATES)[number];

/** GET /ex/reply/{id} — 보낸 결과. 본문은 담지 않는다 */
export interface IrisReplyStatus {
  id: string;
  state: IrisReplyState;
  /** timeout 뒤에 도착해 delivered 가 되었으면 true */
  late?: boolean;
  /** timeout·failed 의 이유 */
  error?: string;
  /** delivered: 확인된 봇 메시지의 ID */
  logId?: IrisId;
  requestedAtMs?: number;
  attemptedAtMs?: number;
  resolvedAtMs?: number;
}

/** GET /healthz?deep=1 — ok(200), degraded(503), 그 밖의 답이나 연결 실패는 unreachable */
export type IrisDeepHealth = 'ok' | 'degraded' | 'unreachable';

/** /ws 의 {"event":"member_profile_changed"} 프레임 (Iris-EX 0.3.0, 켜 두었을 때만). 채팅 프레임과 달리 msg·json 이 없다 */
export interface IrisMemberProfileChanged {
  /** 방 이름. 풀지 못하면 null */
  room: string | null;
  chatId: IrisId;
  userId: IrisId;
  nickname: { from: string; to: string };
  detectedAtMs: number;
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

/** GET /ex/logs 의 한 줄 (Iris-EX 0.2.0 이상). 비밀 값·메시지 본문은 데몬이 가린 그대로다 */
export interface IrisExLogEntry {
  seq: number;
  timeMs: number;
  /** INFO(stdout) · ERROR(stderr) · 그 밖의 값은 그대로 */
  level: string;
  message: string;
}

/** GET /ex/logs?since=&limit= 의 응답 */
export interface IrisExLogsPage {
  entries: IrisExLogEntry[];
  /** 다음 요청의 since */
  next: number;
  /** limit 때문에 남은 줄이 있다 */
  more: boolean;
  /** since 이후의 줄 일부가 이미 버퍼에서 밀려났다 */
  gap: boolean;
}

export interface IrisExLogsQuery {
  /** 이 seq 보다 뒤의 줄만. 없으면 버퍼의 처음부터 */
  since?: number;
  /** 1~500 (Iris-EX 기본 200) */
  limit?: number;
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
  /**
   * 조용한 방까지 전체 방 목록의 한 페이지 (GET /rooms?all=true, Iris-EX 0.3.0 이상).
   * 아래 ? 가 붙은 메서드는 구현 전의 클라이언트(테스트 더블 포함)에는 없을 수 있다 — 없으면 그 기능이 없는 것으로 본다.
   * 연결한 Iris-EX 가 그 기능을 갖췄는지는 irisExFeatures(info) 로 먼저 본다.
   */
  allRooms?(
    query?: IrisRoomsPageQuery,
    signal?: AbortSignal
  ): Promise<IrisRoomsPage>;
  members(
    roomId: IrisId,
    signal?: AbortSignal,
    options?: IrisMembersOptions
  ): Promise<IrisMember[]>;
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
  replyText(
    roomId: IrisId,
    text: string,
    signal?: AbortSignal
  ): Promise<IrisReplyReceipt>;
  /** 보낸 결과 (GET /ex/reply/{id}, Iris-EX 0.2.0 이상). 모르는 ID·잊은 ID(404)면 null */
  replyStatus?(
    exRequestId: string,
    signal?: AbortSignal
  ): Promise<IrisReplyStatus | null>;
  /** 보내는 길까지 본 상태 (GET /healthz?deep=1, 토큰 없이) */
  deepHealth?(signal?: AbortSignal): Promise<IrisDeepHealth>;
  /** 닉네임 변경 이벤트 켜기·끄기 (POST /config/memberevents, Iris-EX 0.3.0 이상). saved 가 false 면 이번 실행에만 적용됐다 */
  setMemberEvents?(
    enable: boolean,
    signal?: AbortSignal
  ): Promise<{ saved: boolean }>;
  /** 데몬 로그 (GET /ex/logs, Iris-EX 0.2.0 이상) */
  exLogs?(
    query?: IrisExLogsQuery,
    signal?: AbortSignal
  ): Promise<IrisExLogsPage>;
  /** /ws 의 닉네임 변경 프레임만 듣는다 (채팅 프레임은 subscribe 로) */
  subscribeMemberEvents?(
    onEvent: (event: IrisMemberProfileChanged) => void,
    signal?: AbortSignal
  ): IrisSubscription;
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
