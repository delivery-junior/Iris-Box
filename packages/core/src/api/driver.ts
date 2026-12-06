// 실행 드라이버: 같은 안드로이드 컨테이너를 "어디서" 돌리느냐만 다르다 (docs/DESIGN.md).
//   direct — 호스트 Linux 커널에 binder 가 있을 때 호스트의 docker 로 직접
//   vm     — 그 밖의 모든 경우. QEMU 로 작은 Linux VM 을 띄우고 그 안에서 실행 (가속: KVM / WHPX / HVF)
//
// 초안입니다. vm 드라이버 시제품(lib/, 진행 중)이 병합되면 그 모양에 맞춰 고칩니다 (docs/WORK-BREAKDOWN.md WP-02).
// CLI, 데스크톱 백엔드, MCP 는 모두 이 인터페이스만 봅니다.
import type { CaptureResult } from './system.ts';

export const DRIVER_IDS = ['direct', 'vm'] as const;
export type DriverId = (typeof DRIVER_IDS)[number];

/** vm 드라이버의 가속 방식. tcg 는 가속 없음(매우 느림 — 안내만 하고 기본으로 쓰지 않는다) */
export const ACCELERATORS = ['kvm', 'whpx', 'hvf', 'tcg'] as const;
export type Accelerator = (typeof ACCELERATORS)[number];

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

/** adb 를 127.0.0.1 에만, 필요한 동안만 연다 (scrcpy 용). close 하면 닫힌다. */
export interface AdbLease {
  host: '127.0.0.1';
  port: number;
  close(): Promise<void>;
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

export interface RuntimeDriver {
  readonly id: DriverId;
  /** 이 컴퓨터에서 이 드라이버를 쓸 수 있는지. 아무것도 바꾸지 않는다. */
  probe(): Promise<DriverProbe>;
  /** 한 번만 하면 되는 준비 (이미지 빌드, 게스트 이미지·QEMU 내려받기와 무결성 검사) */
  prepare(onProgress?: ProgressListener): Promise<void>;
  up(onProgress?: ProgressListener): Promise<void>;
  down(): Promise<void>;
  status(): Promise<RuntimeStatus>;
  endpoints(): Promise<RuntimeEndpoints>;
  /**
   * 안드로이드 root 셸에서 명령 하나를 실행한다. 호출하는 쪽은 고정된 명령 문자열만 넘긴다
   * (사용자 입력을 끼워 넣지 않는다). 화면(renderer)과 MCP 에는 이 메서드를 노출하지 않는다.
   */
  android(shellCommand: string): Promise<CaptureResult>;
  /** 사용자가 직접 받은 APK 설치. 여러 파일이면 분할 APK */
  installApk(
    files: readonly string[],
    onProgress?: ProgressListener
  ): Promise<void>;
  logs(source: LogSource, signal: AbortSignal): AsyncIterable<string>;
  backup(file: string, onProgress?: ProgressListener): Promise<void>;
  restore(file: string, onProgress?: ProgressListener): Promise<void>;
  openAdb(): Promise<AdbLease>;
}

/** 쓸 수 있는 드라이버를 고른다: direct 가 되면 direct, 아니면 vm. 둘 다 안 되면 두 결과를 함께 돌려준다. */
export interface DriverSelector {
  select(): Promise<{ driver: RuntimeDriver | null; probes: DriverProbe[] }>;
}
