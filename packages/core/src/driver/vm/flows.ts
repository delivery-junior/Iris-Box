// vm 드라이버의 여러 단계짜리 일: 켜기 순서, 카카오톡 설치, 안드로이드 상태 묻기. lib/vm/commands.mjs 의 명령 몸통을 옮겼다.
// 드라이버의 기본 동작(detect·isRunning·prepare·start·exec·guestExec·upload)만 써서, 같은 흐름을 CLI 와 RuntimeDriver 가 함께 쓴다.
import { existsSync, statSync } from 'node:fs';
import type { System } from '../../api/system.ts';
import { formatChecks, type Check } from '../../host/doctor.ts';
import { bindWarning, fail, type EnvValues } from '../config.ts';
import type { ExecResult, GuestExecOptions } from './agent.ts';
import { GUEST_ANDROID_EXEC } from './platform.ts';

const GUEST_TMP = '/var/lib/iris-box/tmp';
const KAKAO_PACKAGE = 'com.kakao.talk';

/** 안드로이드 root 셸에서 스크립트 하나 (인자 배열) */
export const sh = (script: string): string[] => [
  '/system/bin/sh',
  '-c',
  script,
];

type ExecOptions = Omit<GuestExecOptions, 'sleep'>;

/** 흐름이 쓰는 드라이버의 기본 동작 */
export interface VmSteps {
  detect(config: Readonly<EnvValues>): Promise<Check[]>;
  isRunning(config: Readonly<EnvValues>): Promise<boolean>;
  prepare(config: Readonly<EnvValues>): Promise<void>;
  start(config: Readonly<EnvValues>): Promise<boolean>;
  exec(
    config: Readonly<EnvValues>,
    argv: readonly string[],
    opts?: ExecOptions
  ): Promise<ExecResult>;
  guestExec(
    config: Readonly<EnvValues>,
    path: string,
    args: readonly string[],
    opts?: ExecOptions
  ): Promise<ExecResult>;
  upload(
    config: Readonly<EnvValues>,
    file: string,
    guestPath: string
  ): Promise<void>;
}

/**
 * 점검 → 켜져 있나 → 준비 → 켜기. 켜진 VM 이 쓰고 있는 디스크(OS 덧씌움, 넘길 파일)를 건드리지 않도록 준비하기 전에 먼저 확인한다.
 * 이미 켜져 있었으면 false. 쓸 수 없으면 점검 결과를 보여 주고 IrisBoxError('host').
 */
export async function bringUp(
  sys: Pick<System, 'out' | 'err'>,
  driver: Pick<VmSteps, 'detect' | 'isRunning' | 'prepare' | 'start'>,
  config: Readonly<EnvValues>
): Promise<boolean> {
  const checks = await driver.detect(config);
  if (checks.some((c) => c.level === 'fail')) {
    sys.out(formatChecks(checks));
    fail(
      '이 컴퓨터에서는 vm 드라이버로 실행할 수 없습니다. 위 항목을 해결하세요.',
      'host'
    );
  }
  if (await driver.isRunning(config)) return false;
  const warning = bindWarning(config);
  if (warning) sys.err(`주의: ${warning}`);
  await driver.prepare(config);
  return driver.start(config);
}

/** 카카오톡 APK 를 게스트로 올려 컨테이너의 pm 에 흘려 넣고, 설치된 것이 카카오톡인지 확인한다 */
export async function installKakao(
  sys: Pick<System, 'out'>,
  driver: Pick<VmSteps, 'exec' | 'guestExec' | 'upload'>,
  config: Readonly<EnvValues>,
  files: readonly string[]
): Promise<void> {
  if (files.length === 0)
    fail(
      '카카오톡 APK 파일을 지정하세요. 예: iris-box install-kakao KakaoTalk.apk',
      'input'
    );
  for (const f of files)
    if (!existsSync(f)) fail(`파일이 없습니다: ${f}`, 'input');
  const sizes = files.map((f) => statSync(f).size);
  // 파일을 게스트의 데이터 디스크로 올린 뒤, 게스트 안에서 컨테이너의 pm 에 흘려 넣는다.
  // 아래 셸 문자열에 들어가는 것은 우리가 정한 경로와 숫자(크기)뿐이다 — 사용자가 준 파일 이름은 넣지 않는다.
  await driver.guestExec(config, '/bin/mkdir', ['-p', GUEST_TMP]);
  const pm = (command: string, input = '') =>
    `${GUEST_ANDROID_EXEC} /system/bin/sh -c '${command}'${input}`;
  const steps: string[] = [];
  for (const [i, f] of files.entries()) {
    sys.out(`올리는 중: ${f}`);
    await driver.upload(config, f, `${GUEST_TMP}/kakao-${i}.apk`);
  }
  if (files.length === 1) {
    steps.push(
      pm(`pm install -r -S ${sizes[0]}`, ` < ${GUEST_TMP}/kakao-0.apk`)
    );
  } else {
    const total = sizes.reduce((a, b) => a + b, 0);
    steps.push(
      `session=$(${pm(`pm install-create -r -S ${total}`)} | sed -n 's/.*\\[\\([0-9]*\\)\\].*/\\1/p')`,
      '[ -n "$session" ]'
    );
    for (const [i, size] of sizes.entries())
      steps.push(
        pm(
          `pm install-write -S ${size} '"$session"' part${i}.apk -`,
          ` < ${GUEST_TMP}/kakao-${i}.apk`
        )
      );
    steps.push(pm(`pm install-commit '"$session"'`));
  }
  const r = await driver.guestExec(
    config,
    '/bin/sh',
    [
      '-c',
      `${steps.join(' && ')}; rc=$?; rm -f ${GUEST_TMP}/kakao-*.apk; exit $rc`,
    ],
    { timeoutMs: 600_000 }
  );
  if (!r.ok) fail(`설치에 실패했습니다: ${r.out || r.err}`);
  // pm 은 어떤 APK 든 설치한다. 카카오톡이 아닌 파일을 주었으면 "설치했습니다"라고 하지 않는다 (direct 와 같은 확인).
  const listed = await driver.exec(
    config,
    sh(`pm list packages ${KAKAO_PACKAGE}`)
  );
  if (!listed.out.split('\n').includes(`package:${KAKAO_PACKAGE}`))
    fail(
      `APK 는 설치됐지만 카카오톡(${KAKAO_PACKAGE})이 아닙니다. 파일을 확인하세요.`,
      'input'
    );
}

/** 켜진 안드로이드의 상태 (게스트 상태가 running 일 때만 묻는다) */
export interface AndroidStatus {
  booted: boolean;
  /** 카카오톡 versionName. 설치 안 됐으면 빈 문자열 */
  kakao: string;
  loggedIn: boolean;
}

/** 안드로이드 부팅·카카오톡·로그인 상태 (direct 의 status 와 같은 질문) */
export async function androidStatus(
  driver: Pick<VmSteps, 'exec'>,
  config: Readonly<EnvValues>
): Promise<AndroidStatus> {
  const android = async (script: string) =>
    (await driver.exec(config, sh(script))).out;
  const booted = (await android('getprop sys.boot_completed')) === '1';
  const kakao = (
    await android(`dumpsys package ${KAKAO_PACKAGE} | grep -m1 versionName`)
  ).replace(/^\s*versionName=/, '');
  // grep -c 는 개수를 찍는다. 명령이 실패해 출력이 비었을 때 "있음"으로 잘못 읽지 않도록 숫자로 판단한다.
  const loggedIn =
    Number(
      await android(
        `ls /data/data/${KAKAO_PACKAGE}/databases 2>/dev/null | grep -c KakaoTalk.db`
      )
    ) > 0;
  return { booted, kakao, loggedIn };
}
