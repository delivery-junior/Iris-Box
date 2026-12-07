import { it, onTestFinished } from 'vitest';
// test/vm-tar.test.mjs 를 옮겼다 (단언 그대로).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tarArchive } from '../../src/driver/index.ts';

it('tarArchive: 512 바이트 단위이고 끝에 빈 블록 두 개가 있다', () => {
  const tar = tarArchive([{ name: 'a', data: 'x' }]);
  assert.equal(tar.length, 512 + 512 + 1024);
  assert.equal(tar.subarray(0, 1).toString(), 'a');
  assert.equal(tar.subarray(257, 262).toString(), 'ustar');
  assert.equal(tar.subarray(124, 135).toString(), '00000000001');
  assert.ok(tar.subarray(1024).every((b) => b === 0));
});

it('tarArchive: 크기가 블록의 배수이면 채움 블록을 더하지 않고, 빈 목록도 된다', () => {
  assert.equal(
    tarArchive([{ name: 'b.bin', data: Buffer.alloc(1024, 7), mode: 0o755 }])
      .length,
    512 + 1024 + 1024
  );
  assert.equal(tarArchive([]).length, 1024);
});

it('tarArchive: 같은 입력이면 같은 결과 (시각을 넣지 않는다)', () => {
  const entries = [{ name: 'env', data: 'IRIS_TOKEN=t\n', mode: 0o600 }];
  assert.deepEqual(tarArchive(entries), tarArchive(entries));
});

it('tarArchive: 경로 구분자·긴 이름·빈 이름은 거부한다', () => {
  for (const name of ['../x', 'a/b', '', 'x'.repeat(101), '한글']) {
    assert.throws(() => tarArchive([{ name, data: '' }]), /파일 이름/);
  }
});

// tar 명령이 있는 곳(Linux·macOS·Windows 10+)에서는 실제 tar 로 풀어 내용과 권한을 확인한다.
it('tarArchive: 실제 tar 가 풀 수 있다', (context) => {
  if (spawnSync('tar', ['--version']).status !== 0)
    return context.skip('tar 명령이 없습니다');
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-tar-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const apk = Buffer.from(Array.from({ length: 3000 }, (_, i) => i % 251));
  writeFileSync(
    join(dir, 'p.tar'),
    tarArchive([
      { name: 'config', data: 'IMAGE=redroid/redroid:14.0.0-latest\n' },
      { name: 'Iris.apk', data: apk },
      { name: 'run-iris.sh', data: '#!/system/bin/sh\n', mode: 0o755 },
    ])
  );
  const r = spawnSync('tar', ['-xf', 'p.tar'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(join(dir, 'config'), 'utf8'),
    'IMAGE=redroid/redroid:14.0.0-latest\n'
  );
  assert.deepEqual(readFileSync(join(dir, 'Iris.apk')), apk);
  if (process.platform !== 'win32')
    assert.equal(statSync(join(dir, 'run-iris.sh')).mode & 0o777, 0o755);
});
