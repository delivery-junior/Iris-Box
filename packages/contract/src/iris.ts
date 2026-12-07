// iris.* — 연결된 Iris(-EX) 에서 Studio 가 보여 주는 것. 대화 내용은 신뢰할 수 없는 제3자 데이터이므로
// 화면은 항상 글자로만 그린다 (HTML 로 해석하지 않는다).
import { Type } from 'typebox';
import { event, method } from './define.ts';

const Empty = Type.Object({}, { additionalProperties: false });
const Id = Type.String({ pattern: '^-?[0-9]{1,20}$' });

/**
 * 연결한 Iris-EX 의 버전으로 판단한 기능 (core 의 IRIS_EX_FEATURES 와 같은 목록).
 * replyStatus·sendHealth·daemonLogs 는 0.2.0, allRooms·memberRoles·memberEvents 는 0.3.0 부터. upstream Iris 는 없음.
 */
export const IRIS_EX_FEATURE_NAMES = [
  'replyStatus',
  'sendHealth',
  'allRooms',
  'memberRoles',
  'memberEvents',
  'daemonLogs',
] as const;

/** 오픈채팅 역할: 방장 · 부방장 · 일반 · 오픈채팅 봇 · 그 밖 */
export const MEMBER_ROLES = [
  'HOST',
  'MANAGER',
  'NORMAL',
  'BOT',
  'UNKNOWN',
] as const;

export const ConnectionSummary = Type.Object({
  profileId: Type.String(),
  name: Type.String(),
  kind: Type.Enum(['local', 'remote']),
  /** 주소의 호스트·포트만. 토큰은 절대 넣지 않는다 */
  origin: Type.String(),
  state: Type.Enum([
    'connected',
    'unauthorized',
    'unreachable',
    'tls-mismatch',
  ]),
  serverName: Type.Optional(Type.String()),
  serverVersion: Type.Optional(Type.String()),
  botId: Type.Optional(Id),
  realtimeMode: Type.Optional(Type.String()),
  /** 입장·퇴장 같은 시스템 이벤트가 꺼져 있으면 false (해당 트리거가 동작하지 않는다는 경고용) */
  systemEvents: Type.Optional(Type.Boolean()),
  /** 연결됐을 때만. 이 Iris-EX 가 갖춘 기능 — 없는 기능의 화면은 "Iris-EX 0.3.0 이상 필요"를 보여 준다 */
  features: Type.Optional(Type.Array(Type.Enum(IRIS_EX_FEATURE_NAMES))),
  /** 텍스트 답장이 실제로 나가고 있는지 (/ex/info 의 send.text.status, 0.2.0 이상). 모르는 값은 싣지 않는다 */
  textReply: Type.Optional(Type.Enum(['ok', 'degraded'])),
  /** 닉네임 변경 이벤트가 켜져 있는지 (/ex/info 의 member_events.enabled, 0.3.0 이상) */
  memberEvents: Type.Optional(Type.Boolean()),
});

export const RoomSummary = Type.Object({
  id: Id,
  name: Type.String(),
  updatedAt: Type.Optional(Type.String()),
  /** 전체 목록(iris.allRooms)에만: 방 종류 — DirectChat(1:1), MultiChat(그룹), MemoChat(나와의 채팅), OM(오픈채팅), OD(오픈채팅 1:1), 그 밖의 값은 그대로 */
  type: Type.Optional(Type.String({ maxLength: 40 })),
  /** 전체 목록에만. 참고값 (카카오톡이 세는 방법이 방 종류마다 다를 수 있다) */
  memberCount: Type.Optional(Type.Integer({ minimum: 0 })),
});

export const MemberSummary = Type.Object({
  userId: Id,
  nickname: Type.String(),
  /** roles 를 요청했고 오픈채팅일 때만 */
  role: Type.Optional(Type.Enum(MEMBER_ROLES)),
});

/** Iris-EX 데몬 로그 한 줄 */
export const DaemonLogLine = Type.Object({
  seq: Type.Integer({ minimum: 0 }),
  atMs: Type.Integer({ minimum: 0 }),
  /** INFO(표준 출력) · ERROR(표준 오류) · 그 밖의 값은 그대로 */
  level: Type.String({ maxLength: 20 }),
  /** 2,000자까지 (더 긴 줄은 백엔드가 자른다) */
  message: Type.String({ maxLength: 2000 }),
});

export const MessageSummary = Type.Object({
  id: Id,
  roomId: Id,
  senderId: Id,
  senderName: Type.String(),
  /** 잘라 낸 본문 */
  text: Type.String(),
  typeName: Type.String(),
  atMs: Type.Number(),
  mine: Type.Boolean(),
});

export const irisMethods = {
  'iris.connections': method(
    Empty,
    Type.Object({ connections: Type.Array(ConnectionSummary) })
  ),
  /**
   * 접속 정보를 저장한다. 토큰은 이 호출로만 백엔드에 들어가고 다시 나오지 않는다.
   * https 이고 지문을 주지 않았으면 서버 인증서 지문을 돌려주며 저장하지 않는다 (화면이 확인받은 뒤 다시 호출).
   */
  'iris.saveConnection': method(
    Type.Object(
      {
        profileId: Type.Optional(Type.String()),
        name: Type.String({ minLength: 1, maxLength: 40 }),
        url: Type.String({ minLength: 1, maxLength: 300 }),
        token: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
        tlsFingerprint: Type.Optional(Type.String({ maxLength: 100 })),
      },
      { additionalProperties: false }
    ),
    Type.Object({
      saved: Type.Boolean(),
      connection: Type.Optional(ConnectionSummary),
      /** 확인이 필요한 인증서 지문 */
      confirmFingerprint: Type.Optional(Type.String()),
    })
  ),
  'iris.rooms': method(
    Type.Object({ profileId: Type.String() }, { additionalProperties: false }),
    Type.Object({ rooms: Type.Array(RoomSummary) })
  ),
  /**
   * 조용한 방까지 전체 방 목록의 한 페이지 (Iris-EX 0.3.0 이상의 GET /rooms?all=true). 방 ID 순.
   * 연결한 Iris-EX 에 allRooms 기능이 없으면 'input' 오류 — 화면은 features 를 보고 미리 감춘다.
   */
  'iris.allRooms': method(
    Type.Object(
      {
        profileId: Type.String(),
        /** 앞 페이지의 nextCursor. 첫 페이지는 뺀다 */
        cursor: Type.Optional(Id),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
      },
      { additionalProperties: false }
    ),
    Type.Object({
      rooms: Type.Array(RoomSummary),
      /** 마지막 페이지면 없다 */
      nextCursor: Type.Optional(Id),
      hasMore: Type.Boolean(),
    })
  ),
  'iris.members': method(
    Type.Object(
      {
        profileId: Type.String(),
        roomId: Id,
        /**
         * 오픈채팅 역할을 함께 (memberRoles 기능, Iris-EX 0.3.0 이상). 기능이 없는데 true 면 'input' 오류 —
         * 역할 없는 답을 역할을 물은 답으로 착각하지 않게. 오픈채팅이 아니거나 역할을 읽지 못한 멤버는 role 이 없다.
         * 처리기가 들어오기 전까지는 true 면 'not-implemented'.
         */
        roles: Type.Optional(Type.Boolean()),
      },
      { additionalProperties: false }
    ),
    Type.Object({ members: Type.Array(MemberSummary) })
  ),
  /**
   * 닉네임 변경 이벤트 켜기·끄기 (Iris-EX 의 POST /config/memberevents, 0.3.0 이상). 기본은 꺼짐.
   * 그 Iris-EX 에 붙은 모든 봇·클라이언트에 적용된다. memberEvents 기능이 없으면 'input' 오류.
   * saved 가 false 면 Iris-EX 가 값을 저장하지 못해 이번 실행에만 적용됐다(다시 시작하면 돌아간다).
   */
  'iris.setMemberEvents': method(
    Type.Object(
      { profileId: Type.String(), enable: Type.Boolean() },
      { additionalProperties: false }
    ),
    Type.Object({ enabled: Type.Boolean(), saved: Type.Boolean() })
  ),
  /**
   * Iris-EX 데몬 로그 (GET /ex/logs, 0.2.0 이상). 오래된 것부터, since 보다 뒤의 줄만. 비밀 값·메시지 본문은 데몬이 가린 그대로다.
   * daemonLogs 기능이 없으면 'input' 오류.
   */
  'iris.daemonLogs': method(
    Type.Object(
      {
        profileId: Type.String(),
        /** 앞 응답의 next. 처음에는 뺀다 */
        since: Type.Optional(Type.Integer({ minimum: 0 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
      },
      { additionalProperties: false }
    ),
    Type.Object({
      entries: Type.Array(DaemonLogLine),
      /** 다음 요청의 since */
      next: Type.Integer({ minimum: 0 }),
      /** limit 때문에 남은 줄이 있다 */
      more: Type.Boolean(),
      /** since 이후의 줄 일부가 이미 밀려나 볼 수 없다 */
      gap: Type.Boolean(),
    })
  ),
  'iris.recentMessages': method(
    Type.Object(
      {
        profileId: Type.String(),
        roomId: Id,
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
      },
      { additionalProperties: false }
    ),
    Type.Object({ messages: Type.Array(MessageSummary) })
  ),
} as const;

export const irisEvents = {
  /** 실시간 메시지 (샌드박스의 "이 메시지로 시험" 재료, 트리거 매칭 표시) */
  'iris.message': event(
    Type.Object({ profileId: Type.String() }, { additionalProperties: false }),
    MessageSummary
  ),
} as const;
