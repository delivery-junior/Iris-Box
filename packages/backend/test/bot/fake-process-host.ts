// 가짜 ProcessHost: 띄운 것을 기록하고, 시험이 줄·IPC 메시지·종료를 손으로 낸다.
import type {
  ChildExit,
  ChildHandle,
  ChildSpec,
  ProcessHost,
} from '@iris-box/core';

export class FakeChild implements ChildHandle {
  readonly spec: ChildSpec;
  readonly pid: number;
  readonly sent: unknown[] = [];
  readonly exited: Promise<ChildExit>;
  /** stop 이 불린 횟수와 받은 시간 */
  readonly stops: (number | undefined)[] = [];
  /** send 가 던지게 한다 (IPC 가 닫힌 경우) */
  sendThrows = false;
  /** shutdown 메시지를 받으면 스스로 끝난다 */
  exitOnShutdown = true;
  /** sandbox 요청을 받으면 답하는 함수 */
  onSend: ((message: unknown, child: FakeChild) => void) | undefined;
  private lineListeners: ((s: 'stdout' | 'stderr', l: string) => void)[] = [];
  private messageListeners: ((m: unknown) => void)[] = [];
  private finish!: (exit: ChildExit) => void;
  done = false;

  constructor(spec: ChildSpec, pid: number) {
    this.spec = spec;
    this.pid = pid;
    this.exited = new Promise((resolve) => (this.finish = resolve));
  }

  onLine(listener: (stream: 'stdout' | 'stderr', line: string) => void): void {
    this.lineListeners.push(listener);
  }

  onMessage(listener: (message: unknown) => void): void {
    this.messageListeners.push(listener);
  }

  send(message: unknown): void {
    if (this.sendThrows || this.done) throw new Error('channel closed');
    this.sent.push(message);
    if (
      this.exitOnShutdown &&
      (message as { type?: string }).type === 'shutdown'
    ) {
      queueMicrotask(() => this.exit(0));
      return;
    }
    this.onSend?.(message, this);
  }

  stop(graceMs?: number): Promise<ChildExit> {
    this.stops.push(graceMs);
    this.exit(null, 'SIGTERM');
    return this.exited;
  }

  line(stream: 'stdout' | 'stderr', text: string): void {
    for (const listener of this.lineListeners) listener(stream, text);
  }

  message(value: unknown): void {
    for (const listener of this.messageListeners) listener(value);
  }

  exit(code: number | null, signal: string | null = null): void {
    if (this.done) return;
    this.done = true;
    this.finish({ code, signal });
  }
}

export class FakeHost implements ProcessHost {
  readonly children: FakeChild[] = [];
  /** 띄울 때마다 부른다 (시험이 바로 줄·종료를 낼 수 있게) */
  onSpawn: ((child: FakeChild) => void) | undefined;
  private nextPid = 1000;

  spawn(spec: ChildSpec): ChildHandle {
    const child = new FakeChild(spec, this.nextPid++);
    this.children.push(child);
    this.onSpawn?.(child);
    return child;
  }

  /** 마지막으로 띄운 것 */
  get last(): FakeChild {
    const child = this.children[this.children.length - 1];
    if (!child) throw new Error('아직 띄운 것이 없습니다');
    return child;
  }

  /** args 에 글자가 든 자식 (npm 의 install·build, node 의 dist/index.js …) */
  find(word: string): FakeChild[] {
    return this.children.filter((child) =>
      child.spec.args.some((arg) => arg.includes(word))
    );
  }
}

/** 조건이 맞을 때까지 마이크로태스크·타이머를 돌린다 */
export async function until(
  check: () => boolean,
  what = '조건',
  tries = 200
): Promise<void> {
  const ok = () => {
    try {
      return check();
    } catch {
      return false;
    }
  };
  for (let i = 0; i < tries; i += 1) {
    if (ok()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error(`기다렸지만 ${what} 이(가) 맞지 않습니다`);
}
