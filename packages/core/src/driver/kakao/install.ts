// 카카오톡 설치·버전 바꾸기의 공통 흐름. direct 와 vm 은 "안드로이드 셸 한 줄"과 "pm 세션으로 APK 설치"만 다르게 준다.
//
// 버전 바꾸기 (docs/INSTALL.md "카카오톡 버전 바꾸기"):
//   - 처음 설치 · 같은 버전 · 새 버전: 덮어 설치(pm install -r). 데이터와 로그인은 남는다.
//   - 낮은 버전, 또는 서명이 달라 덮어 설치가 거절되면: 지우고(pm uninstall) 다시 설치한다 — 데이터가 지워져 다시 로그인해야 한다.
//     그래서 reinstall 을 허락받았을 때만 한다 (아니면 needsReinstall 을 돌려준다). 데이터를 남긴 채 낮추기(pm install -d)는
//     하지 않는다: 새 카카오톡이 바꿔 둔 DB 를 옛 카카오톡이 읽다 망가질 수 있다.
//   - 지우고 다시 설치하는 동안은 카카오톡 DB 를 읽는 Iris-EX 를 멈췄다가(setprop ctl.stop) 다시 띄운다.
//     안드로이드 컨테이너는 다시 시작하지 않는다 (켜진 VM 에서 컨테이너만 다시 띄우면 네트워크가 끊긴다).
import { fail } from '../config.ts';
import type {
  KakaoApkPlan,
  KakaoChange,
  KakaoInstallResult,
  KakaoVersion,
} from '../../api/driver.ts';
import {
  KAKAO_PACKAGE,
  prepareApks,
  type ApkPart,
  type DeviceProfile,
  type PreparedApks,
} from './bundle.ts';

export interface ShellResult {
  ok: boolean;
  out: string;
  err: string;
}

/** 설치할 안드로이드. sh 는 고정된 명령만 받는다 (사용자가 준 파일 이름을 넣지 않는다) */
export interface KakaoTarget {
  sh(command: string): Promise<ShellResult>;
  /** parts 를 pm 세션 하나로 설치한다(install-create -r → install-write → install-commit). out 은 pm 이 남긴 글 */
  install(parts: readonly ApkPart[]): Promise<{ ok: boolean; out: string }>;
}

export interface KakaoInstallOptions {
  /** 지우고 다시 설치해도 된다 (사용자가 확인함) */
  reinstall?: boolean;
  /** 진행 한 줄 */
  onStep?: (message: string) => void;
  /** 버전을 비교한 뒤, 설치하기 전에 한 번 */
  onPlan?: (plan: KakaoApkPlan) => void;
}

/** 지우고 다시 설치하기 전에 사용자에게 보여 줄 말 (화면·CLI 가 뒤에 로그인 방법을 붙인다) */
export const REINSTALL_WARNING =
  '카카오톡을 삭제하고 다시 설치합니다. 카카오톡 데이터가 지워져 다시 로그인해야 합니다.';

/** 덮어 설치가 안 되는 까닭 */
export function reinstallReason(
  reason: 'downgrade' | 'signature',
  plan: KakaoApkPlan
): string {
  return reason === 'downgrade'
    ? `설치된 카카오톡(${plan.installed?.versionName})보다 낮은 버전(${plan.file.versionName})은 덮어 설치할 수 없습니다.`
    : '설치된 카카오톡과 서명이 달라 덮어 설치할 수 없습니다.';
}

const version = (v: KakaoVersion) =>
  v.versionName ? `${v.versionName} (${v.versionCode})` : `${v.versionCode}`;

/** 설치 전 안내 한 줄: 무엇을 무엇으로 바꾸는지 */
export function describePlan(plan: KakaoApkPlan): string {
  const file = version(plan.file);
  const installed = plan.installed ? version(plan.installed) : '';
  switch (plan.change) {
    case 'install':
      return `카카오톡 ${file}을(를) 설치합니다.`;
    case 'same':
      return `설치된 카카오톡과 같은 버전 ${file}을(를) 다시 설치합니다. 데이터는 유지됩니다.`;
    case 'upgrade':
      return `카카오톡을 ${installed}에서 ${file}(으)로 업데이트합니다. 데이터는 유지됩니다.`;
    case 'downgrade':
      return `카카오톡을 ${installed}에서 이전 버전 ${file}(으)로 변경합니다. 삭제한 뒤 다시 설치해야 합니다.`;
  }
}

const SIGNATURE_FAILURE =
  /INSTALL_FAILED_UPDATE_INCOMPATIBLE|INSTALL_FAILED_SHARED_USER_INCOMPATIBLE|signatures do not match/i;
const DOWNGRADE_FAILURE = /INSTALL_FAILED_VERSION_DOWNGRADE/;

/** 분할을 고를 기기 값: CPU 목록 · 화면 밀도 · 언어 */
export async function deviceProfile(
  target: Pick<KakaoTarget, 'sh'>
): Promise<DeviceProfile> {
  const r = await target.sh(
    'getprop ro.product.cpu.abilist; getprop ro.sf.lcd_density; getprop persist.sys.locale'
  );
  const [abilist = '', density = '', locale = ''] = r.out.split('\n');
  const dpi = Number(density.trim());
  const language = /^[a-z]{2,3}/i.exec(locale.trim())?.[0];
  return {
    abis: abilist
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean),
    density: Number.isInteger(dpi) && dpi > 0 ? dpi : 0,
    languages: language ? [language] : [],
  };
}

/** 설치된 카카오톡의 버전. 없으면 null */
export async function installedKakao(
  target: Pick<KakaoTarget, 'sh'>
): Promise<KakaoVersion | null> {
  const r = await target.sh(
    `dumpsys package ${KAKAO_PACKAGE} | grep -E 'versionCode=|versionName=' | head -2`
  );
  const code = /versionCode=(\d+)/.exec(r.out)?.[1];
  if (!code) return null;
  return {
    versionCode: Number(code),
    versionName: /versionName=(\S*)/.exec(r.out)?.[1] ?? '',
  };
}

function planOf(
  prepared: PreparedApks,
  installed: KakaoVersion | null
): KakaoApkPlan {
  const file = {
    versionName: prepared.base.versionName,
    versionCode: prepared.base.versionCode,
  };
  const change: KakaoChange = !installed
    ? 'install'
    : file.versionCode > installed.versionCode
      ? 'upgrade'
      : file.versionCode === installed.versionCode
        ? 'same'
        : 'downgrade';
  return {
    format: prepared.format,
    file,
    installed,
    change,
    parts: prepared.parts.map((p) => p.label),
    skipped: prepared.skipped,
  };
}

/** 설치 파일이 하나 이상인지 (CLI 는 안드로이드가 실행 중인지 보기 전에 먼저 확인한다) */
export function requireFiles(files: readonly string[]): void {
  if (files.length === 0)
    fail(
      '카카오톡 설치 파일을 지정하세요. 예: iris-box install-kakao KakaoTalk.apk',
      'input'
    );
}

async function prepare(
  target: KakaoTarget,
  files: readonly string[]
): Promise<{ prepared: PreparedApks; plan: KakaoApkPlan }> {
  requireFiles(files);
  const prepared = await prepareApks(files, await deviceProfile(target));
  try {
    return { prepared, plan: planOf(prepared, await installedKakao(target)) };
  } catch (error) {
    await prepared.cleanup();
    throw error;
  }
}

/** 설치하지 않고 무엇이 바뀌는지만 본다 (화면이 설치 전에 보여 준다) */
export async function inspectKakao(
  target: KakaoTarget,
  files: readonly string[]
): Promise<KakaoApkPlan> {
  const { prepared, plan } = await prepare(target, files);
  await prepared.cleanup();
  return plan;
}

/** 지우고 다시 설치한다. 그동안 Iris-EX 를 멈춘다 (켜져 있었을 때만 다시 띄운다) */
async function reinstall(
  target: KakaoTarget,
  parts: readonly ApkPart[],
  step: (message: string) => void
): Promise<void> {
  const wasRunning =
    (await target.sh('getprop init.svc.iris-ex')).out.trim() === 'running';
  step('Iris-EX를 중지하고 카카오톡을 삭제하는 중');
  if (wasRunning) await target.sh('setprop ctl.stop iris-ex');
  try {
    const removed = await target.sh(`pm uninstall ${KAKAO_PACKAGE}`);
    if (!removed.out.includes('Success'))
      fail(
        `카카오톡을 삭제하지 못했습니다: ${removed.out || removed.err || '알 수 없는 오류'}`
      );
    step('카카오톡을 다시 설치하는 중');
    const r = await target.install(parts);
    if (!r.ok)
      fail(
        `카카오톡을 삭제했지만 다시 설치하지 못했습니다: ${r.out}. 다른 설치 파일로 다시 시도하세요.`
      );
  } finally {
    if (wasRunning) await target.sh('setprop ctl.start iris-ex');
  }
}

/**
 * 고른 파일로 카카오톡을 설치한다. 덮어 설치할 수 없고 reinstall 을 허락받지 않았으면 아무것도 바꾸지 않고 needsReinstall.
 * 설치 파일이 카카오톡이 아니거나 읽을 수 없으면 IrisBoxError('input'), 설치가 실패하면 IrisBoxError('runtime').
 */
export async function installKakaoApks(
  target: KakaoTarget,
  files: readonly string[],
  options: KakaoInstallOptions = {}
): Promise<KakaoInstallResult> {
  const step = options.onStep ?? (() => {});
  step('설치 파일을 확인하는 중');
  const { prepared, plan } = await prepare(target, files);
  try {
    options.onPlan?.(plan);
    let reason: 'downgrade' | 'signature' | undefined;
    if (plan.change === 'downgrade') reason = 'downgrade';
    else {
      step('카카오톡을 설치하는 중');
      const r = await target.install(prepared.parts);
      if (!r.ok) {
        // 설치된 카카오톡이 있을 때만 지우고 다시 설치하면 될 수 있다
        if (plan.installed && DOWNGRADE_FAILURE.test(r.out))
          reason = 'downgrade';
        else if (plan.installed && SIGNATURE_FAILURE.test(r.out))
          reason = 'signature';
        else fail(`설치에 실패했습니다: ${r.out}`);
      }
    }
    if (reason) {
      if (!options.reinstall) return { result: 'needsReinstall', reason, plan };
      await reinstall(target, prepared.parts, step);
    }
    if (!(await installedKakao(target)))
      fail('설치를 마쳤지만 카카오톡을 찾을 수 없습니다.');
    return { result: reason ? 'reinstalled' : 'installed', plan };
  } finally {
    await prepared.cleanup();
  }
}

/** CLI 의 install-kakao: 바뀌는 것을 알리고 설치한다. 지우고 다시 설치해야 하면 --yes(yes)가 있어야 한다 */
export async function installKakaoCli(
  target: KakaoTarget,
  files: readonly string[],
  yes: boolean,
  out: (line: string) => void
): Promise<void> {
  const r = await installKakaoApks(target, files, {
    reinstall: yes,
    onPlan: (plan) => {
      out(describePlan(plan));
    },
  });
  if (r.result === 'needsReinstall')
    fail(
      `${reinstallReason(r.reason, r.plan)} ${REINSTALL_WARNING} 계속하려면 --yes를 붙이세요.`,
      'input'
    );
  if (r.result === 'reinstalled')
    out(
      "카카오톡을 다시 설치했습니다. 'iris-box screen'으로 화면을 열어 다시 로그인하세요."
    );
}
