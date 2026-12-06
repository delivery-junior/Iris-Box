// iris.* — 연결된 Iris(-EX) 에서 Studio 가 보여 주는 것. 대화 내용은 신뢰할 수 없는 제3자 데이터이므로
// 화면은 항상 글자로만 그린다 (HTML 로 해석하지 않는다).
import { Type } from 'typebox';
import { event, method } from './define.ts';

const Empty = Type.Object({}, { additionalProperties: false });
const Id = Type.String({ pattern: '^-?[0-9]{1,20}$' });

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
});

export const RoomSummary = Type.Object({
  id: Id,
  name: Type.String(),
  updatedAt: Type.Optional(Type.String()),
});

export const MemberSummary = Type.Object({
  userId: Id,
  nickname: Type.String(),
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
  'iris.members': method(
    Type.Object(
      { profileId: Type.String(), roomId: Id },
      { additionalProperties: false }
    ),
    Type.Object({ members: Type.Array(MemberSummary) })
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
