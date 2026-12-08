// vm 드라이버를 쓸 때의 iris-box 명령. 드라이버(@iris-box/core/driver)를 부르고 결과를 사람이 읽을 글로 바꾸는 일만 한다.
// lib/vm/commands.mjs 를 옮겼다. 여러 단계짜리 흐름(켜기 순서, 카카오톡 설치, 상태 묻기)은 core 의 vm/flows.ts 에 있다.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { IrisBoxError, type HostSystem } from '@iris-box/core';
import { irisAddressLine, logFlags, printFollow } from './commands.ts';
import {
  androidStatus,
  bringUp,
  checkedShell,
  installKakao,
  irisInfo,
  irisLogTail,
  sh,
  type EnvValues,
  type VmDriver,
} from '@iris-box/core/driver';

function fail(message: string): never {
  throw new IrisBoxError('input', message);
}

const STATE_TEXT: Record<string, string> = {
  booting: '게스트 부팅 중',
  preparing: '준비 중',
  building: 'Iris-EX를 포함한 이미지를 만드는 중',
  starting: '안드로이드 부팅 중',
  running: '안드로이드 실행 중',
  stopping: '중지 중',
};

/** 게스트가 적어 둔 진행 상태를 사람이 읽을 글로 */
export function describeState(state = ''): string {
  if (state.startsWith('pulling '))
    return `안드로이드 이미지를 다운로드하는 중 (${state.slice('pulling '.length)}). 처음 한 번만 하며 몇 분 걸립니다`;
  if (state.startsWith('error: '))
    return `오류: ${state.slice('error: '.length)}`;
  return (
    (Object.hasOwn(STATE_TEXT, state) && STATE_TEXT[state]) ||
    state ||
    '알 수 없음'
  );
}

/** vm 명령이 쓰는 드라이버의 부분 (테스트에서 가짜로 바꾼다) */
export type VmCommandDriver = Pick<
  VmDriver,
  | 'detect'
  | 'isRunning'
  | 'prepare'
  | 'start'
  | 'stop'
  | 'status'
  | 'exec'
  | 'guestExec'
  | 'upload'
  | 'backup'
  | 'restore'
> & { paths: { apk: string; apkMine: string } };

export interface VmContext {
  sys: HostSystem;
  home: string;
  driver: VmCommandDriver;
  loadEnv(): EnvValues;
  /** --yes: 되돌릴 수 없는 일의 확인을 건너뛴다 */
  yes: boolean;
}

export type VmCommand = (ctx: VmContext, ...args: string[]) => Promise<number>;

export const vmCommands: Readonly<Record<string, VmCommand>> = {
  async up({ sys, driver, loadEnv }) {
    const started = await bringUp(sys, driver, loadEnv());
    sys.out(
      started
        ? 'VM을 시작했습니다. 처음에는 안드로이드 이미지를 다운로드하느라 몇 분 걸립니다. `iris-box status`로 확인하세요.'
        : '이미 실행 중입니다.'
    );
    return 0;
  },

  async down({ sys, driver, loadEnv }) {
    const stopped = await driver.stop(loadEnv());
    sys.out(stopped ? 'VM을 중지했습니다.' : '이미 중지되어 있습니다.');
    return 0;
  },

  async restart({ sys, driver, loadEnv }) {
    const env = loadEnv();
    await driver.stop(env);
    await bringUp(sys, driver, env);
    sys.out('VM을 다시 시작했습니다. `iris-box status`로 확인하세요.');
    return 0;
  },

  async status({ sys, driver, loadEnv }) {
    const env = loadEnv();
    const status = await driver.status(env);
    if (!status.running) {
      sys.out('VM: 중지됨');
      sys.out(irisAddressLine(env));
      return 0;
    }
    sys.out('VM: 실행 중');
    sys.out(irisAddressLine(env));
    sys.out(`상태: ${describeState(status.state)}`);
    if (status.state !== 'running') return 0;

    const { booted, kakao, loggedIn } = await androidStatus(driver, env);
    sys.out(`안드로이드 부팅: ${booted ? '완료' : '진행 중'}`);
    sys.out(
      `카카오톡: ${kakao ? `설치됨 (${kakao})` : '미설치 (iris-box install-kakao <apk>로 설치)'}`
    );
    sys.out(`카카오톡 DB: ${loggedIn ? '있음' : '없음 (로그인 필요)'}`);
    sys.out(`Iris-EX: ${(await irisInfo(sys, env)).text}`);
    return 0;
  },

  async logs({ sys, driver, loadEnv }, ...flags) {
    const { android, follow } = logFlags(flags);
    const env = loadEnv();
    if (follow)
      return printFollow(
        sys,
        android,
        checkedShell((script) => driver.exec(env, sh(script)))
      );
    const r = await driver.exec(
      env,
      sh(android ? 'logcat -d -t 300' : irisLogTail())
    );
    if (r.out) sys.out(r.out);
    if (r.err) sys.err(r.err);
    return r.code;
  },

  async 'iris-restart'({ sys, driver, loadEnv }) {
    const r = await driver.exec(loadEnv(), sh('setprop ctl.restart iris-ex'));
    if (!r.ok) fail(r.err || '다시 시작하지 못했습니다.');
    sys.out('Iris-EX를 다시 시작했습니다.');
    return 0;
  },

  async 'install-kakao'({ sys, driver, loadEnv, yes }, ...files) {
    await installKakao(sys, driver, loadEnv(), files, yes);
    sys.out(
      '카카오톡을 설치했습니다. 화면에서 로그인하세요. 반드시 "서브로 사용하기"(보조 기기)를 선택하세요.'
    );
    sys.out(
      '그 선택지가 보이지 않으면 로그인하지 말고 멈추세요. 휴대폰의 카카오톡이 로그아웃될 수 있습니다.'
    );
    return 0;
  },

  /** 이미지는 VM 이 켜질 때 그 안에서 만든다. 여기서는 얹을 Iris-EX APK 를 바꾸는 일만 한다. */
  async build({ sys, driver, home, loadEnv }, apkArg) {
    loadEnv();
    if (apkArg) {
      if (!existsSync(apkArg)) fail(`파일이 없습니다: ${apkArg}`);
      mkdirSync(home, { recursive: true });
      copyFileSync(apkArg, driver.paths.apk);
      // 사용자가 고른 APK 라는 표시. 켤 때 고정 판과 다르다고 바꾸지 않는다
      writeFileSync(driver.paths.apkMine, '');
      sys.out(`Iris-EX APK를 교체했습니다: ${driver.paths.apk}`);
    } else {
      rmSync(driver.paths.apkMine, { force: true });
      rmSync(driver.paths.apk, { force: true });
      sys.out(
        '다운로드한 Iris-EX APK를 삭제했습니다. 다음에 시작할 때 고정 버전을 다운로드합니다.'
      );
    }
    sys.out(
      '이미지는 VM이 시작될 때 그 안에서 만듭니다. `iris-box restart`를 하면 반영됩니다.'
    );
    return 0;
  },

  /**
   * 터미널이 아닐 때(파이프)만: 표준 입력을 안드로이드 root 셸 스크립트로 실행한다. direct 의 `echo … | iris-box shell` 과 같다.
   * 대화형 셸(터미널)은 아직 없다 — 게스트 에이전트는 한 번에 끝나는 명령만 실행한다.
   */
  async shell({ sys, driver, loadEnv }) {
    if (sys.isTTY)
      fail(
        'vm 방식 시제품에는 아직 대화형 셸이 없습니다. 명령을 파이프로 전달하세요. 예: echo "getprop ro.product.model" | iris-box shell'
      );
    const env = loadEnv();
    const chunks: Buffer[] = [];
    for await (const chunk of sys.stdin) chunks.push(Buffer.from(chunk));
    // Windows PowerShell 이 파이프로 넘기는 줄 끝(CRLF)을 안드로이드 셸이 읽을 수 있게 LF 로 바꾼다.
    const script = Buffer.concat(chunks)
      .toString('utf8')
      .replaceAll('\r\n', '\n');
    const r = await driver.exec(env, ['/system/bin/sh'], { input: script });
    if (r.out) sys.out(r.out);
    if (r.err) sys.err(r.err);
    return r.code;
  },
  async backup({ sys, driver, loadEnv }, file) {
    const out = await driver.backup(loadEnv(), file);
    sys.out(`백업: ${out}`);
    sys.out(
      '이 파일에는 카카오톡 로그인 정보가 그대로 들어 있습니다. 안전한 곳에 두세요.'
    );
    return 0;
  },

  async restore({ sys, driver, loadEnv, yes }, file) {
    await driver.restore(loadEnv(), file, yes);
    sys.out('복원했습니다. `iris-box status`로 확인하세요.');
    return 0;
  },
};
