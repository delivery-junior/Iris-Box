// adb 를 화면 보기 동안만 127.0.0.1 에 여는 것: 중계(진짜 127.0.0.1 소켓), direct·vm 드라이버의 openAdb, RuntimeDriver 의 lease.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { it } from 'vitest';
import {
  ADB_PORT,
  createDirectDriver,
  createDirectRuntime,
  createVmDriver,
  createVmRuntime,
  forwardLoopback,
  freeLoopbackPort,
} from '../../src/driver/index.ts';
import {
  bad,
  execAgent,
  fakeSys,
  isCli,
  ok,
  ourQmp,
  vmSys,
  writeConfig,
} from './helpers.ts';

/** adbd 켜기·끄기 명령인지, 그 lease 의 표시 (adb-key.ts 의 adbSessionOn/Off) */
const onId = (script: unknown) =>
  /setprop iris\.adb\.session (s[0-9a-f]{12}) && setprop ctl\.start adbd/.exec(
    String(script)
  )?.[1];
const offId = (script: unknown) =>
  /^if \[ "\$\(getprop iris\.adb\.session\)" = (s[0-9a-f]{12}) \]/.exec(
    String(script)
  )?.[1];
/** 실행한 명령을 'on:<id>' · 'off:<id>' 로 */
const kinds = (scripts: readonly string[]) =>
  scripts.map((x) =>
    onId(x) ? `on:${onId(x)}` : offId(x) ? `off:${offId(x)}` : x
  );

/** 127.0.0.1 에서 받은 것을 그대로 돌려주는 서버 (adbd 대신) */
async function echoServer() {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((s) => {
    sockets.add(s);
    s.on('error', () => {});
    s.pipe(s);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    port: (server.address() as net.AddressInfo).port,
    sockets,
    close: () =>
      new Promise<void>((done) => {
        for (const s of sockets) s.destroy();
        server.close(() => done());
      }),
  };
}

function connect(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => resolve(s));
    s.once('error', reject);
  });
}

const roundTrip = (s: net.Socket, bytes: Buffer) =>
  new Promise<Buffer>((resolve) => {
    const got: Buffer[] = [];
    let n = 0;
    s.on('data', (c: Buffer) => {
      got.push(c);
      n += c.length;
      if (n >= bytes.length) resolve(Buffer.concat(got));
    });
    s.write(bytes);
  });

const closedOf = (s: net.Socket) =>
  new Promise<void>((done) => {
    if (s.destroyed) done();
    else s.once('close', () => done());
  });

it('freeLoopbackPort: 127.0.0.1에서 지금 빈 포트', async () => {
  const port = await freeLoopbackPort();
  assert.ok(port > 0 && port < 65536);
  const server = net.createServer();
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  await new Promise<void>((done) => server.close(() => done()));
});

it('forwardLoopback: 127.0.0.1에만 열고 바이트를 그대로 잇고, close 하면 연결까지 끊는다', async () => {
  const upstream = await echoServer();
  const fwd = await forwardLoopback({ host: '127.0.0.1', port: upstream.port });
  assert.notEqual(fwd.port, upstream.port);
  const client = await connect(fwd.port);
  const bytes = Buffer.from([0, 1, 2, 255, 0x0a, 0xc3, 0x28]);
  assert.deepEqual(await roundTrip(client, bytes), bytes);
  // 0.0.0.0 이 아니라 127.0.0.1 에서만 듣는다: 이 컴퓨터의 다른 주소로는 붙지 않는다
  assert.equal(client.remoteAddress, '127.0.0.1');

  // 서버(adbd) 쪽이 끊으면 받은 쪽도 끊긴다
  const second = await connect(fwd.port);
  await roundTrip(second, Buffer.from('x'));
  for (const s of upstream.sockets) s.destroy();
  await closedOf(second);
  await closedOf(client);

  const third = await connect(fwd.port);
  await roundTrip(third, Buffer.from('y'));
  const closing = fwd.close();
  assert.equal(fwd.close(), closing);
  await closing;
  await closedOf(third);
  await assert.rejects(connect(fwd.port));
  await upstream.close();
});

it('forwardLoopback: 이어 줄 곳이 없으면 받은 연결을 끊는다', async () => {
  const dead = await freeLoopbackPort();
  const fwd = await forwardLoopback({ host: '127.0.0.1', port: dead });
  const client = await connect(fwd.port);
  client.on('error', () => {});
  await closedOf(client);
  await fwd.close();
});

it('forwardLoopback: 듣지 못하면 reject', async () => {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (this: net.Server) {
    queueMicrotask(() => this.emit('error', new Error('EACCES')));
    return this;
  } as typeof listen;
  try {
    await assert.rejects(
      forwardLoopback({ host: '127.0.0.1', port: 1 }),
      /EACCES/
    );
    await assert.rejects(freeLoopbackPort(), /EACCES/);
  } finally {
    net.Server.prototype.listen = listen;
  }
});

it('direct openAdb: 켜진 컨테이너의 내부 주소:5555로 잇는 127.0.0.1 중계', async () => {
  const forwards: { host: string; port: number }[] = [];
  const forward = async (upstream: { host: string; port: number }) => {
    forwards.push(upstream);
    return { port: 40001, close: async () => {} };
  };
  const sys = fakeSys({
    capture: (_c, args) =>
      args[0] === 'inspect' && args[2] === '{{.State.Running}}'
        ? ok('true')
        : args[0] === 'inspect'
          ? ok('fd00::2 172.18.0.2 ')
          : null,
  });
  writeConfig(sys);
  const d = createDirectDriver(sys, sys.home, { forward });
  const f = await d.openAdb({ IRIS_BOX_NAME: 'box1' });
  assert.equal(f.port, 40001);
  assert.equal(f.keyFile, join(sys.home, 'adb', 'adbkey'));
  assert.deepEqual(forwards, [{ host: '172.18.0.2', port: ADB_PORT }]);
  assert.deepEqual(sys.calls.at(-2)?.args, [
    'inspect',
    '-f',
    '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}',
    'box1',
  ]);
  // adbd 를 켜며 이 설치의 공개 키 한 줄을 adb_keys 로 넣는다
  const on = sys.calls.at(-1);
  assert.deepEqual(on?.args?.slice(0, 5), [
    'exec',
    '-i',
    'box1',
    '/system/bin/sh',
    '-c',
  ]);
  const id = onId(on?.args?.[5]);
  assert.ok(id);
  assert.match(String(on?.options?.input), /^[A-Za-z0-9+/]{699}= iris-box\n$/);
  // close: 중계를 닫고 adbd 를 끈다. 두 번 불러도 한 번만
  const closing = f.close();
  assert.equal(f.close(), closing);
  await closing;
  assert.deepEqual(sys.calls.at(-1)?.args?.slice(0, 4), [
    'exec',
    'box1',
    '/system/bin/sh',
    '-c',
  ]);
  assert.equal(offId(sys.calls.at(-1)?.args?.[4]), id);

  // RuntimeDriver: 늘 127.0.0.1 lease, close 는 중계를 닫는다
  let closed = 0;
  const r = createDirectRuntime(sys, sys.home, {
    forward: async () => ({
      port: 40002,
      close: async () => void closed++,
    }),
  });
  const lease = await r.openAdb();
  assert.equal(lease.host, '127.0.0.1');
  assert.equal(lease.port, 40002);
  assert.equal(lease.keyFile, f.keyFile);
  await lease.close();
  assert.equal(closed, 1);
});

it('direct openAdb: adbd를 켜지 못하거나 중계를 열지 못하면 adbd를 끄고 멈춘다', async () => {
  const running = (on: ReturnType<typeof ok>) =>
    fakeSys({
      capture: (_c, args) =>
        args[0] === 'inspect' && args[2] === '{{.State.Running}}'
          ? ok('true')
          : args[0] === 'inspect'
            ? ok('172.18.0.2')
            : onId(args.at(-1))
              ? on
              : null,
    });
  const offCalls = (sys: ReturnType<typeof fakeSys>) =>
    sys.calls.filter((c) => offId(c.args?.at(-1))).length;

  for (const [answer, re] of [
    [
      bad('adbd: not found\nmore'),
      /adb를 활성화하지 못했습니다: adbd: not found$/,
    ],
    [bad(''), /adb를 활성화하지 못했습니다\.$/],
  ] as const) {
    const sys = running(answer);
    writeConfig(sys);
    let forwarded = 0;
    await assert.rejects(
      createDirectDriver(sys, sys.home, {
        forward: async () => {
          forwarded++;
          return { port: 1, close: async () => {} };
        },
      }).openAdb({}),
      isCli(re)
    );
    assert.equal(forwarded, 0);
    assert.equal(offCalls(sys), 1);
  }

  const sys = running(ok(''));
  writeConfig(sys);
  await assert.rejects(
    createDirectDriver(sys, sys.home, {
      forward: async () => {
        throw new Error('EADDRINUSE');
      },
    }).openAdb({}),
    /EADDRINUSE/
  );
  assert.equal(offCalls(sys), 1);
});

it('direct openAdb: 중계를 닫다 실패해도 adbd는 끈다', async () => {
  const sys = fakeSys({
    capture: (_c, args) =>
      args[0] === 'inspect' && args[2] === '{{.State.Running}}'
        ? ok('true')
        : args[0] === 'inspect'
          ? ok('172.18.0.2')
          : null,
  });
  writeConfig(sys);
  const f = await createDirectDriver(sys, sys.home, {
    forward: async () => ({
      port: 1,
      close: async () => {
        throw new Error('relay stuck');
      },
    }),
  }).openAdb({});
  await assert.rejects(f.close(), /relay stuck/);
  assert.ok(offId(sys.calls.at(-1)?.args?.at(-1)));
});

it('direct openAdb: 꺼져 있거나 내부 주소가 없으면 열지 않는다', async () => {
  const off = fakeSys({
    capture: (_c, args) => (args[0] === 'inspect' ? ok('false') : null),
  });
  writeConfig(off);
  await assert.rejects(
    createDirectDriver(off, off.home).openAdb({}),
    isCli(/컨테이너가 중지되어 있습니다/)
  );
  for (const answer of [ok(''), ok('<no value>'), bad('no such container')]) {
    const sys = fakeSys({
      capture: (_c, args) =>
        args[0] === 'inspect' && args[2] === '{{.State.Running}}'
          ? ok('true')
          : args[0] === 'inspect'
            ? answer
            : null,
    });
    await assert.rejects(
      createDirectDriver(sys, sys.home).openAdb({}),
      isCli(/내부 주소를 찾지 못해/)
    );
  }
});

it('direct openAdb: 기본 중계는 진짜 127.0.0.1 포트를 연다', async () => {
  const sys = fakeSys({
    capture: (_c, args) =>
      args[0] === 'inspect' && args[2] === '{{.State.Running}}'
        ? ok('true')
        : args[0] === 'inspect'
          ? ok('127.0.0.1')
          : null,
  });
  writeConfig(sys);
  const lease = await createDirectRuntime(sys, sys.home).openAdb();
  const client = await connect(lease.port);
  await lease.close();
  await closedOf(client);
});

/** QEMU 8.2 의 `info usernet` (실기에서 본 모양). Iris-EX 의 3100→3000 만 있다 */
const USERNET = `Hub -1 (net0):\r
  Protocol[State]    FD  Source Address  Port   Dest. Address  Port RecvQ SendQ\r
  TCP[HOST_FORWARD]  16       127.0.0.1  3100       10.0.2.15  3000     0     0\r
`;

/** 켜진 우리 VM. monitor 는 human-monitor-command 의 답 */
function vmWithMonitor(
  monitor: (line: string) => unknown,
  usernet: unknown = USERNET,
  android: (script: string) => { code?: number; err?: string } = () => ({})
) {
  const lines: string[] = [];
  /** 안드로이드 안에서 실행한 셸 명령 (adbd 켜기·끄기)과 표준 입력 */
  const scripts: { script: string; input: string | undefined }[] = [];
  const sys = vmSys({
    agent: execAgent((path, args, input) => {
      if (path !== '/usr/local/bin/iris-android') return { out: 'running' };
      const script = args.at(-1) as string;
      scripts.push({ script, input });
      return android(script);
    }),
    qmp: ourQmp({
      'human-monitor-command': (a: { 'command-line': string }) => {
        // 남은 전달을 찾는 물음은 따로 적지 않는다 (아래 '지난 화면 보기가 남긴 전달' 에서 본다)
        if (a['command-line'] === 'info usernet') return usernet;
        lines.push(a['command-line']);
        return monitor(a['command-line']);
      },
    }),
  });
  writeConfig(sys, 'IRIS_TOKEN=t\n');
  mkdirSync(sys.vmDir, { recursive: true });
  writeFileSync(join(sys.vmDir, 'qemu.pid'), '4242\n');
  return { sys, lines, scripts };
}

it('vm openAdb: QEMU에 127.0.0.1 포트 전달을 더하고 close 때 뺀다', async () => {
  const { sys, lines, scripts } = vmWithMonitor((line) =>
    line.startsWith('hostfwd_remove')
      ? 'host forwarding rule for tcp:127.0.0.1:40100 removed\r\n'
      : ''
  );
  const v = createVmDriver(sys, sys.home, {
    pingTimeoutMs: 5,
    freePort: async () => 40100,
  });
  const f = await v.openAdb({});
  assert.equal(f.port, 40100);
  assert.equal(f.keyFile, join(sys.home, 'adb', 'adbkey'));
  assert.deepEqual(lines, ['hostfwd_add net0 tcp:127.0.0.1:40100-:5555']);
  // 전달을 더하기 전에 adbd 를 켜며 이 설치의 공개 키를 넣는다
  assert.equal(scripts.length, 1);
  assert.ok(onId(scripts[0]?.script));
  assert.match(String(scripts[0]?.input), /^[A-Za-z0-9+/]{699}= iris-box\n$/);
  const closing = f.close();
  assert.equal(f.close(), closing);
  await closing;
  assert.deepEqual(lines.at(-1), 'hostfwd_remove net0 tcp:127.0.0.1:40100');
  const vmId = onId(scripts[0]?.script);
  assert.deepEqual(kinds(scripts.map((x) => x.script)), [
    `on:${vmId}`,
    `off:${vmId}`,
  ]);

  const r = createVmRuntime(sys, sys.home, {
    pingTimeoutMs: 5,
    freePort: async () => 40100,
  });
  const lease = await r.openAdb();
  assert.deepEqual(
    [lease.host, lease.port, lease.keyFile],
    ['127.0.0.1', 40100, f.keyFile]
  );
  await lease.close();
  assert.equal(lines.length, 4);
});

it('vm openAdb: adbd를 켜지 못하거나 전달을 더하지 못하면 adbd를 끄고 멈춘다', async () => {
  for (const [answer, re] of [
    [
      { code: 1, err: 'grep: timeout\nx' },
      /adb를 활성화하지 못했습니다: grep: timeout$/,
    ],
    [{ code: 1 }, /adb를 활성화하지 못했습니다\.$/],
  ] as const) {
    const { sys, lines, scripts } = vmWithMonitor(
      () => '',
      USERNET,
      (script) => (onId(script) ? answer : {})
    );
    await assert.rejects(
      createVmDriver(sys, sys.home, {
        pingTimeoutMs: 5,
        freePort: async () => 40107,
      }).openAdb({}),
      isCli(re)
    );
    assert.deepEqual(lines, []);
    assert.deepEqual(
      kinds(scripts.map((x) => x.script)).map((k) => k.slice(0, 3)),
      ['on:', 'off']
    );
  }

  // QEMU 가 전달을 거절: adbd 를 끈다. 끄기가 실패해도(안드로이드가 답하지 않음) 원래 오류를 알린다
  const { sys, scripts } = vmWithMonitor(
    () => 'Could not set up host forwarding rule',
    USERNET,
    (script) => {
      if (offId(script)) throw new Error('agent gone');
      return {};
    }
  );
  await assert.rejects(
    createVmDriver(sys, sys.home, {
      pingTimeoutMs: 5,
      freePort: async () => 40108,
    }).openAdb({}),
    isCli(/adb 포트를 열지 못했습니다: Could not set up/)
  );
  assert.deepEqual(
    kinds(scripts.map((x) => x.script)).map((k) => k.slice(0, 3)),
    ['on:', 'off']
  );
});

it('vm openAdb: 게스트 에이전트가 켜는 중에 끊기거나 전달을 빼다 실패해도 adbd는 끈다', async () => {
  const cut = vmWithMonitor(
    () => '',
    USERNET,
    (script) => {
      if (onId(script)) throw new Error('agent reset');
      return {};
    }
  );
  await assert.rejects(
    createVmDriver(cut.sys, cut.sys.home, {
      pingTimeoutMs: 5,
      freePort: async () => 40110,
    }).openAdb({}),
    /agent reset/
  );
  assert.deepEqual(cut.lines, []);
  assert.deepEqual(
    kinds(cut.scripts.map((x) => x.script)).map((k) => k.slice(0, 3)),
    ['on:', 'off']
  );

  const qmpGone = vmWithMonitor((line) => {
    if (line.startsWith('hostfwd_remove')) throw new Error('qmp closed');
    return '';
  });
  const f = await createVmDriver(qmpGone.sys, qmpGone.sys.home, {
    pingTimeoutMs: 5,
    freePort: async () => 40111,
  }).openAdb({});
  await assert.rejects(
    f.close(),
    isCli(/adb 포트를 열지 못했습니다: qmp closed/)
  );
  assert.deepEqual(
    kinds(qmpGone.scripts.map((x) => x.script)).map((k) => k.slice(0, 3)),
    ['on:', 'off']
  );
});

it('vm openAdb: 그 사이 VM을 껐으면 close는 아무것도 하지 않는다', async () => {
  const { sys, lines } = vmWithMonitor(() => null);
  const v = createVmDriver(sys, sys.home, {
    pingTimeoutMs: 5,
    freePort: async () => 40101,
  });
  const f = await v.openAdb({});
  writeFileSync(join(sys.vmDir, 'qemu.pid'), '');
  await f.close();
  assert.equal(lines.length, 1);
});

it('vm openAdb: 꺼져 있거나 QEMU가 거절하면 알린다', async () => {
  const off = vmSys();
  writeConfig(off, 'IRIS_TOKEN=t\n');
  await assert.rejects(
    createVmDriver(off, off.home, { pingTimeoutMs: 5 }).openAdb({}),
    isCli(/VM이 중지되어 있습니다/)
  );

  const busy = vmWithMonitor(
    () => "Could not set up host forwarding rule 'tcp:127.0.0.1:40102-:5555'"
  );
  await assert.rejects(
    createVmDriver(busy.sys, busy.sys.home, {
      pingTimeoutMs: 5,
      freePort: async () => 40102,
    }).openAdb({}),
    isCli(/adb 포트를 열지 못했습니다: Could not set up/)
  );

  const stuck = vmWithMonitor((line) =>
    line.startsWith('hostfwd_remove')
      ? "could not remove host forwarding rule 'tcp:127.0.0.1:40103'"
      : ''
  );
  const f = await createVmDriver(stuck.sys, stuck.sys.home, {
    pingTimeoutMs: 5,
    freePort: async () => 40103,
  }).openAdb({});
  await assert.rejects(f.close(), isCli(/adb 포트를 닫지 못했습니다/));

  // 그 사이 다른 화면 보기가 이 전달을 이미 뺐으면 닫기는 조용히 끝난다
  const gone = vmWithMonitor((line) =>
    line.startsWith('hostfwd_remove')
      ? 'host forwarding rule for tcp:127.0.0.1:40109 not found\r\n'
      : ''
  );
  await (
    await createVmDriver(gone.sys, gone.sys.home, {
      pingTimeoutMs: 5,
      freePort: async () => 40109,
    }).openAdb({})
  ).close();

  const broken = vmWithMonitor(() => {
    throw new Error('The command human-monitor-command has not been found');
  });
  await assert.rejects(
    createVmDriver(broken.sys, broken.sys.home, {
      pingTimeoutMs: 5,
      freePort: async () => 40104,
    }).openAdb({}),
    isCli(/adb 포트를 열지 못했습니다: The command/)
  );
});

it('vm openAdb: 지난 화면 보기가 남긴 전달(프로세스가 죽어 닫지 못함)은 먼저 뺀다', async () => {
  const stale = `${USERNET}  TCP[HOST_FORWARD] 125       127.0.0.1 45555       10.0.2.15  5555     0     0\r
  TCP[HOST_FORWARD] 126       127.0.0.1 45556       10.0.2.15  5555     0     0\r
  UDP[9 sec]        124       10.0.2.15 59349        10.0.2.3    53     0     0\r
`;
  const { sys, lines } = vmWithMonitor(() => '', stale);
  await createVmDriver(sys, sys.home, {
    pingTimeoutMs: 5,
    freePort: async () => 40105,
  }).openAdb({});
  assert.deepEqual(lines, [
    'hostfwd_remove net0 tcp:127.0.0.1:45555',
    'hostfwd_remove net0 tcp:127.0.0.1:45556',
    'hostfwd_add net0 tcp:127.0.0.1:40105-:5555',
  ]);
  // 답이 없어도(빈 답) 그냥 넘어간다
  const quiet = vmWithMonitor(() => '', null);
  await createVmDriver(quiet.sys, quiet.sys.home, {
    pingTimeoutMs: 5,
    freePort: async () => 40106,
  }).openAdb({});
  assert.deepEqual(quiet.lines, ['hostfwd_add net0 tcp:127.0.0.1:40106-:5555']);
});

it('vm openAdb: 포트를 정하지 않으면 127.0.0.1의 빈 포트를 고른다', async () => {
  const { sys, lines } = vmWithMonitor(() => '');
  const f = await createVmDriver(sys, sys.home, { pingTimeoutMs: 5 }).openAdb(
    {}
  );
  assert.match(lines[0]!, /^hostfwd_add net0 tcp:127\.0\.0\.1:\d+-:5555$/);
  assert.ok(f.port > 0);
});
