// 드라이버 테스트의 공통 도우미: testkit 의 가짜 System 을 만들고 테스트가 끝나면 임시 폴더를 지운다.
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { createArtifactStore } from '../../src/artifacts/store.ts';
import type { HostSystem } from '../../src/api/system.ts';
import { IrisBoxError } from '../../src/index.ts';
import {
  createFakeSystem,
  createVmSystem,
  type FakeSystemOptions,
  type VmSysOptions,
} from '@iris-box/testkit';

export {
  agentUp,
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

/**
 * 앱 목록에 이 컴퓨터용 QEMU·게스트 이미지가 없는 저장소 (빈 목록). vm 드라이버가 이미 설치된 QEMU(가짜 System 의
 * PATH)와 직접 둔 게스트 폴더를 쓰게 한다 — 기본 목록에는 이제 공개된 QEMU 가 있어 그대로 두면 받으려 한다.
 */
export function systemQemuOnly(
  sys: Pick<HostSystem, 'platform' | 'arch' | 'fetch'> & { home: string }
) {
  return createArtifactStore({
    dir: join(sys.home, 'artifacts'),
    platform: sys.platform,
    arch: sys.arch,
    fetch: sys.fetch,
    manifest: [],
  });
}

/** 사용자에게 보여 줄 한 줄 오류(옛 CliError)이고 글이 re 와 맞는가 */
export const isCli = (re: RegExp) => (e: unknown) =>
  e instanceof IrisBoxError && re.test(e.message);
