// 실행 드라이버: 같은 안드로이드 컨테이너를 "어디서" 돌리느냐만 다르다 (docs/DESIGN.md).
//   direct — 호스트 Linux 커널에 binder 가 있을 때 호스트의 docker 로 직접
//   vm     — 그 밖의 모든 경우. QEMU 로 작은 Linux VM 을 띄우고 그 안에서 실행 (가속: KVM / WHPX / HVF)
//
// 구현: packages/core/src/driver (direct · vm 시제품을 옮긴 것). 데스크톱 백엔드는 이 인터페이스만 본다.
// CLI 는 같은 드라이버를 설정(.env) 단위 함수로 직접 부른다 — 옛 CLI 와 출력 글자를 같게 두려는 것이고, 하는 일은 같은 코드다.
// 시제품과 이 인터페이스의 차이(설정 인자, 진행 알림, 상태 이름)는 드라이버가 맞춘다 (driver/runtime.ts).
import type { CaptureResult } from './system.ts';

export const DRIVER_IDS = ['direct', 'vm'] as const;
export type DriverId = (typeof DRIVER_IDS)[number];

/** vm 드라이버의 가속 방식. tcg 는 가속 없음(매우 느림 — 안내만 하고 기본으로 쓰지 않는다) */
export const ACCELERATORS = ['kvm', 'whpx', 'hvf', 'tcg'] as const;
export type Accelerator = (typeof ACCELERATORS)[number];

/**
 * 가상화 가속을 쓸 수 있는지, 없으면 왜인지 (AcceleratorStatus.reason).
 *   ready       — 쓸 수 있다
 *   override    — 설정(IRIS_BOX_VM_ACCEL)이 다른 방식을 골랐다 (tcg 면 가속 없이 매우 느리다)
 *   off         — Windows 하이퍼바이저 플랫폼 기능이 꺼져 있다. 앱이 관리자 권한(UAC)을 물어 켤 수 있다
 *   reboot      — 기능은 켰지만 컴퓨터를 다시 시작하기 전이다
 *   firmware    — 펌웨어(BIOS/UEFI)에서 CPU 가상화(VT-x/AMD-V)가 꺼져 있다
 *   nested      — 가상 머신 안에서 돌고 있고, 바깥(호스트)이 중첩 가상화를 주지 않는다
 *   missing     — 이 운영체제에 그 기능이 없다 (오래된 Windows, Linux 의 /dev/kvm 없음)
 *   denied      — 있지만 이 사용자에게 권한이 없다 (Linux 의 /dev/kvm)
 *   unsupported — 이 컴퓨터(CPU·운영체제)에서는 쓸 수 없다 (예: VT-x 가 없는 Intel Mac)
 *   unknown     — 확인하지 못했다 (막지 않는다 — 켜 보면 QEMU 가 알려 준다)
 */
export const ACCEL_REASONS = [
  'ready',
  'override',
  'off',
  'reboot',
  'firmware',
  'nested',
  'missing',
  'denied',
  'unsupported',
  'unknown',
] as const;
export type AccelReason = (typeof ACCEL_REASONS)[number];

/** 사용자가 손으로 할 때 그대로 붙여 넣을 명령과, 어디서 실행하는지 */
export interface AcceleratorManual {
  command: string;
  /** powershell-admin: 관리자 권한 PowerShell (Windows) · terminal: 터미널 */
  shell: 'powershell-admin' | 'terminal';
}

/** vm 드라이버의 가상화 가속 상태 (doctor 의 "가상화 가속" 줄과 같은 판정) */
export interface AcceleratorStatus {
  /** 쓰려는 가속 방식 (설정이 바꿨으면 그 값). 이 운영체제·CPU 구조를 vm 드라이버가 지원하지 않으면 null */
  accelerator: Accelerator | null;
  /** 가속 방식의 사람이 읽는 이름 (예: 'Windows 하이퍼바이저 플랫폼(WHPX)') */
  label: string;
  /** 지금 켜면 이 가속으로 돈다 */
  available: boolean;
  reason: AccelReason;
  /** 사용자에게 보여 줄 한국어 안내 (무엇이 문제이고 무엇을 하면 되는지) */
  detail: string;
  /** enableAccelerator 로 앱이 켤 수 있다 (Windows 에서 기능이 꺼져 있을 때) */
  canEnable: boolean;
  /** 가속 없이 CPU 를 흉내 낸다 (tcg) — 켜지기는 하지만 쓸 수 없을 만큼 느리다 */
  slow: boolean;
  /** 손으로 고칠 수 있으면 그 명령 */
  manual?: AcceleratorManual;
  /** macOS: 받아 둔 QEMU 에 하이퍼바이저 권한 서명이 없어, 켤 때 앱이 다시 서명한다 */
  resign?: boolean;
}

/** enableAccelerator 의 결과. 켰으면 컴퓨터를 다시 시작해야 쓸 수 있다 */
export interface EnableAcceleratorResult {
  rebootRequired: boolean;
}

/**
 * vm 드라이버의 제어 채널(QMP·게스트 에이전트) 상태. Windows 는 Node 가 유닉스 소켓에 붙지 못해 이 채널을 인증 없는
 * 127.0.0.1 TCP 포트로 열어야 한다 — 같은 컴퓨터의 다른 사용자·프로그램도 그 포트로 VM 에 명령을 보낼 수 있으므로,
 * 사용자가 "이 컴퓨터는 나 혼자 쓴다"고 직접 허용했을 때만 연다 (설정의 IRIS_BOX_VM_TCP_CONTROL=1).
 */
export interface ControlChannelStatus {
  /** 이 운영체제에서는 TCP 채널을 써야 하고, 그러려면 허용이 필요하다 (Windows). false 면 유닉스 소켓을 쓰므로 할 일이 없다 */
  required: boolean;
  /** 사용자가 허용했다 */
  allowed: boolean;
}

/**
 * 안드로이드 인스턴스가 보여야 하는 기기 속성. upstream Iris 의 iris_control 과 같은 값이며 그 이상 위장하지 않는다.
 * 실제로 반영되는지는 docs/VERIFICATION.md 의 확인 항목 3 으로 본다.
 */
export const DEVICE_PROFILE = {
  model: 'SM-T970',
  brand: 'Samsung',
  characteristics: 'tablet',
  width: 1200,
  height: 1920,
  density: 240,
} as const;
export type DeviceProfile = typeof DEVICE_PROFILE;

export type CheckLevel = 'ok' | 'warn' | 'fail';

/** doctor 점검 한 줄 (lib/doctor.mjs 의 evaluate 결과와 같은 모양) */
export interface HostCheck {
  level: CheckLevel;
  title: string;
  detail?: string;
}

export interface DriverProbe {
  driver: DriverId;
  /** fail 이 하나도 없으면 true */
  usable: boolean;
  checks: HostCheck[];
  /** vm 드라이버일 때 고른 가속 방식 */
  accelerator?: Accelerator;
}

export const RUNTIME_PHASES = [
  'absent', // 준비(이미지·VM)가 안 됨
  'stopped',
  'starting', // VM·컨테이너를 켜는 중
  'booting', // 안드로이드 부팅 중
  'ready', // 안드로이드 부팅 완료 (카카오톡·Iris-EX 상태는 따로 본다)
  'stopping',
  'error',
] as const;
export type RuntimePhase = (typeof RUNTIME_PHASES)[number];

export interface RuntimeStatus {
  driver: DriverId;
  phase: RuntimePhase;
  /** phase 가 error 일 때 사용자에게 보여 줄 한 줄 */
  message?: string;
  android: { booted: boolean };
  kakaoTalk: {
    installed: boolean;
    version?: string;
    /** DB 폴더가 있는지로 추정한다. 알 수 없으면 'unknown' */
    loggedIn: boolean | 'unknown';
  };
  irisEx: { reachable: boolean; version?: string; realtimeMode?: string };
}

export interface RuntimeEndpoints {
  /** 이 컴퓨터에서 Iris-EX 에 접속할 주소. 항상 127.0.0.1 */
  irisUrl: string;
}

/**
 * adb 를 127.0.0.1 의 포트 하나에만, close 할 때까지 연다 (scrcpy 용).
 * close 하면 그 포트가 닫히고 이어져 있던 연결도 끊긴다. 여러 번 불러도 된다.
 * 안드로이드의 adbd 는 하나라 화면 보기는 한 번에 하나다: 새 lease 를 열면 먼저 연 lease 는 끊길 수 있다(새 lease 를 닫을 때,
 * vm 은 열 때 남은 포트 전달을 정리하므로 바로). 먼저 연 lease 를 닫아도 나중 lease 는 끊기지 않는다.
 */
export interface AdbLease {
  host: '127.0.0.1';
  port: number;
  /**
   * adb 가 인증에 쓸 개인 키 파일의 절대 경로 (adb 의 ADB_VENDOR_KEYS). 안드로이드의 adbd 는 이 설치에서 만든 키만
   * 받아들인다(ro.adb.secure=1) — 127.0.0.1 포트에 붙을 수 있는 다른 사용자·프로세스가 root 셸을 얻지 못하게.
   * 없으면 인증 없이 붙는 옛 이미지다.
   */
  keyFile?: string;
  close(): Promise<void>;
}

export interface LogOptions {
  /**
   * true 를 요청하면: 최근 줄을 내보낸 뒤 새로 쌓이는 줄을 이어서 내보낸다 (signal 이 멈출 때까지 끝나지 않는다).
   * 이 옵션을 아직 지원하지 않는 구현은 무시하고 한 번 읽고 끝난다 — 지금 어느 드라이버가 지원하는지는 driver/runtime.ts 를 본다.
   * 기본(false): 최근 줄을 한 번 읽어 돌려주고 끝난다.
   */
  follow?: boolean;
}

export interface Progress {
  /** 기계가 읽는 단계 이름 (예: 'download-guest', 'boot-vm', 'boot-android') */
  step: string;
  /** 사용자에게 보여 줄 한국어 한 줄 */
  message: string;
  /** 0~1. 알 수 없으면 생략 */
  fraction?: number;
}
export type ProgressListener = (progress: Progress) => void;

export type LogSource = 'iris-ex' | 'android' | 'vm';

// ── 카카오톡 설치 (driver/kakao) ─────────────────────────────────────────────

/** 고른 설치 파일의 형식. apk: APK 하나 · split: 분할 APK 여러 개 · 나머지: 묶음 파일 하나 (zip: 확장자가 다른 묶음) */
export const APK_FORMATS = [
  'apk',
  'split',
  'apkm',
  'xapk',
  'apks',
  'zip',
] as const;
export type ApkFormat = (typeof APK_FORMATS)[number];

export interface KakaoVersion {
  versionName: string;
  versionCode: number;
}

/** install: 설치된 것 없음 · upgrade: 새 버전 · same: 같은 버전 · downgrade: 낮은 버전 (지우고 다시 설치) */
export const KAKAO_CHANGES = [
  'install',
  'upgrade',
  'same',
  'downgrade',
] as const;
export type KakaoChange = (typeof KAKAO_CHANGES)[number];

/** 설치하면 무엇이 바뀌는지 (설치 전에 보여 준다) */
export interface KakaoApkPlan {
  format: ApkFormat;
  file: KakaoVersion;
  installed: KakaoVersion | null;
  change: KakaoChange;
  /** 설치할 파일 이름 (기본 APK 가 맨 앞) */
  parts: string[];
  /** 이 기기에 필요 없어 뺀 분할 (예: config.x86_64) */
  skipped: string[];
}

/** downgrade: 낮은 버전 · signature: 설치된 카카오톡과 서명이 다름 */
export type ReinstallReason = 'downgrade' | 'signature';

/**
 * installed: 덮어 설치함(데이터 유지) · reinstalled: 지우고 다시 설치함(다시 로그인 필요) ·
 * needsReinstall: 지우고 다시 설치해야 하는데 허락받지 않아 아무것도 바꾸지 않음
 */
export type KakaoInstallResult =
  | { result: 'installed' | 'reinstalled'; plan: KakaoApkPlan }
  | { result: 'needsReinstall'; reason: ReinstallReason; plan: KakaoApkPlan };

export interface InstallApkOptions {
  /** 지우고 다시 설치해도 된다 — 사용자가 "데이터가 지워진다"는 확인을 거친 뒤에만 */
  reinstall?: boolean;
}

/**
 * 같은 설정 폴더(~/.iris-box)에서 상태를 바꾸는 일(prepare · up · down · installApk · backup · restore)은 CLI·데스크톱을
 * 통틀어 한 번에 하나만 한다. 다른 프로세스(또는 같은 프로세스의 다른 호출)가 하고 있으면 기다리지 않고
 * IrisBoxError('runtime') 로 거절한다 — 무엇을 하고 있는지 한국어 한 줄로 알린다.
 */
export interface RuntimeDriver {
  readonly id: DriverId;
  /** 이 컴퓨터에서 이 드라이버를 쓸 수 있는지. 아무것도 바꾸지 않는다. */
  probe(): Promise<DriverProbe>;
  /**
   * 켜기 전의 준비. 여러 번 불러도 된다. direct: 이미지 빌드 · vm: 디스크와 게스트에 넘길 파일.
   * Iris-EX APK 를 내려받아야 하면 고정한 SHA-256 으로 확인한다 (고정 값이 아직 없으면 받지 않고 IrisBoxError('download')).
   */
  prepare(onProgress?: ProgressListener): Promise<void>;
  /** 켠다. 이미 켜져 있으면 아무것도 하지 않는다. 이 컴퓨터에서 쓸 수 없으면 IrisBoxError('host') */
  up(onProgress?: ProgressListener): Promise<void>;
  /** 안드로이드를 정상 종료시키며 끈다. 이미 꺼져 있으면 아무것도 하지 않는다 */
  down(): Promise<void>;
  status(): Promise<RuntimeStatus>;
  endpoints(): Promise<RuntimeEndpoints>;
  /**
   * 안드로이드 root 셸에서 명령 하나를 실행한다. 호출하는 쪽은 고정된 명령 문자열만 넘긴다
   * (사용자 입력을 끼워 넣지 않는다). 화면(renderer)과 MCP 에는 이 메서드를 노출하지 않는다.
   */
  android(shellCommand: string): Promise<CaptureResult>;
  /**
   * 사용자가 직접 받은 카카오톡 설치 파일로 무엇이 바뀌는지 본다 (아무것도 바꾸지 않는다). 파일은 installApk 와 같다.
   * 카카오톡(com.kakao.talk)이 아니거나 읽을 수 없으면 IrisBoxError('input').
   */
  inspectApk(files: readonly string[]): Promise<KakaoApkPlan>;
  /**
   * 사용자가 직접 받은 카카오톡 설치 파일로 설치·버전 바꾸기. APK 하나, 분할 APK 여러 개, 또는 묶음 파일 하나(APKM·XAPK·APKS·zip).
   * 설치하기 전에 카카오톡(com.kakao.talk)인지 확인한다 (아니면 IrisBoxError('input')).
   * 낮은 버전이거나 서명이 달라 지우고 다시 설치해야 하는데 options.reinstall 이 아니면 아무것도 바꾸지 않고 needsReinstall.
   */
  installApk(
    files: readonly string[],
    onProgress?: ProgressListener,
    options?: InstallApkOptions
  ): Promise<KakaoInstallResult>;
  /**
   * 로그를 줄 단위로. 기본은 최근 줄을 한 번 읽고 끝난다 (options.follow 는 LogOptions 를 본다).
   * signal 이 멈추면 더 내보내지 않고 끝난다. 'vm' 은 vm 드라이버에만 있다 (게스트 콘솔).
   */
  logs(
    source: LogSource,
    signal: AbortSignal,
    options?: LogOptions
  ): AsyncIterable<string>;
  /**
   * 약속: 안드로이드 데이터(로그인 포함)를 통째로 파일 하나에. 데이터가 바뀌지 않게 끈 뒤에 묶고, 켜져 있었으면 다시 켠다.
   * 이미 있는 파일에는 쓰지 않는다. vm 은 데이터 디스크와 함께 메타데이터(안드로이드 이미지·기기 속성·CPU 구조)를 담는다.
   * 아직 구현하지 않은 드라이버는 IrisBoxError('runtime') 로 거절한다 (지금 상태는 driver/runtime.ts).
   */
  backup(file: string, onProgress?: ProgressListener): Promise<void>;
  /**
   * 약속: 지금 데이터를 지우고 백업으로 바꾼다. 되돌릴 수 없으므로 부르는 쪽이 먼저 사용자에게 확인한다.
   * vm 은 백업의 메타데이터가 지금 환경과 다르면 아무것도 바꾸지 않고 IrisBoxError('input').
   * 아직 구현하지 않은 드라이버는 IrisBoxError('runtime') 로 거절한다 (지금 상태는 driver/runtime.ts).
   */
  restore(file: string, onProgress?: ProgressListener): Promise<void>;
  /**
   * 약속: adb 를 127.0.0.1 에만, 돌려준 AdbLease 를 close 할 때까지 연다 (화면 보기 동안만). 꺼져 있으면 IrisBoxError('runtime').
   * 정한 방법 — direct: 이 프로세스가 127.0.0.1 에 연 중계 → 컨테이너의 adbd (이 프로세스가 끝나면 함께 사라진다).
   * vm: QEMU 에 127.0.0.1 포트 전달을 잠시 더했다가 close 때 뺀다 (VM 을 끄면 함께 사라진다).
   * 두 드라이버 모두 안드로이드의 adbd 자체를 이 동안만 켜고(close 때 끈다), 이 설치의 키(AdbLease.keyFile)로만 붙게 한다.
   * 아직 구현하지 않은 드라이버는 IrisBoxError('runtime') 로 거절한다 (지금 상태는 driver/runtime.ts).
   */
  openAdb(): Promise<AdbLease>;
}

/**
 * 쓸 수 있는 드라이버를 고른다: direct 가 되면 direct, 아니면 vm, 둘 다 안 되면 null.
 * prefer 를 주면 그 드라이버만 본다 — 쓸 수 있으면 그것, 아니면 null (다른 드라이버로 바꾸지 않는다).
 * probes 에는 늘 두 드라이버의 점검 결과가 모두 있다 (doctor 가 둘 다 보여 준다).
 */
export interface DriverSelector {
  select(
    prefer?: DriverId
  ): Promise<{ driver: RuntimeDriver | null; probes: DriverProbe[] }>;
}
