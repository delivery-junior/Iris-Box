// 켜기 전 포트 확인 (host-ports.ts). 포트 상태는 가짜(fakePorts)로 주고, canListen 만 127.0.0.1 에 진짜로 열어 본다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { it } from 'vitest';
import { fakePorts } from '@iris-box/testkit';
import {
  AUTO_PORTS_KEY,
  canListen,
  ensureHostPorts,
  isAutoPort,
  portBusyText,
  portChangeText,
  portDetail,
  portOf,
  portStates,
  realPortProbe,
  setUserPort,
  type HostPort,
} from '../../src/driver/host-ports.ts';
import { createDirectDriver, peekConfig } from '../../src/driver/index.ts';
import { fakeSys, isCli, ok, writeConfig } from './helpers.ts';

const IRIS: HostPort = {
  key: 'IRIS_BOX_PORT',
  label: 'Iris-EX',
  bind: '127.0.0.1',
  fallback: 3000,
};
const QMP: HostPort = {
  key: 'IRIS_BOX_VM_QMP_PORT',
  label: 'VM 제어(QMP)',
  bind: '127.0.0.1',
  fallback: 47610,
};

it('canListen: 비어 있으면 true, 다른 것이 듣고 있으면 false, 열 수 없는 주소면 reject', async () => {
  const port = await realPortProbe.freePort();
  assert.equal(await canListen('127.0.0.1', port), true);
  const holder = net.createServer();
  await new Promise<void>((done) => holder.listen(port, '127.0.0.1', done));
  try {
    assert.equal(await realPortProbe.isFree('127.0.0.1', port), false);
  } finally {
    await new Promise((done) => holder.close(done));
  }
  // 이 컴퓨터의 것이 아닌 주소(문서용 예시 주소)에는 열 수 없다 — 쓰고 있다는 뜻이 아니므로 그대로 실패한다
  await assert.rejects(canListen('192.0.2.1', port));
});

it('isAutoPort: 값이 없음 · 앱이 적은 것 · 예전 판이 적은 3000은 앱이 고른 포트, 그 밖은 사용자가 정한 것', () => {
  assert.equal(isAutoPort({}, 'IRIS_BOX_PORT'), true);
  assert.equal(
    isAutoPort(
      { IRIS_BOX_PORT: '41000', [AUTO_PORTS_KEY]: 'IRIS_BOX_PORT' },
      'IRIS_BOX_PORT'
    ),
    true
  );
  // 예전 판(목록 키가 없던 때)이 스스로 적은 3000
  assert.equal(isAutoPort({ IRIS_BOX_PORT: '3000' }, 'IRIS_BOX_PORT'), true);
  // 목록 키가 생긴 뒤의 3000 은 사용자가 적은 것
  assert.equal(
    isAutoPort(
      { IRIS_BOX_PORT: '3000', [AUTO_PORTS_KEY]: '' },
      'IRIS_BOX_PORT'
    ),
    false
  );
  assert.equal(isAutoPort({ IRIS_BOX_PORT: '3100' }, 'IRIS_BOX_PORT'), false);
  assert.equal(
    isAutoPort({ IRIS_BOX_VM_QMP_PORT: '3000' }, 'IRIS_BOX_VM_QMP_PORT'),
    false
  );
});

it('portOf: 값이 없으면 fallback, 포트 번호가 아니면 IrisBoxError(config)', () => {
  assert.equal(portOf({}, IRIS), 3000);
  assert.equal(portOf({ IRIS_BOX_PORT: '3100' }, IRIS), 3100);
  for (const bad of ['abc', '0', '70000', '80.5'])
    assert.throws(
      () => portOf({ IRIS_BOX_PORT: bad }, IRIS),
      isCli(/IRIS_BOX_PORT은\(는\) 1~65535/)
    );
});

it('portBusyText: 포트와 바꾸는 방법을 알려 준다 (CLI의 Iris-EX는 init --port, 그 밖은 설정 파일의 줄)', () => {
  assert.equal(
    portBusyText(IRIS, 3100, '/h/.env', 'cli'),
    '포트 3100(Iris-EX)를 이 컴퓨터의 다른 프로그램이 사용 중이어서 시작할 수 없습니다. 직접 지정한 번호라 변경하지 않았습니다. 그 프로그램을 종료하거나, `iris-box init --port auto`로 빈 포트를 자동으로 선택하게 하거나, `iris-box init --port <다른 번호>`로 변경하세요.'
  );
  assert.match(
    portBusyText(IRIS, 3100, '/h/.env', 'app'),
    /설정 파일 \/h\/\.env에서 IRIS_BOX_PORT 줄을 삭제하면 빈 포트를 자동으로 선택합니다/
  );
  assert.match(
    portBusyText(QMP, 5000, '/h/.env', 'cli'),
    /포트 5000\(VM 제어\(QMP\)\).*IRIS_BOX_VM_QMP_PORT 줄을 삭제하면/
  );
});

it('portStates · portDetail: 점검 한 줄 (아직 없음 · 비어 있음 · 우리가 쓰는 중 · 앱이 고른 것이 막힘 · 직접 정한 것이 막힘)', async () => {
  const ports = fakePorts([3000, 3100]);
  const states = await portStates(
    { IRIS_BOX_PORT: '3100', IRIS_BOX_VM_QMP_PORT: '5000' },
    [IRIS, QMP],
    ports
  );
  assert.deepEqual(
    states.map((s) => [s.port, s.auto, s.free]),
    [
      [3100, false, false],
      [5000, false, true],
    ]
  );
  assert.deepEqual(ports.asked, ['127.0.0.1:3100', '127.0.0.1:5000']);
  const [busy, free] = states as [
    (typeof states)[number],
    (typeof states)[number],
  ];
  assert.deepEqual(portDetail(free, false, '/h/.env', 'cli'), {
    level: 'ok',
    detail: '127.0.0.1:5000',
  });
  assert.equal(portDetail(busy, false, '/h/.env', 'cli').level, 'warn');
  assert.match(
    portDetail(busy, false, '/h/.env', 'cli').detail,
    /포트 3100\(Iris-EX\)를 이 컴퓨터의 다른 프로그램이 사용 중이어서/
  );
  // 우리 안드로이드가 켜져 있어 그 포트를 쓰는 것은 괜찮다
  assert.deepEqual(portDetail(busy, true, '/h/.env', 'cli'), {
    level: 'ok',
    detail: '127.0.0.1:3100',
  });

  const [none] = await portStates({}, [IRIS], ports);
  assert.deepEqual(portDetail(none!, false, '/h/.env', 'app'), {
    level: 'ok',
    detail: '처음 시작할 때 127.0.0.1의 빈 포트를 선택해 설정에 저장합니다.',
  });
  const [legacy] = await portStates({ IRIS_BOX_PORT: '3000' }, [IRIS], ports);
  assert.deepEqual(portDetail(legacy!, false, '/h/.env', 'app'), {
    level: 'ok',
    detail:
      '127.0.0.1:3000를 현재 다른 프로그램이 사용 중이어서 시작할 때 빈 포트로 변경합니다 (설정에 저장하며 접속 주소도 함께 바뀝니다).',
  });
  ports.busy.clear();
  const [mine] = await portStates({ IRIS_BOX_PORT: '3000' }, [IRIS], ports);
  assert.equal(
    portDetail(mine!, false, '/h/.env', 'app').detail,
    '127.0.0.1:3000 (자동 선택된 포트)'
  );
});

it('ensureHostPorts: 처음이면 빈 포트를 받아 적고, 다음에는 그대로 쓴다. 토큰 등 파일 밖의 값은 돌려준 설정에만', async () => {
  const sys = fakeSys();
  const ports = fakePorts();
  const first = await ensureHostPorts(
    sys.home,
    { IRIS_TOKEN: 'from-secret-store' },
    [IRIS, QMP],
    ports,
    'app'
  );
  assert.deepEqual(first.changes, [
    {
      key: 'IRIS_BOX_PORT',
      label: 'Iris-EX',
      bind: '127.0.0.1',
      from: undefined,
      to: 41000,
    },
    {
      key: 'IRIS_BOX_VM_QMP_PORT',
      label: 'VM 제어(QMP)',
      bind: '127.0.0.1',
      from: undefined,
      to: 41001,
    },
  ]);
  assert.equal(first.config.IRIS_TOKEN, 'from-secret-store');
  assert.equal(first.config.IRIS_BOX_PORT, '41000');
  const file = join(sys.home, '.env');
  const written = readFileSync(file, 'utf8');
  assert.doesNotMatch(written, /IRIS_TOKEN/);
  assert.match(written, /^IRIS_BOX_PORT=41000$/m);
  assert.match(written, /^IRIS_BOX_VM_QMP_PORT=41001$/m);
  assert.match(
    written,
    /^IRIS_BOX_AUTO_PORTS=IRIS_BOX_PORT,IRIS_BOX_VM_QMP_PORT$/m
  );
  assert.equal(
    portChangeText(first.changes[0]!),
    'Iris-EX 포트로 127.0.0.1:41000를 선택했습니다.'
  );

  // 다음 켜기: 비어 있으면 그대로 (파일을 다시 쓰지 않는다)
  writeFileSync(file, `${written}# 그대로\n`);
  const again = await ensureHostPorts(
    sys.home,
    first.config,
    [IRIS, QMP],
    ports,
    'app'
  );
  assert.deepEqual(again.changes, []);
  assert.equal(readFileSync(file, 'utf8'), `${written}# 그대로\n`);
});

it('ensureHostPorts: 앱이 고른 포트(예전 판의 3000 포함)를 다른 프로그램이 사용 중이면 새 빈 포트로 바꿔 적는다', async () => {
  const sys = fakeSys();
  // 받은 첫 번호도 이미 다른 프로그램이 가져갔으면 다시 받는다
  const ports = fakePorts([3000, 41000], [41000, 41005]);
  const { config, changes } = await ensureHostPorts(
    sys.home,
    { IRIS_BOX_PORT: '3000', IRIS_TOKEN: 't' },
    [IRIS],
    ports,
    'cli'
  );
  assert.equal(config.IRIS_BOX_PORT, '41005');
  assert.equal(config[AUTO_PORTS_KEY], 'IRIS_BOX_PORT');
  assert.equal(
    portChangeText(changes[0]!),
    '포트 3000(Iris-EX)를 다른 프로그램이 사용 중이어서 41005로 변경했습니다.'
  );

  // 예전 판의 3000 이 비어 있으면 그대로 쓰되, 앱이 고른 것으로 목록에 남긴다 (나중에 목록 키가 생겨도 직접 정한 값이 되지 않게)
  const legacy = fakeSys();
  const kept = await ensureHostPorts(
    legacy.home,
    { IRIS_BOX_PORT: '3000' },
    [IRIS],
    fakePorts(),
    'cli'
  );
  assert.deepEqual(kept.changes, []);
  assert.equal(kept.config[AUTO_PORTS_KEY], 'IRIS_BOX_PORT');
  assert.match(
    readFileSync(join(legacy.home, '.env'), 'utf8'),
    /^IRIS_BOX_AUTO_PORTS=IRIS_BOX_PORT$/m
  );
});

it('ensureHostPorts: 사용자가 정한 포트는 바꾸지 않고 알려 준다. 두 포트가 같은 번호여도 막힌 것으로 본다', async () => {
  const sys = fakeSys();
  await assert.rejects(
    ensureHostPorts(
      sys.home,
      { IRIS_BOX_PORT: '3100' },
      [IRIS],
      fakePorts([3100]),
      'cli'
    ),
    (e: Error & { code?: string }) =>
      e.code === 'config' &&
      /포트 3100\(Iris-EX\).*iris-box init --port auto/.test(e.message)
  );
  await assert.rejects(
    ensureHostPorts(
      sys.home,
      { IRIS_BOX_PORT: '5000', IRIS_BOX_VM_QMP_PORT: '5000' },
      [IRIS, QMP],
      fakePorts(),
      'app'
    ),
    isCli(/포트 5000\(VM 제어\(QMP\)\)/)
  );
});

it('ensureHostPorts: 빈 포트를 끝내 받지 못하면 IrisBoxError', async () => {
  const sys = fakeSys();
  const always = fakePorts([41000], Array(20).fill(41000));
  await assert.rejects(
    ensureHostPorts(sys.home, {}, [IRIS], always, 'cli'),
    isCli(/Iris-EX에 사용할 빈 포트를 찾지 못했습니다/)
  );
});

it('setUserPort: 번호는 직접 정한 값으로, undefined는 지워서 다음 켜기에 고르게. 둘 다 앱이 고른 목록에서 뺀다', () => {
  const sys = fakeSys();
  const file = join(sys.home, '.env');
  writeConfig(
    sys,
    'IRIS_BOX_PORT=41000\nIRIS_BOX_VM_QMP_PORT=41001\nIRIS_BOX_AUTO_PORTS=IRIS_BOX_PORT,IRIS_BOX_VM_QMP_PORT\n'
  );

  const set = setUserPort(sys.home, 'IRIS_BOX_PORT', 3000);
  assert.equal(set.IRIS_BOX_PORT, '3000');
  assert.equal(set[AUTO_PORTS_KEY], 'IRIS_BOX_VM_QMP_PORT');
  assert.equal(isAutoPort(set, 'IRIS_BOX_PORT'), false);

  const cleared = setUserPort(sys.home, 'IRIS_BOX_VM_QMP_PORT', undefined);
  assert.equal('IRIS_BOX_VM_QMP_PORT' in cleared, false);
  // 목록이 비어도 키는 남는다 — 직접 정한 3000 이 예전 판의 값으로 읽히지 않게
  assert.equal(cleared[AUTO_PORTS_KEY], '');
  assert.equal(isAutoPort(cleared, 'IRIS_BOX_PORT'), false);
  assert.match(readFileSync(file, 'utf8'), /^IRIS_BOX_AUTO_PORTS=$/m);
});

it('direct: 점검은 포트를 쓰는 것이 우리 컨테이너인지 보고, 켜기는 꺼져 있을 때만 포트를 확인해 고른 것을 compose가 읽을 설정에 적는다', async () => {
  const answer = (running: string) =>
    fakeSys({
      capture: (_c, args) => (args[0] === 'inspect' ? ok(running) : null),
    });
  const config = { IRIS_BOX_PORT: '3100', IRIS_TOKEN: 't' };
  const line = async (running: string) =>
    (
      await createDirectDriver(answer(running), '/nowhere', {
        ports: fakePorts([3100]),
      }).detect(config)
    ).find((c) => c.title === '포트 (Iris-EX)')!;
  assert.equal((await line('true')).level, 'ok');
  assert.equal((await line('false')).level, 'warn');

  // 꺼져 있고 앱이 고른 3000 이 막혀 있으면 바꿔 적은 뒤 compose 를 부른다
  const off = answer('false');
  writeConfig(off);
  assert.equal(
    await createDirectDriver(off, off.home, {
      ports: fakePorts([3000]),
    }).up(peekConfig(off.home)),
    0
  );
  assert.match(
    readFileSync(join(off.home, '.env'), 'utf8'),
    /^IRIS_BOX_PORT=41000$/m
  );
  assert.ok(
    off.lines.out.includes(
      '포트 3000(Iris-EX)를 다른 프로그램이 사용 중이어서 41000로 변경했습니다.'
    )
  );

  // 켜져 있으면 그 포트는 우리 컨테이너가 쓰고 있다 — 바꾸지 않는다
  const on = answer('true');
  writeConfig(on);
  const before = readFileSync(join(on.home, '.env'), 'utf8');
  await createDirectDriver(on, on.home, { ports: fakePorts([3000]) }).up(
    peekConfig(on.home)
  );
  assert.equal(readFileSync(join(on.home, '.env'), 'utf8'), before);
});
