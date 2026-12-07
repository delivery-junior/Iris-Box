// WebSocket(RFC 6455) 프레임 읽고 쓰기 — 클라이언트 쪽에 필요한 만큼만.
// 지문을 고정한 wss 연결(pinned.ts)에서 쓴다. Node 의 전역 WebSocket 은 TLS 검사를 바꿀 길이 없어서 직접 구현한다.
import { randomBytes } from 'node:crypto';

/** 메시지 하나(조각을 합친 것)의 최대 크기. Iris-EX 프레임은 이보다 훨씬 작다 */
export const MAX_WS_MESSAGE_BYTES = 16 * 1024 * 1024;

export const OPCODE = {
  CONTINUATION: 0,
  TEXT: 1,
  BINARY: 2,
  CLOSE: 8,
  PING: 9,
  PONG: 10,
} as const;

/** 클라이언트 → 서버 제어 프레임 (가림 필수, 본문 125바이트 이하) */
export function encodeControlFrame(
  opcode: number,
  payload: Uint8Array = new Uint8Array(0)
): Buffer {
  const mask = randomBytes(4);
  const out = Buffer.alloc(6 + payload.length);
  out[0] = 0x80 | opcode;
  out[1] = 0x80 | payload.length;
  mask.copy(out, 2);
  for (let i = 0; i < payload.length; i++)
    out[6 + i] = (payload[i] as number) ^ (mask[i % 4] as number);
  return out;
}

export interface FrameHandlers {
  message(data: string | Buffer): void;
  ping(payload: Buffer): void;
  close(): void;
  /** 규약 위반. 이 뒤로는 아무것도 부르지 않는다 */
  error(reason: string): void;
}

/** 서버가 보낸 바이트를 받아 프레임으로 나눈다. 조각난 입력도 받는다. */
export function createFrameReader(handlers: FrameHandlers): {
  push(chunk: Buffer): void;
} {
  let buf = Buffer.alloc(0);
  let fragments: Buffer[] | null = null;
  let fragmentOpcode = 0;
  let fragmentSize = 0;
  let failed = false;

  const fail = (reason: string): void => {
    failed = true;
    handlers.error(reason);
  };

  const deliver = (opcode: number, data: Buffer): void =>
    handlers.message(opcode === OPCODE.TEXT ? data.toString('utf8') : data);

  /** 프레임 하나를 처리한다. 계속 읽어도 되면 true */
  function frame(b0: number, payload: Buffer): boolean {
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    if (opcode >= OPCODE.CLOSE) {
      if (!fin || payload.length > 125) {
        fail('조각난 제어 프레임');
        return false;
      }
      if (opcode === OPCODE.CLOSE) {
        handlers.close();
        return false;
      }
      if (opcode === OPCODE.PING) handlers.ping(payload);
      else if (opcode !== OPCODE.PONG) {
        fail(`알 수 없는 opcode ${opcode}`);
        return false;
      }
      return true;
    }
    if (opcode === OPCODE.CONTINUATION) {
      if (!fragments) {
        fail('시작 없는 이어지는 프레임');
        return false;
      }
    } else if (opcode !== OPCODE.TEXT && opcode !== OPCODE.BINARY) {
      fail(`알 수 없는 opcode ${opcode}`);
      return false;
    } else if (fragments) {
      fail('조각난 메시지가 끝나기 전에 새 메시지');
      return false;
    } else {
      fragments = [];
      fragmentOpcode = opcode;
      fragmentSize = 0;
    }
    fragmentSize += payload.length;
    if (fragmentSize > MAX_WS_MESSAGE_BYTES) {
      fail('메시지가 너무 큽니다');
      return false;
    }
    fragments.push(payload);
    if (fin) {
      const data = Buffer.concat(fragments);
      fragments = null;
      deliver(fragmentOpcode, data);
    }
    return true;
  }

  return {
    push(chunk) {
      if (failed) return;
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (buf.length < 2) return;
        const b0 = buf[0] as number;
        const b1 = buf[1] as number;
        if (b1 & 0x80) {
          fail('서버가 가린 프레임을 보냈습니다');
          return;
        }
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          const big = buf.readBigUInt64BE(2);
          if (big > BigInt(MAX_WS_MESSAGE_BYTES)) {
            fail('메시지가 너무 큽니다');
            return;
          }
          len = Number(big);
          offset = 10;
        }
        if (buf.length < offset + len) return;
        const payload = buf.subarray(offset, offset + len);
        buf = buf.subarray(offset + len);
        if (!frame(b0, payload)) {
          failed = true;
          return;
        }
      }
    },
  };
}
