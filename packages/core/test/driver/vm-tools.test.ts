import { fakePorts } from '@iris-box/testkit';
import { it } from 'vitest';
// QEMU·게스트 이미지를 어디서 쓰는지와, 없으면 받는 흐름 (driver/vm/tools.ts). 가속은 vm-accel.test.ts.
// 받기 자체(해시 확인·압축 풀기)는 test/artifacts 가 확인한다. 여기서는 가짜 저장소를 꽂아 "언제 받고, 받은 것을 쓰는가"를 본다.
// 마지막 하나만 진짜 저장소 + 127.0.0.1 서버로 QEMU 묶음 모양(bin/…)이 풀리는지 본다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type {
  ArtifactId,
  ArtifactState,
  CaptureResult,
} from '../../src/index.ts';
import {
  GUEST_ARTIFACTS,
  QEMU_ARTIFACTS,
  QEMU_BUILD,
  createArtifactStore,
  type ArtifactEntry,
  type LocalArtifactStore,
} from '../../src/artifacts/index.ts';
import type { Progress } from '../../src/api/driver.ts';
import { createVmDriver, createVmRuntime } from '../../src/driver/index.ts';
import { HVF_ENTITLEMENT, qemuVersion } from '../../src/driver/vm/tools.ts';
import type { VmSysOptions } from '@iris-box/testkit';
import { fakeServer, serveBytes, tar } from '../artifacts/fixtures.ts';
import {
  bad,
  execAgent,
  isCli,
  missing,
  ok,
  vmSys,
  writeConfig,
} from './helpers.ts';

const CONFIG = { IRIS_TOKEN: 'secret-token' };
const SHA = 'a'.repeat(64);

/** 릴리스를 공개한 뒤처럼 해시가 정해진 항목 */
const pinned = (entry: ArtifactEntry, bytes = 50 * 1024 * 1024) => ({
  ...entry,
  sha256: SHA,
  bytes,
});
const qemuFor = (platform: string, arch: string) =>
  pinned(
    QEMU_ARTIFACTS.find((e) => e.platform === platform && e.arch === arch)!
  );
const guestFor = (arch: string) =>
  pinned(
    GUEST_ARTIFACTS.find((e) => e.arch === arch)!,
    90 * 1024 * 1024
  );

interface FakeStore extends LocalArtifactStore {
  installs: ArtifactId[];
}

/**
 * 가짜 저장소: entries 만 "이 컴퓨터용"으로 준다. install 은 진행을 두 번 알리고 base/<id> 폴더를 설치된 것으로 표시한다.
 * keep=false 이면 설치해도 설치된 것으로 표시하지 않는다 (받았는데 찾지 못하는 경우).
 */
function fakeStore(
  base: string,
  entries: ArtifactEntry[],
  { installed = [] as ArtifactId[], keep = true, files = true } = {}
): FakeStore {
  const done = new Set(installed);
  const folder = (id: ArtifactId) => join(base, 'store', id);
  const fill = (id: ArtifactId) => {
    mkdirSync(folder(id), { recursive: true });
    if (id === 'guest-image' && files)
      for (const f of ['vmlinuz', 'initramfs', 'rootfs.qcow2'])
        writeFileSync(join(folder(id), f), f);
  };
  for (const id of installed) fill(id);
  const entry = (id: ArtifactId) => entries.find((e) => e.id === id);
  const stateSync = (id: ArtifactId): ArtifactState =>
    done.has(id)
      ? { id, installed: true, version: entry(id)!.version, path: folder(id) }
      : { id, installed: false };
  const store: FakeStore = {
    installs: [],
    required: () => entries,
    entry,
    stateSync,
    state: async (id) => stateSync(id),
    async install(spec, onProgress) {
      store.installs.push(spec.id);
      // 전체 크기를 모르는 알림, 반, 반을 겨우 넘김(10% 가 안 되어 줄을 더 쓰지 않음), 끝
      onProgress?.(0, 0);
      onProgress?.(spec.bytes / 2, spec.bytes);
      onProgress?.(spec.bytes / 2 + 1, spec.bytes);
      onProgress?.(spec.bytes, spec.bytes);
      fill(spec.id);
      if (keep) done.add(spec.id);
      return stateSync(spec.id);
    },
    remove: async () => {},
  };
  return store;
}

function make(
  opts: VmSysOptions = {},
  storeOf: (base: string) => LocalArtifactStore = (base) => fakeStore(base, [])
) {
  const sys = vmSys(opts);
  const store = storeOf(sys.base);
  return {
    sys,
    store: store as FakeStore,
    driver: createVmDriver(sys, sys.home, {
      artifacts: store,
      pingTimeoutMs: 5,
      ports: fakePorts(),
    }),
  };
}

const check = async (
  driver: ReturnType<typeof createVmDriver>,
  title: string,
  config = {}
) => (await driver.detect(config)).find((c) => c.title === title)!;

it('qemuVersion: `QEMU emulator version 8.2.2 (…)`의 앞 두 자리', () => {
  assert.deepEqual(
    qemuVersion('QEMU emulator version 8.2.2 (Debian 1:8.2.2+ds)'),
    [8, 2]
  );
  assert.deepEqual(qemuVersion('qemu-img version 11.1.4'), [11, 1]);
  assert.equal(qemuVersion('true'), null);
});

it('이미 설치된 QEMU는 목록에 이 컴퓨터용이 없을 때만, 8.2 이상일 때만 쓴다 (판을 읽지 못하면 막지 않는다)', async () => {
  const version = (line: string) => (_cmd: string, args: readonly string[]) =>
    args[0] === '--version' ? ok(line) : null;
  for (const [line, level] of [
    ['QEMU emulator version 7.2.0', 'fail'],
    ['QEMU emulator version 8.1.5', 'fail'],
    ['QEMU emulator version 8.2.0', 'ok'],
    ['QEMU emulator version 10.0.0', 'ok'],
    ['some qemu build', 'ok'],
  ] as const) {
    const qemu = await check(make({ capture: version(line) }).driver, 'QEMU');
    assert.equal(qemu.level, level, line);
    if (level === 'fail')
      assert.match(
        qemu.detail,
        /설치된 QEMU가 너무 오래되었습니다 \(QEMU emulator version .*, 8\.2 이상 필요\)\. QEMU를 설치하세요/
      );
  }
});

it('macOS·Windows에는 QEMU를 손으로 설치하라는 안내를 하지 않는다', async () => {
  const none = (cmd: string) =>
    cmd.includes('qemu') ? missing() : cmd === 'sysctl' ? ok('1') : null;
  for (const platform of ['darwin', 'win32'] as const) {
    const qemu = await check(
      make({ platform, arch: 'x64', capture: none }).driver,
      'QEMU'
    );
    assert.equal(qemu.level, 'fail');
    assert.match(qemu.detail, /다운로드가 아직 포함되어 있지 않습니다/);
    assert.doesNotMatch(qemu.detail, /brew|winget|설치하세요/);
  }
});

it('IRIS_BOX_VM_QEMU_DIR: 그 폴더(또는 그 아래 bin/)의 QEMU만 쓴다', async () => {
  const dir = '/opt/my-qemu';
  const only = (allowed: string[]) => (cmd: string, args: readonly string[]) =>
    args[0] === '--version'
      ? allowed.includes(cmd)
        ? ok(`${cmd} version 9.0.0`)
        : missing()
      : null;
  const inBin = make({
    capture: only([
      join(dir, 'bin', 'qemu-system-x86_64'),
      join(dir, 'bin', 'qemu-img'),
    ]),
  });
  const cfg = { ...CONFIG, IRIS_BOX_VM_QEMU_DIR: dir };
  assert.equal(
    (await check(inBin.driver, 'QEMU', cfg)).detail,
    `${join(dir, 'bin', 'qemu-system-x86_64')} version 9.0.0`
  );
  await inBin.driver.prepare(cfg);
  assert.ok(
    inBin.sys.calls.some((c) => c.cmd === join(dir, 'bin', 'qemu-img'))
  );

  const flat = make({
    capture: only([join(dir, 'qemu-system-x86_64'), join(dir, 'qemu-img')]),
  });
  assert.equal((await check(flat.driver, 'QEMU', cfg)).level, 'ok');

  const noImg = make({ capture: only([join(dir, 'qemu-system-x86_64')]) });
  assert.equal(
    (await check(noImg.driver, 'QEMU', cfg)).detail,
    `IRIS_BOX_VM_QEMU_DIR(${dir})에서 qemu-img을(를) 실행하지 못했습니다.`
  );
  const nothing = make({ capture: only([]) });
  assert.match(
    (await check(nothing.driver, 'QEMU', cfg)).detail,
    /에서 qemu-system-x86_64을\(를\)/
  );
  await assert.rejects(
    nothing.driver.prepare(cfg),
    isCli(/IRIS_BOX_VM_QEMU_DIR/)
  );
});

it('목록에 이 컴퓨터용 QEMU가 있으면: 점검은 "처음 시작할 때 받습니다", 준비가 받고(진행 표시), 켜기는 받은 것을 쓴다', async () => {
  const qemu = qemuFor('linux', 'x64');
  const { sys, store, driver } = make({}, (base) => fakeStore(base, [qemu]));
  const line = await check(driver, 'QEMU');
  assert.equal(line.level, 'ok');
  assert.equal(
    line.detail,
    `처음 시작할 때 Iris-Box가 다운로드합니다: QEMU ${qemu.version} (50 MB, GPL-2.0-only, 소스: ${qemu.sourceUrl})`
  );
  // 받기 전에는 켜지 않는다 (받기는 prepare 가)
  await assert.rejects(
    driver.start(CONFIG),
    isCli(/QEMU를 아직 다운로드하지 않았습니다/)
  );
  // 백업도 받지 않고 멈춘다 (qemu-img 만 쓰는 일에 QEMU 를 내려받지 않는다)
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(join(sys.vmDir, 'data.qcow2'), 'DATA-DISK');
  await assert.rejects(
    driver.backup(CONFIG, join(sys.base, 'b.tar')),
    isCli(/QEMU를 아직 다운로드하지 않았습니다/)
  );
  assert.deepEqual(store.installs, []);

  const progress: Progress[] = [];
  await driver.prepare(CONFIG, (p) => progress.push(p));
  assert.deepEqual(store.installs, ['qemu']);
  assert.deepEqual(
    progress.map((p) => [p.step, p.fraction]),
    [
      ['download-qemu', 0],
      ['download-qemu', 0.5],
      ['download-qemu', 0.5 + 1 / qemu.bytes],
      ['download-qemu', 1],
    ]
  );
  assert.match(
    progress[0]!.message,
    /QEMU .*을\(를\) 다운로드하는 중 \(50 MB\)/
  );
  assert.deepEqual(sys.lines.out.slice(0, 3), [
    `QEMU ${qemu.version}을(를) 다운로드하는 중 (50 MB): ${qemu.url}`,
    '  50%',
    '  100%',
  ]);
  const bundle = join(sys.base, 'store', 'qemu');
  assert.ok(sys.calls.some((c) => c.cmd === join(bundle, 'bin', 'qemu-img')));
  assert.equal(
    (await check(driver, 'QEMU')).detail,
    `${join(bundle, 'bin', 'qemu-system-x86_64')} version 8.2.2`
  );
  // 두 번째 준비는 다시 받지 않는다
  await driver.prepare(CONFIG);
  assert.deepEqual(store.installs, ['qemu']);

  const started = make({ agent: execAgent(() => ({})) }, (base) =>
    fakeStore(base, [qemu], { installed: ['qemu'] })
  );
  await started.driver.prepare(CONFIG);
  assert.equal(await started.driver.start(CONFIG), true);
  assert.equal(
    started.sys.calls.find((c) => c.kind === 'spawn')!.cmd,
    join(started.sys.base, 'store', 'qemu', 'bin', 'qemu-system-x86_64')
  );
});

it('다운로드한 QEMU가 실행되지 않으면 지우고 다시 받으라고 한다. 받았는데도 찾지 못하면 오류', async () => {
  const qemu = qemuFor('linux', 'x64');
  const broken = make(
    {
      capture: (cmd) =>
        cmd.includes('store') ? bad('exec format error') : null,
    },
    (base) => fakeStore(base, [qemu], { installed: ['qemu'] })
  );
  assert.match(
    (await check(broken.driver, 'QEMU')).detail,
    /다운로드한 QEMU\(.*store.*qemu\)의 qemu-system-x86_64이\(가\) 실행되지 않습니다\. .*다시 다운로드하세요/
  );
  const lost = make({}, (base) => fakeStore(base, [qemu], { keep: false }));
  await assert.rejects(
    lost.driver.prepare(CONFIG),
    isCli(/^QEMU를 다운로드했지만 찾지 못했습니다\.$/)
  );
});

it('가속 상태(macOS): 다운로드한 QEMU에 권한 서명이 없으면 resign — 읽기만 하고 서명은 시작할 때 한다', async () => {
  const qemu = qemuFor('darwin', 'arm64');
  const darwin = (
    codesign: (args: readonly string[]) => CaptureResult | null,
    sysctl = '1'
  ) =>
    make(
      {
        platform: 'darwin',
        arch: 'arm64',
        capture: (cmd, args) =>
          cmd === 'sysctl'
            ? ok(sysctl)
            : cmd === 'codesign'
              ? codesign(args)
              : null,
      },
      (base) => fakeStore(base, [qemu], { installed: ['qemu'] })
    );
  const entitled = ok(`<key>${HVF_ENTITLEMENT}</key><true/>`);

  const fine = darwin(() => entitled);
  assert.equal((await fine.driver.acceleratorStatus({})).resign, undefined);
  assert.equal(fine.sys.calls.filter((c) => c.cmd === 'codesign').length, 2);

  for (const codesign of [
    () => ok(''),
    (args: readonly string[]) =>
      args[0] === '--verify' ? bad('invalid signature') : entitled,
  ]) {
    const { sys, driver } = darwin(codesign);
    const s = await driver.acceleratorStatus({});
    assert.equal(s.resign, true);
    assert.equal(s.available, true);
    assert.match(s.detail, /자동으로 다시 서명합니다/);
    assert.equal(
      sys.calls.some((c) => c.cmd === 'codesign' && c.args?.[0] === '--force'),
      false
    );
  }

  // 쓸 수 없는 Mac 이면 서명을 보지 않는다
  const off = darwin(() => entitled, '0');
  assert.equal((await off.driver.acceleratorStatus({})).available, false);
  assert.equal(
    off.sys.calls.some((c) => c.cmd === 'codesign'),
    false
  );
  // 이미 설치된(Homebrew 등) QEMU 는 서명을 보지 않는다
  const brew = make({
    platform: 'darwin',
    arch: 'arm64',
    capture: (cmd) => (cmd === 'sysctl' ? ok('1') : null),
  });
  assert.equal((await brew.driver.acceleratorStatus({})).resign, undefined);
  assert.equal(
    brew.sys.calls.some((c) => c.cmd === 'codesign'),
    false
  );
  // Linux 는 서명을 보지 않는다
  assert.equal((await make().driver.acceleratorStatus({})).reason, 'ready');
});

it('macOS: 다운로드한 QEMU에 하이퍼바이저 권한이 있는지 codesign으로 보고, 없으면 임시 서명으로 넣는다', async () => {
  const qemu = qemuFor('darwin', 'arm64');
  const exe = (base: string) =>
    join(base, 'store', 'qemu', 'bin', 'qemu-system-aarch64');
  // 다시 서명할 때 넘긴 권한 파일의 내용을 그 자리에서 읽어 둔다 (끝나면 지워진다)
  const plists: { path: string; text: string }[] = [];
  const signing =
    (answers: CaptureResult[]) => (cmd: string, args: readonly string[]) => {
      if (cmd === 'sysctl') return ok('1');
      if (cmd !== 'codesign') return null;
      if (args[0] === '--force')
        plists.push({
          path: args[4] as string,
          text: readFileSync(args[4] as string, 'utf8'),
        });
      return answers.shift()!;
    };
  const entitled = ok(
    `<plist><dict><key>${HVF_ENTITLEMENT}</key>\n  <true/></dict></plist>`
  );
  const verified = ok('');

  const good = make(
    {
      platform: 'darwin',
      arch: 'arm64',
      capture: signing([entitled, verified]),
    },
    (base) => fakeStore(base, [qemu], { installed: ['qemu'] })
  );
  await good.driver.prepare(CONFIG);
  const codesign = good.sys.calls.filter((c) => c.cmd === 'codesign');
  assert.deepEqual(
    codesign.map((c) => c.args),
    [
      ['-d', '--entitlements', '-', '--xml', exe(good.sys.base)],
      ['--verify', exe(good.sys.base)],
    ]
  );

  // 권한이 없음 → 다시 서명 → 다시 확인 (stderr 에 나와도 된다)
  const resign = make(
    {
      platform: 'darwin',
      arch: 'arm64',
      capture: signing([ok('Executable=/x'), ok(''), bad(entitled.out)]),
    },
    (base) => fakeStore(base, [qemu], { installed: ['qemu'] })
  );
  await assert.rejects(resign.driver.prepare(CONFIG));
  // 권한 값이 거짓이거나 서명이 파일과 맞지 않아도 다시 서명한다
  const falsy = ok(
    `<plist><dict><key>${HVF_ENTITLEMENT}</key><false/></dict></plist>`
  );
  for (const before of [[falsy], [entitled, bad('invalid signature')]]) {
    plists.length = 0;
    const resigned = make(
      {
        platform: 'darwin',
        arch: 'arm64',
        capture: signing([
          ...before,
          ok(''),
          { ...ok(''), err: entitled.out },
          verified,
        ]),
      },
      (base) => fakeStore(base, [qemu], { installed: ['qemu'] })
    );
    await resigned.driver.prepare(CONFIG);
    const sign = resigned.sys.calls.find(
      (c) => c.cmd === 'codesign' && c.args?.[0] === '--force'
    )!;
    assert.deepEqual(sign.args, [
      '--force',
      '--sign',
      '-',
      '--entitlements',
      plists[0]!.path,
      exe(resigned.sys.base),
    ]);
    assert.ok(plists[0]!.text.includes(`<key>${HVF_ENTITLEMENT}</key>`));
    assert.ok(plists[0]!.text.includes('<true/>'));
    // 권한 파일은 vm 폴더 안 임시 폴더에 두었다가 지운다
    assert.ok(
      plists[0]!.path.startsWith(join(resigned.sys.home, 'vm', '.codesign-'))
    );
    assert.equal(existsSync(dirname(plists[0]!.path)), false);
  }

  const refused = make(
    {
      platform: 'darwin',
      arch: 'arm64',
      capture: signing([ok(''), bad('codesign: permission denied')]),
    },
    (base) => fakeStore(base, [qemu], { installed: ['qemu'] })
  );
  await assert.rejects(
    refused.driver.prepare(CONFIG),
    isCli(
      /하이퍼바이저 권한\(com\.apple\.security\.hypervisor\)을 추가하지 못했습니다: codesign: permission denied/
    )
  );
  const quiet = make(
    {
      platform: 'darwin',
      arch: 'arm64',
      capture: signing([ok(''), bad('', ' out only ')]),
    },
    (base) => fakeStore(base, [qemu], { installed: ['qemu'] })
  );
  await assert.rejects(
    quiet.driver.prepare(CONFIG),
    isCli(/추가하지 못했습니다: out only$/)
  );

  // Iris-Box 가 받은 것이 아니면(이미 설치된 QEMU) 서명을 건드리지 않는다
  const system = make({
    platform: 'darwin',
    arch: 'arm64',
    capture: (cmd) => (cmd === 'sysctl' ? ok('1') : null),
  });
  await system.driver.prepare(CONFIG);
  assert.equal(
    system.sys.calls.some((c) => c.cmd === 'codesign'),
    false
  );
});

it('게스트 이미지: 설정 → 받은 것 → 직접 둔 ~/.iris-box/vm/guest → 목록에 있으면 받는다', async () => {
  const guest = guestFor('x64');
  // 직접 둔 폴더가 있으면 받지 않는다
  const own = make({}, (base) => fakeStore(base, [guest]));
  assert.equal(
    (await check(own.driver, '게스트 이미지')).detail,
    own.sys.guestDir
  );
  await own.driver.prepare(CONFIG);
  assert.deepEqual(own.store.installs, []);

  // 없으면 점검은 "받습니다", 준비가 받는다
  const fresh = make({ guest: false }, (base) => fakeStore(base, [guest]));
  assert.match(
    (await check(fresh.driver, '게스트 이미지')).detail,
    /^처음 시작할 때 Iris-Box가 다운로드합니다: 게스트 이미지 2 \(90 MB, GPL-2\.0-only, 소스: https:\/\/github\.com\/delivery-junior\/Iris-Box\/releases\/tag\/qemu-v11\.1\.4-irisbox\.2\)$/
  );
  await assert.rejects(
    fresh.driver.start(CONFIG),
    isCli(/게스트 이미지를 아직 다운로드하지 않았습니다/)
  );
  const progress: Progress[] = [];
  await fresh.driver.prepare(CONFIG, (p) => progress.push(p));
  assert.deepEqual(fresh.store.installs, ['guest-image']);
  assert.equal(progress[0]!.step, 'download-guest');
  const got = join(fresh.sys.base, 'store', 'guest-image');
  assert.equal((await check(fresh.driver, '게스트 이미지')).detail, got);
  assert.ok(
    readFileSync(join(fresh.sys.home, 'vm', 'os.base'), 'utf8').startsWith(
      join(got, 'rootfs.qcow2')
    )
  );

  // 설정한 폴더에 파일이 없으면, 받을 수 있다는 것을 알려 준다
  const wrong = make({ guest: false }, (base) => fakeStore(base, [guest]));
  assert.match(
    (
      await check(wrong.driver, '게스트 이미지', {
        IRIS_BOX_VM_GUEST: '/nowhere',
      })
    ).detail,
    /^\/nowhere에 vmlinuz, initramfs, rootfs\.qcow2이\(가\) 없습니다\. IRIS_BOX_VM_GUEST 설정을 삭제하면/
  );

  // 받았는데 파일이 없으면 오류
  const empty = make({ guest: false }, (base) =>
    fakeStore(base, [guest], { keep: false, files: false })
  );
  await assert.rejects(
    empty.driver.prepare(CONFIG),
    isCli(/^게스트 이미지를 다운로드했지만 찾지 못했습니다\.$/)
  );

  // 받은 것으로 기록됐는데 폴더에서 파일이 지워졌으면 쓰지 않고 다시 받는 길을 알려 준다
  const broken = make({ guest: false }, (base) =>
    fakeStore(base, [guest], { installed: ['guest-image'], files: false })
  );
  await assert.rejects(
    broken.driver.prepare(CONFIG),
    isCli(
      /^다운로드한 게스트 이미지 폴더\(.*guest-image\)에 vmlinuz, initramfs, rootfs\.qcow2이\(가\) 없습니다\. 그 폴더를 삭제하고 다시 시작하면/
    )
  );
  assert.deepEqual(broken.store.installs, []);
});

it('켜기 전 확인: QEMU가 아예 없으면 점검과 같은 안내로 멈춘다', async () => {
  const { driver } = make({
    capture: (cmd) => (cmd.startsWith('qemu-system') ? missing() : null),
  });
  await assert.rejects(
    driver.start(CONFIG),
    isCli(/qemu-system-x86_64 명령이 없습니다/)
  );
  const noGuest = make({ guest: false });
  await assert.rejects(
    noGuest.driver.start(CONFIG),
    isCli(/rootfs\.qcow2이\(가\) 없습니다/)
  );
});

it('RuntimeDriver.prepare는 내려받기 진행을 넘긴다', async () => {
  const sys = vmSys();
  writeConfig(sys);
  const store = fakeStore(sys.base, [qemuFor('linux', 'x64')]);
  const runtime = createVmRuntime(sys, sys.home, {
    artifacts: store,
    ports: fakePorts(),
  });
  const steps: string[] = [];
  await runtime.prepare((p) => steps.push(p.step));
  assert.deepEqual(steps, ['prepare-vm', ...Array(4).fill('download-qemu')]);
});

it('기본 저장소는 <home>/artifacts에 앱의 목록 — 공개된 릴리스의 QEMU를 처음 시작할 때 받는다 (이미 설치된 QEMU보다 먼저)', async () => {
  const sys = vmSys();
  const driver = createVmDriver(sys, sys.home);
  assert.equal(
    (await check(driver, 'QEMU')).detail,
    `처음 시작할 때 Iris-Box가 다운로드합니다: QEMU ${QEMU_BUILD} (29 MB, GPL-2.0-only, 소스: https://github.com/delivery-junior/Iris-Box/releases/tag/qemu-v${QEMU_BUILD})`
  );
});

it('진짜 저장소로: 다운로드한 QEMU 묶음(bin/·share/)을 풀고 실행 파일에만 실행 권한을 준다 (127.0.0.1 서버)', async () => {
  const qemu = QEMU_ARTIFACTS.find(
    (e) => e.platform === 'linux' && e.arch === 'x64'
  )!;
  const top = qemu.stripPrefix;
  const body = gzipSync(
    tar([
      { name: `${top}/`, type: '5' },
      { name: `${top}/bin/`, type: '5' },
      { name: `${top}/bin/qemu-system-x86_64`, data: 'ELF-QEMU' },
      { name: `${top}/bin/qemu-img`, data: 'ELF-IMG' },
      { name: `${top}/lib/libglib-2.0.so.0`, data: 'LIB' },
      { name: `${top}/share/qemu/bios-256k.bin`, data: 'BIOS' },
      { name: `${top}/NOTICE`, data: 'GPL' },
    ])
  );
  const server = await fakeServer(serveBytes(body));
  const sys = vmSys();
  const entry = {
    ...qemu,
    sha256: createHash('sha256').update(body).digest('hex'),
    bytes: body.length,
  };
  const store = createArtifactStore({
    dir: join(sys.home, 'artifacts'),
    platform: 'linux',
    arch: 'x64',
    fetch: server.fetch,
    manifest: [entry],
  });
  const driver = createVmDriver(sys, sys.home, { artifacts: store });
  await driver.prepare(CONFIG);
  const path = store.stateSync('qemu').path!;
  assert.equal(
    readFileSync(join(path, 'bin', 'qemu-system-x86_64'), 'utf8'),
    'ELF-QEMU'
  );
  assert.ok(existsSync(join(path, 'share', 'qemu', 'bios-256k.bin')));
  assert.ok(sys.calls.some((c) => c.cmd === join(path, 'bin', 'qemu-img')));
});
