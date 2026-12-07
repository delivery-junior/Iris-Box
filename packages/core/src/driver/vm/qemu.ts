// QEMU 실행 인자를 만든다 (순수 함수). 운영체제·구조에 따라 달라지는 값은 platform.ts 의 표에서 온다. lib/vm/qemu.mjs 를 옮겼다.
//
// 가속 방식(KVM·WHPX·HVF)에 상관없이 같은 장치 구성을 쓰려고 KVM 전용 기능(vhost, virtiofs, 9p)은 쓰지 않는다:
// 디스크는 virtio-blk, 네트워크는 사용자 모드(slirp) + 포트 전달, 조작은 QMP 와 게스트 에이전트.
import { GUEST_IRIS_PORT, type ArchSpec, type HostSpec } from './platform.ts';

/** 사용자 모드 네트워크의 id. 켜진 뒤 포트 전달을 더하고 뺄 때(hostfwd_add/remove) 이 이름으로 가리킨다 */
export const NETDEV_ID = 'net0';

export type QemuControl =
  | { kind: 'unix'; qmp: string; agent: string }
  | { kind: 'tcp'; qmp: number; agent: number };

export interface QemuSpec {
  arch: ArchSpec;
  host: Pick<HostSpec, 'accel' | 'cpu'>;
  /** 예: '3G' */
  memory: string;
  /** 예: '4' */
  cpus: string;
  files: {
    kernel: string;
    initrd: string;
    os: string;
    data: string;
    payload: string;
    console: string;
    pid: string;
  };
  control: QemuControl;
  /** 호스트의 어느 주소·포트를 Iris-EX 로 넘길지 */
  forward: { bind: string; port: string };
}

const blockDevice = (id: string, file: string, format: string, extra = '') => [
  '-drive',
  `file=${file},if=none,id=${id},format=${format}${extra}`,
  // serial 은 게스트가 디스크를 구별하는 이름이다 (/sys/block/vdX/serial).
  '-device',
  `virtio-blk-pci,drive=${id},serial=irisbox-${id}`,
];

const controlSocket = (control: QemuControl, name: 'qmp' | 'agent') =>
  control.kind === 'unix'
    ? `path=${control[name]}`
    : `host=127.0.0.1,port=${control[name]}`;

/** 파일 경로에 쉼표가 있으면 QEMU 가 옵션 구분자로 읽는다. 쉼표를 두 번 써서 피한다. */
const esc = (path: string) => String(path).replaceAll(',', ',,');

export function qemuArgs(spec: QemuSpec): string[] {
  const { arch, host, files, control, forward } = spec;
  return [
    '-name',
    'iris-box',
    '-machine',
    arch.machine,
    '-accel',
    host.accel,
    '-cpu',
    host.cpu,
    '-smp',
    spec.cpus,
    '-m',
    spec.memory,
    '-nodefaults',
    '-no-user-config',
    '-display',
    'none',
    // 커널을 직접 부팅한다: 부트로더·UEFI 펌웨어가 필요 없고 x86_64·ARM64 가 같은 방식이 된다.
    '-kernel',
    files.kernel,
    '-initrd',
    files.initrd,
    // psi=1: Alpine 커널은 PSI 가 꺼진 채로 시작한다. 안드로이드의 lmkd 가 PSI 없이는 계속 죽어 부팅이 2분쯤 늦어진다.
    '-append',
    `root=LABEL=irisbox-root rootfstype=ext4 modules=ext4 console=${arch.console} psi=1 quiet`,
    ...blockDevice('os', esc(files.os), 'qcow2', ',discard=unmap'),
    ...blockDevice('data', esc(files.data), 'qcow2', ',discard=unmap'),
    ...blockDevice('payload', esc(files.payload), 'raw', ',readonly=on'),
    '-netdev',
    `user,id=${NETDEV_ID},hostfwd=tcp:${forward.bind}:${forward.port}-:${GUEST_IRIS_PORT}`,
    '-device',
    `virtio-net-pci,netdev=${NETDEV_ID}`,
    '-device',
    'virtio-rng-pci',
    '-serial',
    `file:${esc(files.console)}`,
    '-chardev',
    `socket,id=qmp0,${controlSocket(control, 'qmp')},server=on,wait=off`,
    '-mon',
    'chardev=qmp0,mode=control',
    '-chardev',
    `socket,id=agent0,${controlSocket(control, 'agent')},server=on,wait=off`,
    '-device',
    'virtio-serial-pci',
    '-device',
    'virtserialport,chardev=agent0,name=org.qemu.guest_agent.0',
    '-pidfile',
    files.pid,
  ];
}
