// 가짜 Iris-EX 가 쓰는 고정값과 응답 모양. test/fake-iris.mjs 의 값을 그대로 옮겼다.
// 방·사람 ID 는 진짜처럼 64비트 크기지만 지어낸 값이다.
import type { RouteHandler } from './fake-iris.ts';

export const TOKEN = 'test-token-0123456789';
export const BOT_ID = '400000009';
export const ROOM = '18400000000000001';
export const ROOM2 = '18400000000000002';
export const OUTSIDE = '18400000000000003';

export interface FrameOptions {
  id?: string;
  room?: string;
  user?: string;
  msg?: string;
  type?: string;
  origin?: string;
  at?: string;
  attachment?: string | null;
  ext?: Record<string, unknown>;
  sender?: string;
  roomName?: string;
}

/** 가짜 프레임. 테스트가 필드를 지우거나 바꿀 수 있게 느슨한 모양으로 돌려준다 */
export interface TestFrame {
  msg?: string;
  room: string;
  sender: string;
  json: Record<string, string | null | undefined>;
  extension?: Record<string, unknown>;
}

/** Iris-EX /ws·조회 결과와 같은 모양의 프레임 (json 의 값은 모두 문자열) */
export function frame({
  id = '3712345678901234567',
  room = ROOM,
  user = '400000001',
  msg = '안녕하세요',
  type = '1',
  origin = 'MSG',
  at = '1796551234',
  attachment = '{}',
  ext,
  sender = '홍길동',
  roomName = '우리 팀',
}: FrameOptions = {}): TestFrame {
  const f: TestFrame = {
    msg,
    room: roomName,
    sender,
    json: {
      _id: '1',
      id,
      type,
      chat_id: room,
      user_id: user,
      message: msg,
      attachment,
      created_at: at,
      v: JSON.stringify({ enc: 31, origin }),
    },
  };
  if (ext) f.extension = ext;
  return f;
}

/** 대부분의 테스트가 쓰는 기본 응답 */
export function defaultRoutes(
  over: Record<string, RouteHandler> = {}
): Record<string, RouteHandler> {
  return {
    'GET /process-status': () => ({
      json: {
        server_running: true,
        db_observing: true,
        port: 3000,
        bot_id: 400000009,
        bot_id_resolved: true,
        bot_name: 'Iris',
        web_server_endpoint: 'http://secret.example/hook?key=abc',
        db_polling_rate: 100,
        message_send_rate: 50,
        uptime_ms: 1234,
        ws_subscribers: 1,
        sqlcipher: { loaded: true, path: '/x', crypto_database_readable: true },
        logs: [
          {
            timeMs: 1,
            level: 'INFO',
            source: 'x',
            message: 'LOG-BODY-SHOULD-NOT-LEAK',
          },
        ],
        last_logs: [{ _id: '1', message: 'LAST-LOG-SHOULD-NOT-LEAK' }],
      },
    }),
    'GET /ex/info': () => ({
      json: {
        name: 'Iris-EX',
        version: '0.1.0',
        auth: { enabled: true, source: 'file' },
        tls: { enabled: false },
        bot_id: BOT_ID,
        realtime: {
          mode: 'inotify',
          active: true,
          effective_poll_ms: 1000,
          events: 3,
          pokes: 2,
          last_event_at_ms: 1796551234567,
        },
        query_write_enabled: false,
      },
    }),
    'GET /rooms': () => ({
      raw: `{"rooms":[{"id":${ROOM},"name":"우리 팀","updated_at":"1796551234"},{"id":"${ROOM2}","name":"둘째 방","updated_at":"1796551000"},{"id":"${OUTSIDE}","name":"바깥 방","updated_at":null}]}`,
    }),
    ...over,
  };
}
