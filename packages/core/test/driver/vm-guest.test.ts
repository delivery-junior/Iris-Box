import { it, onTestFinished } from 'vitest';
// test/vm-guest.test.mjs 를 옮겼다 (단언 그대로).
// vm 게스트 이미지 안의 셸 함수(vm/guest/rootfs/usr/local/lib/iris-box/{disk,image})를 이 컴퓨터의 sh 로 돌려 본다.
// 진짜 /sys 나 디스크는 건드리지 않는다 — 가짜 /sys 폴더(SYSFS)와 임시 파일을 쓴다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LIB = new URL(
  '../../../../vm/guest/rootfs/usr/local/lib/iris-box/',
  import.meta.url
).pathname;
const hasSh = spawnSync('sh', ['-c', 'true']).status === 0;

/** 게스트 함수 파일을 불러 script 를 실행하고 표준 출력을 돌려준다. */
function run(
  file: string,
  script: string,
  env: Record<string, string> = {},
  ...args: string[]
) {
  const r = spawnSync(
    'sh',
    ['-c', `. "$0"; ${script}`, join(LIB, file), ...args],
    {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...env },
    }
  );
  return { code: r.status, out: r.stdout.trim() };
}

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'iris-guest-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

it(
  'disk_by_serial: virtio-blk 의 /sys/block/vdX/serial 로 디스크를 찾는다',
  { skip: !hasSh },
  () => {
    const sys = scratch();
    for (const [dev, serial] of [
      ['vda', 'irisbox-os'],
      ['vdb', 'irisbox-data'],
      ['vdc', 'irisbox-payload'],
    ]) {
      mkdirSync(join(sys, 'block', dev!), { recursive: true });
      writeFileSync(join(sys, 'block', dev!, 'serial'), `${serial}\n`);
    }
    mkdirSync(join(sys, 'block', 'sda'), { recursive: true }); // virtio 가 아닌 디스크는 보지 않는다
    assert.equal(
      run('disk', 'disk_by_serial irisbox-data', { SYSFS: sys }).out,
      '/dev/vdb'
    );
    assert.equal(
      run('disk', 'disk_by_serial irisbox-payload', { SYSFS: sys }).out,
      '/dev/vdc'
    );
    assert.deepEqual(
      run('disk', 'disk_by_serial irisbox-none', { SYSFS: sys }),
      { code: 0, out: '' }
    );
  }
);

it(
  'disk_is_blank: 1MiB 를 다 읽었고 전부 0 일 때만 새 디스크로 본다',
  { skip: !hasSh },
  () => {
    const dir = scratch();
    const blank = join(dir, 'blank');
    writeFileSync(blank, Buffer.alloc(2 * 1048576));
    const used = join(dir, 'used');
    const data = Buffer.alloc(2 * 1048576);
    data[1080] = 0x53; // ext4 superblock 의 매직 근처에 0 이 아닌 바이트
    writeFileSync(used, data);
    const short = join(dir, 'short'); // 읽다가 끝나는 장치(읽기 오류 흉내) — 0 뿐이어도 새것으로 보지 않는다
    writeFileSync(short, Buffer.alloc(4096));
    const blankCheck = 'disk_is_blank "$1" && echo blank || echo keep';
    assert.equal(run('disk', blankCheck, {}, blank).out, 'blank');
    assert.equal(run('disk', blankCheck, {}, used).out, 'keep');
    assert.equal(run('disk', blankCheck, {}, short).out, 'keep');
    assert.equal(run('disk', blankCheck, {}, join(dir, 'missing')).out, 'keep');
  }
);

it(
  'normalize_image: 레지스트리가 없는 이름만 Docker Hub 로 보내고, 태그+digest 는 digest 만 남긴다',
  { skip: !hasSh },
  () => {
    const cases = {
      'redroid/redroid:14.0.0-latest':
        'docker.io/redroid/redroid:14.0.0-latest',
      'redroid/redroid:14.0.0-latest@sha256:abc':
        'docker.io/redroid/redroid@sha256:abc',
      'docker.io/redroid/redroid@sha256:abc':
        'docker.io/redroid/redroid@sha256:abc',
      'ghcr.io/someone/redroid:15': 'ghcr.io/someone/redroid:15',
      'registry.example:5000/redroid:15': 'registry.example:5000/redroid:15',
      'localhost/redroid:dev': 'localhost/redroid:dev',
      'redroid:14': 'docker.io/library/redroid:14',
      'quay.io/a/b/c:1@sha256:abc': 'quay.io/a/b/c@sha256:abc',
    };
    for (const [input, want] of Object.entries(cases)) {
      assert.equal(
        run('image', 'normalize_image "$1"', {}, input).out,
        want,
        input
      );
    }
  }
);
