// host/process.ts: 진짜 자식 프로세스로 확인한다. 띄우는 것은 node 자신(process.execPath)뿐이다.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  createProcessHost,
  DEFAULT_STOP_GRACE_MS,
  MAX_LINE_CHARS,
} from '../../src/host/index.ts';

const node = process.execPath;
const host = createProcessHost();

function run(
  script: string,
  extra: {
    ipc?: boolean;
    cwd?: string;
    env?: Record<string, string | undefined>;
  } = {}
) {
  return host.spawn({ cmd: node, args: ['-e', script], ...extra });
}

function collect(handle: ReturnType<typeof run>) {
  const lines: string[] = [];
  handle.onLine((stream, line) => lines.push(`${stream}:${line}`));
  return lines;
}

describe('createProcessHost', () => {
  it('표준 출력·오류를 줄마다 주고, 조각난 줄과 끝의 남은 조각도 한 줄로 준다', async () => {
    const child = run(
      "process.stdout.write('a\\r\\nb'); setTimeout(() => { process.stdout.write('c\\nlast'); process.stderr.write('e1\\n'); }, 20)"
    );
    const lines = collect(child);
    expect(child.pid).toBeTypeOf('number');
    expect(await child.exited).toEqual({ code: 0, signal: null });
    expect(lines.filter((l) => l.startsWith('stdout'))).toEqual([
      'stdout:a',
      'stdout:bc',
      'stdout:last',
    ]);
    expect(lines).toContain('stderr:e1');
  });

  it('인자를 셸 없이 그대로 넘기고 cwd · env 를 쓴다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'iris-box-process-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const child = host.spawn({
      cmd: node,
      args: [
        '-e',
        'console.log(JSON.stringify([process.argv[1], process.cwd(), process.env.IRIS_BOX_T]))',
        '$(echo no); `x` | & ;',
      ],
      cwd: dir,
      env: { IRIS_BOX_T: 'v', PATH: process.env.PATH },
    });
    const lines = collect(child);
    await child.exited;
    expect(JSON.parse(lines[0]!.slice('stdout:'.length))).toEqual([
      '$(echo no); `x` | & ;',
      realpathSync(dir),
      'v',
    ]);
  });

  it('줄 바꿈 없이 아주 긴 출력은 MAX_LINE_CHARS 마다 잘라 낸다', async () => {
    const child = run(
      `process.stdout.write('x'.repeat(${MAX_LINE_CHARS} * 2 + 5))`
    );
    const lines = collect(child);
    await child.exited;
    expect(lines.map((l) => l.length - 'stdout:'.length)).toEqual([
      MAX_LINE_CHARS,
      MAX_LINE_CHARS,
      5,
    ]);
  });

  it('손자 프로세스가 출력 통로를 쥐고 있어도 자식이 끝나면 closeGraceMs 뒤에 exited 가 끝난다', async () => {
    const quick = createProcessHost({ closeGraceMs: 50 });
    const child = quick.spawn({
      cmd: node,
      args: [
        '-e',
        "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: 'inherit' }).unref(); process.exit(3)",
      ],
    });
    const started = Date.now();
    expect(await child.exited).toEqual({ code: 3, signal: null });
    expect(Date.now() - started).toBeLessThan(1200);
  });

  it('ipc 를 켜면 메시지를 주고받는다', async () => {
    const child = run(
      "process.on('message', (m) => { process.send({ echo: m }); process.disconnect(); })",
      { ipc: true }
    );
    const got = new Promise((resolve) => child.onMessage(resolve));
    child.send({ hello: 1 });
    expect(await got).toEqual({ echo: { hello: 1 } });
    await child.exited;
    // 끝난 뒤에 보내도 던지지 않는다
    child.send('late');
  });

  it('ipc 를 켜지 않았으면 send 는 아무것도 하지 않는다', async () => {
    const child = run('setTimeout(() => {}, 50)');
    child.send({ ignored: true });
    expect((await child.exited).code).toBe(0);
  });

  it('없는 명령은 던지지 않고 exited 가 code null 로 끝난다', async () => {
    const child = host.spawn({
      cmd: 'iris-box-test-no-such-command',
      args: [],
    });
    expect(await child.exited).toEqual({ code: null, signal: null });
    // 이미 끝났으면 stop 은 같은 결과를 돌려준다
    expect(await child.stop()).toEqual({ code: null, signal: null });
  });

  it('stop: 정상 종료 요청에 끝나면 그 결과', async () => {
    const child = run('setInterval(() => {}, 1000)');
    const lines = collect(child);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const exit = await child.stop(DEFAULT_STOP_GRACE_MS);
    expect(exit.code !== 0 || exit.signal !== null).toBe(true);
    expect(lines).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')(
    'stop: 정상 종료 요청을 무시하면 graceMs 뒤 강제로 끝낸다',
    async () => {
      const child = run(
        "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"
      );
      await new Promise<void>((resolve) =>
        child.onLine((_stream, line) => line === 'ready' && resolve())
      );
      expect(await child.stop(50)).toEqual({ code: null, signal: 'SIGKILL' });
    }
  );
});
