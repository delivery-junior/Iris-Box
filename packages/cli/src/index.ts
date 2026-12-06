// @iris-box/cli — `iris-box` 명령. headless 서버에서 쓰는 진입점이며 core 를 직접 부른다
// (NestJS·Electron 을 싣지 않는다 — 설치가 작고 바로 뜬다).
// 지금 명령은 저장소 최상위의 bin/, lib/ 에 있다. 이 패키지로 옮기는 순서는 docs/ARCHITECTURE.md "옮기는 순서".
import type { DriverId, HostSystem } from '@iris-box/core';

/** 명령 하나. 종료 코드를 돌려준다 */
export type CliCommand = (
  context: CliContext,
  ...args: string[]
) => Promise<number>;

export interface CliContext {
  sys: HostSystem;
  /** 설정 폴더 (~/.iris-box) */
  home: string;
  /** --yes: 되돌릴 수 없는 일의 확인을 건너뛴다 */
  yes: boolean;
  /** --driver 로 고른 드라이버. 없으면 null (환경 변수·설정·기본값 순으로 정한다) */
  driverFlag: DriverId | null;
}

export type CliCommands = Readonly<Record<string, CliCommand>>;
