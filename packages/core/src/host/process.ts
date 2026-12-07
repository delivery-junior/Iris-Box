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

/** 줄 바꿈 없이 이만큼 쌓이면 한 줄로 내보낸다 (줄 바꿈을 쓰지 않는 자식이 메모리를 끝없이 쓰지 않게) */
export const MAX_LINE_CHARS = 64 * 1024;
/** 자식이 끝난 뒤 출력 통로가 닫히기를 기다리는 기본 시간 (손자 프로세스가 통로를 쥐고 있을 때) */
export const DEFAULT_CLOSE_GRACE_MS = 2_000;

type LineListener = (stream: 'stdout' | 'stderr', line: string) => void;

/** 조각으로 오는 출력을 줄로 나눈다. 끝에 남은 조각은 끝날 때 한 줄로 */
function lineSplitter(emit: (line: string) => void) {
  let rest = '';
  return {
    push(chunk: string) {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop() as string;
      for (const part of parts) emit(part.replace(/\r$/, ''));
      while (rest.length >= MAX_LINE_CHARS) {
        emit(rest.slice(0, MAX_LINE_CHARS));
        rest = rest.slice(MAX_LINE_CHARS);
      }
    },
    flush() {
      if (rest) emit(rest.replace(/\r$/, ''));
      rest = '';
    },
  };
}

function handleOf(
  child: ChildProcess,
  ipc: boolean,
  closeGraceMs: number
): ChildHandle {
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
    // 자식은 끝났는데 손자 프로세스가 출력 통로를 쥐고 있으면 close 가 오지 않는다 — 잠깐 기다린 뒤 끝난 것으로 본다
    child.once('exit', (code, signal) => {
      setTimeout(() => finish({ code, signal }), closeGraceMs).unref();
    });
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

export interface ProcessHostOptions {
  /** 기본 DEFAULT_CLOSE_GRACE_MS */
  closeGraceMs?: number;
}

export function createProcessHost(
  options: ProcessHostOptions = {}
): ProcessHost {
  const closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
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
      return handleOf(child, ipc, closeGraceMs);
    },
  };
}
