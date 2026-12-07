// 실제 컴퓨터를 건드리는 부분(자식 프로세스, 네트워크, 표준 출력)의 모양.
// System 은 어느 껍데기(CLI, 데스크톱 백엔드)에서나 쓰는 부분이고, HostSystem 은 거기에 드라이버와 CLI 가 더 쓰는 것
// (터미널 여부, 기다리기, 떠 있는 QEMU, 제어 소켓)을 더한 것이다 — lib/system.mjs 가 만드는 `sys` 의 실제 모양.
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
  /** capture 만: 명령의 표준 입력으로 넣을 내용 (예: 컨테이너에 넣을 토큰 파일) */
  input?: string | Uint8Array;
  /** run 만: 셸을 거쳐 실행한다. Windows 에서 npx 같은 .cmd 를 부를 때만 쓴다 (인자에 사용자 입력을 넣지 않는다) */
  shell?: boolean;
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

/** 한 줄 JSON 을 주고받는 제어 연결 (QMP·게스트 에이전트). node:net 의 Socket 가운데 쓰는 부분 */
export interface ControlSocket {
  setEncoding(encoding: 'utf8'): unknown;
  on(event: 'data', listener: (chunk: string) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  /**
   * 글은 UTF-8 로 보낸다. 바이트(Uint8Array)는 그대로 보낸다 — 게스트 에이전트의 파서를 되돌리는 0xFF 처럼
   * UTF-8 로 쓸 수 없는 바이트를 보낼 때 쓴다.
   */
  write(data: string | Uint8Array): unknown;
  destroy(): unknown;
}

/** 유닉스 소켓 경로, 또는 127.0.0.1 의 TCP 포트 */
export type ConnectTarget = string | { host: string; port: number };

/** 드라이버와 CLI 가 쓰는 실행 환경 (lib/system.mjs 의 `sys` 전부) */
export interface HostSystem extends System {
  readonly fs: HostFs & {
    /** 읽기·쓰기 권한 확인 (vm 드라이버의 /dev/kvm). 권한이 없으면 던진다 */
    accessSync(path: string, mode?: number): void;
  };
  /** 표준 입력이 터미널인가 (`docker exec -it` 를 쓸 수 있는가) */
  readonly isTTY: boolean;
  /** 새로 만든 파일의 주인으로 쓸 "uid:gid". uid 개념이 없는 운영체제(Windows)에서는 0:0 */
  readonly owner: string;
  /** 표준 입력 (`iris-box mcp` 의 stdio, 파이프로 넘긴 셸 스크립트) */
  readonly stdin: NodeJS.ReadableStream;
  sleep(ms: number): Promise<void>;
  /**
   * 이 명령이 끝난 뒤에도 계속 도는 프로세스를 띄우고 pid 를 돌려준다 (vm 드라이버의 QEMU).
   * 표준 출력·오류는 logFile 에 이어 붙인다. 실행 자체를 못 하면 IrisBoxError.
   */
  spawnDetached(
    cmd: string,
    args: readonly string[],
    logFile: string
  ): Promise<number>;
  /** 붙지 못하면 reject */
  connect(target: ConnectTarget): Promise<ControlSocket>;
  /** 그 pid 의 (내가 띄운) 프로세스가 살아 있는가 */
  isAlive(pid: number): boolean;
  /** 강제로 끝낸다. 이미 없으면 아무 일도 하지 않는다 */
  kill(pid: number): void;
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
