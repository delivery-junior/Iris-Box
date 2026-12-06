// @iris-box/testkit — 테스트용 가짜들: 가짜 실행 환경(System), 127.0.0.1 에만 여는 가짜 Iris-EX 서버.
// 지금의 test/helpers.mjs(fakeSys)와 진행 중인 test/fake-iris.mjs 를 옮긴다 (docs/WORK-BREAKDOWN.md WP-01).
// 테스트 도우미도 src 아래에 있으므로 커버리지 대상이다 — 도우미 자신의 테스트를 함께 둔다.
import type { CaptureResult, System } from '@iris-box/core';

/** 가짜 System 이 기록하는 호출 하나 */
export interface RecordedCall {
  kind: 'run' | 'capture' | 'pipe' | 'fetch';
  cmd?: string;
  args?: readonly string[];
  url?: string;
}

export interface FakeSystem extends System {
  readonly calls: RecordedCall[];
  readonly lines: { out: string[]; err: string[] };
}

export interface FakeSystemOptions {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  arch?: string;
  capture?: (cmd: string, args: readonly string[]) => CaptureResult | null;
  run?: (cmd: string, args: readonly string[]) => number;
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
export * from './iris/index.ts';
export * from './system/index.ts';
