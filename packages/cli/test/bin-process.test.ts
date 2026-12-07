// bin/iris-box.mjs 를 실제 프로세스로 실행한다 (빌드 없이 TypeScript 원본으로). docker 가 필요한 명령은 부르지 않는다.
// test/bin.test.mjs 를 옮겼다 (단언 그대로). 표준 오류가 비어 있는지도 본다 — Node 가 실험 기능 경고를 찍으면 실패한다.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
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
  copyFileSync(join(bin, '..', 'source.mjs'), join(dir, 'bin', 'source.mjs'));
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

it('진입점: TypeScript 를 못 읽는 Node 라도 빌드한 것(packages/cli/dist/bin.js)이 있으면 그것을 실행한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-bin-built-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'bin'));
  copyFileSync(bin, join(dir, 'bin', 'iris-box.mjs'));
  copyFileSync(join(bin, '..', 'source.mjs'), join(dir, 'bin', 'source.mjs'));
  mkdirSync(join(dir, 'packages', 'cli', 'dist'), { recursive: true });
  writeFileSync(
    join(dir, 'packages', 'cli', 'dist', 'bin.js'),
    "process.stdout.write('built ' + process.argv.slice(2).join(' '));"
  );
  writeFileSync(
    join(dir, 'packages', 'cli', 'package.json'),
    '{"type":"module"}'
  );
  const r = spawnSync(
    process.execPath,
    ['--no-experimental-strip-types', join(dir, 'bin', 'iris-box.mjs'), 'help'],
    { encoding: 'utf8', env: { PATH: '' } }
  );
  assert.equal(r.stderr, '');
  assert.equal(r.stdout, 'built help');
  assert.equal(r.status, 0);
});

it('bin/source.mjs: 저장소 모든 패키지의 내보낸 경로(하위 경로 포함)를 node_modules 없이 원본 파일로 찾는다', async () => {
  const root = new URL('../../../', import.meta.url);
  const { sourceOf } = (await import(new URL('bin/source.mjs', root).href)) as {
    sourceOf(specifier: string, root: URL): string | null;
  };
  let seen = 0;
  for (const dir of ['packages', 'apps']) {
    for (const name of readdirSync(new URL(`${dir}/`, root))) {
      const manifest = new URL(`${dir}/${name}/package.json`, root);
      if (!existsSync(manifest)) continue;
      const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as {
        name: string;
        exports?: Record<string, Record<string, string> | string>;
      };
      for (const [sub, entry] of Object.entries(pkg.exports ?? {})) {
        const specifier = `${pkg.name}${sub.slice(1)}`;
        const want =
          typeof entry === 'object' ? entry['@iris-box/source'] : undefined;
        const got = sourceOf(specifier, root);
        if (!want || !pkg.name.startsWith('@iris-box/')) continue;
        assert.equal(
          got,
          new URL(want, new URL(`${dir}/${name}/`, root)).href,
          specifier
        );
        assert.ok(existsSync(new URL(got!)), specifier);
        seen++;
      }
    }
  }
  assert.ok(seen >= 10, `찾은 경로 ${seen}개`);
  assert.equal(sourceOf('@iris-box/core/no-such', root), null);
  assert.equal(sourceOf('@iris-box/no-such', root), null);
  assert.equal(sourceOf('vitest', root), null);
});

it('커버리지 정직성 검사는 lib/ 가 없어도 돈다', () => {
  const script = fileURLToPath(
    new URL('../../../scripts/check-coverage-honesty.mjs', import.meta.url)
  );
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /숨기는 설정·주석이 없습니다/);
});

it('진입점: 받는 쪽이 먼저 닫혀도(EPIPE) 스택을 찍지 않고 0 으로 끝난다', async () => {
  const home = mkdtempSync(join(tmpdir(), 'iris-box-bin-'));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const child = spawn(process.execPath, [bin, 'help'], {
    env: { IRIS_BOX_HOME: home, PATH: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // 자식이 쓰기 전에 읽는 쪽을 닫는다 (`| head -0` 과 같다)
  child.stdout.destroy();
  let err = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk;
  });
  const code = await new Promise<number | null>((done) =>
    child.on('close', (c) => done(c))
  );
  assert.equal(err, '');
  assert.equal(code, 0);
});

it('표준 오류만 먼저 닫혀도 표준 출력은 끝까지 쓰고 정한 종료 코드로 끝난다 (실제 프로세스)', async () => {
  const root = new URL('../../../', import.meta.url).href;
  // 표준 오류에 쓴 뒤 잠시 있다가 표준 출력에 쓰는 작은 자식 — 진입점과 같은 방법으로 원본을 불러온다
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { registerHooks } from 'node:module';
import { sourceOf } from '${root}bin/source.mjs';
registerHooks({ resolve(s, c, next) { const url = sourceOf(s, new URL('${root}')); return url ? { url, shortCircuit: true } : next(s, c); } });
const { quietOnBrokenPipe } = await import('${root}packages/cli/src/pipe.ts');
quietOnBrokenPipe(['status'], { stdout: process.stdout, stderr: process.stderr }, () => process.exit(process.exitCode ?? 0));
process.stderr.write('안내\\n');
setTimeout(() => { process.stdout.write('끝까지\\n'); process.exitCode = 3; }, 200);`,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  child.stderr.destroy();
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk;
  });
  const code = await new Promise<number | null>((done) =>
    child.on('close', (c) => done(c))
  );
  assert.equal(out, '끝까지\n');
  assert.equal(code, 3);
});
