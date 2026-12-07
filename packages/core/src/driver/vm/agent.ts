// QEMU 의 두 제어 채널과 이야기한다. 둘 다 "한 줄에 JSON 하나" 형식이다. lib/vm/agent.mjs 를 옮겼다.
//   QMP            — QEMU 자체를 다룬다 (끄기 등). 붙으면 인사말이 오고, qmp_capabilities 를 보낸 뒤에 명령을 받는다.
//   게스트 에이전트 — 게스트 안에서 도는 qemu-guest-agent. 명령 실행·파일 쓰기·종료를 맡는다.
// SSH 를 쓰지 않으므로 호스트에 ssh 클라이언트나 키가 필요 없고, 게스트에 열린 로그인 경로도 없다.
//
// 소켓은 주입받는다 (HostSystem.connect). 여기에는 프로토콜만 있다.
import { randomInt } from 'node:crypto';
import type { ControlSocket } from '../../api/system.ts';

export interface Channel {
  /** 응답의 return 값. 오류 응답·끊김·시간 초과는 reject */
  call(
    execute: string,
    args?: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<unknown>;
  /** 응답을 기다리지 않고 보낸다 (게스트 종료처럼 답이 오지 않는 명령) */
  send(execute: string, args?: Record<string, unknown>): void;
  close(): void;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

interface Reply {
  id?: unknown;
  return?: unknown;
  error?: { desc?: string };
}

/** 요청마다 id 를 붙이고 같은 id 의 응답만 받는다. id 가 없는 줄(QMP 인사말·이벤트)과 JSON 이 아닌 줄은 버린다. */
export function createChannel(socket: ControlSocket): Channel {
  let buffer = '';
  let seq = 0;
  let closed: Error | null = null;
  const pending = new Map<unknown, Pending>();
  const failAll = (error: Error) => {
    closed = error;
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };
  const frame = (
    execute: string,
    args: Record<string, unknown> | undefined,
    id: number
  ) =>
    `${JSON.stringify(args === undefined ? { execute, id } : { execute, arguments: args, id })}\n`;

  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      // guest-sync-delimited 의 답 앞에는 0xFF 가 붙는다 (UTF-8 로 읽으면 U+FFFD). 그 앞에 온 것은 앞선 연결이
      // 남긴 조각일 수 있으므로 마지막 0xFF 뒤만 읽는다.
      const raw = buffer.slice(0, end);
      const line = raw.slice(raw.lastIndexOf('\uFFFD') + 1);
      buffer = buffer.slice(end + 1);
      let message: Reply | null;
      try {
        message = JSON.parse(line) as Reply | null;
      } catch {
        continue;
      }
      const p = pending.get(message?.id);
      if (!p) continue;
      pending.delete((message as Reply).id);
      const { error } = message as Reply;
      if (error)
        p.reject(new Error(error.desc || 'VM 이 오류를 돌려주었습니다'));
      else p.resolve((message as Reply).return);
    }
  });
  socket.on('error', (e) =>
    failAll(new Error(`VM 과의 연결이 끊겼습니다: ${e.message}`))
  );
  socket.on('close', () => failAll(new Error('VM 과의 연결이 닫혔습니다')));

  return {
    call(execute, args, timeoutMs = 10_000) {
      if (closed) return Promise.reject(closed);
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`VM 이 응답하지 않습니다 (${execute})`));
        }, timeoutMs);
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        socket.write(frame(execute, args, id));
      });
    },
    send(execute, args) {
      socket.write(frame(execute, args, ++seq));
    },
    close() {
      socket.destroy();
    },
  };
}

/** QMP 채널을 명령을 받는 상태로 만든다. QEMU 가 답하지 않으면 소켓을 닫고 reject. */
export async function openQmp(
  socket: ControlSocket,
  timeoutMs = 2000
): Promise<Channel> {
  const channel = createChannel(socket);
  try {
    await channel.call('qmp_capabilities', undefined, timeoutMs);
  } catch (e) {
    channel.close();
    throw e;
  }
  return channel;
}

/** qemu-guest-agent 의 JSON 파서를 처음 상태로 되돌리는 바이트. JSON 에 나올 수 없어서 쓰다 만 요청을 버리게 한다 */
const AGENT_RESET = Uint8Array.of(0xff);

/**
 * 게스트 에이전트 채널. 게스트가 아직 부팅 중이면 답이 없어 reject 된다.
 *
 * 열 때 0xFF 로 에이전트의 파서를 되돌리고 guest-sync-delimited 로 무작위 번호를 주고받는다. 앞선 연결이 쓰다 만
 * 요청이나 시간이 지나 늦게 온 답이 이번 연결의 답과 섞이지 않는다 (답은 요청의 id 로 고르고, 동기화 번호도 맞춰 본다).
 * 이 왕복에 답이 오면 에이전트가 명령을 받는다는 뜻이므로 따로 ping 하지 않는다.
 */
export async function openAgent(
  socket: ControlSocket,
  timeoutMs = 2000,
  nonce: () => number = () => randomInt(1, 2 ** 31)
): Promise<Channel> {
  const channel = createChannel(socket);
  try {
    socket.write(AGENT_RESET);
    const id = nonce();
    const answer = await channel.call(
      'guest-sync-delimited',
      { id },
      timeoutMs
    );
    if (answer !== id)
      throw new Error(
        `게스트 에이전트가 엉뚱한 동기화 번호로 답했습니다 (${String(answer)})`
      );
  } catch (e) {
    channel.close();
    throw e;
  }
  return channel;
}

const decode = (b64: string | undefined) =>
  Buffer.from(b64 || '', 'base64').toString('utf8');

export interface ExecResult {
  ok: boolean;
  code: number;
  out: string;
  err: string;
}

export interface GuestExecOptions {
  input?: string | Buffer;
  timeoutMs?: number;
  pollMs?: number;
  sleep: (ms: number) => Promise<void>;
}

interface ExecStatus {
  exited: boolean;
  exitcode?: number;
  'out-data'?: string;
  'err-data'?: string;
}

/** 게스트 안에서 명령을 실행하고 끝날 때까지 기다린다. 셸을 거치지 않고 인자 배열로 실행한다. */
export async function guestExec(
  agent: Channel,
  path: string,
  args: readonly string[],
  { input, timeoutMs = 60_000, pollMs = 100, sleep }: GuestExecOptions
): Promise<ExecResult> {
  const request: Record<string, unknown> = {
    path,
    arg: args,
    'capture-output': true,
  };
  if (input !== undefined)
    request['input-data'] = Buffer.from(input).toString('base64');
  const { pid } = (await agent.call('guest-exec', request)) as { pid: number };
  for (let waited = 0; waited <= timeoutMs; waited += pollMs) {
    const status = (await agent.call('guest-exec-status', {
      pid,
    })) as ExecStatus;
    if (status.exited) {
      const code = status.exitcode ?? 1;
      return {
        ok: code === 0,
        code,
        out: decode(status['out-data']).trim(),
        err: decode(status['err-data']).trim(),
      };
    }
    await sleep(pollMs);
  }
  throw new Error(
    `게스트 안의 명령이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다: ${path}`
  );
}

/** 호스트의 내용을 게스트 파일로 쓴다 (카카오톡 APK 처럼 큰 파일은 조각내어 보낸다). */
export async function guestWriteFile(
  agent: Channel,
  guestPath: string,
  chunks: Iterable<Uint8Array | string> | AsyncIterable<Uint8Array | string>
): Promise<void> {
  const handle = await agent.call('guest-file-open', {
    path: guestPath,
    mode: 'w',
  });
  try {
    for await (const chunk of chunks) {
      // 게스트 에이전트는 준 것보다 적게 쓰고 돌아올 수 있다. 남은 부분을 이어서 보내고, 한 바이트도 못 쓰면 멈춘다.
      let rest = Buffer.from(chunk);
      while (rest.length > 0) {
        const { count } = (await agent.call(
          'guest-file-write',
          { handle, 'buf-b64': rest.toString('base64') },
          30_000
        )) as { count?: number };
        if (!((count as number) > 0))
          throw new Error(`게스트에 파일을 쓰지 못했습니다: ${guestPath}`);
        rest = rest.subarray(count);
      }
    }
  } finally {
    await agent.call('guest-file-close', { handle });
  }
}
