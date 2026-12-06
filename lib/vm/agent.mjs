// QEMU 의 두 제어 채널과 이야기한다. 둘 다 "한 줄에 JSON 하나" 형식이다.
//   QMP            — QEMU 자체를 다룬다 (끄기 등). 붙으면 인사말이 오고, qmp_capabilities 를 보낸 뒤에 명령을 받는다.
//   게스트 에이전트 — 게스트 안에서 도는 qemu-guest-agent. 명령 실행·파일 쓰기·종료를 맡는다.
// SSH 를 쓰지 않으므로 호스트에 ssh 클라이언트나 키가 필요 없고, 게스트에 열린 로그인 경로도 없다.
//
// 소켓은 주입받는다 (lib/system.mjs 의 connect). 여기에는 프로토콜만 있다.

/**
 * @typedef {object} Channel
 * @property {(execute: string, args?: object, timeoutMs?: number) => Promise<any>} call 응답의 return 값. 오류 응답·끊김·시간 초과는 reject
 * @property {(execute: string, args?: object) => void} send 응답을 기다리지 않고 보낸다 (게스트 종료처럼 답이 오지 않는 명령)
 * @property {() => void} close
 */

/**
 * 요청마다 id 를 붙이고 같은 id 의 응답만 받는다. id 가 없는 줄(QMP 인사말·이벤트)과 JSON 이 아닌 줄은 버린다.
 * @param {{ setEncoding(e: string): void, on(event: string, fn: Function): void, write(s: string): void, destroy(): void }} socket
 * @returns {Channel}
 */
export function createChannel(socket) {
  let buffer = '';
  let seq = 0;
  let closed = null;
  const pending = new Map();
  const failAll = (error) => {
    closed = error;
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };
  const frame = (execute, args, id) => `${JSON.stringify(args === undefined ? { execute, id } : { execute, arguments: args, id })}\n`;

  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const p = pending.get(message?.id);
      if (!p) continue;
      pending.delete(message.id);
      if (message.error) p.reject(new Error(message.error.desc || 'VM 이 오류를 돌려주었습니다'));
      else p.resolve(message.return);
    }
  });
  socket.on('error', (e) => failAll(new Error(`VM 과의 연결이 끊겼습니다: ${e.message}`)));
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
          resolve: (value) => { clearTimeout(timer); resolve(value); },
          reject: (error) => { clearTimeout(timer); reject(error); },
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
export async function openQmp(socket, timeoutMs = 2000) {
  const channel = createChannel(socket);
  try {
    await channel.call('qmp_capabilities', undefined, timeoutMs);
  } catch (e) {
    channel.close();
    throw e;
  }
  return channel;
}

/** 게스트 에이전트 채널. 게스트가 아직 부팅 중이면 ping 에 답이 없어 reject 된다. */
export async function openAgent(socket, timeoutMs = 2000) {
  const channel = createChannel(socket);
  try {
    await channel.call('guest-ping', undefined, timeoutMs);
  } catch (e) {
    channel.close();
    throw e;
  }
  return channel;
}

const decode = (b64) => Buffer.from(b64 || '', 'base64').toString('utf8');

/**
 * 게스트 안에서 명령을 실행하고 끝날 때까지 기다린다. 셸을 거치지 않고 인자 배열로 실행한다.
 * @param {Channel} agent
 * @param {string} path 게스트 안의 실행 파일 경로
 * @param {string[]} args
 * @param {{ input?: string | Buffer, timeoutMs?: number, pollMs?: number, sleep: (ms: number) => Promise<void> }} opts
 * @returns {Promise<{ ok: boolean, code: number, out: string, err: string }>}
 */
export async function guestExec(agent, path, args, { input, timeoutMs = 60_000, pollMs = 100, sleep }) {
  const request = { path, arg: args, 'capture-output': true };
  if (input !== undefined) request['input-data'] = Buffer.from(input).toString('base64');
  const { pid } = await agent.call('guest-exec', request);
  for (let waited = 0; waited <= timeoutMs; waited += pollMs) {
    const status = await agent.call('guest-exec-status', { pid });
    if (status.exited) {
      const code = status.exitcode ?? 1;
      return { ok: code === 0, code, out: decode(status['out-data']).trim(), err: decode(status['err-data']).trim() };
    }
    await sleep(pollMs);
  }
  throw new Error(`게스트 안의 명령이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다: ${path}`);
}

/**
 * 호스트의 내용을 게스트 파일로 쓴다 (카카오톡 APK 처럼 큰 파일은 조각내어 보낸다).
 * @param {Channel} agent
 * @param {string} guestPath
 * @param {Iterable<Buffer> | AsyncIterable<Buffer>} chunks
 */
export async function guestWriteFile(agent, guestPath, chunks) {
  const handle = await agent.call('guest-file-open', { path: guestPath, mode: 'w' });
  try {
    for await (const chunk of chunks) {
      // 게스트 에이전트는 준 것보다 적게 쓰고 돌아올 수 있다. 남은 부분을 이어서 보내고, 한 바이트도 못 쓰면 멈춘다.
      let rest = Buffer.from(chunk);
      while (rest.length > 0) {
        const { count } = await agent.call('guest-file-write', { handle, 'buf-b64': rest.toString('base64') }, 30_000);
        if (!(count > 0)) throw new Error(`게스트에 파일을 쓰지 못했습니다: ${guestPath}`);
        rest = rest.subarray(count);
      }
    }
  } finally {
    await agent.call('guest-file-close', { handle });
  }
}
