// vm 드라이버에서 운영체제·CPU 구조마다 달라지는 것을 한곳에 모은 표. lib/vm/platform.mjs 를 옮겼다.
// 코드 여기저기에 `if (platform === …)` 를 두지 않고, 이 표를 고쳐서 환경을 더한다.
//
// 2026-12-07 기준으로 실제로 돌려 본 것은 linux + x64 (QEMU 8.2, KVM) 뿐이다. darwin·win32·arm64 줄은
// QEMU 문서를 읽고 적은 것이고 아직 아무도 실행해 보지 않았다 (docs/VERIFICATION.md).

/** 호스트 CPU 구조(`process.arch`)별 */
export interface ArchSpec {
  /** 게스트 구조 이름 (Alpine·커널이 쓰는 이름) */
  guest: 'x86_64' | 'aarch64';
  /** QEMU 실행 파일 이름 (확장자 제외) */
  qemu: string;
  /** `-machine` 값 */
  machine: string;
  /** 게스트 커널의 직렬 콘솔 장치 */
  console: string;
}

export const ARCHES: Readonly<Record<string, ArchSpec>> = {
  x64: {
    guest: 'x86_64',
    qemu: 'qemu-system-x86_64',
    machine: 'q35',
    console: 'ttyS0',
  },
  // virt 머신은 -kernel 로 직접 부팅하면 UEFI 펌웨어(edk2)가 필요 없다. gic-version=max: 호스트가 주는 가장 높은 것을 쓴다.
  arm64: {
    guest: 'aarch64',
    qemu: 'qemu-system-aarch64',
    machine: 'virt,gic-version=max',
    console: 'ttyAMA0',
  },
};

/**
 * 가속 확인 방법. device: 장치 파일이 있고 읽고 쓸 수 있는가 · command: 명령 출력에 expect 낱말이 있는가 ·
 * qemu: QEMU 자신에게 같은 것을 묻는다 (`qemu-system-… -accel help`).
 */
export type AccelProbe =
  | { kind: 'device'; path: string; missing: string; denied: string }
  | {
      kind: 'command';
      cmd: string;
      args: string[];
      expect: string;
      missing: string;
    }
  | { kind: 'qemu'; args: string[]; expect: string; missing: string };

/** 호스트 운영체제(`process.platform`)별 */
export interface HostSpec {
  /** 이 운영체제에서 받는 호스트 CPU 구조 (ARCHES 의 키) */
  arches: string[];
  /** `-accel` 값 */
  accel: string;
  /** `-cpu` 값 */
  cpu: string;
  /**
   * QMP·게스트 에이전트 채널. Node 는 Windows 에서 유닉스 소켓에 붙지 못해 TCP(127.0.0.1)를 쓴다.
   * TCP 채널에는 인증이 없으므로 사용자가 IRIS_BOX_VM_TCP_CONTROL=1 로 허용해야만 켜진다 (driver.ts) — 기본은 꺼짐.
   */
  control: 'unix' | 'tcp';
  /** 실행 파일 확장자 */
  exe: string;
  /** PATH 에 없을 때 QEMU 를 더 찾아볼 폴더 */
  searchDirs: string[];
  /** QEMU 가 없을 때 보여 줄 안내 */
  install: string;
  /** 가속 방식 이름 (안내문용) */
  accelLabel: string;
  /** 가속을 쓸 수 있는지 알아보는 방법 */
  probe: AccelProbe;
  /** control 이 'tcp' 일 때 쓰는 127.0.0.1 포트 기본값 */
  tcpPorts?: { qmp: number; agent: number };
}

export const HOSTS: Readonly<Record<string, HostSpec>> = {
  linux: {
    arches: ['x64', 'arm64'],
    accel: 'kvm',
    cpu: 'host',
    control: 'unix',
    exe: '',
    searchDirs: [],
    install:
      'QEMU 를 설치하세요. Ubuntu·Debian: `sudo apt install qemu-system-x86 qemu-utils` (ARM64 는 qemu-system-arm)',
    accelLabel: 'KVM',
    probe: {
      kind: 'device',
      path: '/dev/kvm',
      missing:
        '/dev/kvm 이 없습니다. BIOS 에서 가상화(VT-x/AMD-V)를 켜야 하고, 클라우드 서버라면 중첩 가상화를 지원하는 종류여야 합니다.',
      denied:
        '/dev/kvm 을 쓸 권한이 없습니다. `sudo usermod -aG kvm $USER` 뒤 다시 로그인하세요.',
    },
  },
  darwin: {
    arches: ['x64', 'arm64'],
    accel: 'hvf',
    cpu: 'host',
    control: 'unix',
    exe: '',
    searchDirs: ['/opt/homebrew/bin', '/usr/local/bin'],
    install: 'QEMU 를 설치하세요: `brew install qemu`',
    accelLabel: 'Hypervisor.framework(HVF)',
    probe: {
      kind: 'command',
      cmd: 'sysctl',
      args: ['-n', 'kern.hv_support'],
      expect: '1',
      missing:
        '이 Mac 은 Hypervisor.framework 를 쓸 수 없습니다 (`sysctl kern.hv_support` 가 1 이 아님).',
    },
  },
  win32: {
    // ARM64 Windows 는 넣지 않았다: 아래 CPU 모델이 x86 전용이고, WHPX 의 ARM64 지원은 확인한 적이 없다.
    arches: ['x64'],
    accel: 'whpx',
    // WHPX 에서는 `-cpu host` 를 쓸 수 없다. 안드로이드 x86_64 가 요구하는 SSE4.2·POPCNT 가 있는 이름 있는 모델을 쓴다.
    cpu: 'Westmere',
    control: 'tcp',
    exe: '.exe',
    searchDirs: ['C:\\Program Files\\qemu'],
    install:
      'QEMU 를 설치하세요: https://www.qemu.org/download/#windows (설치 뒤 "Windows 하이퍼바이저 플랫폼" 기능을 켜고 다시 시작)',
    accelLabel: 'Windows 하이퍼바이저 플랫폼(WHPX)',
    // QEMU 가 whpx 를 지원하도록 빌드되었는지만 본다. 기능이 실제로 켜져 있는지는 관리자 권한 없이 알 수 없어 띄워 봐야 안다.
    probe: {
      kind: 'qemu',
      args: ['-accel', 'help'],
      expect: 'whpx',
      missing: '설치된 QEMU 가 WHPX 가속을 지원하지 않습니다.',
    },
    tcpPorts: { qmp: 47610, agent: 47611 },
  },
};

/** 게스트 이미지를 이루는 파일. `vm/guest/build.sh` 가 만든다. */
export const GUEST_FILES = ['vmlinuz', 'initramfs', 'rootfs.qcow2'] as const;

/**
 * 게스트 이미지를 받을 곳. 아직 배포하지 않았으므로 비어 있다 — 배포 여부는 재배포 조건(GPL 소스 제공)을 정한 뒤에 결정한다.
 * 그때까지는 `vm/guest/build.sh` 로 만든 폴더를 IRIS_BOX_VM_GUEST 로 지정한다.
 */
export const GUEST_RELEASES: Readonly<
  Record<
    ArchSpec['guest'],
    { url: string; sha256: Record<string, string> } | null
  >
> = { x86_64: null, aarch64: null };

/** 게스트 안에서 "안드로이드 안에서 실행"을 맡는 명령 (vm/guest/rootfs/usr/local/bin/iris-android). 호스트는 게스트의 컨테이너 런타임을 모른다. */
export const GUEST_ANDROID_EXEC = '/usr/local/bin/iris-android';

/** 기본값. .env 의 같은 이름(IRIS_BOX_VM_*)으로 바꿀 수 있다. */
export const DEFAULTS = { memory: '3G', cpus: '4', dataSize: '32G' } as const;

/** 게스트 안에서 Iris-EX 가 듣는 포트 (컨테이너의 3000 을 게스트의 3000 으로 연다) */
export const GUEST_IRIS_PORT = 3000;

/**
 * 게스트 안에서 adbd 가 듣는 포트 (컨테이너가 --network host 라 곧 게스트의 5555). 늘 넘기지 않고,
 * 화면 보기 동안만 QEMU 에 127.0.0.1 포트 전달을 더했다가 뺀다 (driver.ts 의 openAdb).
 */
export const GUEST_ADB_PORT = 5555;
