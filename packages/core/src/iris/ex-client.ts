// IrisExClient (api/iris-ex.ts) 의 구현: 낮은 층(client.ts) 위에 형이 있는 메서드를 얹는다.
// - 경로 정책: 'mcp' 또는 'studio'. 정책에 없는 경로는 요청을 만들기 전에 거절한다.
// - /aot, /query, /decrypt, DELETE /chat/logs, /process-command 를 부르는 메서드는 없다.
// - ID 는 항상 문자열로 받고 돌려준다 (Iris-EX 가 JSON 숫자로 보내도 parseJsonLossless 가 원문을 지킨다).
// - https 주소에 tlsFingerprint 를 주면 그 지문의 인증서에만 연결한다(pinned.ts). 지문이 없으면 시스템 인증 기관으로 검사한다.
import {
  IRIS_MEMBER_ROLES,
  IRIS_REPLY_STATES,
  type IrisConnection,
  type IrisDeletedMessage,
  type IrisExClient,
  type IrisExClientFactory,
  type IrisFrame,
  type IrisId,
  type IrisMemberEventsInfo,
  type IrisMemberProfileChanged,
  type IrisMemberRole,
  type IrisMessagesQuery,
  type IrisReplyState,
  type IrisReplyStatus,
  type IrisRoomSummary,
  type IrisRoutePolicy,
  type IrisSendInfo,
  type IrisSendPath,
} from '../api/iris-ex.ts';
import { IrisBoxError } from '../api/errors.ts';
import {
  createIrisClient,
  type IrisClient,
  type IrisTransport,
} from './client.ts';
import { IrisError } from './errors.ts';
import { createPinnedTransport } from './pinned.ts';

export interface IrisExClientDeps extends Partial<IrisTransport> {
  /** 요청 하나의 시간 제한 (기본 10초) */
  timeoutMs?: number;
}

type Dict = Record<string, unknown>;

const dict = (v: unknown): Dict =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Dict) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string =>
  v === null || v === undefined ? '' : String(v);
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);

const ID = /^-?\d{1,20}$/;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

function checkId(name: string, v: string): void {
  if (!ID.test(v) || BigInt(v) < INT64_MIN || BigInt(v) > INT64_MAX)
    throw new IrisBoxError(
      'input',
      `${name}는 숫자 문자열(64비트 ID)이어야 합니다`
    );
}

function transportFor(
  url: URL,
  connection: IrisConnection,
  deps: IrisExClientDeps
): IrisTransport {
  if (connection.tlsFingerprint !== undefined) {
    if (url.protocol !== 'https:')
      throw new IrisBoxError(
        'input',
        '인증서 지문(tlsFingerprint)은 https 주소에만 사용합니다'
      );
    return createPinnedTransport(connection.tlsFingerprint);
  }
  return {
    fetch: deps.fetch ?? globalThis.fetch,
    WebSocket: deps.WebSocket ?? globalThis.WebSocket,
  };
}

function parseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new IrisBoxError('input', `Iris-EX 주소가 올바르지 않습니다: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new IrisBoxError(
      'input',
      `Iris-EX 주소는 http:// 또는 https://여야 합니다: ${url.protocol}`
    );
  if (url.username || url.password || url.search)
    throw new IrisBoxError(
      'input',
      'Iris-EX 주소에 사용자 정보나 쿼리(?token= 등)를 포함하지 마세요'
    );
  return url;
}

const isObject = (v: unknown): v is Dict =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const optNum = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const optText = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== '' ? v : undefined;
/** 값이 있는 필드만 남긴다 (Iris-EX 는 값이 없는 필드를 빼거나 null 로 준다) */
function defined<T extends Dict>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined)
  ) as Partial<T>;
}

/** ex_request_id 는 영문·숫자·._- 64자까지 (경로에 넣으므로 그 밖의 값은 묻지 않는다) */
const REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

function sendPath(v: unknown): IrisSendPath {
  const p = dict(v);
  return {
    status: text(p.status),
    pending: num(p.pending),
    consecutive_timeouts: num(p.consecutive_timeouts),
    consecutive_failures: num(p.consecutive_failures),
    delivered: num(p.delivered),
    timeouts: num(p.timeouts),
    failures: num(p.failures),
    ...defined({
      last_delivered_at_ms: optNum(p.last_delivered_at_ms),
      last_error: optText(p.last_error),
      last_error_at_ms: optNum(p.last_error_at_ms),
    }),
  };
}

function sendInfo(v: unknown): IrisSendInfo | undefined {
  if (!isObject(v) || !isObject(v.text)) return undefined;
  return {
    text: sendPath(v.text),
    media: sendPath(v.media),
    queue_length: num(v.queue_length),
  };
}

function memberEventsInfo(v: unknown): IrisMemberEventsInfo | undefined {
  if (!isObject(v) || typeof v.enabled !== 'boolean') return undefined;
  return {
    enabled: v.enabled,
    running: v.running === true,
    events: num(v.events),
    ...defined({ error: optText(v.error) }),
  };
}

const roleOf = (v: unknown): IrisMemberRole | undefined =>
  (IRIS_MEMBER_ROLES as readonly unknown[]).includes(v)
    ? (v as IrisMemberRole)
    : undefined;

function roomOf(x: unknown): IrisRoomSummary {
  const room = dict(x);
  return {
    id: text(room.id),
    name: text(room.name),
    updated_at: text(room.updated_at),
    ...defined({
      type: optText(room.type),
      member_count:
        typeof room.member_count === 'number' &&
        Number.isInteger(room.member_count) &&
        room.member_count >= 0
          ? room.member_count
          : undefined,
    }),
  };
}

/** /ws 의 member_profile_changed 프레임이면 그 모양으로. 아니면 null */
export function asMemberProfileChanged(
  v: unknown
): IrisMemberProfileChanged | null {
  if (!isObject(v) || v.event !== 'member_profile_changed') return null;
  const nickname = dict(dict(v.changes).nickname);
  const chatId = text(v.chat_id);
  const userId = text(v.user_id);
  if (!ID.test(chatId) || !ID.test(userId)) return null;
  if (typeof nickname.from !== 'string' || typeof nickname.to !== 'string')
    return null;
  return {
    room: typeof v.room === 'string' ? v.room : null,
    chatId,
    userId,
    nickname: { from: nickname.from, to: nickname.to },
    detectedAtMs: num(v.detected_at_ms),
  };
}

/**
 * Iris-EX 가 준 값을 IrisFrame 모양으로 맞춘다 (json 이 객체가 아니면 프레임이 아니다 → null).
 * json 의 값은 모두 문자열이거나 null 이 되게 한다 — 64비트 ID 가 숫자로 와도 parseJsonLossless 가 원문 문자열로 바꿔 두었고,
 * 그 밖의 숫자·객체도 글자로 바꾼다. 대화 내용은 신뢰할 수 없는 값이므로 형이 약속한 모양을 여기서 지킨다.
 */
export function asIrisFrame(v: unknown): IrisFrame | null {
  if (!isObject(v) || !isObject(v.json)) return null;
  const json: Record<string, string | null> = {};
  for (const [k, x] of Object.entries(v.json))
    json[k] =
      x === null ? null : typeof x === 'object' ? JSON.stringify(x) : String(x);
  return {
    msg: text(v.msg),
    room: text(v.room),
    sender: text(v.sender),
    json,
    ...(isObject(v.extension) ? { extension: v.extension } : {}),
  };
}

const frames = (v: unknown): IrisFrame[] =>
  list(v)
    .map(asIrisFrame)
    .filter((f): f is IrisFrame => f !== null);

/** 형이 있는 메서드. 낮은 층 클라이언트를 받아 만든다 (테스트에서 낮은 층을 바꿔 끼울 수 있게) */
export function wrapIrisClient(c: IrisClient): IrisExClient {
  return {
    origin: c.origin,
    policy: c.policy,
    health: (signal) => c.health(signal),

    async info(signal) {
      const r = dict(await c.get('/ex/info', undefined, signal));
      const auth = dict(r.auth);
      const tls = dict(r.tls);
      const rt = dict(r.realtime);
      return {
        name: text(r.name),
        version: text(r.version),
        auth: { enabled: auth.enabled === true, source: text(auth.source) },
        tls: {
          enabled: tls.enabled === true,
          ...(typeof tls.source === 'string' ? { source: tls.source } : {}),
          ...(typeof tls.fingerprint_sha256 === 'string'
            ? { fingerprint_sha256: tls.fingerprint_sha256 }
            : {}),
          ...(typeof tls.not_after_ms === 'number'
            ? { not_after_ms: tls.not_after_ms }
            : {}),
        },
        bot_id: text(r.bot_id),
        realtime: {
          mode: text(rt.mode),
          active: rt.active === true,
          ...(typeof rt.effective_poll_ms === 'number'
            ? { effective_poll_ms: rt.effective_poll_ms }
            : {}),
        },
        query_write_enabled: r.query_write_enabled === true,
        ...defined({
          send: sendInfo(r.send),
          member_events: memberEventsInfo(r.member_events),
        }),
      };
    },

    async processStatus(signal) {
      const r = dict(await c.get('/process-status', undefined, signal));
      return {
        serverRunning: r.server_running === true,
        dbObserving: r.db_observing === true,
        botIdResolved: r.bot_id_resolved === true,
        uptimeMs: num(r.uptime_ms),
        wsSubscribers: num(r.ws_subscribers),
        logs: list(r.logs).map((x) => {
          const l = dict(x);
          return {
            timeMs: num(l.timeMs),
            level: text(l.level),
            source: text(l.source),
            message: text(l.message),
          };
        }),
      };
    },

    async config(signal) {
      // 기본값과 같은 필드는 응답에서 빠진다 (Iris-EX docs/API.md "GET /config")
      const r = dict(await c.get('/config', undefined, signal));
      return {
        botName: text(r.bot_name),
        messageSendRate:
          typeof r.message_send_rate === 'number' ? r.message_send_rate : 50,
        includeSystemEvents: r.include_system_events !== false,
        enableExtension: r.enable_extension === true,
        broadcastTypes: list(r.broadcast_types).map(text),
      };
    },

    async rooms(limit, signal) {
      const r = dict(await c.get('/rooms', { limit }, signal));
      return list(r.rooms).map((x) => {
        const room = dict(x);
        return {
          id: text(room.id),
          name: text(room.name),
          updated_at: text(room.updated_at),
        };
      });
    },

    async allRooms(query = {}, signal) {
      if (query.cursor !== undefined) checkId('cursor', query.cursor);
      const r = dict(
        await c.get(
          '/rooms',
          { all: 'true', limit: query.limit, cursor: query.cursor },
          signal
        )
      );
      const next = r.next_cursor;
      return {
        rooms: list(r.rooms).map(roomOf),
        ...(next === null || next === undefined || !ID.test(String(next))
          ? {}
          : { nextCursor: String(next) }),
        hasMore: r.has_more === true,
      };
    },

    async members(roomId, signal, options = {}) {
      checkId('roomId', roomId);
      const r = dict(
        await c.get(
          `/room/${roomId}/members`,
          options.roles === true ? { roles: 'true' } : undefined,
          signal
        )
      );
      return list(dict(r.payload).members).map((x) => {
        const m = dict(x);
        const role = options.roles === true ? roleOf(m.role) : undefined;
        return {
          user_id: text(m.user_id),
          nickname: text(m.nickname),
          ...(role === undefined ? {} : { role }),
        };
      });
    },

    async messages(roomId, query: IrisMessagesQuery = {}, signal) {
      checkId('roomId', roomId);
      const ids: [string, IrisId | undefined][] = [
        ['before', query.before],
        ['after', query.after],
        ['userId', query.userId],
      ];
      for (const [name, v] of ids) if (v !== undefined) checkId(name, v);
      const r = dict(
        await c.get(
          `/chat/${roomId}/messages`,
          {
            limit: query.limit,
            before: query.before,
            after: query.after,
            user_id: query.userId,
            types: query.types?.join(','),
          },
          signal
        )
      );
      const p = dict(r.payload);
      return {
        items: frames(p.items),
        ...(p.next_cursor === null || p.next_cursor === undefined
          ? {}
          : { nextCursor: String(p.next_cursor) }),
        hasMore: p.has_more === true,
      };
    },

    async deleted(logId, signal): Promise<IrisDeletedMessage | null> {
      checkId('logId', logId);
      const r = dict(await c.get(`/chat/${logId}/deleted`, undefined, signal));
      if (!isObject(r.payload)) return null;
      const p = r.payload;
      const original = asIrisFrame(p.original);
      return {
        who: p.who === 'admin' ? 'admin' : 'writer',
        logId: text(p.log_id),
        ...(original ? { original } : {}),
      };
    },

    async replyText(roomId, body, signal) {
      checkId('roomId', roomId);
      const r = dict(
        await c.post(
          '/reply',
          JSON.stringify({ type: 'text', room: roomId, data: body }),
          signal
        )
      );
      if (r.success === false)
        throw new IrisError('Iris-EX가 전송 요청을 거부했습니다');
      // Iris-EX 0.2.0 이상만 붙인다. 그 전 판·upstream 이면 빈 영수증
      return typeof r.ex_request_id === 'string' && r.ex_request_id !== ''
        ? { exRequestId: r.ex_request_id }
        : {};
    },

    async replyStatus(exRequestId, signal): Promise<IrisReplyStatus | null> {
      if (!REQUEST_ID.test(exRequestId))
        throw new IrisBoxError(
          'input',
          'ex_request_id 의 모양이 올바르지 않습니다'
        );
      let r: Dict;
      try {
        r = dict(await c.get(`/ex/reply/${exRequestId}`, undefined, signal));
      } catch (e) {
        // 모르는 ID·잊은 ID (데몬이 다시 시작했거나 결과가 난 지 10분이 지남)
        if (e instanceof IrisError && e.status === 404) return null;
        throw e;
      }
      const state = (IRIS_REPLY_STATES as readonly unknown[]).includes(r.state)
        ? (r.state as IrisReplyState)
        : null;
      if (state === null)
        throw new IrisError('Iris-EX 의 보낸 결과를 읽지 못했습니다');
      const logId =
        r.log_id === undefined || r.log_id === null ? '' : String(r.log_id);
      return {
        id: text(r.id),
        state,
        ...defined({
          late: r.late === true ? true : undefined,
          error: optText(r.error),
          logId: ID.test(logId) ? logId : undefined,
          requestedAtMs: optNum(r.requested_at_ms),
          attemptedAtMs: optNum(r.attempted_at_ms),
          resolvedAtMs: optNum(r.resolved_at_ms),
        }),
      };
    },

    deepHealth: (signal) => c.deepHealth(signal),

    async setMemberEvents(enable, signal) {
      const r = dict(
        await c.post('/config/memberevents', JSON.stringify({ enable }), signal)
      );
      if (r.success === false)
        throw new IrisError('Iris-EX가 닉네임 변경 이벤트 설정을 거부했습니다');
      // 저장하지 못하면 이번 실행에만 적용하고 "applied (not saved)" 라고 답한다
      return { saved: r.message !== 'applied (not saved)' };
    },

    async exLogs(query = {}, signal) {
      const r = dict(
        await c.get(
          '/ex/logs',
          { since: query.since, limit: query.limit },
          signal
        )
      );
      return {
        entries: list(r.entries).map((x) => {
          const e = dict(x);
          return {
            seq: num(e.seq),
            timeMs: num(e.time_ms),
            level: text(e.level),
            message: text(e.message),
          };
        }),
        next: num(r.next),
        more: r.more === true,
        gap: r.gap === true,
      };
    },

    subscribeMemberEvents(onEvent, signal) {
      return c.subscribe((f) => {
        const event = asMemberProfileChanged(f);
        if (event) onEvent(event);
      }, signal);
    },

    subscribe(onFrame, signal) {
      return c.subscribe((f) => {
        const frame = asIrisFrame(f);
        if (frame) onFrame(frame);
      }, signal);
    },
  };
}

/**
 * 접속 정보(주소·토큰·지문)로 낮은 층 클라이언트를 만든다. 주소를 검사하고, 지문이 있으면 고정 전송을 쓴다.
 * MCP 서버는 Iris-EX 응답을 그대로 다듬어야 해서 형이 있는 메서드 대신 이것을 쓴다.
 */
export function createIrisClientFor(
  connection: IrisConnection,
  policy: IrisRoutePolicy,
  deps: IrisExClientDeps = {}
): IrisClient {
  const url = parseUrl(connection.url);
  const transport = transportFor(url, connection, deps);
  return createIrisClient({
    url: connection.url,
    token: connection.token,
    ...transport,
    timeoutMs: deps.timeoutMs,
    policy,
  });
}

export function createIrisExClient(
  connection: IrisConnection,
  policy: IrisRoutePolicy,
  deps: IrisExClientDeps = {}
): IrisExClient {
  return wrapIrisClient(createIrisClientFor(connection, policy, deps));
}

export function createIrisExClientFactory(
  deps: IrisExClientDeps = {}
): IrisExClientFactory {
  return {
    create: (connection, policy) =>
      createIrisExClient(connection, policy, deps),
  };
}
