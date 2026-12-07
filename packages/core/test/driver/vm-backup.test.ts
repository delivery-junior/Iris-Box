// vm 드라이버의 백업·복원. 디스크는 작은 가짜 파일이고 qemu-img 는 가짜(convert 는 파일 복사)다. 실제 QEMU 를 띄우지 않는다.
import { fakePorts } from '@iris-box/testkit';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { it } from 'vitest';
import { DEVICE_PROFILE, IrisBoxError } from '../../src/index.ts';
import {
  backupMeta,
  backupMismatches,
  createVmDriver,
  createVmRuntime,
  extractData,
  readBackup,
  tarEntry,
  writeBackup,
  type VmBackupMeta,
} from '../../src/driver/index.ts';
import {
  bad,
  execAgent,
  isCli,
  ok,
  ourQmp,
  vmSys,
  writeConfig,
  systemQemuOnly,
} from './helpers.ts';
import type { CaptureResult } from '../../src/index.ts';

const IMAGE = 'redroid/redroid:14.0.0-latest@sha256:abc';
const sha = (data: string | Buffer) =>
  createHash('sha256').update(data).digest('hex');

type QemuImg = (args: readonly string[]) => CaptureResult | null;

/** qemu-img 를 흉내 낸다: convert 는 복사, info 는 qcow2, check 는 깨끗함 */
const qemuImg =
  (over: QemuImg = () => null) =>
  (cmd: string, args: readonly string[]) => {
    if (cmd !== 'qemu-img' || args[0] === '--version') return null;
    const answer = over(args);
    if (answer) return answer;
    if (args[0] === 'convert') {
      copyFileSync(args[3] as string, args[4] as string);
      return ok();
    }
    if (args[0] === 'info') return ok(JSON.stringify({ format: 'qcow2' }));
    return ok();
  };

function setup(
  opts: {
    running?: boolean;
    alive?: (pid: number, asked: number) => boolean;
    img?: QemuImg;
    data?: string | null;
    env?: string;
  } = {}
) {
  const sys = vmSys({
    agent: execAgent(() => ({ out: 'running' })),
    capture: qemuImg(opts.img),
    alive: opts.alive,
    qmp: ourQmp({ quit: () => ({}) }),
  });
  writeConfig(sys, opts.env ?? 'IRIS_TOKEN=t\n');
  writeFileSync(
    join(sys.root, 'image', 'Dockerfile'),
    `# x\nARG REDROID_IMAGE=${IMAGE}\nFROM \${REDROID_IMAGE}\n`
  );
  mkdirSync(sys.vmDir, { recursive: true });
  if (opts.data !== null)
    writeFileSync(join(sys.vmDir, 'data.qcow2'), opts.data ?? 'DATA-DISK');
  if (opts.running) writeFileSync(join(sys.vmDir, 'qemu.pid'), '4242\n');
  const v = createVmDriver(sys, sys.home, {
    ports: fakePorts(),
    pingTimeoutMs: 5,
    artifacts: systemQemuOnly(sys),
  });
  return { sys, v };
}

it('backupMeta · backupMismatches: CPU 구조 · 안드로이드 이미지 · 기기 속성', () => {
  const meta = backupMeta(
    'x86_64',
    IMAGE,
    { name: 'data.qcow2', bytes: 3, sha256: 'x' },
    new Date('2026-12-07T00:00:00Z')
  );
  assert.deepEqual(meta, {
    format: 'iris-box-vm-backup',
    version: 1,
    driver: 'vm',
    createdAt: '2026-12-07T00:00:00.000Z',
    arch: 'x86_64',
    androidImage: IMAGE,
    device: { ...DEVICE_PROFILE },
    data: { name: 'data.qcow2', bytes: 3, sha256: 'x' },
  });
  assert.ok(backupMeta('x86_64', IMAGE, meta.data).createdAt.length > 0);
  assert.deepEqual(backupMismatches(meta, 'x86_64', IMAGE), []);
  const other = {
    ...meta,
    arch: 'aarch64',
    androidImage: 'other',
    device: { ...DEVICE_PROFILE, width: 1080 },
  };
  assert.deepEqual(backupMismatches(other, 'x86_64', IMAGE), [
    'CPU 구조가 다릅니다 (백업 aarch64, 현재 x86_64)',
    `안드로이드 이미지가 다릅니다 (백업 other, 현재 ${IMAGE})`,
    `기기 속성이 다릅니다 (백업 ${JSON.stringify(other.device)}, 현재 ${JSON.stringify(DEVICE_PROFILE)})`,
  ]);
});

it('tarEntry: 8 GiB를 넘는 크기는 pax 머리(size=)를 앞에 붙인다', () => {
  assert.equal(tarEntry('data.qcow2', 10).length, 1);
  const big = 2 ** 34;
  const [pax, record, pad, ustar] = tarEntry('data.qcow2', big) as Buffer[];
  assert.equal(pax!.subarray(0, 21).toString(), 'PaxHeaders/data.qcow2');
  assert.equal(pax![156], 'x'.charCodeAt(0));
  assert.equal(record!.toString(), '20 size=17179869184\n');
  assert.equal(record!.length + pad!.length, 512);
  // ustar 의 크기 칸에는 0 (pax 값을 쓴다)
  assert.equal(ustar!.subarray(124, 135).toString(), '00000000000');
});

it('writeBackup · readBackup · extractData: 메타데이터와 디스크를 tar 하나로, 다시 꺼내면 SHA-256이 같다', async () => {
  const { sys } = setup();
  const disk = join(sys.base, 'disk');
  const body = Buffer.alloc(1300, 7);
  writeFileSync(disk, body);
  const meta = backupMeta('x86_64', IMAGE, {
    name: 'data.qcow2',
    bytes: body.length,
    sha256: sha(body),
  });
  const out = join(sys.base, 'b.tar');
  await writeBackup(out, meta, disk);
  assert.equal(statSync(out).mode & 0o777, 0o600);
  assert.equal(statSync(out).size % 512, 0);
  const contents = readBackup(out);
  assert.deepEqual(contents.meta, meta);
  assert.equal(contents.dataBytes, 1300);
  const back = join(sys.base, 'back');
  await extractData(out, contents, back);
  assert.deepEqual(readFileSync(back), body);
  // 이미 있는 파일에는 쓰지 않는다
  await assert.rejects(writeBackup(out, meta, disk), { code: 'EEXIST' });
  await assert.rejects(extractData(out, contents, back), { code: 'EEXIST' });

  // 디스크가 메타데이터와 크기가 다르면(쓰는 도중 바뀜) 실패한다
  await assert.rejects(
    writeBackup(
      join(sys.base, 'c.tar'),
      { ...meta, data: { ...meta.data, bytes: 5 } },
      disk
    ),
    /크기가 바뀌었습니다 \(5 → 1300 바이트\)/
  );
  // SHA-256 이 다르면 꺼내지 않은 것으로 한다
  await assert.rejects(
    extractData(
      out,
      { ...contents, meta: { ...meta, data: { ...meta.data, sha256: 'x' } } },
      join(sys.base, 'bad')
    ),
    isCli(/SHA-256이 메타데이터와 다릅니다/)
  );
});

/** 손으로 만든 tar 조각 */
function archive(parts: Buffer[]): Buffer {
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}
const pad = (b: Buffer) => Buffer.alloc((512 - (b.length % 512)) % 512);
const file = (name: string, body: Buffer, type?: string): Buffer[] => {
  const [h] = tarEntry(name, body.length) as [Buffer];
  if (type) {
    h.write(type, 156);
    h.fill(' ', 148, 156);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  }
  return [h, body, pad(body)];
};

it('readBackup: pax 머리의 크기를 쓰고, 우리 백업이 아닌 파일은 input 오류로 거절한다', () => {
  const { sys } = setup();
  const body = Buffer.from('QCOW');
  const meta = backupMeta('x86_64', IMAGE, {
    name: 'data.qcow2',
    bytes: body.length,
    sha256: sha(body),
  });
  const json = Buffer.from(JSON.stringify(meta));
  const write = (name: string, parts: Buffer[]) => {
    const f = join(sys.base, name);
    writeFileSync(f, archive(parts));
    return f;
  };
  // pax 가 크기를 알려 주면 ustar 의 크기 칸(0) 대신 그것을 쓴다
  const record = Buffer.from('12 size=4\n\n');
  const [dataHeader] = tarEntry('data.qcow2', 0) as [Buffer];
  const withPax = write('pax.tar', [
    ...file('iris-box-backup.json', json),
    ...file('PaxHeaders/data.qcow2', Buffer.from('12 comment=\n'), 'x'),
    ...file('PaxHeaders/data.qcow2', record, 'x'),
    dataHeader!,
    body,
    pad(body),
  ]);
  assert.equal(readBackup(withPax).dataBytes, 4);

  const rejects = (name: string, parts: Buffer[] | Buffer, why: RegExp) => {
    const f = join(sys.base, name);
    writeFileSync(f, Buffer.isBuffer(parts) ? parts : archive(parts));
    assert.throws(
      () => readBackup(f),
      (e) =>
        e instanceof IrisBoxError &&
        e.code === 'input' &&
        /^이 파일은 Iris-Box vm 방식의 백업이 아닙니다: /.test(e.message) &&
        why.test(e.message)
    );
  };
  rejects('empty', [], /데이터 디스크가 없습니다/);
  rejects('short', Buffer.alloc(100), /중간에 잘렸습니다/);
  const broken = archive(file('iris-box-backup.json', json));
  broken[0] = 0x41;
  rejects('sum', broken, /tar 헤더가 손상되었습니다/);
  const notUstar = archive(file('iris-box-backup.json', json));
  notUstar.write('gnu  ', 257);
  notUstar.fill(' ', 148, 156);
  let sum = 0;
  for (const b of notUstar.subarray(0, 512)) sum += b;
  notUstar.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  rejects('ustar', notUstar, /tar 헤더가 손상되었습니다/);
  const noSize = archive(file('iris-box-backup.json', json));
  noSize.fill(0, 124, 136);
  noSize.fill(' ', 148, 156);
  let sum2 = 0;
  for (const b of noSize.subarray(0, 512)) sum2 += b;
  noSize.write(sum2.toString(8).padStart(6, '0') + '\0 ', 148);
  rejects('size', noSize, /tar 헤더가 손상되었습니다/);
  rejects('dir', file('iris-box-backup.json', json, '5'), /알 수 없는 항목/);
  rejects('order', file('data.qcow2', body), /알 수 없는 항목: data\.qcow2/);
  rejects(
    'twice',
    [
      ...file('iris-box-backup.json', json),
      ...file('iris-box-backup.json', json),
    ],
    /알 수 없는 항목: iris-box-backup\.json/
  );
  rejects(
    'bigmeta',
    file('iris-box-backup.json', Buffer.alloc(70_000, 32)),
    /메타데이터가 너무 큽니다/
  );
  rejects(
    'bigpax',
    file('PaxHeaders/x', Buffer.alloc(70_000, 32), 'x'),
    /pax 헤더가 너무 큽니다/
  );
  rejects(
    'empty-data',
    [
      ...file(
        'iris-box-backup.json',
        Buffer.from(
          JSON.stringify({ ...meta, data: { ...meta.data, bytes: 0 } })
        )
      ),
      ...file('data.qcow2', Buffer.alloc(0)),
    ],
    /데이터 디스크가 비어 있습니다/
  );
  rejects('json', file('iris-box-backup.json', Buffer.from('{')), /JSON/);
  const truncated = archive([
    ...file('iris-box-backup.json', json),
    ...(tarEntry('data.qcow2', 4096) as Buffer[]),
  ]);
  rejects('truncated', truncated, /중간에 잘렸습니다/);
  for (const [name, bad] of [
    ['format', { ...meta, format: 'x' }],
    ['version', { ...meta, version: 2 }],
    ['driver', { ...meta, driver: 'direct' }],
    ['bytes', { ...meta, data: { ...meta.data, bytes: 5 } }],
    ['nodata', { ...meta, data: undefined }],
  ] as const)
    rejects(
      name,
      [
        ...file('iris-box-backup.json', Buffer.from(JSON.stringify(bad))),
        ...file('data.qcow2', body),
      ],
      /이 버전의 형식과 다릅니다/
    );
});

it('backup: 꺼진 VM의 데이터 디스크를 변환해 메타데이터와 함께 묶는다 (600, 임시 파일은 남지 않음)', async () => {
  let copyMode = 0;
  const { sys, v } = setup({
    img: (args) => {
      if (args[0] === 'convert')
        copyMode = statSync(dirname(args[4] as string)).mode & 0o777;
      return null;
    },
  });
  const out = await v.backup({}, join(sys.base, 'b.tar'));
  assert.equal(out, join(sys.base, 'b.tar'));
  const contents = readBackup(out);
  assert.equal(contents.meta.arch, 'x86_64');
  assert.equal(contents.meta.androidImage, IMAGE);
  assert.equal(contents.meta.data.sha256, sha('DATA-DISK'));
  assert.equal(statSync(out).mode & 0o777, 0o600);
  // 복사본은 백업 옆의 새 폴더(700) 안에 만들고, 끝나면 그 폴더째 지운다
  const convert = sys.calls.find((c) => c.args?.[0] === 'convert');
  const copy = convert?.args?.[4] as string;
  assert.deepEqual(convert?.args?.slice(0, 4), [
    'convert',
    '-O',
    'qcow2',
    join(sys.vmDir, 'data.qcow2'),
  ]);
  assert.equal(dirname(dirname(copy)), sys.base);
  assert.match(basename(dirname(copy)), /^\.iris-box-backup-/);
  assert.equal(basename(copy), 'data.qcow2');
  assert.equal(existsSync(dirname(copy)), false);
  assert.equal(copyMode, 0o700);
  assert.deepEqual(sys.lines.out, [
    '데이터 디스크를 복사하는 중입니다 (크기에 따라 몇 분 걸립니다).',
  ]);
  assert.equal(
    sys.calls.some((c) => c.kind === 'spawn'),
    false
  );

  // 설정의 이미지가 있으면 그것을 적는다. Dockerfile 에 고정 값이 없으면 빈 값
  const custom = setup({
    env: 'IRIS_TOKEN=t\nIRIS_BOX_VM_ANDROID_IMAGE=redroid/redroid:14.0.0\n',
  });
  const b = await custom.v.backup(
    { IRIS_BOX_VM_ANDROID_IMAGE: 'redroid/redroid:14.0.0' },
    join(custom.sys.base, 'c.tar')
  );
  assert.equal(readBackup(b).meta.androidImage, 'redroid/redroid:14.0.0');
  writeFileSync(join(custom.sys.root, 'image', 'Dockerfile'), 'FROM x\n');
  const d = await custom.v.backup({}, join(custom.sys.base, 'd.tar'));
  assert.equal(readBackup(d).meta.androidImage, '');
});

it('backup: 켜져 있으면 정상 종료한 뒤 묶고 다시 켠다', async () => {
  // isAlive 물음 순서: 켜져 있나(0) · stop 의 확인(1) · 꺼질 때까지(2) · 끝났나(3) · 다시 켠 뒤(4~)
  const { sys, v } = setup({
    running: true,
    alive: (_p, n) => n !== 2 && n !== 3,
  });
  await v.backup({ IRIS_TOKEN: 't' }, join(sys.base, 'b.tar'));
  assert.equal(sys.lines.out[0], '데이터가 바뀌지 않게 VM을 잠시 중지합니다.');
  assert.equal(sys.calls.filter((c) => c.kind === 'spawn').length, 1);
  assert.ok(readBackup(join(sys.base, 'b.tar')));
});

it('backup: 묶지 않고 멈추는 경우 — 이름 없음, 이미 있음, 디스크 없음, 끄지 못함, 변환·쓰기 실패', async () => {
  const { sys, v } = setup();
  await assert.rejects(
    v.backup({}, undefined),
    isCli(/백업 파일 이름을 지정하세요/)
  );
  writeFileSync(join(sys.base, 'have.tar'), '');
  await assert.rejects(
    v.backup({}, join(sys.base, 'have.tar')),
    isCli(/이미 있는 파일입니다/)
  );

  const none = setup({ data: null });
  await assert.rejects(
    none.v.backup({}, join(none.sys.base, 'b.tar')),
    isCli(/데이터 디스크\(data\.qcow2\)가 없습니다/)
  );

  // 끝내 꺼지지 않는 QEMU (kill 도 듣지 않음)
  const stuck = setup({ running: true });
  await assert.rejects(
    stuck.v.backup({}, join(stuck.sys.base, 'b.tar')),
    isCli(/VM을 중지하지 못해 백업하지 않았습니다/)
  );
  assert.equal(existsSync(join(stuck.sys.base, 'b.tar')), false);

  // 쓰고 있는 디스크라 qemu-img 가 거절
  const locked = setup({
    img: (args) =>
      args[0] === 'convert' ? bad('Failed to get shared "write" lock') : null,
  });
  await assert.rejects(
    locked.v.backup({}, join(locked.sys.base, 'b.tar')),
    isCli(
      /디스크 이미지를 만들지 못했습니다: Failed to get shared "write" lock/
    )
  );

  // 그 사이 같은 이름의 파일이 생기면(다른 프로그램) 덮어쓰지도 지우지도 않는다
  const raced = setup({
    img: (args) => {
      if (args[0] !== 'convert') return null;
      writeFileSync(args[4] as string, 'COPY');
      writeFileSync(
        join(dirname(dirname(args[4] as string)), 'b.tar'),
        'THEIRS'
      );
      return ok();
    },
  });
  const out = join(raced.sys.base, 'b.tar');
  await assert.rejects(
    raced.v.backup({}, out),
    isCli(/^백업에 실패했습니다: EEXIST/)
  );
  assert.equal(readFileSync(out, 'utf8'), 'THEIRS');
  assert.deepEqual(
    readdirSync(raced.sys.base).filter((f) =>
      f.startsWith('.iris-box-backup-')
    ),
    []
  );
});

it('backup: 메타데이터의 이미지는 이 디스크로 마지막에 켠 것 (prepare가 적어 둔 값), 없으면 지금 설정', async () => {
  const { sys, v } = setup();
  writeFileSync(join(sys.vmDir, 'android-image'), 'redroid/redroid:13.0.0');
  const out = await v.backup(
    { IRIS_BOX_VM_ANDROID_IMAGE: 'redroid/redroid:14.0.0' },
    join(sys.base, 'b.tar')
  );
  assert.equal(readBackup(out).meta.androidImage, 'redroid/redroid:13.0.0');
  // prepare 가 그 값을 적는다
  await v.prepare({
    IRIS_TOKEN: 't',
    IRIS_BOX_VM_ANDROID_IMAGE: 'redroid/redroid:14.0.0',
  });
  assert.equal(
    readFileSync(join(sys.vmDir, 'android-image'), 'utf8'),
    'redroid/redroid:14.0.0'
  );
  await v.prepare({ IRIS_TOKEN: 't' });
  assert.equal(readFileSync(join(sys.vmDir, 'android-image'), 'utf8'), IMAGE);
});

/** 지금 환경에 맞는 백업 파일을 만든다 (meta 를 바꿔 맞지 않게도) */
async function makeBackup(
  sys: { base: string },
  name: string,
  body = 'BACKED-UP',
  change: (m: VmBackupMeta) => VmBackupMeta = (m) => m
) {
  const disk = join(sys.base, `${name}.disk`);
  writeFileSync(disk, body);
  const file = join(sys.base, name);
  await writeBackup(
    file,
    change(
      backupMeta('x86_64', IMAGE, {
        name: 'data.qcow2',
        bytes: Buffer.byteLength(body),
        sha256: sha(body),
      })
    ),
    disk
  );
  return file;
}

it('restore: --yes가 있어야 하고, 맞는 백업이면 데이터 디스크를 바꾸고 켠다', async () => {
  const { sys, v } = setup();
  const file = await makeBackup(sys, 'b.tar');
  await assert.rejects(
    v.restore({}, undefined, true),
    isCli(/복원할 백업 파일을 지정하세요/)
  );
  await assert.rejects(
    v.restore({}, join(sys.base, 'none.tar'), true),
    isCli(/복원할 백업 파일을 지정하세요/)
  );
  await assert.rejects(
    v.restore({}, file, false),
    (e) =>
      e instanceof IrisBoxError && e.code === 'input' && /--yes/.test(e.message)
  );
  assert.equal(
    readFileSync(join(sys.vmDir, 'data.qcow2'), 'utf8'),
    'DATA-DISK'
  );

  await v.restore({ IRIS_TOKEN: 't' }, file, true);
  assert.equal(
    readFileSync(join(sys.vmDir, 'data.qcow2'), 'utf8'),
    'BACKED-UP'
  );
  assert.equal(statSync(join(sys.vmDir, 'data.qcow2')).mode & 0o777, 0o600);
  assert.equal(existsSync(join(sys.vmDir, 'data.qcow2.restore')), false);
  assert.deepEqual(
    sys.calls
      .filter(
        (c) =>
          c.cmd === 'qemu-img' &&
          c.args?.[0] !== '--version' &&
          c.args?.[0] !== 'create'
      )
      .map((c) => c.args),
    [
      [
        'info',
        '--output=json',
        '-f',
        'qcow2',
        join(sys.vmDir, 'data.qcow2.restore'),
      ],
      ['check', '-q', '-f', 'qcow2', join(sys.vmDir, 'data.qcow2.restore')],
    ]
  );
  assert.equal(sys.calls.filter((c) => c.kind === 'spawn').length, 1);
  assert.deepEqual(sys.lines.out, [
    '백업에서 데이터 디스크를 꺼내는 중입니다.',
    'Iris-EX 포트로 127.0.0.1:41000를 선택했습니다.',
  ]);
});

it('restore: 켜져 있으면 끄고 바꾼다, 끄지 못하면 바꾸지 않는다', async () => {
  const on = setup({ running: true, alive: (_p, n) => n !== 2 && n !== 3 });
  await on.v.restore(
    { IRIS_TOKEN: 't' },
    await makeBackup(on.sys, 'b.tar'),
    true
  );
  assert.equal(
    readFileSync(join(on.sys.vmDir, 'data.qcow2'), 'utf8'),
    'BACKED-UP'
  );
  assert.equal(
    on.sys.lines.out[0],
    '데이터가 바뀌지 않게 VM을 잠시 중지합니다.'
  );

  // 꺼낸 디스크가 깨졌으면 바꾸지 않고 켜져 있던 VM 을 다시 켠다
  const broken = setup({
    running: true,
    alive: (_p, n) => n !== 2 && n !== 3,
  });
  await assert.rejects(
    broken.v.restore(
      { IRIS_TOKEN: 't' },
      await makeBackup(broken.sys, 'b.tar', 'X', (m) => ({
        ...m,
        data: { ...m.data, sha256: sha('Y') },
      })),
      true
    ),
    isCli(/SHA-256/)
  );
  assert.equal(broken.sys.calls.filter((c) => c.kind === 'spawn').length, 1);
  assert.equal(
    readFileSync(join(broken.sys.vmDir, 'data.qcow2'), 'utf8'),
    'DATA-DISK'
  );

  const stuck = setup({ running: true });
  await assert.rejects(
    stuck.v.restore({}, await makeBackup(stuck.sys, 'b.tar'), true),
    isCli(/VM을 중지하지 못해 복원하지 않았습니다/)
  );
  assert.equal(
    readFileSync(join(stuck.sys.vmDir, 'data.qcow2'), 'utf8'),
    'DATA-DISK'
  );
});

it('restore: 맞지 않는 백업은 아무것도 바꾸지 않고 거절한다 (CPU 구조 · 이미지 · 기기 속성)', async () => {
  const { sys, v } = setup({ running: true });
  const arm = await makeBackup(sys, 'arm.tar', 'X', (m) => ({
    ...m,
    arch: 'aarch64',
  }));
  await assert.rejects(
    v.restore({}, arm, true),
    (e) =>
      e instanceof IrisBoxError &&
      e.code === 'input' &&
      e.message ===
        '이 백업은 현재 환경과 맞지 않아 복원하지 않습니다: CPU 구조가 다릅니다 (백업 aarch64, 현재 x86_64). 데이터는 그대로입니다.'
  );
  // 설정으로 다른 이미지를 고르면 같은 백업도 거절한다
  const ok1 = await makeBackup(sys, 'ok.tar');
  await assert.rejects(
    v.restore(
      { IRIS_BOX_VM_ANDROID_IMAGE: 'redroid/redroid:15.0.0' },
      ok1,
      true
    ),
    isCli(/안드로이드 이미지가 다릅니다/)
  );
  // 켜진 VM 을 끄지도 않았다
  assert.equal(sys.lines.out.length, 0);
  assert.equal(
    readFileSync(join(sys.vmDir, 'data.qcow2'), 'utf8'),
    'DATA-DISK'
  );
  await assert.rejects(
    v.restore({}, join(sys.base, 'arm.tar.disk'), true),
    isCli(/백업이 아닙니다/)
  );
});

it('restore: 꺼낸 디스크가 올바르지 않으면 바꾸지 않는다 (SHA-256 · 형식 · 다른 파일을 가리킴 · 깨짐)', async () => {
  const cases: [QemuImg, RegExp][] = [
    [
      (a) => (a[0] === 'info' ? bad('Could not open') : null),
      /사용할 수 없습니다: Could not open/,
    ],
    [
      (a) => (a[0] === 'info' ? bad('', 'out only') : null),
      /사용할 수 없습니다: out only/,
    ],
    [
      (a) => (a[0] === 'info' ? ok('not json') : null),
      /qemu-img info의 답을 읽지 못했습니다/,
    ],
    [
      (a) => (a[0] === 'info' ? ok('{"format":"raw"}') : null),
      /형식이 qcow2가 아닙니다/,
    ],
    [
      (a) =>
        a[0] === 'info'
          ? ok('{"format":"qcow2","backing-filename":"/etc/shadow"}')
          : null,
      /backing file/,
    ],
    [
      (a) =>
        a[0] === 'info'
          ? ok(
              '{"format":"qcow2","format-specific":{"data":{"data-file":"/dev/sda"}}}'
            )
          : null,
      /data-file/,
    ],
    [
      (a) => (a[0] === 'check' ? bad('2 errors were found') : null),
      /2 errors were found/,
    ],
    [(a) => (a[0] === 'check' ? bad('', 'leaks') : null), /leaks/],
    [(a) => (a[0] === 'check' ? bad() : null), /손상된 디스크입니다/],
  ];
  for (const [img, why] of cases) {
    const { sys, v } = setup({ img });
    await assert.rejects(
      v.restore({}, await makeBackup(sys, 'b.tar'), true),
      (e) =>
        e instanceof IrisBoxError && e.code === 'input' && why.test(e.message)
    );
    assert.equal(
      readFileSync(join(sys.vmDir, 'data.qcow2'), 'utf8'),
      'DATA-DISK'
    );
    assert.equal(existsSync(join(sys.vmDir, 'data.qcow2.restore')), false);
  }

  // 내용이 메타데이터의 SHA-256 과 다름 (파일이 깨짐)
  const { sys, v } = setup();
  const file = await makeBackup(sys, 'b.tar', 'BACKED-UP', (m) => ({
    ...m,
    data: { ...m.data, sha256: sha('other') },
  }));
  await assert.rejects(
    v.restore({}, file, true),
    isCli(/SHA-256이 메타데이터와 다릅니다/)
  );
  assert.equal(
    readFileSync(join(sys.vmDir, 'data.qcow2'), 'utf8'),
    'DATA-DISK'
  );

  // qemu-img 를 실행하지 못하는 것처럼 IrisBoxError 가 아닌 오류도 "데이터는 그대로" 로 알린다
  const thrown = setup({
    img: (a) => {
      if (a[0] === 'info') throw new Error('spawn EAGAIN');
      return null;
    },
  });
  await assert.rejects(
    thrown.v.restore({}, await makeBackup(thrown.sys, 'b.tar'), true),
    isCli(/^복원하지 못했습니다 \(데이터는 그대로입니다\): spawn EAGAIN$/)
  );
  assert.equal(
    readFileSync(join(thrown.sys.vmDir, 'data.qcow2'), 'utf8'),
    'DATA-DISK'
  );
});

it('RuntimeDriver(vm): backup · restore는 진행을 알리고 같은 일을 한다 (restore는 화면이 확인한 뒤라 --yes)', async () => {
  const { sys } = setup();
  const r = createVmRuntime(sys, sys.home, {
    ports: fakePorts(),
    pingTimeoutMs: 5,
    artifacts: systemQemuOnly(sys),
  });
  const steps: string[] = [];
  await r.backup(join(sys.base, 'b.tar'), (p) => steps.push(p.step));
  await r.backup(join(sys.base, 'c.tar'));
  writeFileSync(join(sys.vmDir, 'data.qcow2'), 'CHANGED');
  await r.restore(join(sys.base, 'b.tar'), (p) => steps.push(p.step));
  // 되돌린 뒤 켠 VM 을 (가짜라서) 꺼진 것으로 돌려 둔다
  rmSync(join(sys.vmDir, 'qemu.pid'));
  await r.restore(join(sys.base, 'c.tar'));
  assert.deepEqual(steps, ['backup', 'restore']);
  assert.equal(
    readFileSync(join(sys.vmDir, 'data.qcow2'), 'utf8'),
    'DATA-DISK'
  );
});

it('backup · restore: QEMU가 아직 없으면 받지 않고 멈춘다', async () => {
  const sys = vmSys({
    agent: execAgent(() => ({ out: 'running' })),
    // qemu-img 도 qemu-system 도 없는 컴퓨터 (묶음은 아직 받지 않았다)
    capture: (_cmd, args) => (args[0] === '--version' ? bad('없음') : null),
  });
  writeConfig(sys, 'IRIS_TOKEN=t\n');
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(join(sys.vmDir, 'data.qcow2'), 'DATA-DISK');
  const v = createVmDriver(sys, sys.home, {
    ports: fakePorts(),
    pingTimeoutMs: 5,
    artifacts: systemQemuOnly(sys),
  });
  await assert.rejects(
    v.backup({}, join(sys.base, 'b.tar')),
    (e: unknown) => e instanceof IrisBoxError && e.code === 'host'
  );
  assert.equal(existsSync(join(sys.base, 'b.tar')), false);
});
