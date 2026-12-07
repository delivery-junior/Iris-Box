// vm 드라이버: binder 가 있는 작은 Linux VM 을 QEMU 로 띄우고 그 안에서 안드로이드 컨테이너를 돌린다.
// 시제품이다. lib/vm/driver.mjs 와 lib/vm/commands.mjs 의 명령 몸통(켜기 순서, 카카오톡 설치)을 옮겼다.
// 지금까지 실제로 돌려 본 것은 Linux x86_64 + KVM 뿐이다 (docs/VERIFICATION.md 의 vm 줄).
//
// 호스트에 두는 것 (~/.iris-box/vm):
//   os.qcow2      OS 디스크. 게스트 이미지(rootfs.qcow2)를 바탕으로 한 덧씌움 파일이라 지워도 된다 (이미지가 바뀌면 다시 만든다)
//   data.qcow2    데이터 디스크. 안드로이드 /data 와 받아 둔 안드로이드 이미지. 지우면 로그인까지 사라진다
//   payload.tar   켤 때마다 다시 만드는 "넘길 파일" 묶음 (설정, 토큰, image/ 폴더, Iris-EX). 읽기 전용 디스크로 붙인다
//   console.log   게스트 직렬 콘솔, qemu.log QEMU 자신의 출력, qemu.pid, *.sock
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { ArtifactSpec } from '../../api/artifacts.ts';
import type { ProgressListener } from '../../api/driver.ts';
import {
  createArtifactStore,
  type LocalArtifactStore,
} from '../../artifacts/store.ts';
import type { ConnectTarget, HostSystem } from '../../api/system.ts';
import type { Check } from '../../host/doctor.ts';
import { irisEndpoint } from '../../host/paths.ts';
import { bindWarning, fail, type EnvValues } from '../config.ts';
import {
  androidStatus,
  bringUp,
  installKakao,
  type AndroidStatus,
} from './flows.ts';
import { fetchIrisApk, irisApkSpec } from '../iris-apk.ts';
import {
  guestExec,
  guestWriteFile,
  openAgent,
  openQmp,
  type Channel,
  type ExecResult,
  type GuestExecOptions,
} from './agent.ts';
import {
  ARCHES,
  DEFAULTS,
  GUEST_ANDROID_EXEC,
  HOSTS,
  type ArchSpec,
  type HostSpec,
} from './platform.ts';
import { qemuArgs, type QemuControl } from './qemu.ts';
import { tarArchive } from './tar.ts';
import { createVmTools, type QemuTools } from './tools.ts';
import { WHPX_TEXT, enableWhpx, probeWhpx } from './accel.ts';

const R_OK_W_OK = 6;
// 게스트 에이전트는 QEMU 가 뜨자마자 소켓은 받지만, 게스트가 부팅을 마치기 전에는 ping 에 답하지 않는다.
// 한 번 물을 때 최대 (ping 1초 + 쉬기 0.5초)이므로 넉넉히 3분까지 기다린다.
const BOOT_WAIT = { tries: 120, intervalMs: 500 };
const PING_TIMEOUT_MS = 1000;
const STOP_WAIT = { tries: 120, intervalMs: 500 };
const UPLOAD_CHUNK = 256 * 1024;
/** 컨테이너 이미지 참조 ([레지스트리[:포트]/]이름[:태그][@sha256:…]). 영문·숫자와 . _ - / : @ 만 */
const IMAGE_REF =
  /^([a-z0-9][a-z0-9.-]*(:[0-9]+)?\/)?[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?(@sha256:[a-f0-9]{64})?$/;

/** vm 드라이버 시제품에 아직 없는 것의 안내 (CLI 와 데스크톱이 같은 글을 쓴다) */
export const VM_UNSUPPORTED = {
  backup: [
    '백업 명령',
    'VM 을 끈 뒤(`iris-box down`) ~/.iris-box/vm/data.qcow2 파일을 복사해 두세요.',
  ],
  restore: [
    '복원 명령',
    'VM 을 끈 뒤 복사해 둔 data.qcow2 를 ~/.iris-box/vm/ 에 되돌려 놓으세요.',
  ],
} as const;

export function vmUnsupported(what: keyof typeof VM_UNSUPPORTED): never {
  const [name, instead] = VM_UNSUPPORTED[what];
  return fail(
    `vm 드라이버 시제품에는 아직 ${name} 이(가) 없습니다. ${instead}`
  );
}

export interface VmDriverOptions {
  /** QMP·게스트 에이전트에 물을 때 기다리는 시간 (테스트에서 줄인다) */
  pingTimeoutMs?: number;
  /** 내려받을 Iris-EX APK (기본: artifacts 목록의 고정 값) */
  irisApk?: ArtifactSpec;
  /** QEMU·게스트 이미지를 받아 두는 곳 (기본: <home>/artifacts 에 앱의 목록) */
  artifacts?: LocalArtifactStore;
}

export interface VmStatus {
  /** 우리 VM 이 켜져 있는가 */
  running: boolean;
  /** 게스트가 /run/iris-box/state 에 적은 진행 상태 ('booting' 은 게스트가 아직 답하지 않음) */
  state?: string;
}

type ExecOptions = Omit<GuestExecOptions, 'sleep'>;

export type VmDriver = ReturnType<typeof createVmDriver>;

/**
 * @param sys 실행 환경 (또는 테스트용 가짜)
 * @param home 설정 폴더 (~/.iris-box)
 */
export function createVmDriver(
  sys: HostSystem,
  home: string,
  {
    pingTimeoutMs = PING_TIMEOUT_MS,
    irisApk: apkSpec = irisApkSpec(),
    artifacts,
  }: VmDriverOptions = {}
) {
  const dir = join(home, 'vm');
  const store =
    artifacts ??
    createArtifactStore({
      dir: join(home, 'artifacts'),
      platform: sys.platform,
      arch: sys.arch,
      fetch: sys.fetch,
    });
  const host: HostSpec | undefined = HOSTS[sys.platform];
  const arch: ArchSpec | undefined = host?.arches.includes(sys.arch)
    ? ARCHES[sys.arch]
    : undefined;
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

  const tools =
    host && arch
      ? createVmTools({ sys, host, arch, store, vmDir: dir })
      : undefined;

  /** 가속을 쓸 수 없는 까닭 (쓸 수 있으면 null) */
  function accelProblem(
    probe: Exclude<HostSpec['probe'], { kind: 'whpx' }>
  ): string | null {
    if (probe.kind === 'device') {
      if (!sys.fs.existsSync(probe.path)) return probe.missing;
      try {
        sys.fs.accessSync(probe.path, R_OK_W_OK);
      } catch {
        return probe.denied;
      }
      return null;
    }
    const r = sys.capture(probe.cmd, probe.args);
    return r.ok && r.out.split(/\s+/).includes(probe.expect)
      ? null
      : probe.missing;
  }

  function port(
    config: Readonly<EnvValues>,
    name: string,
    fallback: number
  ): number {
    const value = Number(config[name] || fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65535)
      fail(`${name} 은(는) 1~65535 사이의 포트 번호여야 합니다.`, 'config');
    return value;
  }

  /** 인증 없는 TCP 제어 채널은 사용자가 설정으로 직접 허용했을 때만 쓴다 (유닉스 소켓을 못 쓰는 Windows). 기본은 꺼짐 */
  const tcpControlAllowed = (config: Readonly<EnvValues>) =>
    config.IRIS_BOX_VM_TCP_CONTROL === '1';

  function control(config: Readonly<EnvValues>): QemuControl {
    const spec = host as HostSpec;
    if (spec.control === 'unix')
      return { kind: 'unix', qmp: paths.qmp, agent: paths.agent };
    if (!tcpControlAllowed(config))
      fail(
        '이 운영체제에서는 VM 제어 채널을 인증 없는 127.0.0.1 TCP 포트로 열어야 합니다. `iris-box doctor` 의 "제어 채널" 항목을 읽고, 받아들인다면 IRIS_BOX_VM_TCP_CONTROL=1 을 설정하세요.',
        'config'
      );
    const ports = spec.tcpPorts as { qmp: number; agent: number };
    return {
      kind: 'tcp',
      qmp: port(config, 'IRIS_BOX_VM_QMP_PORT', ports.qmp),
      agent: port(config, 'IRIS_BOX_VM_AGENT_PORT', ports.agent),
    };
  }

  const target = (
    config: Readonly<EnvValues>,
    name: 'qmp' | 'agent'
  ): ConnectTarget => {
    const c = control(config);
    return c.kind === 'unix' ? c[name] : { host: '127.0.0.1', port: c[name] };
  };

  /** QMP 에 붙어 fn 을 실행한다. 붙지 못하거나 QEMU 가 답하지 않으면 reject. */
  async function withQmp<T>(
    config: Readonly<EnvValues>,
    fn: (qmp: Channel) => Promise<T>
  ): Promise<T> {
    const qmp = await openQmp(
      await sys.connect(target(config, 'qmp')),
      pingTimeoutMs
    );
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
  async function runningPid(
    config: Readonly<EnvValues>
  ): Promise<number | null> {
    if (!host || !arch || !existsSync(paths.pid)) return null;
    const pid = Number(readFileSync(paths.pid, 'utf8').trim());
    if (!(pid > 0) || !sys.isAlive(pid)) return null;
    try {
      const answer = (await withQmp(config, (qmp) =>
        qmp.call('query-name', undefined, pingTimeoutMs)
      )) as { name?: string } | null;
      return answer?.name === 'iris-box' ? pid : null;
    } catch {
      return null;
    }
  }

  /** 게스트 에이전트에 붙어 fn 을 실행한다. 실패는 사용자에게 보여 줄 한 줄 오류(IrisBoxError)로 바꾼다. */
  async function withAgent<T>(
    config: Readonly<EnvValues>,
    fn: (agent: Channel) => Promise<T>
  ): Promise<T> {
    let socket;
    try {
      socket = await sys.connect(target(config, 'agent'));
    } catch {
      fail(
        'VM 에 붙지 못했습니다. `iris-box status` 로 켜져 있는지 확인하세요.'
      );
    }
    const broken = (e: Error): never =>
      fail(`VM 안의 작업이 실패했습니다: ${e.message}`);
    const agent = await openAgent(socket, pingTimeoutMs).catch(broken);
    return Promise.resolve(agent)
      .then(fn)
      .catch(broken)
      .finally(() => agent.close());
  }

  async function irisApkBytes(config: Readonly<EnvValues>): Promise<Buffer> {
    const file = config.IRIS_BOX_IRIS_APK || paths.apk;
    if (existsSync(file)) return readFileSync(file);
    if (config.IRIS_BOX_IRIS_APK)
      fail(`Iris-EX APK 파일이 없습니다: ${file}`, 'config');
    await fetchIrisApk(sys, apkSpec, paths.apk);
    return readFileSync(paths.apk);
  }

  function qemuImg(tool: { path: string }, args: readonly string[]): void {
    const r = sys.capture(tool.path, args);
    if (!r.ok) fail(`디스크 이미지를 만들지 못했습니다: ${r.err || r.out}`);
  }

  /** 켜기·준비에 쓸 것. 이 환경을 지원하지 않으면 IrisBoxError('host') */
  function supported() {
    if (!arch || !host || !tools)
      fail(
        `vm 드라이버는 이 환경(${sys.platform} ${sys.arch})을 아직 지원하지 않습니다.`,
        'host'
      );
    return { host, arch, tools };
  }

  /** 이미 있는 QEMU·게스트 이미지 (켜기 직전 — 받지 않는다. 받기는 prepare 가 한다) */
  function ready(config: Readonly<EnvValues>): {
    qemu: QemuTools['qemu'];
    guest: string;
    host: HostSpec;
    arch: ArchSpec;
  } {
    const { host: h, arch: a, tools: t } = supported();
    const qemu = t.locateQemu(config);
    if (!qemu.tools)
      fail(
        qemu.problem ??
          'QEMU 를 아직 받지 않았습니다. 먼저 `iris-box up` 으로 준비하세요.',
        'host'
      );
    const guest = t.locateGuest(config);
    if (!guest.tools)
      fail(
        guest.problem ??
          '게스트 이미지를 아직 받지 않았습니다. 먼저 `iris-box up` 으로 준비하세요.',
        'host'
      );
    return { qemu: qemu.tools.qemu, guest: guest.tools, host: h, arch: a };
  }

  const driver = {
    name: 'vm' as const,
    paths,

    /** 이 컴퓨터에서 vm 드라이버를 쓸 수 있는가 */
    detect(config: Readonly<EnvValues>): Check[] {
      const checks: Check[] = [];
      const add = (level: Check['level'], title: string, detail: string) =>
        checks.push({ level, title, detail });
      if (!arch || !host) {
        add(
          'fail',
          'VM',
          `vm 드라이버는 이 환경(${sys.platform} ${sys.arch})을 아직 지원하지 않습니다.`
        );
        return checks;
      }
      const t = tools as NonNullable<typeof tools>;
      const qemu = t.locateQemu(config);
      if (qemu.tools) add('ok', 'QEMU', qemu.tools.qemu.version);
      else if (qemu.download)
        add('ok', 'QEMU', t.willDownload(qemu.download, 'QEMU'));
      else add('fail', 'QEMU', qemu.problem);

      const accel = config.IRIS_BOX_VM_ACCEL;
      if (accel && accel !== host.accel) {
        // 시험용: IRIS_BOX_VM_ACCEL=tcg 처럼 바꾸면 가속 없이 CPU 를 흉내 낸다. 켜지기는 하지만 쓸 수 없을 만큼 느리다.
        add(
          'warn',
          '가상화 가속',
          `설정(IRIS_BOX_VM_ACCEL)에 따라 ${host.accelLabel} 대신 ${accel} 을(를) 씁니다. tcg 는 가속이 없어 매우 느립니다.`
        );
      } else if (host.probe.kind === 'whpx') {
        // 확인 명령 자체가 실패하면(unknown) 막지 않고 주의만 준다 — 켜 보면 QEMU 가 알려 준다
        const state = probeWhpx(sys);
        if (state === 'ready') add('ok', '가상화 가속', host.accelLabel);
        else
          add(
            state === 'unknown' ? 'warn' : 'fail',
            '가상화 가속',
            WHPX_TEXT[state]
          );
      } else {
        const problem = accelProblem(host.probe);
        if (problem) add('fail', '가상화 가속', problem);
        else add('ok', '가상화 가속', host.accelLabel);
      }

      const guest = t.locateGuest(config);
      if (guest.tools !== undefined) add('ok', '게스트 이미지', guest.tools);
      else if (guest.download)
        add(
          'ok',
          '게스트 이미지',
          t.willDownload(guest.download, '게스트 이미지')
        );
      else add('fail', '게스트 이미지', guest.problem);

      if (host.control === 'tcp') {
        const risk =
          'VM 을 다루는 채널(QMP·게스트 에이전트)을 이 컴퓨터의 127.0.0.1 TCP 포트로 엽니다. 인증이 없어 같은 컴퓨터의 다른 프로그램·사용자가 VM 에 명령을 보낼 수 있습니다.';
        if (tcpControlAllowed(config))
          add(
            'warn',
            '제어 채널',
            `${risk} (IRIS_BOX_VM_TCP_CONTROL=1 로 허용함)`
          );
        else
          add(
            'fail',
            '제어 채널',
            `${risk} 혼자 쓰는 컴퓨터에서 이 위험을 받아들인다면 설정(~/.iris-box/.env)에 IRIS_BOX_VM_TCP_CONTROL=1 을 넣으세요.`
          );
      }
      const warning = bindWarning(config);
      if (warning) add('warn', '열린 주소', warning);
      if (sys.platform !== 'linux' || arch.guest !== 'x86_64') {
        add(
          'warn',
          '검증 상태',
          `vm 드라이버는 지금까지 Linux x86_64 + KVM 에서만 실제로 돌려 보았습니다. ${sys.platform} ${sys.arch} 는 미검증입니다 (docs/VERIFICATION.md).`
        );
      }
      if (arch.guest === 'x86_64') {
        add(
          'warn',
          'CPU',
          'x86_64 에서는 카카오톡(ARM 전용)이 번역기를 거쳐 실행됩니다. 실계정으로 검증된 환경은 ARM64 쪽입니다.'
        );
      }
      return checks;
    },

    /** 고른 가속 방식 (설정이 바꿨으면 그 값) */
    accelerator(config: Readonly<EnvValues>): string | undefined {
      return host && (config.IRIS_BOX_VM_ACCEL || host.accel);
    },

    /**
     * 켜기 전에 QEMU·게스트 이미지(없으면 받는다), 디스크, 게스트에 넘길 파일을 준비한다 (여러 번 불러도 된다).
     * onProgress: 내려받기 진행 (데스크톱). CLI 는 sys.out 의 줄로 본다
     */
    async prepare(
      config: Readonly<EnvValues>,
      onProgress?: ProgressListener
    ): Promise<void> {
      const { tools: t } = supported();
      if (!config.IRIS_TOKEN)
        fail(
          '설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init` 을 다시 실행하세요.',
          'config'
        );
      const androidImage = config.IRIS_BOX_VM_ANDROID_IMAGE;
      // 게스트는 이 값을 config 파일의 한 줄(IMAGE=…)로 읽는다. 줄바꿈·공백·따옴표가 끼어들지 못하게 이미지 참조 모양만 받는다.
      if (androidImage && !IMAGE_REF.test(androidImage))
        fail(
          `IRIS_BOX_VM_ANDROID_IMAGE 가 이미지 이름이 아닙니다: ${JSON.stringify(androidImage)} (예: redroid/redroid:14.0.0-latest)`,
          'config'
        );
      // 받는 것은 설정을 다 확인한 뒤에 한다 (설정이 틀렸으면 수십 MB 를 받기 전에 멈춘다)
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const { img } = await t.ensureQemu(config, onProgress);
      const guest = await t.ensureGuest(config, onProgress);

      // OS 디스크는 게스트 이미지 위의 덧씌움 파일이다. 이미지가 바뀌었으면(업그레이드) 버리고 다시 만든다 — 데이터 디스크는 그대로다.
      const base = join(guest, 'rootfs.qcow2');
      const stat = statSync(base);
      const stamp = `${base}|${stat.size}|${stat.mtimeMs}`;
      if (
        !existsSync(paths.os) ||
        !existsSync(paths.osBase) ||
        readFileSync(paths.osBase, 'utf8') !== stamp
      ) {
        rmSync(paths.os, { force: true });
        qemuImg(img, [
          'create',
          '-q',
          '-f',
          'qcow2',
          '-F',
          'qcow2',
          '-b',
          base,
          paths.os,
        ]);
        writeFileSync(paths.osBase, stamp);
      }
      if (!existsSync(paths.data)) {
        qemuImg(img, [
          'create',
          '-q',
          '-f',
          'qcow2',
          paths.data,
          config.IRIS_BOX_VM_DATA_SIZE || DEFAULTS.dataSize,
        ]);
      }

      const image = (f: string) => readFileSync(join(sys.root, 'image', f));
      const payload = tarArchive([
        // 바탕 이미지는 따로 정하지 않으면 게스트가 Dockerfile 의 digest 고정 값을 쓴다 (direct 드라이버와 같은 이미지).
        { name: 'config', data: androidImage ? `IMAGE=${androidImage}\n` : '' },
        { name: 'env', data: `IRIS_TOKEN=${config.IRIS_TOKEN}\n`, mode: 0o600 },
        // 저장소의 image/ 폴더 그대로. 게스트가 이 Dockerfile 로 (VM 안에서만 쓰는) 이미지를 만든다 — direct 드라이버의 build 와 같다.
        { name: 'Dockerfile', data: image('Dockerfile') },
        { name: 'NOTICE', data: image('NOTICE') },
        { name: 'Iris-EX.apk', data: await irisApkBytes(config) },
        { name: 'run-iris.sh', data: image('run-iris.sh'), mode: 0o755 },
        { name: 'firstboot.sh', data: image('firstboot.sh'), mode: 0o755 },
        { name: 'iris-ex.rc', data: image('iris-ex.rc') },
      ]);
      // 토큰이 들어 있으므로 나만 읽을 수 있게 둔다.
      writeFileSync(paths.payload, payload, { mode: 0o600 });
    },

    /** 우리 VM 이 켜져 있는가 (게스트가 부팅을 마쳤는지는 status 로 본다) */
    async isRunning(config: Readonly<EnvValues>): Promise<boolean> {
      return (await runningPid(config)) !== null;
    },

    /** QEMU 를 띄우고 게스트 에이전트가 답할 때까지 기다린다. 이미 켜져 있었으면 false */
    async start(config: Readonly<EnvValues>): Promise<boolean> {
      const { qemu, guest, host: spec, arch: archSpec } = ready(config);
      if (await runningPid(config)) return false;
      for (const f of [paths.qmp, paths.agent, paths.pid])
        rmSync(f, { force: true });
      const args = qemuArgs({
        arch: archSpec,
        host: {
          accel: config.IRIS_BOX_VM_ACCEL || spec.accel,
          cpu: config.IRIS_BOX_VM_CPU || spec.cpu,
        },
        memory: config.IRIS_BOX_VM_MEMORY || DEFAULTS.memory,
        cpus: config.IRIS_BOX_VM_CPUS || DEFAULTS.cpus,
        files: {
          kernel: join(guest, 'vmlinuz'),
          initrd: join(guest, 'initramfs'),
          os: paths.os,
          data: paths.data,
          payload: paths.payload,
          console: paths.console,
          pid: paths.pid,
        },
        control: control(config),
        forward: {
          bind: config.IRIS_BOX_BIND || '127.0.0.1',
          port: irisEndpoint(config).port,
        },
      });
      const pid = await sys.spawnDetached(qemu.path, args, paths.log);

      for (let i = 0; i < BOOT_WAIT.tries; i++) {
        if (!sys.isAlive(pid))
          fail(`QEMU 가 바로 끝났습니다. 로그를 확인하세요: ${paths.log}`);
        try {
          const socket = await sys.connect(target(config, 'agent'));
          const agent = await openAgent(socket, pingTimeoutMs);
          // 게스트 시계를 호스트에 맞춘다 (나노초). 호스트가 잠들었다 깬 뒤에도 `up` 을 다시 부르면 맞춰진다.
          await agent
            .call('guest-set-time', { time: Date.now() * 1_000_000 })
            .finally(() => agent.close());
          return true;
        } catch {
          await sys.sleep(BOOT_WAIT.intervalMs);
        }
      }
      return fail(
        `3분 가까이 기다렸지만 게스트가 응답하지 않았습니다. 콘솔 로그: ${paths.console}`
      );
    },

    /** 점검 → 켜져 있나 → 준비 → 켜기 (flows.ts). 이미 켜져 있었으면 false */
    up: (config: Readonly<EnvValues>): Promise<boolean> =>
      bringUp(sys, driver, config),

    /** 게스트 안에서 정상 종료한다. 이미 꺼져 있었으면 false */
    async stop(config: Readonly<EnvValues>): Promise<boolean> {
      const pid = await runningPid(config);
      if (!pid) {
        // 남아 있는 pid 파일은 지난 실행의 흔적이다 (갑자기 꺼진 경우).
        rmSync(paths.pid, { force: true });
        return false;
      }
      const gone = async ({
        tries,
        intervalMs,
      }: {
        tries: number;
        intervalMs: number;
      }) => {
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

    async status(config: Readonly<EnvValues>): Promise<VmStatus> {
      if (!(await runningPid(config))) return { running: false };
      try {
        const r = await withAgent(config, (agent) =>
          guestExec(agent, '/bin/cat', ['/run/iris-box/state'], {
            sleep: sys.sleep,
          })
        );
        return { running: true, state: r.ok ? r.out : 'booting' };
      } catch {
        return { running: true, state: 'booting' };
      }
    },

    /** 안드로이드 안에서 root 로 명령을 실행한다 (셸을 거치지 않는 인자 배열) */
    exec(
      config: Readonly<EnvValues>,
      argv: readonly string[],
      opts: ExecOptions = {}
    ): Promise<ExecResult> {
      return withAgent(config, (agent) =>
        guestExec(agent, GUEST_ANDROID_EXEC, argv, {
          ...opts,
          sleep: sys.sleep,
        })
      );
    },

    /** 게스트(컨테이너 밖) 안에서 명령을 실행한다. */
    guestExec(
      config: Readonly<EnvValues>,
      path: string,
      args: readonly string[],
      opts: ExecOptions = {}
    ): Promise<ExecResult> {
      return withAgent(config, (agent) =>
        guestExec(agent, path, args, { ...opts, sleep: sys.sleep })
      );
    },

    /** 호스트의 파일을 게스트 안의 경로로 올린다. */
    upload(
      config: Readonly<EnvValues>,
      file: string,
      guestPath: string
    ): Promise<void> {
      return withAgent(config, (agent) =>
        guestWriteFile(
          agent,
          guestPath,
          createReadStream(file, { highWaterMark: UPLOAD_CHUNK })
        )
      );
    },

    /** 카카오톡 APK 를 게스트로 올려 설치하고 카카오톡인지 확인한다 (flows.ts) */
    installKakao: (
      config: Readonly<EnvValues>,
      files: readonly string[]
    ): Promise<void> => installKakao(sys, driver, config, files),

    /** 안드로이드 부팅·카카오톡·로그인 상태 (flows.ts) */
    androidStatus: (config: Readonly<EnvValues>): Promise<AndroidStatus> =>
      androidStatus(driver, config),

    forward: (config: Readonly<EnvValues>) => irisEndpoint(config),

    /**
     * 가속을 켠다 — 지금은 Windows 하이퍼바이저 플랫폼만 (UAC 창을 띄운다. 사용자가 동의한 뒤에만 부른다).
     * 켠 뒤에는 컴퓨터를 다시 시작해야 한다. 다른 운영체제에서는 IrisBoxError('input')
     */
    enableAccelerator: () => enableWhpx(sys),
  };
  return driver;
}
