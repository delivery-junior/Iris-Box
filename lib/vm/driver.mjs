// vm 드라이버: binder 가 있는 작은 Linux VM 을 QEMU 로 띄우고 그 안에서 안드로이드 컨테이너를 돌린다.
// 시제품이다. 2026-12-07 기준으로 Linux x86_64 + KVM 에서만 실제로 돌려 보았다 (docs/VERIFICATION.md).
//
// 호스트에 두는 것 (~/.iris-box/vm):
//   os.qcow2      OS 디스크. 게스트 이미지(rootfs.qcow2)를 바탕으로 한 덧씌움 파일이라 지워도 된다 (이미지가 바뀌면 다시 만든다)
//   data.qcow2    데이터 디스크. 안드로이드 /data 와 받아 둔 안드로이드 이미지. 지우면 로그인까지 사라진다
//   payload.tar   켤 때마다 다시 만드는 "넘길 파일" 묶음 (설정, 토큰, image/ 폴더, Iris-EX). 읽기 전용 디스크로 붙인다
//   console.log   게스트 직렬 콘솔, qemu.log QEMU 자신의 출력, qemu.pid, *.sock
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CliError } from '../errors.mjs';
import { guestExec, guestWriteFile, openAgent, openQmp } from './agent.mjs';
import { ARCHES, DEFAULTS, GUEST_ANDROID_EXEC, GUEST_FILES, HOSTS } from './platform.mjs';
import { qemuArgs } from './qemu.mjs';
import { tarArchive } from './tar.mjs';

const R_OK_W_OK = 6;
// 게스트 에이전트는 QEMU 가 뜨자마자 소켓은 받지만, 게스트가 부팅을 마치기 전에는 ping 에 답하지 않는다.
// 한 번 물을 때 최대 (ping 1초 + 쉬기 0.5초)이므로 넉넉히 3분까지 기다린다.
const BOOT_WAIT = { tries: 120, intervalMs: 500 };
const PING_TIMEOUT_MS = 1000;
const STOP_WAIT = { tries: 120, intervalMs: 500 };
const UPLOAD_CHUNK = 256 * 1024;
/** 컨테이너 이미지 참조 ([레지스트리[:포트]/]이름[:태그][@sha256:…]). 영문·숫자와 . _ - / : @ 만 */
const IMAGE_REF = /^([a-z0-9][a-z0-9.-]*(:[0-9]+)?\/)?[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?(@sha256:[a-f0-9]{64})?$/;

function fail(message) {
  throw new CliError(message);
}

/**
 * @param {object} sys lib/system.mjs 의 createSystem() 결과 (또는 테스트용 가짜)
 * @param {string} home 설정 폴더 (~/.iris-box)
 * @param {{ irisRelease: string, endpoint(config: object): { host: string, port: string }, pingTimeoutMs?: number }} deps
 * @returns {import('../driver.mjs').Driver & { upload(config: object, file: string, guestPath: string): Promise<void>,
 *   guestExec(config: object, path: string, args: string[], opts?: object): Promise<import('../driver.mjs').ExecResult>, paths: Record<string, string> }}
 */
export function createVmDriver(sys, home, { irisRelease, endpoint, pingTimeoutMs = PING_TIMEOUT_MS }) {
  const dir = join(home, 'vm');
  const host = HOSTS[sys.platform];
  const arch = host?.arches.includes(sys.arch) ? ARCHES[sys.arch] : undefined;
  const paths = {
    dir,
    os: join(dir, 'os.qcow2'),
    osBase: join(dir, 'os.base'),
    data: join(dir, 'data.qcow2'),
    payload: join(dir, 'payload.tar'),
    console: join(dir, 'console.log'),
    log: join(dir, 'qemu.log'),
    pid: join(dir, 'qemu.pid'),
    qmp: join(dir, 'qmp.sock'),
    agent: join(dir, 'agent.sock'),
    apk: join(home, 'Iris-EX.apk'),
  };

  const guestDir = (config) => resolve(config.IRIS_BOX_VM_GUEST || sys.env.IRIS_BOX_VM_GUEST || join(dir, 'guest'));

  /** PATH, 그다음 운영체제별로 알려진 설치 폴더에서 실행 파일을 찾는다. */
  function find(name) {
    for (const candidate of [name, ...host.searchDirs.map((d) => join(d, name))]) {
      const r = sys.capture(`${candidate}${host.exe}`, ['--version']);
      if (r.ok) return { path: `${candidate}${host.exe}`, version: r.out.split('\n')[0] };
    }
    return null;
  }

  function accelProblem(qemu) {
    const probe = host.probe;
    if (probe.kind === 'device') {
      if (!sys.fs.existsSync(probe.path)) return probe.missing;
      try {
        sys.fs.accessSync(probe.path, R_OK_W_OK);
      } catch {
        return probe.denied;
      }
      return null;
    }
    const r = probe.kind === 'qemu' ? sys.capture(qemu.path, probe.args) : sys.capture(probe.cmd, probe.args);
    return r.ok && r.out.split(/\s+/).includes(probe.expect) ? null : probe.missing;
  }

  function port(config, name, fallback) {
    const value = Number(config[name] || fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65535) fail(`${name} 은(는) 1~65535 사이의 포트 번호여야 합니다.`);
    return value;
  }

  /** 인증 없는 TCP 제어 채널은 사용자가 설정으로 직접 허용했을 때만 쓴다 (유닉스 소켓을 못 쓰는 Windows). */
  const tcpControlAllowed = (config) => config.IRIS_BOX_VM_TCP_CONTROL === '1';

  function control(config) {
    if (host.control === 'unix') return { kind: 'unix', qmp: paths.qmp, agent: paths.agent };
    if (!tcpControlAllowed(config)) fail('이 운영체제에서는 VM 제어 채널을 인증 없는 127.0.0.1 TCP 포트로 열어야 합니다. `iris-box doctor` 의 "제어 채널" 항목을 읽고, 받아들인다면 IRIS_BOX_VM_TCP_CONTROL=1 을 설정하세요.');
    return {
      kind: 'tcp',
      qmp: port(config, 'IRIS_BOX_VM_QMP_PORT', host.tcpPorts.qmp),
      agent: port(config, 'IRIS_BOX_VM_AGENT_PORT', host.tcpPorts.agent),
    };
  }

  const target = (config, name) => {
    const c = control(config);
    return c.kind === 'unix' ? c[name] : { host: '127.0.0.1', port: c[name] };
  };

  /** QMP 에 붙어 fn 을 실행한다. 붙지 못하거나 QEMU 가 답하지 않으면 reject. */
  async function withQmp(config, fn) {
    const qmp = await openQmp(await sys.connect(target(config, 'qmp')), pingTimeoutMs);
    try {
      return await fn(qmp);
    } finally {
      qmp.close();
    }
  }

  /**
   * 우리 VM 이 켜져 있으면 그 pid, 아니면 null.
   * pid 파일만 믿지 않는다: 컴퓨터가 갑자기 꺼지면 파일이 남고, 그 번호를 나중에 전혀 다른 프로세스가 쓸 수 있다.
   * 그래서 "그 pid 가 살아 있고, 우리 QMP 소켓에서 QEMU 가 iris-box 라고 답할 때"만 켜져 있다고 본다.
   */
  async function runningPid(config) {
    if (!host || !arch || !existsSync(paths.pid)) return null;
    const pid = Number(readFileSync(paths.pid, 'utf8').trim());
    if (!(pid > 0) || !sys.isAlive(pid)) return null;
    try {
      const answer = await withQmp(config, (qmp) => qmp.call('query-name', undefined, pingTimeoutMs));
      return answer?.name === 'iris-box' ? pid : null;
    } catch {
      return null;
    }
  }

  /** 게스트 에이전트에 붙어 fn 을 실행한다. 실패는 사용자에게 보여 줄 한 줄 오류(CliError)로 바꾼다. */
  async function withAgent(config, fn) {
    let socket;
    try {
      socket = await sys.connect(target(config, 'agent'));
    } catch {
      fail('VM 에 붙지 못했습니다. `iris-box status` 로 켜져 있는지 확인하세요.');
    }
    const broken = (e) => fail(`VM 안의 작업이 실패했습니다: ${e.message}`);
    const agent = await openAgent(socket, pingTimeoutMs).catch(broken);
    return Promise.resolve(agent).then(fn).catch(broken).finally(() => agent.close());
  }

  async function irisApk(config) {
    const file = config.IRIS_BOX_IRIS_APK || paths.apk;
    if (existsSync(file)) return readFileSync(file);
    if (config.IRIS_BOX_IRIS_APK) fail(`Iris-EX APK 파일이 없습니다: ${file}`);
    sys.out(`Iris-EX 최신 릴리스를 받습니다: ${irisRelease}`);
    const res = await sys.fetch(irisRelease, { redirect: 'follow' });
    if (!res.ok) fail(`내려받지 못했습니다 (HTTP ${res.status}). APK 파일을 직접 지정하세요: iris-box build <Iris-EX.apk>`);
    const data = Buffer.from(await res.arrayBuffer());
    writeFileSync(paths.apk, data);
    return data;
  }

  function qemuImg(tool, args) {
    const r = sys.capture(tool.path, args);
    if (!r.ok) fail(`디스크 이미지를 만들지 못했습니다: ${r.err || r.out}`);
  }

  function requireTools() {
    if (!arch || !host) fail(`vm 드라이버는 이 환경(${sys.platform} ${sys.arch})을 아직 지원하지 않습니다.`);
    const qemu = find(arch.qemu);
    const img = find('qemu-img');
    if (!qemu || !img) fail(`QEMU 가 없습니다. ${host.install}`);
    return { qemu, img };
  }

  return {
    name: 'vm',
    paths,

    detect(config) {
      const checks = [];
      const add = (level, title, detail) => checks.push({ level, title, detail });
      if (!arch || !host) {
        add('fail', 'VM', `vm 드라이버는 이 환경(${sys.platform} ${sys.arch})을 아직 지원하지 않습니다.`);
        return checks;
      }
      const qemu = find(arch.qemu);
      const img = find('qemu-img');
      if (qemu && img) add('ok', 'QEMU', qemu.version);
      else add('fail', 'QEMU', `${qemu ? 'qemu-img' : arch.qemu} 명령이 없습니다. ${host.install}`);

      const accel = config.IRIS_BOX_VM_ACCEL;
      if (accel && accel !== host.accel) {
        // 시험용: IRIS_BOX_VM_ACCEL=tcg 처럼 바꾸면 가속 없이 CPU 를 흉내 낸다. 켜지기는 하지만 쓸 수 없을 만큼 느리다.
        add('warn', '가상화 가속', `설정(IRIS_BOX_VM_ACCEL)에 따라 ${host.accelLabel} 대신 ${accel} 을(를) 씁니다. tcg 는 가속이 없어 매우 느립니다.`);
      } else if (qemu || host.probe.kind !== 'qemu') {
        const problem = accelProblem(qemu);
        if (problem) add('fail', '가상화 가속', problem);
        else add('ok', '가상화 가속', host.accelLabel);
      }

      const guest = guestDir(config);
      const missing = GUEST_FILES.filter((f) => !existsSync(join(guest, f)));
      if (missing.length === 0) add('ok', '게스트 이미지', guest);
      else add('fail', '게스트 이미지', `${guest} 에 ${missing.join(', ')} 이(가) 없습니다. 아직 배포하는 이미지가 없으므로 Linux 에서 \`vm/guest/build.sh\` 로 만든 폴더를 IRIS_BOX_VM_GUEST 로 지정하세요 (docs/DESIGN.md).`);

      if (host.control === 'tcp') {
        const risk = 'VM 을 다루는 채널(QMP·게스트 에이전트)을 이 컴퓨터의 127.0.0.1 TCP 포트로 엽니다. 인증이 없어 같은 컴퓨터의 다른 프로그램·사용자가 VM 에 명령을 보낼 수 있습니다.';
        if (tcpControlAllowed(config)) add('warn', '제어 채널', `${risk} (IRIS_BOX_VM_TCP_CONTROL=1 로 허용함)`);
        else add('fail', '제어 채널', `${risk} 혼자 쓰는 컴퓨터에서 이 위험을 받아들인다면 설정(~/.iris-box/.env)에 IRIS_BOX_VM_TCP_CONTROL=1 을 넣으세요.`);
      }
      if (sys.platform !== 'linux' || arch.guest !== 'x86_64') {
        add('warn', '검증 상태', `vm 드라이버는 지금까지 Linux x86_64 + KVM 에서만 실제로 돌려 보았습니다. ${sys.platform} ${sys.arch} 는 미검증입니다 (docs/VERIFICATION.md).`);
      }
      if (arch.guest === 'x86_64') {
        add('warn', 'CPU', 'x86_64 에서는 카카오톡(ARM 전용)이 번역기를 거쳐 실행됩니다. 실계정으로 검증된 환경은 ARM64 쪽입니다.');
      }
      return checks;
    },

    async prepare(config) {
      const { img } = requireTools();
      if (!config.IRIS_TOKEN) fail('설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init` 을 다시 실행하세요.');
      const androidImage = config.IRIS_BOX_VM_ANDROID_IMAGE;
      // 게스트는 이 값을 config 파일의 한 줄(IMAGE=…)로 읽는다. 줄바꿈·공백·따옴표가 끼어들지 못하게 이미지 참조 모양만 받는다.
      if (androidImage && !IMAGE_REF.test(androidImage)) fail(`IRIS_BOX_VM_ANDROID_IMAGE 가 이미지 이름이 아닙니다: ${JSON.stringify(androidImage)} (예: redroid/redroid:14.0.0-latest)`);
      const guest = guestDir(config);
      for (const f of GUEST_FILES) if (!existsSync(join(guest, f))) fail(`게스트 이미지 파일이 없습니다: ${join(guest, f)}`);
      mkdirSync(dir, { recursive: true, mode: 0o700 });

      // OS 디스크는 게스트 이미지 위의 덧씌움 파일이다. 이미지가 바뀌었으면(업그레이드) 버리고 다시 만든다 — 데이터 디스크는 그대로다.
      const base = join(guest, 'rootfs.qcow2');
      const stat = statSync(base);
      const stamp = `${base}|${stat.size}|${stat.mtimeMs}`;
      if (!existsSync(paths.os) || !existsSync(paths.osBase) || readFileSync(paths.osBase, 'utf8') !== stamp) {
        rmSync(paths.os, { force: true });
        qemuImg(img, ['create', '-q', '-f', 'qcow2', '-F', 'qcow2', '-b', base, paths.os]);
        writeFileSync(paths.osBase, stamp);
      }
      if (!existsSync(paths.data)) {
        qemuImg(img, ['create', '-q', '-f', 'qcow2', paths.data, config.IRIS_BOX_VM_DATA_SIZE || DEFAULTS.dataSize]);
      }

      const image = (f) => readFileSync(join(sys.root, 'image', f));
      const payload = tarArchive([
        // 바탕 이미지는 따로 정하지 않으면 게스트가 Dockerfile 의 digest 고정 값을 쓴다 (direct 드라이버와 같은 이미지).
        { name: 'config', data: androidImage ? `IMAGE=${androidImage}\n` : '' },
        { name: 'env', data: `IRIS_TOKEN=${config.IRIS_TOKEN}\n`, mode: 0o600 },
        // 저장소의 image/ 폴더 그대로. 게스트가 이 Dockerfile 로 (VM 안에서만 쓰는) 이미지를 만든다 — direct 드라이버의 build 와 같다.
        { name: 'Dockerfile', data: image('Dockerfile') },
        { name: 'NOTICE', data: image('NOTICE') },
        { name: 'Iris-EX.apk', data: await irisApk(config) },
        { name: 'run-iris.sh', data: image('run-iris.sh'), mode: 0o755 },
        { name: 'firstboot.sh', data: image('firstboot.sh'), mode: 0o755 },
        { name: 'iris-ex.rc', data: image('iris-ex.rc') },
      ]);
      // 토큰이 들어 있으므로 나만 읽을 수 있게 둔다.
      writeFileSync(paths.payload, payload, { mode: 0o600 });
    },

    /** 우리 VM 이 켜져 있는가 (게스트가 부팅을 마쳤는지는 status 로 본다) */
    async isRunning(config) {
      return (await runningPid(config)) !== null;
    },

    async start(config) {
      const { qemu } = requireTools();
      if (await runningPid(config)) return false;
      const guest = guestDir(config);
      for (const f of [paths.qmp, paths.agent, paths.pid]) rmSync(f, { force: true });
      const args = qemuArgs({
        arch,
        host: { ...host, accel: config.IRIS_BOX_VM_ACCEL || host.accel, cpu: config.IRIS_BOX_VM_CPU || host.cpu },
        memory: config.IRIS_BOX_VM_MEMORY || DEFAULTS.memory,
        cpus: config.IRIS_BOX_VM_CPUS || DEFAULTS.cpus,
        files: { kernel: join(guest, 'vmlinuz'), initrd: join(guest, 'initramfs'), os: paths.os, data: paths.data, payload: paths.payload, console: paths.console, pid: paths.pid },
        control: control(config),
        forward: { bind: config.IRIS_BOX_BIND || '127.0.0.1', port: endpoint(config).port },
      });
      const pid = await sys.spawnDetached(qemu.path, args, paths.log);

      for (let i = 0; i < BOOT_WAIT.tries; i++) {
        if (!sys.isAlive(pid)) fail(`QEMU 가 바로 끝났습니다. 로그를 확인하세요: ${paths.log}`);
        try {
          const socket = await sys.connect(target(config, 'agent'));
          const agent = await openAgent(socket, pingTimeoutMs);
          // 게스트 시계를 호스트에 맞춘다 (나노초). 호스트가 잠들었다 깬 뒤에도 `up` 을 다시 부르면 맞춰진다.
          await agent.call('guest-set-time', { time: Date.now() * 1_000_000 }).finally(() => agent.close());
          return true;
        } catch {
          await sys.sleep(BOOT_WAIT.intervalMs);
        }
      }
      return fail(`3분 가까이 기다렸지만 게스트가 응답하지 않았습니다. 콘솔 로그: ${paths.console}`);
    },

    async stop(config) {
      const pid = await runningPid(config);
      if (!pid) {
        // 남아 있는 pid 파일은 지난 실행의 흔적이다 (갑자기 꺼진 경우).
        rmSync(paths.pid, { force: true });
        return false;
      }
      const gone = async ({ tries, intervalMs }) => {
        for (let i = 0; i < tries; i++) {
          if (!sys.isAlive(pid)) return true;
          await sys.sleep(intervalMs);
        }
        return false;
      };
      try {
        // 게스트 안에서 정상 종료한다: 컨테이너 정지 → 디스크 내보내기 → 전원 끄기. 종료 명령에는 답이 오지 않는다.
        await withAgent(config, async (agent) => {
          agent.send('guest-shutdown');
          await agent.call('guest-ping', undefined, 1000).catch(() => {});
        });
      } catch {
        // 게스트 에이전트가 답하지 않으면 아래에서 기다리다가 QEMU 를 직접 끝낸다.
      }
      if (!(await gone(STOP_WAIT))) {
        // 위에서 QMP 로 우리 QEMU 임을 확인한 pid 다. QMP 로 끝내 보고, 그래도 남아 있으면 강제로 끝낸다.
        await withQmp(config, (qmp) => qmp.call('quit')).catch(() => {});
        if (!(await gone({ tries: 10, intervalMs: 500 }))) sys.kill(pid);
      }
      rmSync(paths.pid, { force: true });
      return true;
    },

    async status(config) {
      if (!(await runningPid(config))) return { running: false };
      try {
        const r = await withAgent(config, (agent) => guestExec(agent, '/bin/cat', ['/run/iris-box/state'], { sleep: sys.sleep }));
        return { running: true, state: r.ok ? r.out : 'booting' };
      } catch {
        return { running: true, state: 'booting' };
      }
    },

    exec(config, argv, opts = {}) {
      return withAgent(config, (agent) => guestExec(agent, GUEST_ANDROID_EXEC, argv, { ...opts, sleep: sys.sleep }));
    },

    /** 게스트(컨테이너 밖) 안에서 명령을 실행한다. */
    guestExec(config, path, args, opts = {}) {
      return withAgent(config, (agent) => guestExec(agent, path, args, { ...opts, sleep: sys.sleep }));
    },

    /** 호스트의 파일을 게스트 안의 경로로 올린다. */
    upload(config, file, guestPath) {
      return withAgent(config, (agent) => guestWriteFile(agent, guestPath, createReadStream(file, { highWaterMark: UPLOAD_CHUNK })));
    },

    forward: (config) => endpoint(config),
  };
}
