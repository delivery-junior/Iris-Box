// 데스크톱 쪽 드라이버 선택지: 토큰을 설정 파일 밖에서 받기(token), 오래 걸리는 docker 명령을 이벤트 루프를 막지 않고
// 돌리기(processes / processRunner), 토큰 없는 설정 만들기와 설정 파일의 토큰 지우기. CLI 의 기본 동작은 그대로다.
import { fakePorts } from '@iris-box/testkit';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import type {
  ArtifactSpec,
  ChildExit,
  ChildHandle,
  ChildSpec,
  ProcessHost,
} from '../../src/index.ts';
import {
  createDirectRuntime,
  createRuntimeDrivers,
  dropConfigToken,
  initConfig,
  peekConfig,
  processRunner,
} from '../../src/driver/index.ts';
import { syncCapture } from '../../src/host/capture.ts';
import { dockerArgs, fakeSys, isCli, ok, writeConfig } from './helpers.ts';

const SPEC: ArtifactSpec = {
  id: 'iris-ex-apk',
  version: 'v0.36',
  platform: 'any',
  arch: 'any',
  url: 'https://example.invalid/Iris-EX.apk',
  sha256: createHash('sha256').update('APK').digest('hex'),
  bytes: 3,
  license: 'MIT',
  sourceUrl: 'https://example.invalid/src',
  notice: '시험용 고지',
};

/** 띄운 것을 기록하고, 줄 몇 개를 낸 뒤 정해진 결과로 끝나는 가짜 ProcessHost */
function fakeProcesses(
  exit: ChildExit = { code: 0, signal: null },
  lines: string[] = ['step 1', 'step 2']
) {
  const spawned: ChildSpec[] = [];
  const processes: ProcessHost = {
    spawn(spec) {
      spawned.push(spec);
      let listener: (
        stream: 'stdout' | 'stderr',
        line: string
      ) => void = () => {};
      const handle: ChildHandle = {
        pid: 1,
        onLine: (next) => void (listener = next),
        onMessage: () => {},
        send: () => {},
        exited: Promise.resolve().then(() => {
          for (const line of lines) listener('stdout', line);
          return exit;
        }),
        stop: async () => exit,
      };
      return handle;
    },
  };
  return { processes, spawned };
}

it('processRunner: 출력을 줄마다 넘기고 종료 코드를 돌려준다. 시작하지 못하면 host 오류, 신호로 끝나면 1', async () => {
  const { processes, spawned } = fakeProcesses();
  const seen: string[] = [];
  assert.equal(
    await processRunner(processes)('docker', ['build'], (l) => seen.push(l)),
    0
  );
  assert.deepEqual(seen, ['step 1', 'step 2']);
  assert.deepEqual(spawned, [{ cmd: 'docker', args: ['build'] }]);
  // onLine 이 없어도 된다
  assert.equal(await processRunner(processes)('docker', []), 0);

  await assert.rejects(
    processRunner(fakeProcesses({ code: null, signal: null }).processes)(
      'docker',
      []
    ),
    isCli(/docker 를 실행하지 못했습니다/)
  );
  assert.equal(
    await processRunner(
      fakeProcesses({ code: null, signal: 'SIGKILL' }).processes
    )('docker', []),
    1
  );
});

it('token: 설정 파일에 토큰이 없어도 주어진 토큰을 안드로이드에 넣고, 상태 확인에도 그 토큰을 쓴다 (파일에는 쓰지 않는다)', async () => {
  const off = fakeSys({
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
    fetch: async () => new Response('{}', { status: 401 }),
  });
  writeConfig(off, 'IRIS_BOX_PORT=3000\n');
  let asked = 0;
  const token = async () => {
    asked++;
    return 'secret-from-store';
  };
  const d = createDirectRuntime(off, off.home, { token, ports: fakePorts() });
  await d.up();
  const put = off.calls.find(
    (c) => c.kind === 'capture' && c.args?.includes('exec')
  ) as { options?: { input?: string } };
  assert.equal(put.options?.input, 'IRIS_TOKEN=secret-from-store\n');
  assert.equal(peekConfig(off.home).IRIS_TOKEN, undefined);
  assert.ok(asked >= 1);

  // 켜져 있을 때의 상태 확인: Iris-EX 에 그 토큰으로 묻는다
  const on = fakeSys({
    capture: (_c, args) => {
      if (args[0] === 'inspect') return ok('true');
      if (args[0] === 'exec') return ok('1');
      return null;
    },
    fetch: async () => new Response('{}', { status: 401 }),
  });
  writeConfig(on, 'IRIS_BOX_PORT=3000\n');
  await createDirectRuntime(on, on.home, { token }).status();
  const fetched = on.calls.find((c) => c.kind === 'fetch') as {
    init?: { headers?: Record<string, string> };
  };
  assert.equal(
    fetched.init?.headers?.Authorization,
    'Bearer secret-from-store'
  );
});

it('createRuntimeDrivers({ processes, token }): 이미지 만들기·켜기·끄기는 ProcessHost 로, 출력 줄마다 진행을 다시 알린다', async () => {
  const sys = fakeSys({
    fetch: async () => new Response('APK', { status: 200 }),
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
  });
  writeConfig(sys, 'IRIS_BOX_PORT=3000\n');
  const { processes, spawned } = fakeProcesses();
  const { direct } = createRuntimeDrivers(sys, sys.home, {
    processes,
    token: async () => 'tok',
    // 켜기 전 점검의 짧은 명령은 가짜 sys 로 답한다 (processes 로 가는 것은 아래 시험이 본다)
    direct: { irisApk: SPEC, capture: syncCapture(sys), ports: fakePorts() },
  });
  const steps: string[] = [];
  await direct.prepare((p) => steps.push(p.step));
  await direct.up((p) => steps.push(p.step));
  await direct.down();
  assert.deepEqual(steps, [
    'build-image',
    'build-image',
    'build-image',
    'start-container',
    'start-container',
    'start-container',
  ]);
  assert.deepEqual(
    spawned.map((s) => (s.args[0] === 'build' ? 'build' : s.args.at(-1))),
    ['build', '-d', 'stop']
  );
  // sys.run(끝날 때까지 막는 실행)은 부르지 않았다
  assert.deepEqual(dockerArgs(sys, 'run'), []);

  // processes 가 없으면 지금처럼 sys.run
  const plain = fakeSys({
    fetch: async () => new Response('APK', { status: 200 }),
  });
  writeConfig(plain);
  await createRuntimeDrivers(plain, plain.home, {
    direct: { irisApk: SPEC },
  }).direct.prepare();
  assert.equal(dockerArgs(plain, 'run').length, 1);
});

it('direct.down: 켜져 있으면 종료를 요청하고 기다린다 (실패하면 한 줄 오류)', async () => {
  const sys = fakeSys();
  writeConfig(sys);
  const { processes, spawned } = fakeProcesses({ code: 3, signal: null });
  const { direct } = createRuntimeDrivers(sys, sys.home, {
    processes,
    // 끄기는 토큰을 읽지 않는다
    token: async () => {
      throw new Error('토큰을 읽으면 안 됩니다');
    },
  });
  await assert.rejects(
    direct.down(),
    isCli(/끄지 못했습니다 \(docker compose stop 종료 코드 3\)/)
  );
  assert.deepEqual(spawned[0]!.args.slice(-3), ['stop', '-t', '30']);
});

it('initConfig({ token: false }) 는 토큰 없이 기본값만, dropConfigToken 은 토큰 줄만 지운다 (0600)', () => {
  const sys = fakeSys();
  const { envFile, created } = initConfig(sys.home, null, { token: false });
  assert.equal(created, false);
  const config = peekConfig(sys.home);
  assert.equal(config.IRIS_TOKEN, undefined);
  assert.equal(config.IRIS_BOX_BIND, '127.0.0.1');

  // 토큰이 없으면 파일을 건드리지 않는다
  const before = readFileSync(envFile, 'utf8');
  dropConfigToken(sys.home);
  assert.equal(readFileSync(envFile, 'utf8'), before);

  writeConfig(sys, 'IRIS_BOX_PORT=3100\nIRIS_TOKEN=old\nIRIS_BOX_NAME=x\n');
  dropConfigToken(sys.home);
  assert.deepEqual(peekConfig(sys.home), {
    IRIS_BOX_PORT: '3100',
    IRIS_BOX_NAME: 'x',
  });
  if (process.platform !== 'win32')
    assert.equal(statSync(join(sys.home, '.env')).mode & 0o777, 0o600);
});
