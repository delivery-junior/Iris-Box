import { it } from 'vitest';
// iris-box init --tcp-control · --no-tcp-control — Windows 의 vm 제어 채널(인증 없는 127.0.0.1 TCP) 허용을 설정 파일에 남기고 거둔다.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initOptions } from '../src/commands.ts';
import { main, ok, vmSys } from './helpers.ts';

const windows = () =>
  vmSys({
    platform: 'win32',
    capture: (cmd) => (cmd === 'powershell.exe' ? ok('1 True False') : null),
  });

it('initOptions: --tcp-control은 켜기, --no-tcp-control은 끄기, 없으면 그대로. 알 수 없는 것·둘 다는 거절', () => {
  assert.deepEqual(initOptions([]), {});
  assert.deepEqual(initOptions(['--tcp-control']), { tcp: true });
  assert.deepEqual(initOptions(['--tcp-control', '--tcp-control']), {
    tcp: true,
  });
  assert.deepEqual(initOptions(['--no-tcp-control']), { tcp: false });
  assert.throws(
    () => initOptions(['--tcp-control', '--no-tcp-control']),
    /함께 사용할 수 없습니다/
  );
  assert.throws(
    () => initOptions(['--force']),
    /알 수 없는 init 옵션입니다: --force/
  );
});

it('init --tcp-control: Windows에서 설정 파일에 허용을 남기고, doctor의 "제어 채널"이 허용으로 바뀐다. --no-tcp-control로 거둔다', async () => {
  const sys = windows();
  const file = join(sys.home, '.env');
  // 가짜 System 의 docker 는 direct 를 통과시키므로 종료 코드는 보지 않고 vm 의 "제어 채널" 줄만 본다
  await main(['doctor'], sys);
  const before = sys.lines.out.join('\n');
  assert.match(before, /제어 채널/);
  assert.ok(
    before.includes(
      `\`iris-box init --tcp-control\`을 실행하세요 (설정 파일 ${file}에 IRIS_BOX_VM_TCP_CONTROL=1을 추가합니다)`
    )
  );

  // 설정 파일이 없을 때: 제어 채널이 먼저 (토큰 없이) 파일을 만들어도, init 은 토큰을 새로 만들었다고 알리고 --driver 도 남긴다
  sys.lines.out.length = 0;
  assert.equal(await main(['init', '--driver', 'vm', '--tcp-control'], sys), 0);
  assert.match(readFileSync(file, 'utf8'), /^IRIS_BOX_VM_TCP_CONTROL=1$/m);
  assert.match(readFileSync(file, 'utf8'), /^IRIS_TOKEN=[0-9a-f]{64}$/m);
  assert.match(readFileSync(file, 'utf8'), /^IRIS_BOX_DRIVER=vm$/m);
  assert.match(sys.lines.out[1]!, /접속 토큰을 새로 만들었습니다/);
  assert.match(sys.lines.out.at(-3)!, /허용했습니다.*--no-tcp-control/);

  sys.lines.out.length = 0;
  await main(['doctor'], sys);
  assert.match(sys.lines.out.join('\n'), /IRIS_BOX_VM_TCP_CONTROL=1로 허용함/);

  assert.equal(await main(['init', '--no-tcp-control'], sys), 0);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /TCP_CONTROL/);
  assert.match(sys.lines.out.at(-3)!, /해제했습니다/);
});

it('init --no-tcp-control: vm이 켜져 있으면 거절하고 설정을 그대로 둔다', async () => {
  const sys = windows();
  assert.equal(await main(['init', '--tcp-control'], sys), 0);
  const file = join(sys.home, '.env');
  const kept = readFileSync(file, 'utf8');
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(join(sys.vmDir, 'qemu.pid'), '777\n');
  assert.equal(await main(['init', '--no-tcp-control'], sys), 1);
  assert.match(sys.lines.err.at(-1)!, /^오류: .*안드로이드를 중지한 뒤/);
  assert.equal(readFileSync(file, 'utf8'), kept);
});

it('init --tcp-control: 유닉스 소켓을 쓰는 운영체제에서는 할 일이 없다고 알리고, 설정 파일을 하나도 만들지 않는다', async () => {
  const sys = vmSys();
  assert.equal(await main(['init', '--tcp-control'], sys), 1);
  assert.match(sys.lines.err.at(-1)!, /^오류: .*유닉스 소켓/);
  assert.equal(existsSync(join(sys.home, '.env')), false);
  assert.equal(await main(['init', '--bogus'], sys), 1);
  assert.match(sys.lines.err.at(-1)!, /알 수 없는 init 옵션/);
});

it('initOptions: --port <번호>는 직접 정한 포트, --port auto는 자동. 번호가 아니면 거절', () => {
  assert.deepEqual(initOptions(['--port', '3100']), { port: 3100 });
  assert.deepEqual(initOptions(['--port', 'auto', '--tcp-control']), {
    port: 'auto',
    tcp: true,
  });
  for (const bad of [
    ['--port'],
    ['--port', '0'],
    ['--port', 'x'],
    ['--port', '70000'],
  ])
    assert.throws(() => initOptions(bad), /--port 뒤에는 1~65535/);
});

it('init --port: 번호를 직접 정하고, auto로 되돌리면 다음 켜기에 빈 포트를 고른다', async () => {
  const sys = vmSys();
  const file = join(sys.home, '.env');
  assert.equal(await main(['init', '--port', '3100'], sys), 0);
  assert.match(readFileSync(file, 'utf8'), /^IRIS_BOX_PORT=3100$/m);
  assert.match(readFileSync(file, 'utf8'), /^IRIS_BOX_AUTO_PORTS=$/m);
  assert.deepEqual(sys.lines.out.slice(-3, -1), [
    'Iris-EX 포트를 3100로 지정했습니다. 다른 프로그램이 사용 중이면 시작하지 않고 알려 줍니다.',
    'Iris-EX 주소: http://127.0.0.1:3100',
  ]);

  assert.equal(await main(['init', '--port', 'auto'], sys), 0);
  assert.doesNotMatch(readFileSync(file, 'utf8'), /^IRIS_BOX_PORT=/m);
  assert.deepEqual(sys.lines.out.slice(-3, -1), [
    'Iris-EX 포트는 시작할 때 빈 포트를 자동으로 선택합니다.',
    'Iris-EX 주소: 아직 없음 (처음 시작할 때 빈 포트를 선택해 설정에 저장합니다)',
  ]);
});
