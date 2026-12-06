// 실제 컴퓨터를 건드리는 부분(자식 프로세스, 네트워크, 표준 출력)의 모양.
// 지금의 lib/system.mjs 가 만드는 `sys` 와 같은 모양이며, 옮길 때 이 인터페이스를 구현한다.
// 명령 로직은 이 인터페이스만 받아 쓰므로 테스트에서 가짜로 바꿀 수 있다.

export interface CaptureResult {
  ok: boolean;
  out: string;
  err: string;
  /** 명령 자체가 없음 (ENOENT) */
  missing: boolean;
}

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
}

/** 호스트 파일 가운데 점검(doctor)이 읽는 부분만 */
export interface HostFs {
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
  readFileSync(path: string): Uint8Array;
}

export interface TextSink {
  write(text: string): unknown;
}

export interface System {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  /** 패키지 최상위 폴더 (compose.yaml, image/ 가 있는 곳) */
  readonly root: string;
  readonly fs: HostFs;
  readonly fetch: typeof globalThis.fetch;
  readonly WebSocket: typeof globalThis.WebSocket;
  out(line: string): void;
  err(line: string): void;
  /** 화면에 그대로 내보내며 실행하고 종료 코드를 돌려준다. 실행 자체를 못 하면 IrisBoxError. */
  run(cmd: string, args: readonly string[], options?: SpawnOptions): number;
  /** 출력을 받아 온다. 실패해도 던지지 않는다. */
  capture(
    cmd: string,
    args: readonly string[],
    options?: SpawnOptions
  ): CaptureResult;
  /** 파일 내용을 명령의 표준 입력으로 흘려 넣고 종료 코드를 돌려준다. */
  pipeFile(file: string, cmd: string, args: readonly string[]): Promise<number>;
}

// ── 오래 사는 자식 프로세스 (QEMU, scrcpy, 사용자 봇) ───────────────────────
// System.run/capture 는 끝날 때까지 기다리는 호출이다. 계속 떠 있는 프로세스는 아래 인터페이스로 다룬다.
// 인자는 항상 배열이다. 사용자 입력을 셸 문자열에 끼워 넣지 않는다.

export interface ChildSpec {
  cmd: string;
  args: readonly string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Node 의 IPC 채널을 연다 (사용자 봇 프로세스용) */
  ipc?: boolean;
}

export interface ChildExit {
  code: number | null;
  signal: string | null;
}

export interface ChildHandle {
  readonly pid: number | undefined;
  /** 표준 출력·오류를 줄 단위로. 구독하지 않으면 버린다 */
  onLine(listener: (stream: 'stdout' | 'stderr', line: string) => void): void;
  /** ipc 를 켰을 때만 */
  onMessage(listener: (message: unknown) => void): void;
  send(message: unknown): void;
  /** 한 번만 resolve 한다. 시작하지 못한 경우도 여기로 온다 (code: null) */
  readonly exited: Promise<ChildExit>;
  /** 먼저 정상 종료를 요청하고, graceMs 안에 끝나지 않으면 강제 종료한다 */
  stop(graceMs?: number): Promise<ChildExit>;
}

export interface ProcessHost {
  spawn(spec: ChildSpec): ChildHandle;
}
