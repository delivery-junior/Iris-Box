// vm 드라이버 테스트용 가짜. 실제 QEMU 를 띄우지 않고, 소켓도 열지 않는다. test/vm-helpers.mjs 를 옮겼다.
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  CaptureResult,
  ConnectTarget,
  ControlSocket,
  HostSystem,
} from '@iris-box/core';
import type { FakeSystem } from '../index.ts';
import { createFakeSystem, fakeHostFs, ok } from './index.ts';

/** 명령 → 응답(return 값). 던지면 error 응답 */
export type Handlers = Record<string, (args: never) => unknown>;

export interface FakeSocket extends ControlSocket {
  emit(event: string, ...args: unknown[]): boolean;
  sent: { execute: string; arguments?: unknown; id: number }[];
  /** 글이 아닌 바이트로 쓴 것 (게스트 에이전트를 되돌리는 0xFF) */
  bytes: number[][];
  destroyed: boolean;
  push(text: string): void;
}

/**
 * QMP·게스트 에이전트처럼 한 줄 JSON 으로 답하는 가짜 소켓.
 * handlers[명령] 이 있으면 그 반환값을 return 으로 답하고(던지면 error 응답), 없으면 답하지 않는다.
 */
export function fakeSocket(handlers: Handlers = {}): FakeSocket {
  const socket = new EventEmitter() as unknown as FakeSocket;
  socket.sent = [];
  socket.bytes = [];
  socket.destroyed = false;
  socket.setEncoding = () => socket;
  socket.push = (text) => void socket.emit('data', text);
  socket.destroy = () => {
    socket.destroyed = true;
  };
  socket.write = (data: string | Uint8Array) => {
    if (typeof data !== 'string') {
      socket.bytes.push([...data]);
      return true;
    }
    const message = JSON.parse(data) as FakeSocket['sent'][number];
    socket.sent.push(message);
    const handler = Object.hasOwn(handlers, message.execute)
      ? handlers[message.execute]
      : undefined;
    if (!handler) return true;
    queueMicrotask(() => {
      try {
        // 진짜 에이전트처럼 guest-sync-delimited 의 답 앞에는 0xFF 를 붙인다 (UTF-8 로 읽으면 U+FFFD).
        const mark = message.execute === 'guest-sync-delimited' ? '\uFFFD' : '';
        socket.push(
          `${mark}${JSON.stringify({ return: handler(message.arguments as never), id: message.id })}\n`
        );
      } catch (e) {
        socket.push(
          `${JSON.stringify({ error: { class: 'GenericError', desc: (e as Error).message }, id: message.id })}\n`
        );
      }
    });
    return true;
  };
  return socket;
}

/** 우리 QEMU 처럼 답하는 QMP */
export const ourQmp = (extra: Handlers = {}): Handlers => ({
  qmp_capabilities: () => ({}),
  'query-name': () => ({ name: 'iris-box' }),
  ...extra,
});

export interface VmSysOptions {
  platform?: NodeJS.Platform;
  arch?: string;
  /** /dev/kvm 상태 */
  kvm?: 'rw' | 'denied' | 'none';
  capture?: (cmd: string, args: readonly string[]) => CaptureResult | null;
  fetch?: (url: string, init?: RequestInit) => unknown;
  /** 명령 → 응답 표(또는 붙을 때마다 그 표를 돌려주는 함수). null 이면 붙지 못한다 */
  agent?: Handlers | (() => Handlers) | null;
  /** 기본값은 "우리 QEMU" */
  qmp?: Handlers | (() => Handlers) | null;
  /** (pid, 몇 번째 물음) => 살아 있는가 */
  alive?: (pid: number, asked: number) => boolean;
  /** 게스트 이미지 파일을 만들어 둔다 (기본 true) */
  guest?: boolean;
  /** 사용자가 고른 Iris-EX APK 를 만들어 둔다 (표시 파일 Iris-EX.apk.mine 과 함께. 기본 true) */
  apk?: boolean;
}

export interface VmState {
  agent: VmSysOptions['agent'];
  qmp: VmSysOptions['qmp'];
  sockets: { name: 'agent' | 'qmp'; socket: FakeSocket }[];
  sleeps: number[];
  killed: number[];
  asked: number;
}

export interface VmFakeSystem extends FakeSystem {
  vm: VmState;
  vmDir: string;
  guestDir: string;
}

/**
 * vm 드라이버용 가짜 System. createFakeSystem 에 QEMU 쪽 가짜를 더한다.
 * 띄운 것처럼 보이게 spawnDetached 는 -pidfile 자리에 pid 를 적는다. 실제 QEMU 는 띄우지 않는다. 다 쓰면 cleanup().
 */
export function createVmSystem({
  platform = 'linux',
  arch = 'x64',
  kvm = 'rw',
  capture,
  fetch,
  agent = {},
  qmp = ourQmp(),
  alive = () => true,
  guest = true,
  apk = true,
}: VmSysOptions = {}): VmFakeSystem {
  const state: VmState = {
    agent,
    qmp,
    sockets: [],
    sleeps: [],
    killed: [],
    asked: 0,
  };
  const exists = [
    '/dev/dma_heap/system',
    ...(kvm === 'none' ? [] : ['/dev/kvm']),
  ];
  const fs = {
    ...fakeHostFs(undefined, exists),
    accessSync() {
      if (kvm === 'denied')
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    },
  } as HostSystem['fs'];
  const base = createFakeSystem({
    fetch,
    capture: (cmd, args) =>
      capture?.(cmd, args) ??
      (args[0] === '--version' ? ok(`${cmd} version 8.2.2\nCopyright`) : null),
    platform,
    arch,
  });
  const sys = base as VmFakeSystem;
  Object.assign(sys, {
    fs,
    async spawnDetached(cmd: string, args: readonly string[], logFile: string) {
      sys.calls.push({ kind: 'spawn', cmd, args, logFile });
      writeFileSync(args[args.indexOf('-pidfile') + 1] as string, '4242\n');
      return 4242;
    },
    async connect(target: ConnectTarget) {
      sys.calls.push({ kind: 'connect', target });
      const name =
        typeof target === 'string'
          ? target.endsWith('agent.sock')
            ? 'agent'
            : 'qmp'
          : target.port % 2 === 0
            ? 'qmp'
            : 'agent';
      const handlers = state[name];
      if (!handlers) throw new Error('ECONNREFUSED');
      const socket = fakeSocket(
        typeof handlers === 'function' ? handlers() : handlers
      );
      state.sockets.push({ name, socket });
      return socket;
    },
    isAlive: (pid: number) => alive(pid, state.asked++),
    kill: (pid: number) => void state.killed.push(pid),
    sleep: async (ms: number) => void state.sleeps.push(ms),
  });
  sys.vm = state;
  sys.vmDir = join(sys.home, 'vm');
  sys.guestDir = join(sys.vmDir, 'guest');
  mkdirSync(sys.home, { recursive: true });
  if (guest) {
    mkdirSync(sys.guestDir, { recursive: true });
    for (const f of ['vmlinuz', 'initramfs', 'rootfs.qcow2'])
      writeFileSync(join(sys.guestDir, f), f);
  }
  if (apk) {
    // 사용자가 `iris-box build <파일>` 로 넣은 APK 로 둔다 (표시 파일과 함께) — 고정 판과 맞춰 보지 않으므로 받지 않는다
    writeFileSync(join(sys.home, 'Iris-EX.apk'), 'APK-BYTES');
    writeFileSync(join(sys.home, 'Iris-EX.apk.mine'), '');
  }
  for (const f of [
    'Dockerfile',
    'NOTICE',
    'run-iris.sh',
    'firstboot.sh',
    'iris-ex.rc',
  ])
    writeFileSync(join(sys.root, 'image', f), `# ${f}\n`);
  return sys;
}

/** 채널을 열 때의 동기화(guest-sync-delimited)에 답하는 게스트 에이전트 — 켜져 있는 게스트 */
export const agentUp: Handlers = {
  'guest-sync-delimited': ({ id }: { id: number }) => id,
};

export interface ExecRun {
  code?: number;
  out?: string;
  err?: string;
}

/** 게스트 에이전트의 guest-exec 를 흉내 낸다. run(path, args, input) 이 { code, out, err } 를 돌려준다. */
export function execAgent(
  run: (
    path: string,
    args: string[],
    input: string | undefined
  ) => ExecRun | null | undefined | void,
  extra: Handlers = {}
): Handlers {
  const results = new Map<number, ExecRun>();
  let next = 100;
  return {
    ...agentUp,
    'guest-ping': () => ({}),
    'guest-exec': (a: {
      path: string;
      arg: string[];
      'input-data'?: string;
    }) => {
      const input =
        a['input-data'] === undefined
          ? undefined
          : Buffer.from(a['input-data'], 'base64').toString();
      results.set(++next, run(a.path, a.arg, input) ?? {});
      return { pid: next };
    },
    'guest-exec-status': ({ pid }: { pid: number }) => {
      const r = results.get(pid) as ExecRun;
      return {
        exited: true,
        exitcode: r.code ?? 0,
        'out-data': Buffer.from(r.out ?? '').toString('base64'),
        'err-data': Buffer.from(r.err ?? '').toString('base64'),
      };
    },
    ...extra,
  };
}
