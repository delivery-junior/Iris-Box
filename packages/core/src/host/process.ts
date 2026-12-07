// 오래 사는 자식 프로세스(scrcpy, 사용자 봇)를 띄운다 (api/system.ts 의 ProcessHost 구현).
// 인자는 배열로만 넘기고 셸을 거치지 않는다 — 사용자 입력이 셸 문자열에 끼어들 자리가 없다.
import {
  spawn,
  type ChildProcess,
  type StdioOptions,
} from 'node:child_process';
import type {
  ChildExit,
  ChildHandle,
  ChildSpec,
  ProcessHost,
} from '../api/system.ts';

/** stop() 이 정상 종료를 요청한 뒤 강제로 끝내기까지 기다리는 기본 시간 */
export const DEFAULT_STOP_GRACE_MS = 5_000;

type LineListener = (stream: 'stdout' | 'stderr', line: string) => void;

/** 조각으로 오는 출력을 줄로 나눈다. 끝에 남은 조각은 끝날 때 한 줄로 */
function lineSplitter(emit: (line: string) => void) {
  let rest = '';
  return {
    push(chunk: string) {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop() as string;
      for (const part of parts) emit(part.replace(/\r$/, ''));
    },
    flush() {
      if (rest) emit(rest.replace(/\r$/, ''));
      rest = '';
    },
  };
}

function handleOf(child: ChildProcess, ipc: boolean): ChildHandle {
  const lineListeners: LineListener[] = [];
  const messageListeners: ((message: unknown) => void)[] = [];
  const emitLine = (stream: 'stdout' | 'stderr') =>
    lineSplitter((line) => {
      for (const listener of lineListeners) listener(stream, line);
    });
  const out = emitLine('stdout');
  const err = emitLine('stderr');
  child.stdout
    ?.setEncoding('utf8')
    .on('data', (chunk: string) => out.push(chunk));
  child.stderr
    ?.setEncoding('utf8')
    .on('data', (chunk: string) => err.push(chunk));
  child.on('message', (message) => {
    for (const listener of messageListeners) listener(message);
  });

  let done = false;
  const exited = new Promise<ChildExit>((resolve) => {
    const finish = (exit: ChildExit) => {
      if (done) return;
      done = true;
      out.flush();
      err.flush();
      resolve(exit);
    };
    // 시작하지 못한 경우(ENOENT 등)도 exited 로 알린다 (code: null)
    child.once('error', () => finish({ code: null, signal: null }));
    child.once('close', (code, signal) => finish({ code, signal }));
  });

  return {
    get pid() {
      return child.pid;
    },
    onLine: (listener) => void lineListeners.push(listener),
    onMessage: (listener) => void messageListeners.push(listener),
    send(message) {
      // ipc 를 켜지 않았거나 이미 끝난 자식에게는 보내지 않는다
      if (!ipc || done || !child.connected) return;
      child.send(message as never, () => {});
    },
    exited,
    async stop(graceMs = DEFAULT_STOP_GRACE_MS) {
      if (done) return exited;
      child.kill('SIGTERM');
      // 끝나면 아래 finally 가 타이머를 지운다 (이미 끝난 자식에게 kill 은 아무 일도 하지 않는다)
      const timer = setTimeout(() => child.kill('SIGKILL'), graceMs);
      try {
        return await exited;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function createProcessHost(): ProcessHost {
  return {
    spawn(spec: ChildSpec) {
      const ipc = spec.ipc === true;
      const stdio: StdioOptions = ipc
        ? ['ignore', 'pipe', 'pipe', 'ipc']
        : ['ignore', 'pipe', 'pipe'];
      const child = spawn(spec.cmd, [...spec.args], {
        cwd: spec.cwd,
        env: spec.env,
        stdio,
        shell: false,
        windowsHide: true,
      });
      return handleOf(child, ipc);
    },
  };
}
