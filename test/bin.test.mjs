// bin/iris-box.mjs 를 실제 프로세스로 실행한다. docker 가 필요한 명령은 부르지 않는다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/iris-box.mjs', import.meta.url));

function cli(home, ...args) {
  // PATH 를 비워 어떤 경우에도 docker·npx 같은 바깥 명령이 실행되지 않게 한다.
  const env = { IRIS_BOX_HOME: home, PATH: '', NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE ?? '' };
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('진입점: help, 모르는 명령, init → token', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'iris-box-bin-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));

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
  assert.match(readFileSync(join(home, '.env'), 'utf8'), /^IRIS_BOX_IMAGE=iris-box:local$/m);
  if (process.platform !== 'win32') assert.equal(statSync(join(home, '.env')).mode & 0o777, 0o600);
});
