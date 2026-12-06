// send_message 의 안전장치: 허용 방 목록, 길이 제한, 속도 제한, request_id 멱등성, 감사 로그, 전송 확인.
// lib/mcp/send.mjs 를 옮겼다 — 거절 문구, 감사 로그의 줄 모양(필드 순서까지), 결과 모양은 그대로다.
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { IrisBoxError } from '../api/errors.ts';
import type { IrisClient } from '../iris/client.ts';

/** 감사 로그 한 줄. result: attempt · enqueued · error · duplicate · rate_limited · rejected:<이유> */
export interface AuditEntry {
  ts?: string;
  room_id: string;
  length: number;
  request_id: string;
  result: string;
  delivered?: boolean | 'unknown';
  error?: string;
  text?: string;
}

export interface AuditLog {
  entries(): AuditEntry[];
  append(entry: AuditEntry): void;
}

/** 한 줄에 JSON 하나씩 덧붙이는 감사 로그 파일 (폴더 0700, 파일 0600). 깨진 줄은 읽을 때 건너뛴다. */
export function createFileAuditLog(file: string): AuditLog {
  return {
    entries() {
      if (!existsSync(file)) return [];
      const out: AuditEntry[] = [];
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        try {
          const e: unknown = JSON.parse(line);
          if (typeof e === 'object' && e !== null) out.push(e as AuditEntry);
        } catch {
          // 빈 줄·깨진 줄
        }
      }
      return out;
    },
    append(entry) {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      // mode 는 새로 만들 때만 적용되므로, 이미 있던 폴더·파일도 owner-only 로 맞춘다
      chmodSync(dirname(file), 0o700);
      chmodSync(file, 0o600);
    },
  };
}

export const MAX_SEND_CHARS = 2000;
export const DEFAULT_SEND_RATE = 10;
/** --send-rate 로 이보다 높게 올릴 수 없다 (분당) */
export const MAX_SEND_RATE = 20;
export const DEFAULT_CONFIRM_MS = 5000;
const WINDOW_MS = 60_000;
/** 멱등성 기록을 기억하는 최대 개수 (오래된 것부터 잊는다) */
const MAX_REMEMBERED = 1000;

/** 전송 정책에 걸려 보내지 않았다 (허용 방 밖, 빈 글, 너무 긺, 속도 제한, request_id 충돌, 취소) */
export class SendRejected extends IrisBoxError {
  constructor(message: string) {
    super('denied', message);
    this.name = 'SendRejected';
  }
}

const digest = (room: string, text: string): string =>
  createHash('sha256').update(`${room}\n${text}`).digest('hex');

function originOf(v: unknown): unknown {
  try {
    return (JSON.parse(v as string) as { origin?: unknown }).origin;
  } catch {
    return undefined;
  }
}

/** /ws 프레임 가운데 메아리 판단에 쓰는 부분 */
export interface EchoFrame {
  msg?: unknown;
  json?: Record<string, unknown> | null;
  extension?: Record<string, unknown> | null;
}

/** /ws 프레임이 방금 보낸 메시지의 메아리(봇 자신이 보낸 같은 내용)인지 */
export function isOwnEcho(
  frame: EchoFrame,
  { room, text, botId }: { room: string; text: string; botId: string | null }
): boolean {
  const j = frame.json ?? {};
  if (j.chat_id !== room) return false;
  if (String(frame.msg ?? j.message ?? '').trim() !== text.trim()) return false;
  return (
    (botId !== null && j.user_id === botId) ||
    frame.extension?.is_mine === true ||
    originOf(j.v) === 'WRITE'
  );
}

export interface SendResult {
  enqueued: boolean | 'unknown';
  delivered: boolean | 'unknown';
  note?: string;
  room_id: string;
  request_id: string;
  duplicate?: true;
}

export interface SendArgs {
  room_id: string;
  text: string;
  request_id: string;
}

export interface SenderOptions {
  iris: IrisClient;
  rooms: readonly string[];
  rate: number;
  auditLog: AuditLog;
  auditText: boolean;
  confirmMs: number;
  now?: () => number;
  /** 메시지 하나의 최대 글자 수 (기본 MAX_SEND_CHARS) */
  maxChars?: number;
}

export interface Sender {
  readonly rooms: readonly string[];
  readonly rate: number;
  readonly maxChars: number;
  /** 정책 위반은 SendRejected, Iris-EX 오류는 IrisError 를 던진다. */
  send(args: SendArgs, signal: AbortSignal): Promise<SendResult>;
}

type Delivery = Pick<SendResult, 'enqueued' | 'delivered' | 'note'>;

interface Remembered {
  room_id: string;
  length: number;
  digest: string | null;
  promise: Promise<SendResult>;
}

/** 전송 정책. 전송 계층(stdio 등)·CLI 와 무관하고, 바깥 의존성(Iris-EX 클라이언트, 감사 로그, 시계)은 주입받는다. */
export function createSender({
  iris,
  rooms,
  rate,
  auditLog,
  auditText,
  confirmMs,
  now = Date.now,
  maxChars = MAX_SEND_CHARS,
}: SenderOptions): Sender {
  const sent: number[] = [];
  /** request_id → { room_id, length, digest, promise } */
  const remembered = new Map<string, Remembered>();

  function remember(id: string, entry: Remembered): void {
    remembered.set(id, entry);
    if (remembered.size > MAX_REMEMBERED)
      remembered.delete(remembered.keys().next().value as string);
  }

  // 이전 실행에서 이미 보낸 request_id 를 감사 로그에서 읽어 둔다 (다시 시작해도 같은 요청을 두 번 보내지 않게).
  // 기록 순서대로: attempt(보내기 시작) → enqueued(큐에 들어감) 또는 error(큐에 넣지 못함, 다시 시도 가능).
  // attempt 뒤에 아무 기록이 없으면 보내는 도중 끊긴 것이라 결과를 모른다 → 다시 보내지 않고 unknown 으로 답한다.
  for (const e of auditLog.entries()) {
    if (e.result === 'error') remembered.delete(e.request_id);
    if (e.result !== 'attempt' && e.result !== 'enqueued') continue;
    const result: SendResult =
      e.result === 'enqueued'
        ? {
            enqueued: true,
            delivered: e.delivered ?? 'unknown',
            room_id: e.room_id,
            request_id: e.request_id,
          }
        : {
            enqueued: 'unknown',
            delivered: 'unknown',
            room_id: e.room_id,
            request_id: e.request_id,
            note: '이전 실행에서 보내는 도중 끊겨 결과를 모릅니다',
          };
    remember(e.request_id, {
      room_id: e.room_id,
      length: e.length,
      digest: null,
      promise: Promise.resolve(result),
    });
  }

  const audit = (entry: AuditEntry): void =>
    auditLog.append({ ts: new Date(now()).toISOString(), ...entry });

  async function botId(signal: AbortSignal): Promise<string | null> {
    try {
      const info = (await iris.get('/ex/info', undefined, signal)) as {
        bot_id?: unknown;
      };
      return info.bot_id === null || info.bot_id === undefined
        ? null
        : String(info.bot_id);
    } catch {
      return null;
    }
  }

  async function deliver(
    room: string,
    text: string,
    signal: AbortSignal
  ): Promise<Delivery> {
    const id = await botId(signal);
    let posting: Promise<unknown> | null = null;
    const post = (): Promise<unknown> => {
      posting = iris.post(
        '/reply',
        JSON.stringify({ type: 'text', room, data: text }),
        signal
      );
      return posting;
    };
    let echo: unknown = null;
    let wsError: unknown = null;
    try {
      // 먼저 /ws 에 붙고 나서 보낸다. 그래야 메아리를 놓치지 않는다.
      echo = await iris.waitFor(
        (f) => isOwnEcho(f as EchoFrame, { room, text, botId: id }),
        {
          timeoutMs: confirmMs,
          signal,
          onOpen: post as () => Promise<void>,
        }
      );
    } catch (e) {
      wsError = e;
    }
    if (posting) {
      // enqueued 는 /reply 가 성공한 뒤에만 참이다. /reply 가 확인 시간보다 오래 걸려도 끝까지 기다린다.
      try {
        await posting;
      } catch (e) {
        if (!echo) throw e; // 메아리를 봤다면 실제로 나간 것이므로 /reply 의 응답 실패는 무시한다
      }
      if (echo) return { enqueued: true, delivered: true };
      if (wsError)
        return {
          enqueued: true,
          delivered: 'unknown',
          note: '전송 확인 중 /ws 연결이 끊겼습니다',
        };
      return {
        enqueued: true,
        delivered: false,
        note: `${confirmMs / 1000}초 안에 봇 자신의 메시지가 /ws 로 돌아오지 않았습니다. 늦게 전송될 수도 있습니다.`,
      };
    }
    // /ws 에 붙지 못했거나 열리기 전에 시간이 다 됨 → 취소가 아니면 확인 없이 보낸다
    if (signal.aborted) throw new SendRejected('취소되었습니다');
    await post();
    return {
      enqueued: true,
      delivered: 'unknown',
      note: 'Iris-EX /ws 에 연결하지 못해 전송을 확인하지 않았습니다',
    };
  }

  return {
    rooms,
    rate,
    maxChars,
    async send({ room_id: room, text, request_id: requestId }, signal) {
      const base = {
        room_id: room,
        length: text.length,
        request_id: requestId,
      };
      const reject = (reason: string, message: string): never => {
        audit({ ...base, result: `rejected:${reason}` });
        throw new SendRejected(message);
      };
      if (!rooms.includes(room))
        reject(
          'room_not_allowed',
          `이 방(${room})은 전송 허용 목록(--send-room)에 없습니다`
        );
      if (!text.trim()) reject('empty', '빈 메시지는 보내지 않습니다');
      if (text.length > maxChars)
        reject(
          'too_long',
          `메시지가 너무 깁니다 (${text.length}자, 최대 ${maxChars}자)`
        );

      const d = digest(room, text);
      const prev = remembered.get(requestId);
      if (prev) {
        const same =
          prev.room_id === room &&
          (prev.digest === null
            ? prev.length === text.length
            : prev.digest === d);
        if (!same)
          reject(
            'request_id_conflict',
            `request_id ${requestId} 는 다른 메시지에 이미 쓰였습니다`
          );
        audit({ ...base, result: 'duplicate' });
        return { ...(await prev.promise), duplicate: true };
      }

      const t = now();
      while (sent.length && (sent[0] as number) <= t - WINDOW_MS) sent.shift();
      if (sent.length >= rate) {
        const retry = Math.ceil(((sent[0] as number) + WINDOW_MS - t) / 1000);
        audit({ ...base, result: 'rate_limited' });
        throw new SendRejected(
          `전송 속도 제한(분당 ${rate}건)에 걸렸습니다. ${retry}초 뒤에 다시 시도하세요.`
        );
      }
      sent.push(t);

      // 보내기 전에 시도를 먼저 기록한다. 보내는 도중 프로세스가 죽어도 다시 시작한 뒤 같은 request_id 로 또 보내지 않게.
      audit({ ...base, result: 'attempt' });
      const promise = deliver(room, text, signal).then((r): SendResult => ({
        ...r,
        room_id: room,
        request_id: requestId,
      }));
      remember(requestId, {
        room_id: room,
        length: text.length,
        digest: d,
        promise,
      });
      try {
        const result = await promise;
        audit({
          ...base,
          result: 'enqueued',
          delivered: result.delivered,
          ...(auditText ? { text } : {}),
        });
        return result;
      } catch (e) {
        remembered.delete(requestId); // 큐에 넣지 못했으므로 같은 request_id 로 다시 시도할 수 있다
        audit({ ...base, result: 'error', error: (e as Error).message });
        throw e;
      }
    },
  };
}
