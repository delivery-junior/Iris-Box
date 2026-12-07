// 드라이버 작업 잠금: 한 번에 하나, 남은 잠금(죽은 pid) 치우기, 다른 프로세스가 막 잡은 잠금은 두기.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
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
const deadPid = () => spawnSync('true').pid as number;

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
      new RegExp(
        `^다른 작업\\(백업, pid ${process.pid}, .* 시작\\)이 진행 중입니다\\. 끝난 뒤 다시 시도하세요\\. 진행 중인 작업이 없는데 이 안내가 계속되면 .*driver\\.lock 을 지우세요\\.$`
      )
    )
  );
  lock.release();
  acquireDriverLock(dir, 'up').release();
});

it('잠금: 죽은 pid 의 잠금은 치우고 가져간다', () => {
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

it('잠금: 내용을 읽을 수 없는 잠금 — 막 만들어졌으면 두고, 오래됐으면 치운다', () => {
  const dir = home();
  const file = join(dir, LOCK_FILE);
  for (const junk of ['', '{"pid":"1"}', 'not json', '{"pid":0,"op":"x"}']) {
    writeFileSync(file, junk);
    assert.throws(
      () => acquireDriverLock(dir, 'up'),
      isCli(/다른 작업이 막 시작되었습니다/)
    );
    const old = new Date(Date.now() - 60_000);
    utimesSync(file, old, old);
    acquireDriverLock(dir, 'up').release();
    assert.equal(existsSync(file), false);
  }
});

it('잠금: 보는 사이 풀리거나 바뀌면 다시 본다', () => {
  const dir = home();
  const file = join(dir, LOCK_FILE);
  // 내용 없는 잠금의 나이를 재는 사이 지워짐 → 다음 시도에 가져간다
  writeFileSync(file, '');
  let calls = 0;
  acquireDriverLock(dir, 'up', {
    now: () => {
      if (++calls === 2) rmSync(file);
      return new Date();
    },
  }).release();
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
    isCli(/다른 작업\(끄기, pid 12/)
  );
  // 잠금 자리에 읽을 수 없는 것(폴더)이 있으면 몇 번 해 보고 멈춘다
  rmSync(file);
  mkdirSync(file);
  assert.throws(
    () => acquireDriverLock(dir, 'up'),
    isCli(/작업 잠금\(.*driver\.lock\)을 얻지 못했습니다/)
  );
});

it('잠금: 쓸 수 없는 폴더의 오류는 그대로', () => {
  const dir = home();
  chmodSync(dir, 0o500);
  try {
    assert.throws(() => acquireDriverLock(dir, 'up'), /EACCES/);
  } finally {
    chmodSync(dir, 0o700);
  }
});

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

it('withDriverLock: fn 의 결과를 돌려주고, 실패해도 푼다', async () => {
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
