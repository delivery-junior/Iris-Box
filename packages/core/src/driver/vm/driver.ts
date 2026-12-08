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
  appendFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { ArtifactSpec } from '../../api/artifacts.ts';
import type {
  AcceleratorStatus,
  ControlChannelStatus,
  EnableAcceleratorResult,
  ProgressListener,
} from '../../api/driver.ts';
import {
  createArtifactStore,
  type LocalArtifactStore,
} from '../../artifacts/store.ts';
import type { ConnectTarget, HostSystem } from '../../api/system.ts';
import { syncCapture, type AsyncCapture } from '../../host/capture.ts';
import type { Check } from '../../host/doctor.ts';
import { irisEndpoint } from '../../host/paths.ts';
import {
  bindWarning,
  envFileOf,
  fail,
  peekConfig,
  setConfigValue,
  type EnvValues,
} from '../config.ts';
import { withDriverLock } from '../lock.ts';
import {
  androidStatus,
  bringUp,
  installKakao,
  sh,
  type AndroidStatus,
} from './flows.ts';
import { ensureIrisApk } from '../iris-apk.ts';
import { irisApkSpecFor } from '../iris-update.ts';
import { redroidImage } from '../redroid.ts';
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
  GUEST_ADB_PORT,
  GUEST_ANDROID_EXEC,
  HOSTS,
  type ArchSpec,
  type HostSpec,
} from './platform.ts';
import { NETDEV_ID, qemuArgs, type QemuControl } from './qemu.ts';
import { freeLoopbackPort, LOOPBACK } from '../loopback.ts';
import {
  ensureHostPorts,
  isAutoPort,
  portBusyText,
  portChangeText,
  portDetail,
  portOf,
  portStates,
  realPortProbe,
  type HostPort,
  type PortProbe,
} from '../host-ports.ts';
import {
  adbSessionOff,
  adbSessionOn,
  ensureAdbKey,
  sessionId,
} from '../adb-key.ts';
import { tarArchive } from './tar.ts';
import { createVmTools, type QemuTools } from './tools.ts';
import {
  ACCEL_TEXT,
  accelDetail,
  enableWhpx,
  probeAccelerator,
} from './accel.ts';
import {
  backupMeta,
  backupMismatches,
  DATA_NAME,
  extractData,
  hashFile,
  readBackup,
  writeBackup,
} from './backup.ts';
import { IrisBoxError } from '../../api/errors.ts';

/** `info usernet` 에서 127.0.0.1 → 게스트 adbd(5555) 로 가는 전달 줄의 호스트 포트 */
const STALE_ADB_FORWARD =
  /TCP\[HOST_FORWARD\]\s+\d+\s+127\.0\.0\.1\s+(\d+)\s+\S+\s+5555\b/g;
// 게스트 에이전트는 QEMU 가 뜨자마자 소켓은 받지만, 게스트가 부팅을 마치기 전에는 ping 에 답하지 않는다.
// 한 번 물을 때 최대 (ping 1초 + 쉬기 0.5초)이므로 넉넉히 3분까지 기다린다.
const BOOT_WAIT = { tries: 120, intervalMs: 500 };
const PING_TIMEOUT_MS = 1000;
/** 게스트 시계 맞추기(guest-exec date)를 기다리는 시간 */
const CLOCK_TIMEOUT_MS = 5000;
const STOP_WAIT = { tries: 120, intervalMs: 500 };
const UPLOAD_CHUNK = 256 * 1024;
/** 컨테이너 이미지 참조 ([레지스트리[:포트]/]이름[:태그][@sha256:…]). 영문·숫자와 . _ - / : @ 만 */
const IMAGE_REF =
  /^([a-z0-9][a-z0-9.-]*(:[0-9]+)?\/)?[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?(@sha256:[a-f0-9]{64})?$/;

export interface VmDriverOptions {
  /** QMP·게스트 에이전트에 물을 때 기다리는 시간 (테스트에서 줄인다) */
  pingTimeoutMs?: number;
  /** 내려받을 Iris-EX APK (기본: artifacts 목록의 고정 값, 사용자가 더 새 판으로 업데이트했으면 그 판 — iris-update.ts) */
  irisApk?: ArtifactSpec;
  /** QEMU·게스트 이미지를 받아 두는 곳 (기본: <home>/artifacts 에 앱의 목록) */
  artifacts?: LocalArtifactStore;
  /** openAdb 가 고르는 127.0.0.1 빈 포트 (테스트에서 바꾼다) */
  freePort?: () => Promise<number>;
  /** 켜기 전 포트 확인 — 열 수 있는가, 빈 포트 받기 (테스트에서 바꾼다. 기본: 잠깐 열어 본다) */
  ports?: PortProbe;
  /**
   * 점검(detect)과 QEMU 찾기가 짧은 명령(qemu --version, PowerShell, sysctl)을 기다리는 방법. 기본: sys.capture
   * (이벤트 루프를 막는다 — CLI). 데스크톱 백엔드는 막지 않는 것(processCapture)을 넣는다
   */
  capture?: AsyncCapture;
  /**
   * 가속 켜기(UAC 창)가 사용자의 답을 기다리는 방법. 기본: sys.capture (CLI — 답할 때까지 막는다).
   * 데스크톱 백엔드는 막지 않고 시간 제한이 긴 것을 넣는다 (그동안 다른 요청에 답해야 한다)
   */
  elevatedCapture?: AsyncCapture;
  /**
   * 사용자가 설정을 어디서 바꾸는지 — 안내 글이 가리킬 곳. cli(기본): `iris-box init` 과 설정 파일(<home>/.env) ·
   * app: 데스크톱 앱의 화면 (앱의 설정 폴더는 Electron userData 라 ~/.iris-box 가 아니다)
   */
  surface?: 'cli' | 'app';
}

/** 제어 채널 허용 설정의 이름 (설정 파일의 키) */
export const TCP_CONTROL_KEY = 'IRIS_BOX_VM_TCP_CONTROL';

/** 제어 채널(Windows 의 인증 없는 TCP)에 대한 안내. 점검의 "제어 채널" 줄과 켜기 실패 글이 쓴다 */
export const CONTROL_TEXT = {
  risk: 'VM 제어 채널(QMP·게스트 에이전트)을 이 컴퓨터의 127.0.0.1 TCP 포트로 엽니다. 인증이 없으므로 이 컴퓨터에서 실행되는 모든 프로그램이(다른 Windows 계정의 프로그램 포함) VM에 명령을 보낼 수 있습니다.',
  allowed: {
    cli: `(${TCP_CONTROL_KEY}=1로 허용함)`,
    app: '(앱의 설정에서 허용함)',
  },
  how: {
    cli: (envFile: string) =>
      `혼자 사용하는 컴퓨터이고 이 위험을 감수한다면 \`iris-box init --tcp-control\`을 실행하세요 (설정 파일 ${envFile}에 ${TCP_CONTROL_KEY}=1을 추가합니다).`,
    app: '혼자 사용하는 컴퓨터라면 앱의 "제어 채널" 항목(초기 설정의 점검 단계, 설정 → 실행 방식)에서 제어 채널을 켜세요.',
  },
  refused: {
    cli: '이 운영체제에서는 VM 제어 채널을 인증 없는 127.0.0.1 TCP 포트로 열어야 합니다. `iris-box doctor`의 "제어 채널" 항목을 읽고, 감수한다면 `iris-box init --tcp-control`을 실행하세요.',
    app: '이 운영체제에서는 VM 제어 채널을 인증 없는 127.0.0.1 TCP 포트로 열어야 합니다. 설정 → 실행 방식의 "제어 채널" 항목을 읽고, 혼자 사용하는 컴퓨터라면 켜세요.',
  },
  notRequired:
    '이 운영체제에서는 VM 제어 채널에 유닉스 소켓을 사용하므로 따로 허용할 것이 없습니다.',
  stopFirst:
    'vm 방식의 안드로이드가 실행 중인 동안에는 제어 채널을 끌 수 없습니다 (끄면 그 VM을 제어할 수 없게 됩니다). 안드로이드를 중지한 뒤 다시 시도하세요.',
} as const;

/** 화면 보기 동안만 열린 adb 포트 (+ 이 설치의 키) */
export interface VmAdbForward {
  readonly port: number;
  readonly keyFile: string;
  /** 포트 전달을 빼고 안드로이드의 adbd 를 끈다. 여러 번 불러도 된다 */
  close(): Promise<void>;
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
    irisApk,
    artifacts,
    freePort = freeLoopbackPort,
    capture = syncCapture(sys),
    elevatedCapture = syncCapture(sys),
    surface = 'cli',
    ports = realPortProbe,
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
    /** 이 데이터 디스크로 마지막에 켠 안드로이드 바탕 이미지 (백업 메타데이터에 적는다) */
    image: join(dir, 'android-image'),
    apk: join(home, 'Iris-EX.apk'),
    /** 있으면 apk 는 사용자가 `iris-box build <파일>` 로 넣은 것이다 — 고정 판과 달라도 바꾸지 않는다 */
    apkMine: join(home, 'Iris-EX.apk.mine'),
  };

  const tools =
    host && arch
      ? createVmTools({ sys, host, arch, store, vmDir: dir, capture })
      : undefined;

  /** 가속 상태 (doctor 와 화면이 같은 판정을 본다) */
  const accelStatus = (config: Readonly<EnvValues>) =>
    probeAccelerator(host && arch ? host : undefined, config, {
      sys,
      capture,
    });

  /** 인증 없는 TCP 제어 채널은 사용자가 설정으로 직접 허용했을 때만 쓴다 (유닉스 소켓을 못 쓰는 Windows). 기본은 꺼짐 */
  const tcpControlAllowed = (config: Readonly<EnvValues>) =>
    config[TCP_CONTROL_KEY] === '1';

  const controlStatus = (
    config: Readonly<EnvValues>
  ): ControlChannelStatus => ({
    required: host?.control === 'tcp',
    allowed: tcpControlAllowed(config),
  });

  /** 제어 채널의 TCP 포트 (Windows). 값이 없으면 예전 판의 고정 값 — 그 판이 켠 VM 을 찾을 수 있게 */
  const controlPorts = (spec: HostSpec): HostPort[] => {
    const fixed = spec.tcpPorts as { qmp: number; agent: number };
    return [
      {
        key: 'IRIS_BOX_VM_QMP_PORT',
        label: 'VM 제어(QMP)',
        bind: LOOPBACK,
        fallback: fixed.qmp,
      },
      {
        key: 'IRIS_BOX_VM_AGENT_PORT',
        label: 'VM 제어(게스트 에이전트)',
        bind: LOOPBACK,
        fallback: fixed.agent,
      },
    ];
  };

  /** 이 컴퓨터에 여는 포트: Iris-EX, 그리고 TCP 제어 채널을 허용했으면 그 둘 */
  const hostPorts = (config: Readonly<EnvValues>): HostPort[] => {
    const spec = host as HostSpec;
    const iris: HostPort = {
      key: 'IRIS_BOX_PORT',
      label: 'Iris-EX',
      bind: config.IRIS_BOX_BIND || LOOPBACK,
      fallback: Number(irisEndpoint({}).port),
    };
    return spec.control === 'tcp' && tcpControlAllowed(config)
      ? [iris, ...controlPorts(spec)]
      : [iris];
  };

  function control(config: Readonly<EnvValues>): QemuControl {
    const spec = host as HostSpec;
    if (spec.control === 'unix')
      return { kind: 'unix', qmp: paths.qmp, agent: paths.agent };
    if (!tcpControlAllowed(config))
      fail(CONTROL_TEXT.refused[surface], 'config');
    const [qmp, agent] = controlPorts(spec) as [HostPort, HostPort];
    return {
      kind: 'tcp',
      qmp: portOf(config, qmp),
      agent: portOf(config, agent),
    };
  }

  /**
   * QEMU 가 바로 끝났을 때 보일 글. 이번에 qemu.log 에 더해진 부분(from 바이트 뒤)에서 포트를 열지 못한 것을 알아보면
   * 그 포트를 이름으로 알려 주고, 아니면 로그를 보라고 한다
   */
  function exitedText(config: Readonly<EnvValues>, from: number): string {
    // 켜기 전에 구분 줄을 써 두므로 qemu.log 는 늘 있다
    const log = readFileSync(paths.log).subarray(from).toString('utf8');
    const [iris, ...controls] = hostPorts(config) as [HostPort, ...HostPort[]];
    if (/Could not set up host forwarding rule/.test(log)) {
      const port = portOf(config, iris);
      const text = isAutoPort(config, iris.key)
        ? `포트 ${port}(Iris-EX)를 이 컴퓨터의 다른 프로그램이 사용 중이어서 QEMU가 시작 직후 종료되었습니다. 다시 시작하면 빈 포트를 새로 선택합니다.`
        : portBusyText(iris, port, envFileOf(home), surface);
      return `${text} (로그: ${paths.log})`;
    }
    if (
      controls.length > 0 &&
      /Failed to bind socket|Address already in use/i.test(log)
    )
      return `VM 제어 포트(${controls.map((c) => portOf(config, c)).join('·')})를 이 컴퓨터의 다른 프로그램이 사용 중이어서 QEMU가 시작 직후 종료되었습니다. 그 프로그램을 종료하거나, 설정 파일 ${envFileOf(home)}에서 ${controls.map((c) => c.key).join('·')} 줄을 삭제하고 다시 시작하면 빈 포트를 선택합니다. 로그: ${paths.log}`;
    return `QEMU가 시작 직후 종료되었습니다. 로그를 확인하세요: ${paths.log}`;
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
        'VM에 연결하지 못했습니다. `iris-box status`로 실행 중인지 확인하세요.'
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

  /**
   * 게스트 시계를 호스트에 맞춘다 (초 단위 — 그 아래는 게스트의 chronyd 가 맞춘다). 시계가 맞아야 게스트가
   * 이미지를 받을 때 TLS 인증서 검사를 통과한다.
   *
   * guest-set-time 을 쓰지 않는다: qemu-ga 는 시계를 바꾼 뒤 `hwclock -w` 를 끝날 때까지 기다리는데, aarch64 게스트
   * (iris-box-guest-1)에는 RTC 장치가 없어 늘 오류를 돌려주고, hwclock 이 멈추면 에이전트 전체가 멈춘다. guest-exec 는
   * 에이전트가 기다리지 않고 따로 실행하므로 무엇이 잘못돼도 에이전트를 막지 않는다.
   *
   * 실패해도 부팅은 성공으로 본다 (최선 노력). 게스트가 인터넷에 닿으면 chronyd 가 어차피 맞춘다.
   */
  async function setGuestClock(agent: Channel): Promise<void> {
    await guestExec(
      agent,
      '/bin/date',
      ['-u', '-s', `@${Math.floor(Date.now() / 1000)}`],
      { timeoutMs: CLOCK_TIMEOUT_MS, sleep: sys.sleep }
    ).catch(() => undefined);
  }

  /**
   * 게스트에 넘길 Iris-EX APK. 사용자가 고른 것(설정의 IRIS_BOX_IRIS_APK, `iris-box build <파일>`)은 그대로 쓴다.
   * 받아 둔 것은 켤 때마다 쓸 판(고정 판, 또는 사용자가 업데이트한 더 새 판 — 크기·SHA-256)과 맞춰 보고, 다르면(앞 버전의
   * Iris-Box 가 받은 옛 Iris-EX) 새로 받아 바꾼다.
   * 게스트는 넘겨받은 재료가 바뀌면 이미지를 다시 만든다(android-up).
   */
  async function irisApkBytes(config: Readonly<EnvValues>): Promise<Buffer> {
    const own = config.IRIS_BOX_IRIS_APK;
    if (own) {
      if (!existsSync(own))
        fail(`Iris-EX APK 파일이 없습니다: ${own}`, 'config');
      return readFileSync(own);
    }
    if (existsSync(paths.apkMine)) {
      if (existsSync(paths.apk)) return readFileSync(paths.apk);
      // 사용자가 넣은 APK 가 없어졌으면 표시도 지운다 — 남겨 두면 이제 받을 고정 판을 사용자 것으로 보고 다시는 맞춰 보지 않는다
      rmSync(paths.apkMine, { force: true });
    }
    await ensureIrisApk(sys, irisApk ?? irisApkSpecFor(home), paths.apk);
    return readFileSync(paths.apk);
  }

  function qemuImg(tool: { path: string }, args: readonly string[]): void {
    const r = sys.capture(tool.path, args);
    if (!r.ok) fail(`디스크 이미지를 만들지 못했습니다: ${r.err || r.out}`);
  }

  /**
   * 이 데이터를 쓰는 안드로이드 바탕 이미지. 설정 값, 없으면 image/Dockerfile 의 고정 값 중 게스트 CPU 구조의 것
   * (ARM64 는 64비트 전용 이미지, redroid.ts). 호스트가 payload 의 config(IMAGE=…)로 게스트에 넘긴다
   */
  function baseImage(config: Readonly<EnvValues>): string {
    if (config.IRIS_BOX_VM_ANDROID_IMAGE)
      return config.IRIS_BOX_VM_ANDROID_IMAGE;
    const dockerfile = readFileSync(
      join(sys.root, 'image', 'Dockerfile'),
      'utf8'
    );
    return redroidImage(dockerfile, (arch as ArchSpec).guest);
  }

  /** 이 데이터 디스크로 마지막에 켠 이미지. 기록이 없으면(이 기능 전에 만든 디스크) 지금 설정 */
  const usedImage = (config: Readonly<EnvValues>): string =>
    existsSync(paths.image)
      ? readFileSync(paths.image, 'utf8')
      : baseImage(config);

  /** 꺼진 VM 으로 만든다. 켜져 있었으면 true. 끄지 못하면 IrisBoxError */
  async function stopFor(
    config: Readonly<EnvValues>,
    what: string
  ): Promise<boolean> {
    const pid = await runningPid(config);
    if (!pid) return false;
    sys.out('데이터가 바뀌지 않게 VM을 잠시 중지합니다.');
    await driver.stop(config);
    // 켜진 VM 의 디스크를 묶거나 바꾸면 깨진다. 그 QEMU 가 끝나지 않았으면 아무것도 하지 않고 멈춘다
    if (sys.isAlive(pid))
      fail(
        `VM을 중지하지 못해 ${what}하지 않았습니다. \`iris-box down\`으로 중지한 뒤 다시 시도하세요.`
      );
    return true;
  }

  /** 되돌릴 디스크가 qcow2 이고 다른 파일(backing file, 외부 data file)을 가리키지 않으며 깨지지 않았는가 */
  function checkRestoredDisk(tool: { path: string }, file: string): void {
    const bad = (why: string): never =>
      fail(`백업의 데이터 디스크를 사용할 수 없습니다: ${why}`, 'input');
    const info = sys.capture(tool.path, [
      'info',
      '--output=json',
      '-f',
      'qcow2',
      file,
    ]);
    if (!info.ok) bad(info.err || info.out);
    let parsed: {
      format?: string;
      'backing-filename'?: string;
      'format-specific'?: { data?: { 'data-file'?: string } };
    };
    try {
      parsed = JSON.parse(info.out) as typeof parsed;
    } catch {
      return bad('qemu-img info의 답을 읽지 못했습니다');
    }
    // 다른 파일을 가리키는 디스크는 게스트에 이 컴퓨터의 파일을 보여 줄 수 있다. 우리 백업은 그런 디스크를 만들지 않는다
    if (parsed.format !== 'qcow2') bad(`형식이 qcow2가 아닙니다`);
    if (parsed['backing-filename'] !== undefined)
      bad('다른 디스크 파일(backing file)을 가리킵니다');
    if (parsed['format-specific']?.data?.['data-file'] !== undefined)
      bad('바깥 데이터 파일(data-file)을 가리킵니다');
    const check = sys.capture(tool.path, ['check', '-q', '-f', 'qcow2', file]);
    if (!check.ok) bad(check.err || check.out || '손상된 디스크입니다');
  }

  const failedWith = (prefix: string, e: unknown): never => {
    if (e instanceof IrisBoxError) throw e;
    return fail(`${prefix}: ${(e as Error).message}`);
  };

  /** 켜기·준비에 쓸 것. 이 환경을 지원하지 않으면 IrisBoxError('host') */
  function supported() {
    if (!arch || !host || !tools)
      fail(
        `vm 방식은 이 환경(${sys.platform} ${sys.arch})을 아직 지원하지 않습니다.`,
        'host'
      );
    return { host, arch, tools };
  }

  /** 이미 받았거나 설치된 QEMU (받지 않는다 — 받기는 prepare 가 한다) */
  async function installedQemu(config: Readonly<EnvValues>) {
    const { host: h, arch: a, tools: t } = supported();
    const qemu = await t.locateQemu(config);
    if (!qemu.tools)
      fail(
        qemu.problem ??
          'QEMU를 아직 다운로드하지 않았습니다. 먼저 `iris-box up`으로 준비하세요.',
        'host'
      );
    return { qemu: qemu.tools, host: h, arch: a, tools: t };
  }

  /** 백업·되돌리기에 쓸 qemu-img (게스트 이미지는 필요 없다 — 켜 본 적이 있으면 이미 있다) */
  async function requireTools(config: Readonly<EnvValues>): Promise<{
    img: QemuTools['img'];
    arch: ArchSpec;
  }> {
    const { qemu, arch: a } = await installedQemu(config);
    return { img: qemu.img, arch: a };
  }

  /** 켜기 직전: 이미 있는 QEMU·게스트 이미지 */
  async function ready(config: Readonly<EnvValues>): Promise<{
    qemu: QemuTools['qemu'];
    guest: string;
    host: HostSpec;
    arch: ArchSpec;
  }> {
    const { qemu, host: h, arch: a, tools: t } = await installedQemu(config);
    const guest = t.locateGuest(config);
    if (!guest.tools)
      fail(
        guest.problem ??
          '게스트 이미지를 아직 다운로드하지 않았습니다. 먼저 `iris-box up`으로 준비하세요.',
        'host'
      );
    return { qemu: qemu.qemu, guest: guest.tools, host: h, arch: a };
  }

  const driver = {
    name: 'vm' as const,
    paths,

    /** 이 컴퓨터에서 vm 드라이버를 쓸 수 있는가 */
    async detect(config: Readonly<EnvValues>): Promise<Check[]> {
      const checks: Check[] = [];
      const add = (level: Check['level'], title: string, detail: string) =>
        checks.push({ level, title, detail });
      if (!arch || !host) {
        add(
          'fail',
          'VM',
          `vm 방식은 이 환경(${sys.platform} ${sys.arch})을 아직 지원하지 않습니다.`
        );
        return checks;
      }
      const t = tools as NonNullable<typeof tools>;
      /** 가속 점검 한 줄 (QEMU 찾기와 함께 기다린다 — 둘 다 바깥 명령을 띄운다) */
      async function accelCheck(): Promise<Check> {
        const status = await accelStatus(config);
        // 확인 명령 자체가 실패하면(unknown) 막지 않고 주의만 준다 — 켜 보면 QEMU 가 알려 준다.
        // 설정이 다른 방식을 고른 것(override)도 주의 — tcg 는 켜지기는 하지만 쓸 수 없을 만큼 느리다.
        const level: Check['level'] =
          status.reason === 'ready'
            ? 'ok'
            : status.reason === 'override' || status.reason === 'unknown'
              ? 'warn'
              : 'fail';
        return { level, title: '가상화 가속', detail: accelDetail(status) };
      }
      const [qemu, accelLine] = await Promise.all([
        t.locateQemu(config),
        accelCheck(),
      ]);
      if (qemu.tools) add('ok', 'QEMU', qemu.tools.qemu.version);
      else if (qemu.download)
        add('ok', 'QEMU', t.willDownload(qemu.download, 'QEMU'));
      else add('fail', 'QEMU', qemu.problem);
      checks.push(accelLine);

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
        const { risk, allowed, how } = CONTROL_TEXT;
        if (tcpControlAllowed(config))
          add('warn', '제어 채널', `${risk} ${allowed[surface]}`);
        else
          add(
            'fail',
            '제어 채널',
            `${risk} ${surface === 'app' ? how.app : how.cli(envFileOf(home))}`
          );
      }
      const warning = bindWarning(config);
      if (warning) add('warn', '열린 주소', warning);
      // 포트: 쓰고 있는 것이 우리 VM 이면 괜찮다 (켜져 있는지는 쓰고 있을 때만 묻는다)
      const states = await portStates(config, hostPorts(config), ports);
      const ours =
        states.every((p) => p.free) || (await runningPid(config)) !== null;
      for (const state of states) {
        const line = portDetail(state, ours, envFileOf(home), surface);
        add(line.level, `포트 (${state.spec.label})`, line.detail);
      }
      if (sys.platform !== 'linux' || arch.guest !== 'x86_64') {
        add(
          'warn',
          '검증 상태',
          `vm 방식은 지금까지 Linux x86_64 + KVM에서만 실제로 실행해 보았습니다. ${sys.platform} ${sys.arch}는 미검증입니다 (docs/VERIFICATION.md).`
        );
      }
      if (arch.guest === 'x86_64') {
        add(
          'warn',
          'CPU',
          'x86_64에서는 카카오톡(ARM 전용)이 번역기를 거쳐 실행됩니다. 실계정으로 검증된 환경은 ARM64 쪽입니다.'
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
          '설정에 접속 토큰(IRIS_TOKEN)이 없습니다. `iris-box init`을 다시 실행하세요.',
          'config'
        );
      const androidImage = config.IRIS_BOX_VM_ANDROID_IMAGE;
      // 게스트는 이 값을 config 파일의 한 줄(IMAGE=…)로 읽는다. 줄바꿈·공백·따옴표가 끼어들지 못하게 이미지 참조 모양만 받는다.
      if (androidImage && !IMAGE_REF.test(androidImage))
        fail(
          `IRIS_BOX_VM_ANDROID_IMAGE가 이미지 이름이 아닙니다: ${JSON.stringify(androidImage)} (예: redroid/redroid:14.0.0-latest)`,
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
      // 바탕 이미지는 늘 적어 넘긴다: 설정 값, 없으면 Dockerfile 의 digest 고정 값 중 게스트 CPU 구조의 것 (direct 드라이버와 같은 규칙).
      // 게스트(android-up)는 config 의 IMAGE 가 없을 때만 Dockerfile 의 기본값(x86_64 용)을 쓴다 — ARM64 는 여기서 정해 줘야 한다
      const android = baseImage(config);
      const payload = tarArchive([
        { name: 'config', data: android ? `IMAGE=${android}\n` : '' },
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
      writeFileSync(paths.image, android);
    },

    /** 우리 VM 이 켜져 있는가 (게스트가 부팅을 마쳤는지는 status 로 본다) */
    async isRunning(config: Readonly<EnvValues>): Promise<boolean> {
      return (await runningPid(config)) !== null;
    },

    /** QEMU 를 띄우고 게스트 에이전트가 답할 때까지 기다린다. 이미 켜져 있었으면 false */
    async start(config: Readonly<EnvValues>): Promise<boolean> {
      const { qemu, guest, host: spec, arch: archSpec } = await ready(config);
      if (await runningPid(config)) return false;
      // 켜기 전에 이 컴퓨터에 열 포트를 확인한다. 앱이 고른 포트가 막혀 있으면 빈 것으로 바꿔 설정에 적는다
      const checked = await ensureHostPorts(
        home,
        config,
        hostPorts(config),
        ports,
        surface
      );
      for (const change of checked.changes) sys.out(portChangeText(change));
      config = checked.config;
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
      // qemu.log 에는 이어 붙인다. 지난 실행의 오류와 섞이지 않게 실행마다 시각을 적은 구분 줄을 먼저 쓰고,
      // 이번 실행이 쓴 부분만 읽으려고 그 뒤의 크기를 기억한다
      appendFileSync(
        paths.log,
        `=== ${new Date().toISOString()} QEMU 시작: ${qemu.path}\n`
      );
      const logStart = statSync(paths.log).size;
      const pid = await sys.spawnDetached(qemu.path, args, paths.log);

      // 마지막으로 본 오류. 끝내 답이 없을 때 "왜"를 함께 보여 준다 (소켓에 못 붙음 / 에이전트가 답하지 않음 등).
      let last = '';
      for (let i = 0; i < BOOT_WAIT.tries; i++) {
        if (!sys.isAlive(pid)) fail(exitedText(config, logStart));
        let agent: Channel;
        try {
          const socket = await sys.connect(target(config, 'agent'));
          agent = await openAgent(socket, pingTimeoutMs);
        } catch (e) {
          last = (e as Error).message;
          await sys.sleep(BOOT_WAIT.intervalMs);
          continue;
        }
        // 에이전트가 답했으면 게스트는 켜진 것이다. 시계 맞추기는 그 판정에 끼지 않는다.
        await setGuestClock(agent).finally(() => {
          agent.close();
        });
        return true;
      }
      return fail(
        `약 3분 동안 기다렸지만 게스트가 응답하지 않았습니다 (마지막 오류: ${last}). 콘솔 로그: ${paths.console}`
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
     * 켠 뒤에는 컴퓨터를 다시 시작해야 한다. 먼저 상태를 보고: 이미 쓸 수 있으면 { rebootRequired: false },
     * 켰지만 다시 시작 전이면 { rebootRequired: true } — 둘 다 UAC 창을 띄우지 않는다. 앱이 켤 수 없는 까닭
     * (펌웨어·가상 머신·기능 없음, macOS·Linux 의 문제)이면 그 안내로 IrisBoxError('input').
     */
    enableAccelerator: async (
      config: Readonly<EnvValues>
    ): Promise<EnableAcceleratorResult> => {
      // 시험(e2e)에서는 절대 관리자 권한 창을 띄우지 않는다
      if (sys.env.IRIS_BOX_NO_ELEVATE === '1')
        fail(
          '이 실행에서는 관리자 권한 창을 표시하지 않습니다 (IRIS_BOX_NO_ELEVATE=1).',
          'host'
        );
      const status = await accelStatus(config);
      // 이미 켰거나 켤 수 없는 상태면 UAC 창을 띄우지 않는다
      if (status.reason === 'reboot') return { rebootRequired: true };
      if (status.available) return { rebootRequired: false };
      if (!status.canEnable) fail(status.detail, 'input');
      return enableWhpx(sys.platform, elevatedCapture);
    },

    /** 제어 채널을 허용해야 하는지(Windows), 허용했는지 (아무것도 바꾸지 않는다) */
    controlChannel: (config: Readonly<EnvValues>): ControlChannelStatus =>
      controlStatus(config),

    /**
     * 제어 채널 허용을 켜고 끈다 — 설정 파일(<home>/.env)의 IRIS_BOX_VM_TCP_CONTROL. 다른 값은 그대로 둔다.
     * 허용이 필요 없는 운영체제면 IrisBoxError('input'). 우리 VM 이 켜져 있는 동안 끄려 하면 IrisBoxError('runtime') —
     * 끈 채널로는 켜진 VM 을 확인하지도 끄지도 못해, 남은 QEMU 를 모른 채 다시 켜게 된다.
     * 설정 읽기·켜져 있는지 보기·쓰기를 작업 잠금(lock.ts) 안에서 한다 — 그 사이에 다른 iris-box·앱이 VM 을 켜지 못하게.
     * 거절되면 설정 파일을 건드리지 않는다.
     */
    setControlChannel: async (
      allowed: boolean
    ): Promise<ControlChannelStatus> => {
      if (host?.control !== 'tcp') fail(CONTROL_TEXT.notRequired, 'input');
      return withDriverLock(home, 'control-channel', async () => {
        const config = peekConfig(home);
        const now = controlStatus(config);
        if (now.allowed === allowed) return now;
        if (!allowed && (await runningPid(config)))
          fail(CONTROL_TEXT.stopFirst, 'runtime');
        return controlStatus(
          setConfigValue(home, TCP_CONTROL_KEY, allowed ? '1' : undefined)
        );
      });
    },

    /**
     * 가속 상태 — 쓸 수 있는지, 없으면 왜이고 무엇을 하면 되는지 (아무것도 바꾸지 않는다).
     * macOS 에서 받아 둔 QEMU 에 하이퍼바이저 권한 서명이 없으면 resign (켤 때 prepare 가 다시 서명한다).
     */
    async acceleratorStatus(
      config: Readonly<EnvValues>
    ): Promise<AcceleratorStatus> {
      const status = await accelStatus(config);
      if (sys.platform !== 'darwin' || !status.available || !tools)
        return status;
      const qemu = await tools.locateQemu(config);
      if (
        qemu.tools?.source !== 'bundle' ||
        (await tools.hasEntitlement(qemu.tools.qemu.path))
      )
        return status;
      return {
        ...status,
        resign: true,
        detail: `${status.detail} ${ACCEL_TEXT.hvf.resign}`,
      };
    },

    /**
     * 로그인 상태를 포함한 데이터 디스크 전체를 파일 하나로 (tar: 메타데이터 + data.qcow2). 만든 파일의 절대 경로.
     * 켜져 있으면 게스트 안에서 정상 종료한 뒤 묶고 다시 켠다. 백업에는 로그인 정보가 들어 있어 600 으로 만든다.
     */
    async backup(
      config: Readonly<EnvValues>,
      file: string | undefined
    ): Promise<string> {
      if (!file)
        fail(
          '백업 파일 이름을 지정하세요. 예: iris-box backup iris-box-backup.tar',
          'input'
        );
      const out = resolve(file);
      if (existsSync(out)) fail(`이미 있는 파일입니다: ${out}`, 'input');
      if (!existsSync(paths.data))
        fail(
          '백업할 데이터 디스크(data.qcow2)가 없습니다. `iris-box up`으로 한 번 시작한 뒤에 백업하세요.'
        );
      const { img, arch: archSpec } = await requireTools(config);
      const wasRunning = await stopFor(config, '백업');
      // 복사본에도 로그인 정보가 들어 있다. 나만 들어갈 수 있는(700) 새 폴더 안에 만들고, 끝나면 그 폴더째 지운다
      const work = mkdtempSync(join(dirname(out), '.iris-box-backup-'));
      const copy = join(work, DATA_NAME);
      try {
        sys.out(
          '데이터 디스크를 복사하는 중입니다 (크기에 따라 몇 분 걸립니다).'
        );
        // 쓰고 있는 디스크면 qemu-img 가 잠금 때문에 거절한다 — 켜진 VM 의 디스크를 묶지 않는 두 번째 안전장치.
        // 그대로 복사하지 않고 변환하는 것은 쓰지 않는 영역을 빼고 다른 파일을 가리키지 않는 디스크 하나로 만들려는 것
        qemuImg(img, ['convert', '-O', 'qcow2', paths.data, copy]);
        const data = await hashFile(copy);
        await writeBackup(
          out,
          // 지금 설정이 아니라 이 디스크로 마지막에 켰던 이미지를 적는다 (그 사이 설정을 바꿨을 수 있다)
          backupMeta(archSpec.guest, usedImage(config), {
            name: DATA_NAME,
            ...data,
          }),
          copy
        );
      } catch (e) {
        failedWith('백업에 실패했습니다', e);
      } finally {
        rmSync(work, { recursive: true, force: true });
        if (wasRunning) await driver.up(config);
      }
      return out;
    },

    /**
     * 지금 데이터 디스크를 백업의 것으로 바꾸고 켠다. yes 가 아니면 아무것도 하지 않고 멈춘다.
     * 백업의 CPU 구조·안드로이드 이미지·기기 속성이 지금과 다르면 아무것도 바꾸지 않고 IrisBoxError('input').
     */
    async restore(
      config: Readonly<EnvValues>,
      file: string | undefined,
      yes: boolean
    ): Promise<void> {
      if (!file || !existsSync(file))
        fail('복원할 백업 파일을 지정하세요.', 'input');
      if (!yes)
        fail(
          '현재 안드로이드 데이터(로그인 포함)를 모두 삭제하고 백업으로 교체합니다. 계속하려면 --yes를 붙이세요.',
          'input'
        );
      const { img, arch: archSpec } = await requireTools(config);
      const contents = readBackup(file);
      const problems = backupMismatches(
        contents.meta,
        archSpec.guest,
        baseImage(config)
      );
      if (problems.length > 0)
        fail(
          `이 백업은 현재 환경과 맞지 않아 복원하지 않습니다: ${problems.join('; ')}. 데이터는 그대로입니다.`,
          'input'
        );
      const wasRunning = await stopFor(config, '복원');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const incoming = `${paths.data}.restore`;
      rmSync(incoming, { force: true });
      try {
        sys.out('백업에서 데이터 디스크를 꺼내는 중입니다.');
        await extractData(resolve(file), contents, incoming);
        checkRestoredDisk(img, incoming);
        // 같은 폴더 안의 이름 바꾸기라 한 번에 바뀐다. 여기 오기 전에 실패하면 지금 데이터는 그대로다
        renameSync(incoming, paths.data);
      } catch (e) {
        rmSync(incoming, { force: true });
        // 바꾸지 않았으므로 켜져 있던 VM 은 그대로 다시 켠다
        if (wasRunning) await driver.up(config);
        failedWith('복원하지 못했습니다 (데이터는 그대로입니다)', e);
      }
      await driver.up(config);
    },

    /**
     * 안드로이드의 adbd 를 켜고(이 설치의 키로만 — adb-key.ts), 그리로 가는 포트 전달을 127.0.0.1 의 빈 포트에 잠시 더한다
     * (QEMU 사용자 모드 네트워크의 hostfwd). close 하면 전달을 빼고 adbd 를 끈다. VM 을 끄면 둘 다 함께 사라진다.
     * 꺼져 있으면 IrisBoxError('runtime').
     */
    async openAdb(config: Readonly<EnvValues>): Promise<VmAdbForward> {
      if (!(await runningPid(config)))
        fail('VM이 중지되어 있습니다. `iris-box up`으로 시작하세요.');
      const key = ensureAdbKey(home);
      const id = sessionId();
      const port = await freePort();
      const rule = `tcp:${LOOPBACK}:${port}`;
      // QMP 에는 포트 전달 명령이 없어 사람용 모니터 명령(HMP)을 QMP 로 넘긴다. 성공하면 hostfwd_add 는 아무것도 찍지 않는다.
      const monitor = async (line: string) =>
        String(
          (await withQmp(config, (qmp) =>
            qmp.call('human-monitor-command', { 'command-line': line })
          ).catch((e: Error) =>
            fail(`VM에 adb 포트를 열지 못했습니다: ${e.message}`)
          )) ?? ''
        ).trim();
      // adbd 끄기는 실패해도 넘어간다 (VM·안드로이드가 이미 꺼졌으면 adbd 도 없다)
      const adbdOff = () =>
        driver.exec(config, sh(adbSessionOff(id))).catch(() => undefined);
      const on = await driver
        .exec(config, sh(adbSessionOn(id)), { input: `${key.publicKey}\n` })
        .catch(async (error: unknown) => {
          // 게스트 에이전트가 중간에 끊겼어도 adbd 가 켜졌을 수 있다
          await adbdOff();
          throw error;
        });
      if (!on.ok) {
        await adbdOff();
        fail(
          `안드로이드의 adb를 활성화하지 못했습니다${on.err ? `: ${on.err.split('\n')[0]}` : '.'}`
        );
      }
      try {
        // 지난 화면 보기가 닫지 못하고 끝난 전달(그 프로세스가 죽은 경우)이 남아 있으면 먼저 뺀다. 화면은 한 번에 하나만 연다
        const usernet = await monitor('info usernet');
        for (const [, stale] of usernet.matchAll(STALE_ADB_FORWARD))
          await monitor(`hostfwd_remove ${NETDEV_ID} tcp:${LOOPBACK}:${stale}`);
        const added = await monitor(
          `hostfwd_add ${NETDEV_ID} ${rule}-:${GUEST_ADB_PORT}`
        );
        if (added) fail(`VM에 adb 포트를 열지 못했습니다: ${added}`);
      } catch (error) {
        await adbdOff();
        throw error;
      }
      let closed: Promise<void> | undefined;
      return {
        port,
        keyFile: key.keyFile,
        close: () =>
          (closed ??= (async () => {
            // 그 사이 VM 을 껐으면 전달도 adbd 도 이미 없다
            if (!(await runningPid(config))) return;
            let removed;
            try {
              removed = await monitor(`hostfwd_remove ${NETDEV_ID} ${rule}`);
            } finally {
              await adbdOff();
            }
            // not found: 그 사이 다른 화면 보기가 이 전달을 남은 것으로 보고 이미 뺐다
            if (!/removed|not found/.test(removed))
              fail(`VM의 adb 포트를 닫지 못했습니다: ${removed}`);
          })()),
      };
    },
  };
  return driver;
}
