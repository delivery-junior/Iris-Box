// @iris-box/testkit — 테스트용 가짜들: 가짜 실행 환경(System), 127.0.0.1 에만 여는 가짜 Iris-EX 서버.
// 지금의 test/helpers.mjs(fakeSys)와 진행 중인 test/fake-iris.mjs 를 옮긴다 (docs/WORK-BREAKDOWN.md WP-01).
// 테스트 도우미도 src 아래에 있으므로 커버리지 대상이다 — 도우미 자신의 테스트를 함께 둔다.
import type {
  CaptureResult,
  ConnectTarget,
  HostSystem,
  SpawnOptions,
} from '@iris-box/core';

/** 가짜 System 이 기록하는 호출 하나 */
export interface RecordedCall {
  kind: 'run' | 'capture' | 'pipe' | 'fetch' | 'sleep' | 'spawn' | 'connect';
  cmd?: string;
  args?: readonly string[];
  url?: string;
  options?: SpawnOptions;
  init?: RequestInit;
  /** pipe: 흘려 넣은 파일 */
  file?: string;
  /** spawn: 출력을 이어 붙이는 파일 */
  logFile?: string;
  /** sleep */
  ms?: number;
  /** connect */
  target?: ConnectTarget;
}

/**
 * 진짜 docker·QEMU 를 부르지 않고, 내려받지 않고, 진짜 홈 폴더를 건드리지 않는 가짜.
 * 임시 폴더 하나(base) 아래에 설정 폴더(home)와 패키지 최상위(root, image/ 가 있음)를 만든다.
 */
export interface FakeSystem extends HostSystem {
  readonly calls: RecordedCall[];
  readonly lines: { out: string[]; err: string[] };
  readonly base: string;
  /** 설정 폴더. env.IRIS_BOX_HOME 이 이것을 가리킨다 */
  readonly home: string;
  /** 임시 폴더를 지운다 */
  cleanup(): void;
}

export interface FakeSystemOptions {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  arch?: string;
  /** null 을 돌려주면 기본 응답(정상 호스트) */
  capture?: (
    cmd: string,
    args: readonly string[],
    options?: SpawnOptions
  ) => CaptureResult | null;
  run?: (
    cmd: string,
    args: readonly string[],
    options?: SpawnOptions
  ) => number;
  pipeFile?: (file: string, cmd: string, args: readonly string[]) => number;
  /** 없으면 fetch 는 실패한다 (아무것도 내려받지 않는다) */
  fetch?: (url: string, init?: RequestInit) => unknown;
  /** 그 밖의 속성을 바꾼다 (isTTY, fs, stdin, spawnDetached, connect …) */
  props?: Partial<HostSystem>;
}

/** 가짜 Iris-EX 서버. 진짜 네트워크로 나가지 않고, 받은 요청을 모두 기록한다 */
export interface FakeIris {
  readonly url: string;
  readonly token: string;
  readonly requests: { method: string; path: string }[];
  /** /ws 구독자에게 프레임을 보낸다 */
  push(frame: unknown): void;
  close(): Promise<void>;
}

// 구현 (영역마다 한 파일. 이 패키지는 진입점이 하나뿐이라 여기서 다시 내보낸다)
export * from './apk.ts';
export * from './iris/index.ts';
export * from './system/index.ts';
