// 받는 쪽이 먼저 끝났을 때(EPIPE): 상태를 바꾸는 명령은 끝까지, 나머지는 조용히 끝, 다른 오류는 그대로.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { it } from 'vitest';
import { changesState } from '../src/main.ts';
import { quietOnBrokenPipe } from '../src/pipe.ts';

const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });

it('changesState: 잠금을 쓰는 명령만, --driver·--yes 를 건너뛰고 본다', () => {
  assert.equal(changesState(['up']), true);
  assert.equal(changesState(['--driver', 'vm', 'backup', 'x.tar']), true);
  assert.equal(changesState(['--yes', 'restore', 'x.tar']), true);
  assert.equal(changesState(['--driver=vm', 'install-kakao', 'k.apk']), true);
  assert.equal(changesState(['status']), false);
  assert.equal(changesState(['logs', '-f']), false);
  assert.equal(changesState([]), false);
  assert.equal(changesState(['--driver', 'nope', 'up']), false);
});

it('quietOnBrokenPipe: 표준 출력이 끊기면 상태를 바꾸지 않는 명령만 끝내고, 표준 오류만 끊기면 계속, 다른 오류는 던진다', () => {
  for (const [argv, exits] of [
    [['status'], 1],
    [['up'], 0],
  ] as const) {
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    let exited = 0;
    quietOnBrokenPipe(argv, { stdout, stderr }, () => void exited++);
    stderr.emit('error', epipe);
    assert.equal(exited, 0, argv[0]);
    stdout.emit('error', epipe);
    assert.equal(exited, exits, argv[0]);
    for (const stream of [stdout, stderr])
      assert.throws(
        () =>
          stream.emit(
            'error',
            Object.assign(new Error('EIO'), { code: 'EIO' })
          ),
        /EIO/
      );
  }
});
