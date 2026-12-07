// CLI 테스트의 공통 도우미: testkit 의 가짜 System 을 만들고 테스트가 끝나면 임시 폴더를 지운다.
import { onTestFinished } from 'vitest';
import { IrisBoxError } from '@iris-box/core';
import { main as srcMain } from '../src/main.ts';
import {
  createFakeSystem,
  createVmSystem,
  fakePorts,
  type FakeSystemOptions,
  type VmSysOptions,
} from '@iris-box/testkit';

export {
  bad,
  dockerArgs,
  execAgent,
  fakeSocket,
  missing,
  ok,
  ourQmp,
  writeConfig,
} from '@iris-box/testkit';

export function fakeSys(options?: FakeSystemOptions) {
  const sys = createFakeSystem(options);
  onTestFinished(() => sys.cleanup());
  return sys;
}

export function vmSys(options?: VmSysOptions) {
  const sys = createVmSystem(options);
  onTestFinished(() => sys.cleanup());
  return sys;
}

/** 사용자에게 보여 줄 한 줄 오류(옛 CliError)이고 글이 re 와 맞는가 */
export const isCli = (re: RegExp) => (e: unknown) =>
  e instanceof IrisBoxError && re.test(e.message);

/**
 * src 의 main 과 같고, 포트 확인만 가짜(fakePorts — 모든 포트가 비어 있음)로 바꾼다. 테스트가 진짜 포트를 열어 보지 않게.
 * 다른 포트 상태를 보려면 deps.ports 를 준다
 */
export const main: typeof srcMain = (argv, sys, deps = {}) =>
  srcMain(argv, sys, { ports: fakePorts(), ...deps });
