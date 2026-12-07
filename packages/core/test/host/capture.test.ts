// 점검 명령을 기다리는 방법: 이벤트 루프를 막지 않는 processCapture(데스크톱 백엔드)와 sys.capture 를 그대로 쓰는 syncCapture(CLI).
import assert from 'node:assert/strict';
import { it } from 'vitest';
import type {
  ChildExit,
  ChildHandle,
  ProcessHost,
} from '../../src/api/system.ts';
import {
  createProcessHost,
  PROBE_TIMEOUT_MS,
  processCapture,
  syncCapture,
} from '../../src/host/index.ts';
import { ok } from '@iris-box/testkit';

const node = process.execPath;

it('processCapture: 진짜 자식 프로세스의 표준 출력·오류를 앞뒤 공백 없이 받고, 종료 코드로 성공을 정한다', async () => {
  const capture = processCapture(createProcessHost({ closeGraceMs: 50 }));
  assert.deepEqual(
    await capture(node, [
      '-e',
      'console.log(" a"); console.log("b "); console.error("warn")',
    ]),
    { ok: true, out: 'a\nb', err: 'warn', missing: false }
  );
  assert.deepEqual(
    await capture(node, ['-e', 'console.error("nope"); process.exit(3)']),
    { ok: false, out: '', err: 'nope', missing: false }
  );
  // 시작하지 못하면 missing
  const absent = await capture('iris-box-no-such-command-7f3a', []);
  assert.equal(absent.ok, false);
  assert.equal(absent.missing, true);
});

it('processCapture: 기다리는 동안 이벤트 루프가 다른 일을 한다 (spawnSync 와 다른 점)', async () => {
  const capture = processCapture(createProcessHost({ closeGraceMs: 50 }));
  let ticks = 0;
  const timer = setInterval(() => ticks++, 10);
  try {
    const r = await capture(node, ['-e', 'setTimeout(() => {}, 300)']);
    assert.equal(r.ok, true);
  } finally {
    clearInterval(timer);
  }
  assert.ok(ticks >= 5, `ticks=${ticks}`);
});

/** 스스로 끝나지 않고, stop 을 받으면 신호로 끝나는 가짜 자식 */
function hangingProcesses() {
  const stops: (number | undefined)[] = [];
  const processes: ProcessHost = {
    spawn() {
      let finish!: (exit: ChildExit) => void;
      let listener: (s: 'stdout' | 'stderr', l: string) => void = () => {};
      const exited = new Promise<ChildExit>((resolve) => (finish = resolve));
      const handle: ChildHandle = {
        pid: 1,
        onLine: (next) => {
          listener = next;
          listener('stdout', 'partial');
        },
        onMessage: () => {},
        send: () => {},
        exited,
        async stop(graceMs) {
          stops.push(graceMs);
          finish({ code: null, signal: 'SIGTERM' });
          return exited;
        },
      };
      return handle;
    },
  };
  return { processes, stops };
}

it('processCapture: 정해진 시간 안에 끝나지 않으면 끝내고 실패로 돌려준다 (missing 아님)', async () => {
  const { processes, stops } = hangingProcesses();
  const r = await processCapture(processes, 20)('powershell.exe', ['-c', '1']);
  assert.deepEqual(r, {
    ok: false,
    out: 'partial',
    err: 'powershell.exe 이(가) 0.02초 안에 끝나지 않았습니다.',
    missing: false,
  });
  assert.deepEqual(stops, [1_000]);
  assert.equal(PROBE_TIMEOUT_MS, 15_000);
});

it('syncCapture: sys.capture 의 답을 그대로', async () => {
  const calls: string[][] = [];
  const capture = syncCapture({
    capture: (cmd, args) => {
      calls.push([cmd, ...args]);
      return ok('hi');
    },
  });
  assert.deepEqual(await capture('docker', ['info']), ok('hi'));
  assert.deepEqual(calls, [['docker', 'info']]);
});
