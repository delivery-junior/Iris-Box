// 카카오톡 설치·버전 바꾸기의 공통 흐름 (kakao/install.ts): 버전 비교, 덮어 설치, 지우고 다시 설치(확인), Iris-EX 멈추기.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, it, onTestFinished } from 'vitest';
import { fakeKakaoApk } from '@iris-box/testkit';
import type { KakaoApkPlan } from '../../src/api/driver.ts';
import type { ApkPart } from '../../src/driver/kakao/bundle.ts';
import {
  describePlan,
  deviceProfile,
  inspectKakao,
  installedKakao,
  installKakaoApks,
  installKakaoCli,
  reinstallReason,
  type KakaoTarget,
  type ShellResult,
} from '../../src/driver/kakao/install.ts';
import { isIrisBoxError } from '../../src/index.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kakao-install-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
});

function apk(code: number, name: string, file = 'k.apk'): string {
  const path = join(dir, file);
  writeFileSync(path, fakeKakaoApk(code, name));
  return path;
}

const ok = (out = ''): ShellResult => ({ ok: true, out, err: '' });
const dumpsys = (code: number, name: string) =>
  ok(`    versionCode=${code} minSdk=28 targetSdk=34\n    versionName=${name}`);

interface FakeTarget extends KakaoTarget {
  shells: string[];
  installs: ApkPart[][];
}

/**
 * 가짜 안드로이드. installed 는 설치된 카카오톡(없으면 null). install 은 차례로 답한다 (모자라면 성공).
 * 성공한 설치는 그 파일의 버전을 설치된 것으로 바꾼다.
 */
function target(
  options: {
    installed?: [number, string] | null;
    installs?: { ok: boolean; out: string }[];
    iris?: string;
    uninstall?: ShellResult;
    /** 설치 뒤에도 카카오톡이 보이지 않게 */
    vanish?: boolean;
    sh?: (command: string) => ShellResult | undefined;
  } = {}
): FakeTarget {
  let installed = options.installed ?? null;
  const answers = [...(options.installs ?? [])];
  const t: FakeTarget = {
    shells: [],
    installs: [],
    async sh(command) {
      t.shells.push(command);
      const custom = options.sh?.(command);
      if (custom) return custom;
      if (command.startsWith('getprop ro.product'))
        return ok('arm64-v8a\n240\nko-KR');
      if (command.startsWith('dumpsys'))
        return installed ? dumpsys(...installed) : ok('');
      if (command === 'getprop init.svc.iris-ex')
        return ok(options.iris ?? 'running');
      if (command.startsWith('pm uninstall')) {
        const r = options.uninstall ?? ok('Success');
        if (r.out.includes('Success')) installed = null;
        return r;
      }
      return ok();
    },
    async install(parts) {
      t.installs.push([...parts]);
      const r = answers.shift() ?? { ok: true, out: 'Success' };
      if (r.ok && !options.vanish) installed = [1, 'x'];
      return r;
    },
  };
  return t;
}

async function rejects(
  p: Promise<unknown>,
  code: string,
  message: RegExp | string
) {
  await assert.rejects(p, (e) => {
    assert.ok(isIrisBoxError(e));
    assert.equal(e.code, code);
    if (typeof message === 'string') assert.equal(e.message, message);
    else assert.match(e.message, message);
    return true;
  });
}

const IRIS_STOP = 'setprop ctl.stop iris-ex';
const IRIS_START = 'setprop ctl.start iris-ex';
const UNINSTALL = 'pm uninstall com.kakao.talk';

describe('기기·설치된 버전 읽기', () => {
  it('deviceProfile: CPU 목록 · 밀도 · 언어, 모르면 빈 값', async () => {
    const answer = (out: string) => deviceProfile({ sh: async () => ok(out) });
    assert.deepEqual(await answer('x86_64,arm64-v8a\n320\nja-JP'), {
      abis: ['x86_64', 'arm64-v8a'],
      density: 320,
      languages: ['ja'],
    });
    assert.deepEqual(await answer(''), {
      abis: [],
      density: 0,
      languages: [],
    });
    assert.deepEqual(await answer('arm64-v8a\nabc\n'), {
      abis: ['arm64-v8a'],
      density: 0,
      languages: [],
    });
  });

  it('installedKakao: dumpsys 의 versionCode · versionName, 없으면 null', async () => {
    const answer = (out: string) => installedKakao({ sh: async () => ok(out) });
    assert.deepEqual(await answer(dumpsys(11_050_000, '11.5.0').out), {
      versionCode: 11_050_000,
      versionName: '11.5.0',
    });
    assert.deepEqual(await answer('versionCode=5'), {
      versionCode: 5,
      versionName: '',
    });
    assert.equal(await answer('Unable to find package: com.kakao.talk'), null);
  });
});

describe('installKakaoApks', () => {
  it('처음 설치: 덮어 설치 한 번, Iris-EX는 그대로', async () => {
    const t = target();
    const steps: string[] = [];
    const plans: KakaoApkPlan[] = [];
    const r = await installKakaoApks(t, [apk(11_040_200, '11.4.2')], {
      onStep: (m) => steps.push(m),
      onPlan: (p) => plans.push(p),
    });
    assert.equal(r.result, 'installed');
    assert.deepEqual(r.plan, {
      format: 'apk',
      file: { versionName: '11.4.2', versionCode: 11_040_200 },
      installed: null,
      change: 'install',
      parts: ['k.apk'],
      skipped: [],
    });
    assert.deepEqual(plans, [r.plan]);
    assert.deepEqual(steps, [
      '설치 파일을 확인하는 중',
      '카카오톡을 설치하는 중',
    ]);
    assert.equal(t.installs.length, 1);
    assert.ok(!t.shells.includes(IRIS_STOP));
    assert.ok(!t.shells.includes(UNINSTALL));
  });

  it('새 버전·같은 버전: 덮어 설치 (데이터 유지)', async () => {
    for (const [installed, change] of [
      [11_000_000, 'upgrade'],
      [11_040_200, 'same'],
    ] as const) {
      const t = target({ installed: [installed, 'old'] });
      const r = await installKakaoApks(t, [apk(11_040_200, '11.4.2')]);
      assert.equal(r.result, 'installed');
      assert.equal(r.plan.change, change);
      assert.ok(!t.shells.includes(UNINSTALL));
    }
  });

  it('낮은 버전: 허락이 없으면 아무것도 바꾸지 않고 needsReinstall', async () => {
    const t = target({ installed: [11_050_000, '11.5.0'] });
    const r = await installKakaoApks(t, [apk(11_040_200, '11.4.2')]);
    assert.deepEqual(
      { result: r.result, reason: 'reason' in r ? r.reason : undefined },
      { result: 'needsReinstall', reason: 'downgrade' }
    );
    assert.equal(r.plan.change, 'downgrade');
    assert.equal(t.installs.length, 0);
    assert.ok(!t.shells.includes(UNINSTALL));
  });

  it('낮은 버전 + 허락: Iris-EX를 멈추고 지운 뒤 다시 설치, Iris-EX를 다시 띄운다', async () => {
    const t = target({ installed: [11_050_000, '11.5.0'] });
    const steps: string[] = [];
    const r = await installKakaoApks(t, [apk(11_040_200, '11.4.2')], {
      reinstall: true,
      onStep: (m) => steps.push(m),
    });
    assert.equal(r.result, 'reinstalled');
    assert.equal(t.installs.length, 1, '덮어 설치는 해 보지 않는다');
    const order = t.shells.filter((c) =>
      [IRIS_STOP, UNINSTALL, IRIS_START].includes(c)
    );
    assert.deepEqual(order, [IRIS_STOP, UNINSTALL, IRIS_START]);
    assert.ok(t.shells.indexOf(UNINSTALL) < t.shells.lastIndexOf(IRIS_START));
    assert.deepEqual(steps, [
      '설치 파일을 확인하는 중',
      'Iris-EX를 중지하고 카카오톡을 삭제하는 중',
      '카카오톡을 다시 설치하는 중',
    ]);
  });

  it('Iris-EX가 실행 중이 아니었으면 멈추거나 띄우지 않는다', async () => {
    const t = target({ installed: [11_050_000, '11.5.0'], iris: 'stopped' });
    await installKakaoApks(t, [apk(1, '1')], { reinstall: true });
    assert.ok(!t.shells.includes(IRIS_STOP));
    assert.ok(!t.shells.includes(IRIS_START));
    assert.ok(t.shells.includes(UNINSTALL));
  });

  it('서명이 달라 덮어 설치가 거절되면: needsReinstall, 허락이 있으면 지우고 다시 설치', async () => {
    const failure = {
      ok: false,
      out: 'Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.kakao.talk signatures do not match newer version; ignoring!]',
    };
    const asked = target({
      installed: [11_000_000, '11.0.0'],
      installs: [failure],
    });
    const r = await installKakaoApks(asked, [apk(11_040_200, '11.4.2')]);
    assert.deepEqual(
      [r.result, 'reason' in r ? r.reason : undefined],
      ['needsReinstall', 'signature']
    );
    assert.ok(!asked.shells.includes(UNINSTALL));

    const allowed = target({
      installed: [11_000_000, '11.0.0'],
      installs: [failure],
    });
    const done = await installKakaoApks(allowed, [apk(11_040_200, '11.4.2')], {
      reinstall: true,
    });
    assert.equal(done.result, 'reinstalled');
    assert.equal(allowed.installs.length, 2);
    // pm 이 낮은 버전이라고 거절한 경우 (같은 versionCode 등 파일로는 알 수 없던 경우)
    const downgrade = target({
      installed: [5, '0.5'],
      installs: [
        { ok: false, out: 'Failure [INSTALL_FAILED_VERSION_DOWNGRADE]' },
      ],
    });
    const d = await installKakaoApks(downgrade, [apk(5, '0.5')]);
    assert.equal('reason' in d ? d.reason : undefined, 'downgrade');
  });

  it('설치 실패: 설치된 것이 없거나 다른 까닭이면 pm 의 글을 보여 준다', async () => {
    const fresh = target({
      installs: [
        { ok: false, out: 'Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE]' },
      ],
    });
    await rejects(
      installKakaoApks(fresh, [apk(1, '1')]),
      'runtime',
      '설치에 실패했습니다: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE]'
    );
    const other = target({
      installed: [1, '1'],
      installs: [
        { ok: false, out: 'Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]' },
      ],
    });
    await rejects(
      installKakaoApks(other, [apk(2, '2')], { reinstall: true }),
      'runtime',
      /INSUFFICIENT_STORAGE/
    );
    assert.ok(!other.shells.includes(UNINSTALL));
  });

  it('지우기·다시 설치가 실패해도 Iris-EX는 다시 띄운다', async () => {
    const cases: [Parameters<typeof target>[0], string][] = [
      [
        {
          uninstall: {
            ok: false,
            out: 'Failure [DELETE_FAILED_INTERNAL_ERROR]',
            err: '',
          },
        },
        '카카오톡을 삭제하지 못했습니다: Failure [DELETE_FAILED_INTERNAL_ERROR]',
      ],
      [
        { uninstall: { ok: false, out: '', err: 'pm: not found' } },
        '카카오톡을 삭제하지 못했습니다: pm: not found',
      ],
      [
        { uninstall: { ok: false, out: '', err: '' } },
        '카카오톡을 삭제하지 못했습니다: 알 수 없는 오류',
      ],
      [
        {
          installs: [
            { ok: false, out: 'Failure [INSTALL_FAILED_INVALID_APK]' },
          ],
        },
        '카카오톡을 삭제했지만 다시 설치하지 못했습니다: Failure [INSTALL_FAILED_INVALID_APK]. 다른 설치 파일로 다시 시도하세요.',
      ],
    ];
    for (const [over, message] of cases) {
      const t = target({ installed: [9, '9'], ...over });
      await rejects(
        installKakaoApks(t, [apk(1, '1')], { reinstall: true }),
        'runtime',
        message
      );
      assert.equal(t.shells.at(-1), IRIS_START);
    }
  });

  it('설치를 마쳤는데 카카오톡이 보이지 않으면 실패', async () => {
    await rejects(
      installKakaoApks(target({ vanish: true }), [apk(1, '1')]),
      'runtime',
      '설치를 마쳤지만 카카오톡을 찾을 수 없습니다.'
    );
  });

  it('파일이 없으면 input 오류, 읽는 중 실패하면 임시 폴더를 지운다', async () => {
    await rejects(
      installKakaoApks(target(), []),
      'input',
      '카카오톡 설치 파일을 지정하세요. 예: iris-box install-kakao KakaoTalk.apk'
    );
    const broken = target({
      sh: (c) => {
        if (c.startsWith('dumpsys')) throw new Error('agent gone');
        return undefined;
      },
    });
    await assert.rejects(installKakaoApks(broken, [apk(1, '1')]), /agent gone/);
  });
});

describe('inspectKakao · 안내 문구', () => {
  it('inspectKakao: 설치하지 않고 계획만', async () => {
    const t = target({ installed: [11_050_000, '11.5.0'] });
    const plan = await inspectKakao(t, [apk(11_040_200, '11.4.2')]);
    assert.equal(plan.change, 'downgrade');
    assert.deepEqual(plan.installed, {
      versionCode: 11_050_000,
      versionName: '11.5.0',
    });
    assert.equal(t.installs.length, 0);
  });

  it('describePlan · reinstallReason', () => {
    const plan = (
      change: KakaoApkPlan['change'],
      installed: KakaoApkPlan['installed'] = {
        versionName: '11.5.0',
        versionCode: 2,
      }
    ): KakaoApkPlan => ({
      format: 'apk',
      file: { versionName: '11.4.2', versionCode: 1 },
      installed,
      change,
      parts: [],
      skipped: [],
    });
    assert.equal(
      describePlan(plan('install', null)),
      '카카오톡 11.4.2 (1)을(를) 설치합니다.'
    );
    assert.equal(
      describePlan(plan('same')),
      '설치된 카카오톡과 같은 버전 11.4.2 (1)을(를) 다시 설치합니다. 데이터는 유지됩니다.'
    );
    assert.equal(
      describePlan(plan('upgrade')),
      '카카오톡을 11.5.0 (2)에서 11.4.2 (1)(으)로 업데이트합니다. 데이터는 유지됩니다.'
    );
    assert.equal(
      describePlan(plan('downgrade')),
      '카카오톡을 11.5.0 (2)에서 이전 버전 11.4.2 (1)(으)로 변경합니다. 삭제한 뒤 다시 설치해야 합니다.'
    );
    assert.equal(
      describePlan({
        ...plan('install', null),
        file: { versionName: '', versionCode: 7 },
      }),
      '카카오톡 7을(를) 설치합니다.'
    );
    assert.equal(
      reinstallReason('downgrade', plan('downgrade')),
      '설치된 카카오톡(11.5.0)보다 낮은 버전(11.4.2)은 덮어 설치할 수 없습니다.'
    );
    assert.equal(
      reinstallReason('signature', plan('upgrade')),
      '설치된 카카오톡과 서명이 달라 덮어 설치할 수 없습니다.'
    );
  });
});

describe('installKakaoCli', () => {
  it('바뀌는 것을 알리고 설치한다', async () => {
    const out: string[] = [];
    await installKakaoCli(
      target({ installed: [1, '1.0'] }),
      [apk(11_040_200, '11.4.2')],
      false,
      (l) => out.push(l)
    );
    assert.deepEqual(out, [
      '카카오톡을 1.0 (1)에서 11.4.2 (11040200)(으)로 업데이트합니다. 데이터는 유지됩니다.',
    ]);
  });

  it('지우고 다시 설치해야 하면 --yes 가 있어야 하고, 하고 나면 다시 로그인을 안내한다', async () => {
    const out: string[] = [];
    await rejects(
      installKakaoCli(
        target({ installed: [11_050_000, '11.5.0'] }),
        [apk(11_040_200, '11.4.2')],
        false,
        (l) => out.push(l)
      ),
      'input',
      '설치된 카카오톡(11.5.0)보다 낮은 버전(11.4.2)은 덮어 설치할 수 없습니다. 카카오톡을 삭제하고 다시 설치합니다. 카카오톡 데이터가 지워져 다시 로그인해야 합니다. 계속하려면 --yes를 붙이세요.'
    );
    out.length = 0;
    await installKakaoCli(
      target({ installed: [11_050_000, '11.5.0'] }),
      [apk(11_040_200, '11.4.2')],
      true,
      (l) => out.push(l)
    );
    assert.equal(
      out.at(-1),
      "카카오톡을 다시 설치했습니다. 'iris-box screen'으로 화면을 열어 다시 로그인하세요."
    );
  });
});
