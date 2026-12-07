// 드라이버 작업 잠금: 한 번에 하나, 남은 잠금(죽은 pid) 치우기, 다른 프로세스가 막 잡은 잠금은 두기.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import {
  acquireDriverLock,
  createDirectRuntime,
  createVmRuntime,
  LOCK_FILE,
  operationText,
  withDriverLock,
} from '../../src/driver/index.ts';
import { fakeSys, isCli, vmSys, writeConfig } from './helpers.ts';

function home() {
  const dir = fakeSys().home;
  mkdirSync(dir, { recursive: true });
  return dir;
}

const holder = (pid: number, op = 'backup') =>
  `${JSON.stringify({ pid, op, startedAt: '2026-12-07T00:00:00.000Z', nonce: 'x' })}\n`;

/** 끝난 프로세스의 pid (살아 있지 않음) */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid as number;

it('잠금: 파일(600)에 pid·작업을 적고, 풀면 지운다. 두 번 풀어도 된다', () => {
  const dir = home();
  const lock = acquireDriverLock(dir, 'up', {
    pid: 4242,
    now: () => new Date('2026-12-07T01:02:03Z'),
  });
  const file = join(dir, LOCK_FILE);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const held = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(
    [held.pid, held.op, held.startedAt],
    [4242, 'up', '2026-12-07T01:02:03.000Z']
  );
  assert.match(held.nonce, /^[0-9a-f]{16}$/);
  lock.release();
  assert.equal(existsSync(file), false);
  lock.release();
  // 그 사이 남의 잠금이 됐으면 풀지 않는다
  const again = acquireDriverLock(dir, 'up');
  writeFileSync(file, holder(process.pid));
  again.release();
  assert.equal(readFileSync(file, 'utf8'), holder(process.pid));
});

it('잠금: 살아 있는 프로세스가 가진 동안은 기다리지 않고 거절한다 (같은 프로세스도)', () => {
  const dir = home();
  const lock = acquireDriverLock(dir, 'backup');
  assert.throws(
    () => acquireDriverLock(dir, 'up'),
    isCli(
      /^다른 작업\(백업, pid \d+, .* 시작\)이 진행 중입니다\. 완료된 뒤 다시 시도하세요\. 진행 중인 작업이 없는데 이 메시지가 계속 나타나면 .*driver\.lock을 삭제하세요\.$/
    )
  );
  lock.release();
  acquireDriverLock(dir, 'up').release();
});

it('잠금: 죽은 pid의 잠금은 치우고 가져간다', () => {
  const dir = home();
  const file = join(dir, LOCK_FILE);
  writeFileSync(file, holder(deadPid()));
  const lock = acquireDriverLock(dir, 'restore');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).op, 'restore');
  lock.release();
  // 기본 판정이 아닌 것도 (isAlive 주입)
  writeFileSync(file, holder(77));
  const seen: number[] = [];
  acquireDriverLock(dir, 'up', {
    isAlive: (pid) => {
      seen.push(pid);
      return false;
    },
  }).release();
  assert.deepEqual(seen, [77]);
});

it('잠금: 읽을 수 없는 잠금은 깨진 것으로 보고 치운다 (다 쓴 뒤에만 내놓으므로 쓰는 중인 잠금은 보이지 않는다)', () => {
  const dir = home();
  const file = join(dir, LOCK_FILE);
  for (const junk of ['', '{"pid":"1"}', 'not json', '{"pid":0,"op":"x"}']) {
    writeFileSync(file, junk);
    acquireDriverLock(dir, 'up').release();
    assert.equal(existsSync(file), false);
  }
  // 잡은 동안 폴더에는 잠금 파일 하나만 (임시 파일 · reclaim 은 남지 않는다)
  writeFileSync(file, holder(deadPid()));
  const lock = acquireDriverLock(dir, 'up');
  assert.deepEqual(readdirSync(dir).sort(), [LOCK_FILE]);
  lock.release();
  assert.deepEqual(readdirSync(dir), []);
});

it('잠금: 보는 사이 바뀌면 다시 보고, 잠금 자리가 폴더면 몇 번 해 보고 멈춘다', () => {
  const dir = home();
  const file = join(dir, LOCK_FILE);
  // 죽은 pid 라 치우려는 사이 다른 프로세스가 새로 잡음 → 치우지 않고, 다음 시도에 그 잠금으로 거절
  writeFileSync(file, holder(11));
  assert.throws(
    () =>
      acquireDriverLock(dir, 'up', {
        isAlive: (pid) => {
          if (pid === 11) {
            writeFileSync(file, holder(12, 'down'));
            return false;
          }
          return true;
        },
      }),
    isCli(/다른 작업\(중지, pid 12/)
  );
  rmSync(file);
  mkdirSync(file);
  assert.throws(
    () => acquireDriverLock(dir, 'up'),
    isCli(/작업 잠금\(.*driver\.lock\)을 얻지 못했습니다/)
  );
});

it('잠금 경쟁: 둘이 같은 남은 잠금을 보고 치워도, 먼저 잡은 쪽의 새 잠금은 지우지 않는다', () => {
  const dir = home();
  const file = join(dir, LOCK_FILE);
  const dead = deadPid();
  writeFileSync(file, holder(dead));
  let winner: ReturnType<typeof acquireDriverLock> | undefined;
  // A 가 남은 잠금을 보고 죽었는지 묻는 사이, B 가 그 잠금을 치우고 새로 잡는다
  assert.throws(
    () =>
      acquireDriverLock(dir, 'up', {
        pid: 1001,
        isAlive: (pid) => {
          if (pid === dead && !winner) {
            winner = acquireDriverLock(dir, 'backup', {
              isAlive: (p) => p !== dead,
            });
            return false;
          }
          return pid === process.pid;
        },
      }),
    isCli(/다른 작업\(백업, pid \d+/)
  );
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).op, 'backup');
  winner?.release();
  assert.equal(existsSync(file), false);

  // B 가 치우는 중(reclaim 을 쥠)이면 A 는 기다리지 않고 거절한다
  writeFileSync(file, holder(dead));
  assert.throws(
    () =>
      acquireDriverLock(dir, 'up', {
        isAlive: (pid) => {
          if (pid === dead)
            writeFileSync(
              join(dir, `${LOCK_FILE}.reclaim`),
              holder(process.pid, 'reclaim')
            );
          return pid !== dead;
        },
      }),
    isCli(/다른 작업이 방금 시작되었습니다/)
  );
  assert.equal(readFileSync(file, 'utf8'), holder(dead));
});

it('reclaim: 쥔 프로세스가 죽었거나 읽을 수 없으면 치우고, 보는 사이 바뀌면 두고, 폴더면 멈춘다', () => {
  const dir = home();
  const file = join(dir, LOCK_FILE);
  const guard = join(dir, `${LOCK_FILE}.reclaim`);
  for (const junk of [holder(deadPid(), 'reclaim'), 'not json']) {
    writeFileSync(file, holder(deadPid()));
    writeFileSync(guard, junk);
    acquireDriverLock(dir, 'up').release();
    assert.deepEqual(readdirSync(dir), []);
  }
  // 죽은 reclaim 을 치우려는 사이 다른 프로세스가 새로 쥠 → 두고, 다음 시도에 그것으로 거절
  writeFileSync(file, holder(21));
  writeFileSync(guard, holder(22, 'reclaim'));
  assert.throws(
    () =>
      acquireDriverLock(dir, 'up', {
        isAlive: (pid) => {
          if (pid === 22) writeFileSync(guard, holder(23, 'reclaim'));
          return pid === 23;
        },
      }),
    isCli(/다른 작업이 방금 시작되었습니다/)
  );
  assert.equal(readFileSync(guard, 'utf8'), holder(23, 'reclaim'));
  rmSync(guard);
  // reclaim 자리를 읽을 수 없으면(폴더) 치우지 못하고 몇 번 해 보고 멈춘다
  mkdirSync(guard);
  assert.throws(
    () => acquireDriverLock(dir, 'up', { isAlive: () => false }),
    isCli(/작업 잠금\(.*driver\.lock\)을 얻지 못했습니다/)
  );
  assert.equal(readFileSync(file, 'utf8'), holder(21));
});

// root 는 권한 비트와 상관없이 쓸 수 있어 이 시험이 뜻이 없다 (CI 는 root 가 아님)
it.skipIf(process.getuid?.() === 0)(
  '잠금: 사용할 수 없는 폴더의 오류는 그대로',
  () => {
    const dir = home();
    chmodSync(dir, 0o500);
    try {
      assert.throws(() => acquireDriverLock(dir, 'up'), /EACCES/);
    } finally {
      chmodSync(dir, 0o700);
    }
  }
);

it('기본 생사 판정: 이 프로세스는 살아 있고, 끝난 프로세스는 아니며, 남의 프로세스(EPERM)는 살아 있다', () => {
  const dir = home();
  const file = join(dir, LOCK_FILE);
  for (const [pid, alive] of [
    [process.pid, true],
    [deadPid(), false],
    [1, true],
  ] as const) {
    writeFileSync(file, holder(pid));
    if (alive)
      assert.throws(() => acquireDriverLock(dir, 'up'), isCli(/진행 중/));
    else acquireDriverLock(dir, 'up').release();
    rmSync(file, { force: true });
  }
});

it('withDriverLock: fn의 결과를 돌려주고, 실패해도 푼다', async () => {
  const dir = home();
  assert.equal(await withDriverLock(dir, 'up', () => 7), 7);
  await assert.rejects(
    withDriverLock(dir, 'up', async () => {
      throw new Error('boom');
    }),
    /boom/
  );
  assert.equal(existsSync(join(dir, LOCK_FILE)), false);
  assert.equal(operationText('install-kakao'), '카카오톡 설치');
  assert.equal(operationText('iris-restart'), 'Iris-EX 다시 시작');
  assert.equal(operationText('mystery'), 'mystery');
  assert.equal(operationText('toString'), 'toString');
});

it('RuntimeDriver: 상태를 바꾸는 메서드는 잠금을 지킨다 (direct · vm)', async () => {
  for (const make of [
    () => {
      const sys = fakeSys();
      writeConfig(sys);
      return { sys, r: createDirectRuntime(sys, sys.home) };
    },
    () => {
      const sys = vmSys();
      writeConfig(sys, 'IRIS_TOKEN=t\n');
      return { sys, r: createVmRuntime(sys, sys.home, { pingTimeoutMs: 5 }) };
    },
  ]) {
    const { sys, r } = make();
    const lock = acquireDriverLock(sys.home, 'backup');
    for (const call of [
      () => r.prepare(),
      () => r.up(),
      () => r.down(),
      () => r.installApk(['k.apk']),
      () => r.backup('b.tar'),
      () => r.restore('b.tar'),
    ])
      await assert.rejects(call(), isCli(/다른 작업\(백업/));
    lock.release();
  }
});
