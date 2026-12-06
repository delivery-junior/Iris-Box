// lib/system.mjs: 실제 자식 프로세스를 쓰는 부분. docker 대신 node 자신(process.execPath)을 실행해 확인한다.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliError } from '../lib/errors.mjs';
import { createSystem } from '../lib/system.mjs';

const node = process.execPath;
const NOPE = 'iris-box-test-no-such-command';

function make() {
  const written = { out: '', err: '' };
  const proc = {
    env: { A: '1' },
    platform: 'testos',
    arch: 'testarch',
    stdin: { fake: 'stdin' },
    stdout: { write: (s) => (written.out += s) },
    stderr: { write: (s) => (written.err += s) },
  };
  return { sys: createSystem(proc, '/pkg'), written, proc };
}

test('주입한 프로세스 정보와 출력 스트림을 그대로 쓴다', () => {
  const { sys, written, proc } = make();
  assert.equal(sys.env, proc.env);
  assert.equal(sys.platform, 'testos');
  assert.equal(sys.arch, 'testarch');
  assert.equal(sys.root, '/pkg');
  assert.equal(typeof sys.fs.existsSync, 'function');
  assert.equal(sys.stdin, proc.stdin);
  assert.equal(sys.WebSocket, globalThis.WebSocket);
  sys.out('한 줄');
  sys.err('오류 줄');
  assert.deepEqual(written, { out: '한 줄\n', err: '오류 줄\n' });
});

test('터미널 여부와 파일 주인: 주입한 프로세스에서 읽고, 없으면 터미널 아님 · 0:0', async () => {
  const bare = make().sys;
  assert.equal(bare.isTTY, false);
  assert.equal(bare.owner, '0:0');

  const proc = { env: {}, platform: 'linux', arch: 'x64', stdout: { write() {} }, stderr: { write() {} }, stdin: { isTTY: true }, getuid: () => 1001, getgid: () => 1002 };
  const sys = createSystem(proc, '/pkg');
  assert.equal(sys.isTTY, true);
  assert.equal(sys.owner, '1001:1002');
  assert.equal(createSystem({ ...proc, stdin: {} }, '/pkg').isTTY, false);

  const began = Date.now();
  await sys.sleep(20);
  assert.ok(Date.now() - began >= 15);
});

test('run: 종료 코드를 돌려주고, 신호로 죽으면 1, 실행하지 못하면 CliError', () => {
  const { sys } = make();
  assert.equal(sys.run(node, ['-e', 'process.exit(0)'], { stdio: 'ignore' }), 0);
  assert.equal(sys.run(node, ['-e', 'process.exit(7)'], { stdio: 'ignore' }), 7);
  assert.equal(sys.run(node, ['-e', 'process.kill(process.pid, "SIGKILL")'], { stdio: 'ignore' }), 1);
  assert.throws(() => sys.run(NOPE, []), (e) => e instanceof CliError && e.message.includes(`${NOPE} 를 실행하지 못했습니다`));
});

test('capture: 출력·오류를 다듬어 돌려주고 입력을 넘길 수 있다', () => {
  const { sys } = make();
  assert.deepEqual(sys.capture(node, ['-e', 'console.log("  hi  "); console.error(" warn ")']), { ok: true, out: 'hi', err: 'warn', missing: false });
  assert.deepEqual(sys.capture(node, ['-e', 'process.exit(3)']), { ok: false, out: '', err: '', missing: false });
  const echoed = sys.capture(node, ['-e', 'process.stdin.pipe(process.stdout)'], { input: 'IRIS_TOKEN=x\n' });
  assert.equal(echoed.out, 'IRIS_TOKEN=x');
  assert.deepEqual(sys.capture(NOPE, []), { ok: false, out: '', err: '', missing: true });
});

test('pipeFile: 파일을 표준 입력으로 흘려 넣는다', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-pipe-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const small = join(dir, 'small.bin');
  const big = join(dir, 'big.bin');
  writeFileSync(small, 'x'.repeat(1234));
  writeFileSync(big, Buffer.alloc(4 * 1024 * 1024, 1));
  const { sys } = make();

  // 받은 바이트 수가 1234 일 때만 0 으로 끝나는 자식
  const counter = 'let n = 0; process.stdin.on("data", (d) => (n += d.length)).on("end", () => process.exit(n === 1234 ? 0 : 9))';
  assert.equal(await sys.pipeFile(small, node, ['-e', counter]), 0);
  // 입력을 읽지 않고 먼저 끝나는 자식 (EPIPE) — 죽지 않고 종료 코드만 돌려준다
  assert.equal(await sys.pipeFile(big, node, ['-e', 'process.exit(5)']), 5);
  // 신호로 죽은 자식
  assert.equal(await sys.pipeFile(small, node, ['-e', 'process.kill(process.pid, "SIGKILL")']), 1);
  // 실행할 수 없는 명령
  assert.equal(await sys.pipeFile(small, NOPE, []), 1);
});

test('fetch: 전역 fetch 로 넘긴다', async (t) => {
  const { sys } = make();
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push([url, init]);
    return { ok: true };
  });
  assert.deepEqual(await sys.fetch('http://127.0.0.1:1/x', { method: 'GET' }), { ok: true });
  assert.deepEqual(seen, [['http://127.0.0.1:1/x', { method: 'GET' }]]);
});

test('spawnDetached: 떨어져 도는 프로세스를 띄우고 출력을 파일에 남긴다. isAlive·kill 로 다룬다', async (t) => {
  const { sys } = make();
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-sys-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'out.log');
  const pid = await sys.spawnDetached(node, ['-e', 'console.log("started"); console.error("warn"); setInterval(() => {}, 1000)'], log);
  t.after(() => sys.kill(pid));
  assert.equal(typeof pid, 'number');
  assert.equal(sys.isAlive(pid), true);
  for (let i = 0; i < 100 && !/started/.test(readFileSync(log, 'utf8')); i++) await sys.sleep(20);
  assert.match(readFileSync(log, 'utf8'), /started/);
  sys.kill(pid);
  for (let i = 0; i < 100 && sys.isAlive(pid); i++) await sys.sleep(20);
  assert.equal(sys.isAlive(pid), false);
  sys.kill(pid); // 이미 끝난 프로세스에는 아무 일도 하지 않는다
});

test('spawnDetached: 실행하지 못하면 CliError', async (t) => {
  const { sys } = make();
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-sys-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(sys.spawnDetached(NOPE, [], join(dir, 'out.log')), (e) => e instanceof CliError && /실행하지 못했습니다/.test(e.message));
  assert.equal(existsSync(join(dir, 'out.log')), true);
});

test('connect: 듣고 있는 곳에는 붙고, 없는 곳은 reject', async (t) => {
  const { sys } = make();
  const server = net.createServer((socket) => socket.end('hello\n'));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { port } = server.address();
  const socket = await sys.connect({ host: '127.0.0.1', port });
  const text = await new Promise((done) => socket.once('data', (d) => done(String(d))));
  assert.equal(text, 'hello\n');
  socket.destroy();

  const dir = mkdtempSync(join(tmpdir(), 'iris-box-sys-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(sys.connect(join(dir, 'no-such.sock')));
});
