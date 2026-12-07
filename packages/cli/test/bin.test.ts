// 진입점(src/bin.ts): 명령줄과 실제 실행 환경을 main 에 넘기고 종료 코드를 process.exitCode 에 둔다.
// main 은 가짜로 바꾼다 — 실제 명령은 cli.test.ts 가 본다. 실제 프로세스로 띄우는 것은 mcp-command.test.ts 가 한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { it, onTestFinished, vi } from 'vitest';
import type { HostSystem } from '@iris-box/core';
import { VERSION } from '../src/version.ts';

const main = vi.hoisted(() => vi.fn(async () => 7));
vi.mock('../src/main.ts', () => ({ main, changesState: () => false }));

it('bin: argv 와 실제 실행 환경(저장소 최상위)으로 main 을 부르고 종료 코드를 남긴다', async () => {
  const argv = process.argv;
  const exitCode = process.exitCode;
  onTestFinished(() => {
    process.argv = argv;
    process.exitCode = exitCode;
  });
  process.argv = ['node', 'iris-box', 'status', '--driver', 'vm'];
  await import('../src/bin.ts');
  assert.equal(process.exitCode, 7);
  const [args, sys] = main.mock.calls[0] as unknown as [string[], HostSystem];
  assert.deepEqual(args, ['status', '--driver', 'vm']);
  assert.equal(sys.root, fileURLToPath(new URL('../../../', import.meta.url)));
  assert.equal(sys.env, process.env);

  // 받는 쪽이 먼저 끝나면(EPIPE) 정한 종료 코드로 조용히 끝낸다 — 붙인 듣는 함수를 직접 불러 본다
  const exit = vi
    .spyOn(process, 'exit')
    .mockImplementation((() => undefined) as never);
  onTestFinished(() => exit.mockRestore());
  for (const stream of [process.stdout, process.stderr]) {
    const listener = stream.listeners('error').at(-1) as (e: unknown) => void;
    onTestFinished(() => void stream.off('error', listener));
    listener(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
  }
  // 표준 오류만 끊긴 것으로는 끝내지 않는다
  assert.deepEqual(exit.mock.calls, [[7]]);
  process.exitCode = undefined;
  process.stdout
    .listeners('error')
    .at(-1)
    ?.call(process.stdout, Object.assign(new Error('x'), { code: 'EPIPE' }));
  assert.deepEqual(exit.mock.calls.at(-1), [0]);
});

it('판 번호는 packages/cli/package.json 과 같다', () => {
  const pkg = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8')
  ) as { version: string };
  assert.equal(VERSION, pkg.version);
});
