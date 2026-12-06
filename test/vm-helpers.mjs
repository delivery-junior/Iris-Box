// vm 드라이버 테스트용 가짜. 실제 QEMU 를 띄우지 않고, 소켓도 열지 않는다.
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bad, fakeHostFs, fakeSys, ok } from './helpers.mjs';

/**
 * QMP·게스트 에이전트처럼 한 줄 JSON 으로 답하는 가짜 소켓.
 * handlers[명령] 이 있으면 그 반환값을 return 으로 답하고(던지면 error 응답), 없으면 답하지 않는다.
 */
export function fakeSocket(handlers = {}) {
  const socket = new EventEmitter();
  socket.sent = [];
  socket.destroyed = false;
  socket.setEncoding = () => {};
  socket.push = (text) => socket.emit('data', text);
  socket.destroy = () => { socket.destroyed = true; };
  socket.write = (text) => {
    const message = JSON.parse(text);
    socket.sent.push(message);
    const handler = handlers[message.execute];
    if (!handler) return;
    queueMicrotask(() => {
      try {
        socket.push(`${JSON.stringify({ return: handler(message.arguments), id: message.id })}\n`);
      } catch (e) {
        socket.push(`${JSON.stringify({ error: { class: 'GenericError', desc: e.message }, id: message.id })}\n`);
      }
    });
  };
  return socket;
}

export const missing = () => ({ ok: false, out: '', err: '', missing: true });

/**
 * vm 드라이버용 가짜 sys. helpers.mjs 의 fakeSys 에 QEMU 쪽 가짜를 더한다.
 *   kvm: 'rw' | 'denied' | 'none'      /dev/kvm 상태
 *   agent / qmp: 명령 → 응답 함수 표(또는 붙을 때마다 그 표를 돌려주는 함수). null 이면 붙지 못한다. qmp 기본값은 "우리 QEMU"
 *   alive: (pid, 몇 번째 물음) => boolean
 * 띄운 것처럼 보이게 spawnDetached 는 -pidfile 자리에 pid 를 적는다. 실제 QEMU 는 띄우지 않는다.
 */
/** 우리 QEMU 처럼 답하는 QMP */
export const ourQmp = (extra = {}) => ({ qmp_capabilities: () => ({}), 'query-name': () => ({ name: 'iris-box' }), ...extra });

export function vmSys(t, { platform = 'linux', arch = 'x64', kvm = 'rw', capture, fetch, agent = {}, qmp = ourQmp(), alive = () => true, guest = true, apk = true } = {}) {
  const state = { agent, qmp, sockets: [], sleeps: [], killed: [], asked: 0 };
  const exists = ['/dev/dma_heap/system', ...(kvm === 'none' ? [] : ['/dev/kvm'])];
  const sys = fakeSys(t, {
    fetch,
    capture: (cmd, args) => capture?.(cmd, args) ?? (args[0] === '--version' ? ok(`${cmd} version 8.2.2\nCopyright`) : null),
    props: {
      platform,
      arch,
      fs: {
        ...fakeHostFs(undefined, exists),
        accessSync() {
          if (kvm === 'denied') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        },
      },
      async spawnDetached(cmd, args, logFile) {
        sys.calls.push({ kind: 'spawn', cmd, args, logFile });
        writeFileSync(args[args.indexOf('-pidfile') + 1], '4242\n');
        return 4242;
      },
      async connect(target) {
        sys.calls.push({ kind: 'connect', target });
        const name = typeof target === 'string' ? (target.endsWith('agent.sock') ? 'agent' : 'qmp') : target.port % 2 === 0 ? 'qmp' : 'agent';
        const handlers = state[name];
        if (!handlers) throw new Error('ECONNREFUSED');
        const socket = fakeSocket(typeof handlers === 'function' ? handlers() : handlers);
        state.sockets.push({ name, socket });
        return socket;
      },
      isAlive: (pid) => alive(pid, state.asked++),
      kill: (pid) => void state.killed.push(pid),
      sleep: async (ms) => void state.sleeps.push(ms),
    },
  });
  sys.vm = state;
  sys.vmDir = join(sys.home, 'vm');
  sys.guestDir = join(sys.vmDir, 'guest');
  mkdirSync(sys.home, { recursive: true });
  if (guest) {
    mkdirSync(sys.guestDir, { recursive: true });
    for (const f of ['vmlinuz', 'initramfs', 'rootfs.qcow2']) writeFileSync(join(sys.guestDir, f), f);
  }
  if (apk) writeFileSync(join(sys.home, 'Iris-EX.apk'), 'APK-BYTES');
  for (const f of ['Dockerfile', 'NOTICE', 'run-iris.sh', 'firstboot.sh', 'iris-ex.rc']) writeFileSync(join(sys.root, 'image', f), `# ${f}\n`);
  return sys;
}

/** 게스트 에이전트의 guest-exec 를 흉내 낸다. run(path, args, input) 이 { code, out, err } 를 돌려준다. */
export function execAgent(run, extra = {}) {
  const results = new Map();
  let next = 100;
  return {
    'guest-ping': () => ({}),
    'guest-set-time': () => ({}),
    'guest-exec': (a) => {
      const input = a['input-data'] === undefined ? undefined : Buffer.from(a['input-data'], 'base64').toString();
      results.set(++next, run(a.path, a.arg, input) ?? {});
      return { pid: next };
    },
    'guest-exec-status': ({ pid }) => {
      const r = results.get(pid);
      return { exited: true, exitcode: r.code ?? 0, 'out-data': Buffer.from(r.out ?? '').toString('base64'), 'err-data': Buffer.from(r.err ?? '').toString('base64') };
    },
    ...extra,
  };
}

export { bad, ok };
