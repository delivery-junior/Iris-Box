// 드라이버 테스트의 공통 도우미: testkit 의 가짜 System 을 만들고 테스트가 끝나면 임시 폴더를 지운다.
import { onTestFinished } from 'vitest';
import { IrisBoxError } from '../../src/index.ts';
import {
  createFakeSystem,
  createVmSystem,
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
