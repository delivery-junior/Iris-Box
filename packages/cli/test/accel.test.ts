import { it } from 'vitest';
// iris-box accel [enable] — 가상화 가속 상태와 Windows 에서 켜기. 진짜 PowerShell·UAC 는 부르지 않는다 (가짜 System 의 capture).
import assert from 'node:assert/strict';
import { WHPX_ENABLE_COMMAND, WHPX_PROBE_SCRIPT } from '@iris-box/core/driver';
import { main } from './helpers.ts';
import { ACCEL_WHERE } from '../src/commands.ts';
import { bad, ok, vmSys, writeConfig } from './helpers.ts';

/** Windows: 묻기에는 probe 를, 켜기(관리자 PowerShell)에는 enable 을 답한다 */
function windows(probe: string, enable = ok('')) {
  return vmSys({
    platform: 'win32',
    capture: (cmd, args) =>
      cmd !== 'powershell.exe'
        ? null
        : args.at(-1) === WHPX_PROBE_SCRIPT
          ? ok(probe)
          : enable,
  });
}

it('accel: 쓸 수 있으면 0과 한 줄', async () => {
  const sys = vmSys();
  assert.equal(await main(['accel'], sys), 0);
  assert.deepEqual(sys.lines.out, ['[정상] 가상화 가속: KVM']);
});

it('accel: Windows에서 꺼져 있으면 1 — 켜는 명령과, 손으로 할 때 어디서 무엇을 붙여 넣는지', async () => {
  const sys = windows('2 True True');
  assert.equal(await main(['accel'], sys), 1);
  const out = sys.lines.out;
  assert.equal(out[0], '[실패] 가상화 가속: Windows 하이퍼바이저 플랫폼(WHPX)');
  assert.match(out[1]!, /꺼져 있습니다/);
  assert.match(out[2]!, /iris-box accel enable.*관리자 권한 창/);
  assert.equal(out[3], ACCEL_WHERE['powershell-admin']);
  assert.match(out[3]!, /시작 → "PowerShell" 검색 → "관리자 권한으로 실행"/);
  assert.equal(out[4], `  ${WHPX_ENABLE_COMMAND}`);
  // 묻기만 했다 (켜기 스크립트는 부르지 않았다)
  assert.equal(sys.calls.filter((c) => c.cmd === 'powershell.exe').length, 1);
});

it('accel: Linux에서 /dev/kvm 권한이 없으면 터미널 명령, 설정이 tcg를 고르면 주의와 느림', async () => {
  const denied = vmSys({ kvm: 'denied' });
  assert.equal(await main(['accel'], denied), 1);
  assert.equal(denied.lines.out.at(-2), ACCEL_WHERE.terminal);
  assert.equal(denied.lines.out.at(-1), '  sudo usermod -aG kvm $USER');

  const tcg = vmSys({ kvm: 'none' });
  writeConfig(tcg, 'IRIS_BOX_VM_ACCEL=tcg\n');
  assert.equal(await main(['accel'], tcg), 0);
  assert.equal(
    tcg.lines.out[0],
    '[주의] 가상화 가속: KVM (가속 없음, 매우 느림)'
  );
});

it('accel enable: UAC 창을 띄워 켜고, 다시 시작하라고 알린다', async () => {
  const sys = windows('2 True True');
  assert.equal(await main(['accel', 'enable'], sys), 0);
  assert.match(sys.lines.out[0]!, /관리자 권한 창\(UAC\)이 뜨면 "예"/);
  assert.match(sys.lines.out[1]!, /^가속을 켰습니다\. 컴퓨터를 다시 시작해야/);
  const scripts = sys.calls
    .filter((c) => c.cmd === 'powershell.exe')
    .map((c) => c.args!.at(-1)!);
  assert.equal(scripts.length, 2);
  assert.match(scripts[1]!, /-Verb RunAs/);

  const already = windows('1 True False');
  assert.equal(await main(['accel', 'enable'], already), 0);
  assert.equal(
    already.lines.out[1],
    '이미 사용할 수 있습니다. 따로 할 일이 없습니다.'
  );
});

it('accel enable: 거절·실패는 오류 한 줄 (손으로 할 명령 포함), 알 수 없는 하위 명령도 오류', async () => {
  const refused = windows('2 True True', bad('', 'iris-box:uac-declined'));
  assert.equal(await main(['accel', 'enable'], refused), 1);
  assert.match(
    refused.lines.err[0]!,
    /^오류: 관리자 권한 창\(UAC\)에서 "예"를 누르지 않아.*Enable-WindowsOptionalFeature/
  );
  // Linux·macOS 에는 켤 것이 없다 — UAC 안내 없이 상태만
  const linux = vmSys();
  assert.equal(await main(['accel', 'enable'], linux), 0);
  assert.deepEqual(linux.lines.out, [
    '이미 사용할 수 있습니다. 따로 할 일이 없습니다.',
  ]);
  const odd = vmSys();
  assert.equal(await main(['accel', 'on'], odd), 1);
  assert.match(odd.lines.err[0]!, /알 수 없는 accel 명령입니다: on/);
});
