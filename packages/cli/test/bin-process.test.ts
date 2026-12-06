// bin/iris-box.mjs 를 실제 프로세스로 실행한다 (빌드 없이 TypeScript 원본으로). docker 가 필요한 명령은 부르지 않는다.
// test/bin.test.mjs 를 옮겼다 (단언 그대로). 표준 오류가 비어 있는지도 본다 — Node 가 실험 기능 경고를 찍으면 실패한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it, onTestFinished } from 'vitest';

const bin = fileURLToPath(
  new URL('../../../bin/iris-box.mjs', import.meta.url)
);

function cli(home: string, ...args: string[]) {
  // PATH 를 비워 어떤 경우에도 docker·npx 같은 바깥 명령이 실행되지 않게 한다.
  const env = { IRIS_BOX_HOME: home, PATH: '' };
  const r = spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

it('진입점: help, 모르는 명령, init → token', () => {
  const home = mkdtempSync(join(tmpdir(), 'iris-box-bin-'));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));

  const help = cli(home, 'help');
  assert.equal(help.code, 0);
  assert.match(help.out, /iris-box doctor/);
  assert.equal(help.err, '');

  const unknown = cli(home, 'nope');
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /모르는 명령입니다: nope/);

  const early = cli(home, 'token');
  assert.equal(early.code, 1);
  assert.match(early.err, /오류: 설정이 없습니다/);

  assert.equal(cli(home, 'init').code, 0);
  const token = cli(home, 'token');
  assert.equal(token.code, 0);
  assert.match(token.out, /^[0-9a-f]{64}\n$/);
  assert.equal(token.err, '');
  assert.match(
    readFileSync(join(home, '.env'), 'utf8'),
    /^IRIS_BOX_IMAGE=iris-box:local$/m
  );
  if (process.platform !== 'win32')
    assert.equal(statSync(join(home, '.env')).mode & 0o777, 0o600);
});

it('진입점: TypeScript 를 못 읽는 Node 이고 빌드한 것도 없으면 방법을 한 줄로 알려 주고 1 로 끝난다', () => {
  // TypeScript 지원을 끈 Node 를 흉내 낸다. 진입점만 빈 폴더에 복사해 빌드한 것(packages/cli/dist)이 없게 한다.
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-bin-nots-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'bin'));
  copyFileSync(bin, join(dir, 'bin', 'iris-box.mjs'));
  const r = spawnSync(
    process.execPath,
    ['--no-experimental-strip-types', join(dir, 'bin', 'iris-box.mjs'), 'help'],
    { encoding: 'utf8', env: { PATH: '' } }
  );
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.match(
    r.stderr,
    /^오류: 이 Node 는 TypeScript 원본을 바로 실행하지 못합니다/
  );
  assert.match(r.stderr, /npm ci && npm run build/);
});
