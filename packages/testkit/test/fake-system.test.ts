// 가짜 System 자신의 테스트: 기록, 기본 응답, 바꾸기, 임시 폴더 정리.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it, onTestFinished } from 'vitest';
import {
  bad,
  createFakeSystem,
  createVmSystem,
  dockerArgs,
  fakeHostFs,
  hostCapture,
  missing,
  ok,
  writeConfig,
  type FakeSystemOptions,
} from '../src/index.ts';

function fake(options?: FakeSystemOptions) {
  const sys = createFakeSystem(options);
  onTestFinished(() => sys.cleanup());
  return sys;
}

it('임시 폴더 안에 설정 폴더·패키지 루트를 두고, cleanup 으로 지운다', () => {
  const sys = createFakeSystem();
  assert.equal(sys.env.IRIS_BOX_HOME, sys.home);
  assert.equal(sys.home, join(sys.base, 'home'));
  assert.equal(existsSync(join(sys.root, 'image')), true);
  assert.equal(sys.platform, 'linux');
  assert.equal(sys.arch, 'arm64');
  assert.equal(sys.isTTY, true);
  assert.equal(sys.owner, '1000:1000');
  assert.equal(sys.WebSocket, globalThis.WebSocket);
  sys.cleanup();
  assert.equal(existsSync(sys.base), false);
});

it('기본 응답: 정상 호스트, 그 밖의 capture 는 "true", run·pipeFile 은 0, fetch 는 실패', async () => {
  const sys = fake({ env: { EXTRA: '1' }, platform: 'darwin', arch: 'x64' });
  assert.equal(sys.env.EXTRA, '1');
  assert.equal(sys.env.IRIS_BOX_HOME, sys.home);
  assert.equal(sys.platform, 'darwin');
  assert.equal(sys.capture('getconf', ['PAGESIZE']).out, '4096');
  assert.equal(sys.capture('docker', ['ps']).out, 'true');
  assert.equal(sys.run('docker', ['ps']), 0);
  assert.equal(await sys.pipeFile('/f', 'docker', ['exec']), 0);
  await assert.rejects(
    sys.fetch('http://127.0.0.1:1/'),
    /fetch 가 준비되지 않았습니다/
  );
  await assert.rejects(
    sys.spawnDetached('qemu', ['-x'], '/log'),
    /준비되지 않았습니다/
  );
  await assert.rejects(sys.connect('/sock'), /준비되지 않았습니다/);
  await sys.sleep(5);
  assert.equal(sys.isAlive(1), false);
  sys.kill(1);
  sys.out('o');
  sys.err('e');
  assert.deepEqual(sys.lines, { out: ['o'], err: ['e'] });
  assert.deepEqual(
    sys.calls.map((c) => c.kind),
    ['capture', 'capture', 'run', 'pipe', 'fetch', 'spawn', 'connect', 'sleep']
  );
  const chunks: unknown[] = [];
  for await (const chunk of sys.stdin) chunks.push(chunk);
  assert.deepEqual(chunks, []);
});

it('바꾸기: capture·run·pipeFile·fetch·그 밖의 속성', async () => {
  const sys = fake({
    capture: (cmd) => (cmd === 'x' ? bad('no') : null),
    run: () => 3,
    pipeFile: () => 4,
    fetch: async (url) => ({ ok: true, url }),
    props: { isTTY: false },
  });
  assert.deepEqual(sys.capture('x', []), bad('no'));
  assert.equal(
    sys.capture('docker', ['info']).out,
    'Ubuntu 24.04|6.8.0|aarch64'
  );
  assert.equal(sys.run('docker', []), 3);
  assert.equal(await sys.pipeFile('/f', 'docker', []), 4);
  assert.deepEqual(await sys.fetch(new URL('http://127.0.0.1:1/a')), {
    ok: true,
    url: 'http://127.0.0.1:1/a',
  });
  assert.equal(sys.isTTY, false);
});

it('hostCapture: docker info · compose · getconf · 카카오톡 패키지 확인에만 답한다', () => {
  assert.deepEqual(
    hostCapture('docker', ['compose', 'version']),
    ok('Docker Compose version v2')
  );
  assert.deepEqual(
    hostCapture('docker', [
      'exec',
      'box',
      'sh',
      '-c',
      'pm list packages com.kakao.talk',
    ]),
    ok('package:com.kakao.talk')
  );
  assert.equal(
    hostCapture('docker', ['exec', 'box', 'sh', '-c', 'getprop']),
    null
  );
  assert.equal(hostCapture('docker', ['ps']), null);
  assert.deepEqual(missing(), { ok: false, out: '', err: '', missing: true });
  assert.deepEqual(bad(), { ok: false, out: '', err: '', missing: false });
});

it('fakeHostFs: 준 파일만 읽고, 없는 파일은 ENOENT', () => {
  const fs = fakeHostFs({ '/a': 'A' }, ['/dev/x']);
  assert.equal(fs.readFileSync('/a', 'utf8'), 'A');
  assert.throws(() => fs.readFileSync('/b', 'utf8'), { code: 'ENOENT' });
  assert.equal(fs.existsSync('/dev/x'), true);
  assert.equal(fs.existsSync('/dev/y'), false);
  fs.accessSync('/dev/x');
  assert.equal(
    fakeHostFs().readFileSync('/proc/filesystems', 'utf8'),
    'nodev\tbinder\n'
  );
});

it('writeConfig · dockerArgs', () => {
  const sys = fake();
  writeConfig(sys);
  assert.match(
    readFileSync(join(sys.home, '.env'), 'utf8'),
    /IRIS_TOKEN=secret-token/
  );
  writeConfig(sys, 'A=1\n');
  assert.equal(readFileSync(join(sys.home, '.env'), 'utf8'), 'A=1\n');
  sys.run('docker', ['ps']);
  sys.capture('docker', ['info']);
  sys.run('npx', ['x']);
  assert.deepEqual(dockerArgs(sys), [['ps'], ['info']]);
  assert.deepEqual(dockerArgs(sys, 'run'), [['ps']]);
});

it('createVmSystem: 소켓 경로·TCP 포트로 QMP 와 게스트 에이전트를 구별하고, 붙을 수 없게도 만든다', async () => {
  const sys = createVmSystem({ agent: null });
  onTestFinished(() => sys.cleanup());
  const qmp = await sys.connect({ host: '127.0.0.1', port: 47610 });
  const qmpByPath = await sys.connect('/x/qmp.sock');
  assert.deepEqual(
    sys.vm.sockets.map((s) => s.name),
    ['qmp', 'qmp']
  );
  await assert.rejects(
    sys.connect({ host: '127.0.0.1', port: 47611 }),
    /ECONNREFUSED/
  );
  await assert.rejects(sys.connect('/x/agent.sock'), /ECONNREFUSED/);
  qmp.destroy();
  qmpByPath.destroy();
  assert.equal(
    sys.vm.sockets.every((s) => s.socket.destroyed),
    true
  );
});
