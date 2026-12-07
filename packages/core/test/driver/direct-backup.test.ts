// direct 드라이버의 백업 파일: 메타데이터 머리 + 덧붙인 볼륨 tar + 써 넣은 SHA-256. 진짜 tar 로 풀리는지, 깨진 파일을 거절하는지.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import { DEVICE_PROFILE } from '../../src/api/driver.ts';
import {
  createDirectDriver,
  directBackupMeta,
  readDirectBackup,
  sealDirectBackup,
  startDirectBackup,
  tarEntry,
} from '../../src/driver/index.ts';
import { bad, fakeSys, isCli, ok, writeConfig } from './helpers.ts';

const IMAGE = 'redroid/redroid:14.0.0-latest@sha256:' + 'a'.repeat(64);
/** 메타데이터가 없는 옛 형식의 백업 (볼륨 내용만 든 tar) */
const LEGACY = Buffer.concat([...tarEntry('./', 0), Buffer.alloc(1024)]);

function scratch() {
  const sys = fakeSys();
  mkdirSync(sys.base, { recursive: true });
  return sys.base;
}

/** 메타데이터를 쓰고 data 를 덧붙인 뒤 봉한 백업 */
async function made(
  dir: string,
  data: Buffer,
  meta = directBackupMeta('amd64', IMAGE)
) {
  const file = join(dir, 'b.tar');
  const layout = startDirectBackup(file, meta);
  appendFileSync(file, data);
  await sealDirectBackup(file, layout);
  return { file, layout };
}

it('메타데이터: 형식 · CPU 구조 · 바탕 이미지 · 기기 속성 · 봉하기 전 SHA 자리', () => {
  const meta = directBackupMeta(
    'arm64',
    IMAGE,
    new Date('2026-12-07T00:00:00Z')
  );
  assert.deepEqual(meta, {
    format: 'iris-box-direct-backup',
    version: 1,
    driver: 'direct',
    createdAt: '2026-12-07T00:00:00.000Z',
    arch: 'arm64',
    androidImage: IMAGE,
    device: { ...DEVICE_PROFILE },
    data: { sha256: '0'.repeat(64) },
  });
  assert.equal(typeof directBackupMeta('x', 'y').createdAt, 'string');
});

it('만들기 → 봉하기 → 읽기: 600, 이미 있으면 쓰지 않음, SHA-256이 덧붙인 내용과 맞음', async () => {
  const dir = scratch();
  const data = Buffer.from('pretend volume tar'.repeat(100));
  const { file, layout } = await made(dir, data);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(layout.dataOffset % 512, 0);
  const meta = await readDirectBackup(file);
  assert.equal(meta?.arch, 'amd64');
  assert.match(String(meta?.data.sha256), /^[0-9a-f]{64}$/);
  assert.notEqual(meta?.data.sha256, '0'.repeat(64));
  assert.throws(
    () => startDirectBackup(file, directBackupMeta('a', 'b')),
    /EEXIST/
  );
});

it(
  '진짜 tar로 들여다보고 풀 수 있다 (메타데이터 항목 + 볼륨 내용)',
  { skip: spawnSync('tar', ['--version']).status !== 0 },
  async () => {
    const dir = scratch();
    const vol = join(dir, 'vol');
    mkdirSync(join(vol, 'misc'), { recursive: true });
    writeFileSync(join(vol, 'misc', 'hello.txt'), 'hi');
    const volumeTar = spawnSync('tar', ['-cf', '-', '-C', vol, '.']).stdout;
    const { file } = await made(dir, volumeTar);
    const list = spawnSync('tar', ['-tf', file], { encoding: 'utf8' }).stdout;
    assert.match(list, /^iris-box-backup\.json$/m);
    assert.match(list, /^\.\/misc\/hello\.txt$/m);
    const out = join(dir, 'out');
    mkdirSync(out);
    assert.equal(spawnSync('tar', ['-xf', file, '-C', out]).status, 0);
    assert.equal(readFileSync(join(out, 'misc', 'hello.txt'), 'utf8'), 'hi');
    assert.equal(
      JSON.parse(readFileSync(join(out, 'iris-box-backup.json'), 'utf8'))
        .driver,
      'direct'
    );
  }
);

it(
  '옛 형식: 진짜 tar는 끝까지 따라가 받아들이고, 어디서 잘려도 거절한다',
  { skip: spawnSync('tar', ['--version']).status !== 0 },
  async () => {
    const dir = scratch();
    const vol = join(dir, 'vol');
    mkdirSync(join(vol, 'misc'), { recursive: true });
    writeFileSync(join(vol, 'misc', 'hello.txt'), 'hi'.repeat(700));
    // 100자 넘는 이름(GNU 의 긴 이름 항목)도
    writeFileSync(join(vol, 'misc', 'n'.repeat(150)), 'long');
    const whole = spawnSync('tar', ['-cf', '-', '-C', vol, '.']).stdout;
    const legacy = join(dir, 'legacy.tar');
    writeFileSync(legacy, whole);
    assert.equal(await readDirectBackup(legacy), null);
    // 머리 경계 · 내용 중간 · 끝 표시 바로 앞에서 자른 것 (busybox tar -t 는 머리 경계에서 잘린 것을 받아들였다)
    const end =
      whole.length -
      Buffer.from(whole)
        .reverse()
        .findIndex((b) => b !== 0);
    const lastBlock = Math.ceil(end / 512) * 512;
    for (const cutAt of [1024, 1536 + 100, lastBlock]) {
      writeFileSync(legacy, whole.subarray(0, cutAt));
      await assert.rejects(
        readDirectBackup(legacy),
        isCli(/끝 표시 전에 끝납니다|tar 헤더가 손상되었습니다/),
        String(cutAt)
      );
    }
  }
);

it('읽기: 메타데이터가 없는 옛 tar는 null, 깨진 것은 이유와 함께 거절', async () => {
  const dir = scratch();
  const legacy = join(dir, 'legacy.tar');
  writeFileSync(legacy, LEGACY);
  assert.equal(await readDirectBackup(legacy), null);

  const bads: [string, Buffer | string, RegExp][] = [];
  bads.push(['short', 'x', /파일이 너무 짧습니다/]);
  // 0 으로 찬 파일·tar 가 아닌 파일은 옛 형식으로 보지 않는다 (지운 뒤 빈 것을 풀게 된다)
  bads.push(['zeros', Buffer.alloc(4096), /빈 tar입니다/]);
  bads.push(['garbage', Buffer.alloc(4096, 0x41), /tar 파일이 아닙니다/]);
  // 옛 형식인데 끝 표시가 없거나, 뒤의 머리가 깨졌거나, 내용이 모자람
  bads.push(['no end', LEGACY.subarray(0, 512), /끝 표시 전에 끝납니다/]);
  bads.push([
    'bad second header',
    Buffer.concat([LEGACY.subarray(0, 512), Buffer.alloc(512, 0x41)]),
    /512 바이트 자리의 tar 헤더가 손상되었습니다/,
  ]);
  bads.push([
    'short content',
    Buffer.concat([...tarEntry('./a', 2000)].slice(0, 1)),
    /끝 표시 전에 끝납니다/,
  ]);
  const header = (size: number) =>
    (tarEntry('iris-box-backup.json', size) as [Buffer])[0];
  bads.push(['zero', header(0), /메타데이터 크기가 이상합니다/]);
  bads.push(['huge', header(65 * 1024), /메타데이터 크기가 이상합니다/]);
  bads.push([
    'truncated',
    Buffer.concat([header(100), Buffer.from('{')]),
    /중간에 잘렸습니다/,
  ]);
  const withJson = (json: string) => {
    const body = Buffer.from(json);
    return Buffer.concat([header(body.length), body, Buffer.alloc(512)]);
  };
  bads.push(['json', withJson('{nope'), /메타데이터를 읽지 못했습니다/]);
  const good = directBackupMeta('amd64', IMAGE);
  for (const [name, change] of [
    ['format', { format: 'iris-box-vm-backup' }],
    ['version', { version: 2 }],
    ['driver', { driver: 'vm' }],
    ['sha', { data: { sha256: 'xyz' } }],
    ['nodata', { data: undefined }],
    // 값의 형도 하나하나 본다 (바깥에서 온 파일)
    ['createdAt', { createdAt: 1 }],
    ['arch', { arch: ['amd64'] }],
    ['androidImage', { androidImage: null }],
    ['device', { device: [] }],
    ['device value', { device: { model: { x: 1 } } }],
    ['data array', { data: [] }],
    ['sha type', { data: { sha256: 1 } }],
  ] as const)
    bads.push([
      name,
      withJson(JSON.stringify({ ...good, ...change })),
      /이 버전의 형식과 다릅니다/,
    ]);
  bads.push(['null', withJson('null'), /이 버전의 형식과 다릅니다/]);
  bads.push(['array', withJson('[]'), /이 버전의 형식과 다릅니다/]);
  bads.push([
    'unsealed',
    withJson(JSON.stringify(good)),
    /완성되지 않은 백업입니다/,
  ]);
  for (const [name, bytes, re] of bads) {
    const f = join(dir, `${name}.tar`);
    writeFileSync(f, bytes);
    await assert.rejects(readDirectBackup(f), isCli(re), name);
  }

  // 내용이 바뀌면 SHA-256 이 맞지 않는다
  const { file } = await made(dir, Buffer.from('volume'));
  appendFileSync(file, 'x');
  await assert.rejects(
    readDirectBackup(file),
    isCli(/SHA-256이 메타데이터와 다릅니다/)
  );
});

/** 이미지의 CPU 구조를 arch 로 답하는 꺼진 컨테이너 */
function directSys(arch: () => string | null) {
  const sys = fakeSys({
    capture: (_c, args) => {
      if (args[0] === 'image') {
        const a = arch();
        return a === null ? bad('No such image') : ok(a);
      }
      return args[0] === 'inspect' ? ok('false') : null;
    },
  });
  writeConfig(sys);
  mkdirSync(join(sys.root, 'image'), { recursive: true });
  writeFileSync(
    join(sys.root, 'image', 'Dockerfile'),
    `# x\nARG REDROID_IMAGE=${IMAGE}\nFROM \${REDROID_IMAGE}\n`
  );
  return sys;
}

it('direct backup·restore: 같은 환경이면 되돌리고, CPU 구조·바탕 이미지·기기 속성이 다르면 아무것도 하지 않는다', async () => {
  let arch: string | null = 'amd64';
  const sys = directSys(() => arch);
  const d = createDirectDriver(sys, sys.home);
  const file = await d.backup({}, join(sys.base, 'b.tar'));
  const meta = await readDirectBackup(file);
  assert.deepEqual([meta?.arch, meta?.androidImage], ['amd64', IMAGE]);

  const runs = () => sys.calls.filter((c) => c.kind === 'run').length;
  const before = runs();
  arch = 'arm64';
  await assert.rejects(
    d.restore({}, file, true),
    isCli(
      /현재 환경과 맞지 않아 복원하지 않습니다: CPU 구조가 다릅니다 \(백업 amd64, 현재 arm64\)\. 데이터는 그대로입니다\./
    )
  );
  arch = 'amd64';
  writeFileSync(
    join(sys.root, 'image', 'Dockerfile'),
    'ARG REDROID_IMAGE=other:1\n'
  );
  await assert.rejects(
    d.restore({}, file, true),
    isCli(/안드로이드 이미지가 다릅니다/)
  );
  // Dockerfile 을 읽지 못하면 빈 값과 비교한다
  writeFileSync(join(sys.root, 'image', 'Dockerfile'), 'FROM x\n');
  await assert.rejects(
    d.restore({}, file, true),
    isCli(/안드로이드 이미지가 다릅니다 \(백업 .*, 현재 \)/)
  );
  writeFileSync(
    join(sys.root, 'image', 'Dockerfile'),
    `ARG REDROID_IMAGE=${IMAGE}\n`
  );
  // 이미지가 없으면 묻기 전에 멈춘다
  arch = null;
  await assert.rejects(
    d.restore({ IRIS_BOX_IMAGE: 'mine:1' }, file, true),
    isCli(/안드로이드 이미지\(mine:1\)가 없습니다/)
  );
  arch = '';
  await assert.rejects(d.restore({}, file, true), isCli(/iris-box build/));
  assert.equal(runs(), before);

  // 기기 속성이 다른 백업 (메타데이터만 바꿈 — 내용의 SHA 는 그대로 맞음)
  arch = 'amd64';
  const odd = await made(scratch(), Buffer.from(''), {
    ...directBackupMeta('amd64', IMAGE),
    device: { model: 'X' },
  });
  await assert.rejects(
    d.restore({}, odd.file, true),
    isCli(/기기 속성이 다릅니다/)
  );

  await d.restore({}, file, true);
  assert.ok(runs() > before);
  assert.deepEqual(sys.lines.err, []);
});

it('direct backup: 이미지가 없으면 끄기 전에, 묶다 실패하면 만들다 만 파일을 지운다. 옛 백업은 경고하고 되돌린다', async () => {
  const none = directSys(() => null);
  await assert.rejects(
    createDirectDriver(none, none.home).backup({}, join(none.base, 'x.tar')),
    isCli(/iris-box build/)
  );
  assert.equal(none.calls.filter((c) => c.kind === 'run').length, 0);

  const sys = fakeSys({
    capture: (_c, args) =>
      args[0] === 'image'
        ? ok('amd64')
        : args[0] === 'inspect'
          ? ok('false')
          : null,
    run: (_c, args) => (args[0] === 'run' ? 1 : 0),
  });
  writeConfig(sys);
  const out = join(sys.base, 'y.tar');
  await assert.rejects(
    createDirectDriver(sys, sys.home).backup({}, out),
    isCli(/백업에 실패했습니다/)
  );
  assert.throws(() => statSync(out), /ENOENT/);

  const legacy = directSys(() => 'amd64');
  const old = join(legacy.base, 'old.tar');
  writeFileSync(old, LEGACY);
  await createDirectDriver(legacy, legacy.home).restore({}, old, true);
  assert.deepEqual(legacy.lines.err, [
    '주의: 메타데이터가 없는 이전 형식의 백업이라 CPU 구조·안드로이드 이미지가 같은지 확인하지 못했습니다.',
  ]);
});
