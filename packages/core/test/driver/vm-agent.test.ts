import { it } from 'vitest';
// test/vm-agent.test.mjs 를 옮겼다 (단언 그대로).
import assert from 'node:assert/strict';
import {
  createChannel,
  guestExec,
  guestWriteFile,
  openAgent,
  openQmp,
} from '../../src/driver/index.ts';
import { fakeSocket } from './helpers.ts';

const b64 = (s: string) => Buffer.from(s).toString('base64');

it('createChannel: id 가 같은 응답만 받고, 인사말·이벤트·깨진 줄은 버린다', async () => {
  const socket = fakeSocket();
  const channel = createChannel(socket);
  const a = channel.call('query-status');
  const b = channel.call('guest-info', { x: 1 });
  assert.deepEqual(socket.sent, [
    { execute: 'query-status', id: 1 },
    { execute: 'guest-info', arguments: { x: 1 }, id: 2 },
  ]);
  socket.push('{"QMP": {"version": {}}}\n');
  socket.push('{"event": "SHUTDOWN", "data": {}}\n');
  socket.push('not json\n\n');
  socket.push('null\n');
  socket.push('{"return": "late", "id": 99}\n');
  // 응답이 순서가 바뀌어 오고, 한 줄이 여러 조각으로 나뉘어 와도 된다.
  socket.push('{"return": {"b": true}, "id": 2}\n{"return": {"a"');
  socket.push(': true}, "id": 1}\n');
  assert.deepEqual(await a, { a: true });
  assert.deepEqual(await b, { b: true });
});

it('createChannel: 오류 응답은 설명과 함께 reject, 설명이 없으면 일반 문구', async () => {
  const socket = fakeSocket();
  const channel = createChannel(socket);
  const a = channel.call('x');
  const b = channel.call('y');
  socket.push(
    '{"error": {"class": "GenericError", "desc": "no such command"}, "id": 1}\n'
  );
  socket.push('{"error": {}, "id": 2}\n');
  await assert.rejects(a, /no such command/);
  await assert.rejects(b, /오류를 돌려주었습니다/);
});

it('createChannel: 응답이 없으면 시간 초과, 늦게 온 응답은 무시', async () => {
  const socket = fakeSocket();
  const channel = createChannel(socket);
  await assert.rejects(
    channel.call('guest-ping', undefined, 5),
    /응답하지 않습니다 \(guest-ping\)/
  );
  socket.push('{"return": {}, "id": 1}\n');
});

it('createChannel: 연결이 끊기면 기다리던 호출과 그 뒤의 호출이 모두 reject', async () => {
  const socket = fakeSocket();
  const channel = createChannel(socket);
  const a = channel.call('x');
  socket.emit('error', new Error('ECONNRESET'));
  await assert.rejects(a, /연결이 끊겼습니다: ECONNRESET/);
  await assert.rejects(channel.call('y'), /연결이 끊겼습니다/);

  const socket2 = fakeSocket();
  const channel2 = createChannel(socket2);
  const b = channel2.call('x');
  socket2.emit('close');
  await assert.rejects(b, /연결이 닫혔습니다/);
});

it('createChannel: send 는 답을 기다리지 않고, close 는 소켓을 닫는다', () => {
  const socket = fakeSocket();
  const channel = createChannel(socket);
  channel.send('guest-shutdown');
  channel.send('guest-shutdown', { mode: 'powerdown' });
  assert.deepEqual(socket.sent, [
    { execute: 'guest-shutdown', id: 1 },
    { execute: 'guest-shutdown', arguments: { mode: 'powerdown' }, id: 2 },
  ]);
  channel.close();
  assert.equal(socket.destroyed, true);
});

it('openQmp: qmp_capabilities 를 먼저 보낸다. 답이 없으면 소켓을 닫고 reject', async () => {
  const socket = fakeSocket({ qmp_capabilities: () => ({}) });
  const channel = await openQmp(socket);
  assert.equal(socket.sent[0]!.execute, 'qmp_capabilities');
  assert.equal(typeof channel.call, 'function');
  const silent = fakeSocket();
  await assert.rejects(openQmp(silent, 5), /응답하지 않습니다/);
  assert.equal(silent.destroyed, true);
});

it('openAgent: 0xFF 로 에이전트의 파서를 되돌리고 무작위 번호로 동기화한다. 답이 없거나 번호가 다르면 소켓을 닫고 reject', async () => {
  const sync = { 'guest-sync-delimited': ({ id }: { id: number }) => id };
  const up = fakeSocket(sync);
  const channel = await openAgent(up);
  assert.deepEqual(up.bytes, [[0xff]]);
  assert.equal(up.sent[0]!.execute, 'guest-sync-delimited');
  const { id } = up.sent[0]!.arguments as { id: number };
  assert.ok(Number.isInteger(id) && id >= 1 && id < 2 ** 31);
  assert.equal(up.destroyed, false);
  // 앞선 연결에 늦게 온 답(0xFF 가 붙은 동기화 답 포함)은 id 가 달라 섞이지 않는다
  const next = channel.call('guest-info');
  up.push('\uFFFD{"return": 7, "id": 99}\n');
  up.push('{"return": {"version": "x"}, "id": 2}\n');
  assert.deepEqual(await next, { version: 'x' });
  // 앞선 연결이 남긴 조각(줄바꿈 없음) 뒤에 동기화 답이 붙어 와도 0xFF 뒤부터 읽는다
  const torn = fakeSocket();
  const opening = openAgent(torn, 50, () => 5);
  torn.push('"id": 3}');
  torn.push('\uFFFD{"return": 5, "id": 1}\n');
  await opening;

  const fixed = fakeSocket(sync);
  await openAgent(fixed, 5, () => 42);
  assert.deepEqual(fixed.sent[0]!.arguments, { id: 42 });

  const wrong = fakeSocket({ 'guest-sync-delimited': () => 1 });
  await assert.rejects(
    openAgent(wrong, 5, () => 42),
    /엉뚱한 동기화 번호로 답했습니다 \(1\)/
  );
  assert.equal(wrong.destroyed, true);

  const down = fakeSocket();
  await assert.rejects(
    openAgent(down, 5),
    /응답하지 않습니다 \(guest-sync-delimited\)/
  );
  assert.equal(down.destroyed, true);
});

it('guestExec: 인자 배열과 입력을 넘기고, 끝날 때까지 상태를 묻는다', async () => {
  let polls = 0;
  const socket = fakeSocket({
    'guest-exec': () => ({ pid: 7 }),
    'guest-exec-status': () =>
      ++polls < 3
        ? { exited: false }
        : {
            exited: true,
            exitcode: 0,
            'out-data': b64(' SM-T970\n'),
            'err-data': b64('warn\n'),
          },
  });
  const sleeps: number[] = [];
  const r = await guestExec(
    createChannel(socket),
    '/usr/local/bin/iris-android',
    ['getprop'],
    { input: 'in', sleep: async (ms) => void sleeps.push(ms) }
  );
  assert.deepEqual(r, { ok: true, code: 0, out: 'SM-T970', err: 'warn' });
  assert.deepEqual(socket.sent[0]!.arguments, {
    path: '/usr/local/bin/iris-android',
    arg: ['getprop'],
    'capture-output': true,
    'input-data': b64('in'),
  });
  assert.deepEqual(socket.sent[1]!.arguments, { pid: 7 });
  assert.deepEqual(sleeps, [100, 100]);
});

it('guestExec: 실패 코드와 빈 출력, 신호로 죽어 코드가 없을 때는 1', async () => {
  const failing = fakeSocket({
    'guest-exec': () => ({ pid: 1 }),
    'guest-exec-status': () => ({ exited: true, exitcode: 3 }),
  });
  assert.deepEqual(
    await guestExec(createChannel(failing), '/bin/false', [], {
      sleep: async () => {},
    }),
    { ok: false, code: 3, out: '', err: '' }
  );
  assert.equal('input-data' in (failing.sent[0]!.arguments as object), false);
  const killed = fakeSocket({
    'guest-exec': () => ({ pid: 1 }),
    'guest-exec-status': () => ({ exited: true, signal: 9 }),
  });
  assert.equal(
    (
      await guestExec(createChannel(killed), '/bin/x', [], {
        sleep: async () => {},
      })
    ).code,
    1
  );
});

it('guestExec: 정한 시간 안에 끝나지 않으면 오류', async () => {
  const socket = fakeSocket({
    'guest-exec': () => ({ pid: 1 }),
    'guest-exec-status': () => ({ exited: false }),
  });
  await assert.rejects(
    guestExec(createChannel(socket), '/bin/sleep', ['99'], {
      timeoutMs: 2000,
      pollMs: 1000,
      sleep: async () => {},
    }),
    /2초 안에 끝나지 않았습니다: \/bin\/sleep/
  );
});

it('guestWriteFile: 열고, 조각마다 쓰고, 닫는다. 쓰다 실패해도 닫는다', async () => {
  const whole = (a: { 'buf-b64': string }) => ({
    count: Buffer.from(a['buf-b64'], 'base64').length,
  });
  const socket = fakeSocket({
    'guest-file-open': () => 5,
    'guest-file-write': whole,
    'guest-file-close': () => ({}),
  });
  await guestWriteFile(createChannel(socket), '/run/x.apk', [
    Buffer.from('ab'),
    Buffer.from('c'),
  ]);
  assert.deepEqual(
    socket.sent.map((m) => [m.execute, m.arguments]),
    [
      ['guest-file-open', { path: '/run/x.apk', mode: 'w' }],
      ['guest-file-write', { handle: 5, 'buf-b64': b64('ab') }],
      ['guest-file-write', { handle: 5, 'buf-b64': b64('c') }],
      ['guest-file-close', { handle: 5 }],
    ]
  );

  const broken = fakeSocket({
    'guest-file-open': () => 6,
    'guest-file-write': () => {
      throw new Error('disk full');
    },
    'guest-file-close': () => ({}),
  });
  await assert.rejects(
    guestWriteFile(createChannel(broken), '/run/y', [Buffer.from('a')]),
    /disk full/
  );
  assert.equal(broken.sent.at(-1)!.execute, 'guest-file-close');
});

it('guestWriteFile: 덜 쓰고 돌아오면 남은 부분을 이어 보내고, 한 바이트도 못 쓰면 멈춘다', async () => {
  const written: string[] = [];
  const twoAtATime = (a: { 'buf-b64': string }) => {
    const part = Buffer.from(a['buf-b64'], 'base64').subarray(0, 2);
    written.push(part.toString());
    return { count: part.length };
  };
  const socket = fakeSocket({
    'guest-file-open': () => 1,
    'guest-file-write': twoAtATime,
    'guest-file-close': () => ({}),
  });
  await guestWriteFile(createChannel(socket), '/run/z', [Buffer.from('abcde')]);
  assert.deepEqual(written, ['ab', 'cd', 'e']);

  for (const answer of [{ count: 0 }, {}]) {
    const stuck = fakeSocket({
      'guest-file-open': () => 1,
      'guest-file-write': () => answer,
      'guest-file-close': () => ({}),
    });
    await assert.rejects(
      guestWriteFile(createChannel(stuck), '/run/z', [Buffer.from('abc')]),
      /게스트에 파일을 쓰지 못했습니다: \/run\/z/
    );
    assert.equal(stuck.sent.at(-1)!.execute, 'guest-file-close');
  }
});
