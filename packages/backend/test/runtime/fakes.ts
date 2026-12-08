// 가짜 드라이버·고르기·내려받기·화면. 진짜 docker·QEMU·scrcpy 를 부르지 않는다.
import type {
  AdbLease,
  InstallApkOptions,
  KakaoApkPlan,
  KakaoInstallResult,
  ArtifactSpec,
  ArtifactState,
  ArtifactStore,
  DriverProbe,
  DriverSelector,
  LogSource,
  Progress,
  ProgressListener,
  RuntimeDriver,
  RuntimeStatus,
  ScreenSession,
  ScreenViewer,
} from '@iris-box/core';

export function status(over: Partial<RuntimeStatus> = {}): RuntimeStatus {
  return {
    driver: 'direct',
    phase: 'stopped',
    android: { booted: false },
    kakaoTalk: { installed: false, loggedIn: 'unknown' },
    irisEx: { reachable: false },
    ...over,
  };
}

export const READY = status({
  phase: 'ready',
  android: { booted: true },
  irisEx: { reachable: true, version: '0.1.0', realtimeMode: 'inotify' },
});

export interface FakeDriver extends RuntimeDriver {
  current: RuntimeStatus;
  calls: string[];
  /** 단계마다 낼 진행 */
  steps: { prepare: Progress[]; up: Progress[]; install: Progress[] };
  fail: Partial<
    Record<'prepare' | 'up' | 'down' | 'install' | 'inspect' | 'logs', unknown>
  >;
  /** inspectApk·installApk 가 돌려줄 계획 */
  plan: KakaoApkPlan;
  /** 이 차례만큼 installApk 가 needsReinstall 을 돌려준다 (reinstall 이 아니면) */
  needsReinstall: 'downgrade' | 'signature' | null;
  /** installApk 가 받은 options */
  installOptions: (InstallApkOptions | undefined)[];
  logLines: string[];
  installed: (readonly string[])[];
  /** up 을 붙잡아 둔다 (진행 중에 또 부르는 경우) */
  hold?: Promise<void>;
  /** 로그가 끝나지 않고 기다린다 (구독 해지 확인) */
  logsHold?: Promise<void>;
  logSignal?: AbortSignal;
  /** logsHold 가 풀린 뒤 던질 것 (해지한 뒤의 오류는 화면에 가지 않는다) */
  failAfterHold?: unknown;
}

export function fakeDriver(initial = status()): FakeDriver {
  const driver: FakeDriver = {
    id: 'direct',
    current: initial,
    calls: [],
    steps: {
      prepare: [{ step: 'build-image', message: '이미지 만드는 중' }],
      up: [
        { step: 'boot-container', message: '컨테이너 시작 중', fraction: 0.5 },
        { step: 'boot-android', message: '안드로이드 부팅 중', fraction: 1 },
      ],
      install: [{ step: 'install-apk', message: '설치 중' }],
    },
    fail: {},
    logLines: [],
    installed: [],
    plan: {
      format: 'apk',
      file: { versionName: '25.1.0', versionCode: 2 },
      installed: null,
      change: 'install',
      parts: ['base.apk'],
      skipped: [],
    },
    needsReinstall: null,
    installOptions: [],
    async probe(): Promise<DriverProbe> {
      return { driver: 'direct', usable: true, checks: [] };
    },
    async prepare(onProgress?: ProgressListener) {
      driver.calls.push('prepare');
      for (const p of driver.steps.prepare) onProgress?.(p);
      if (driver.fail.prepare) throw driver.fail.prepare;
    },
    async up(onProgress?: ProgressListener) {
      driver.calls.push('up');
      await driver.hold;
      for (const p of driver.steps.up) onProgress?.(p);
      if (driver.fail.up) throw driver.fail.up;
      driver.current = READY;
    },
    async down() {
      driver.calls.push('down');
      if (driver.fail.down) throw driver.fail.down;
      driver.current = status();
    },
    async status() {
      driver.calls.push('status');
      return driver.current;
    },
    async endpoints() {
      return { irisUrl: 'http://127.0.0.1:3000' };
    },
    async android() {
      throw new Error('시험에서 android 셸을 부르지 않는다');
    },
    async inspectApk(files: readonly string[]) {
      driver.calls.push('inspectApk');
      if (driver.fail.inspect) throw driver.fail.inspect;
      return { ...driver.plan, parts: files.map((f) => f.split('/').at(-1)!) };
    },
    async installApk(
      files: readonly string[],
      onProgress?: ProgressListener,
      options?: InstallApkOptions
    ): Promise<KakaoInstallResult> {
      driver.calls.push('installApk');
      driver.installOptions.push(options);
      for (const p of driver.steps.install) onProgress?.(p);
      if (driver.fail.install) throw driver.fail.install;
      const reason = driver.needsReinstall;
      if (reason && !options?.reinstall)
        return { result: 'needsReinstall', reason, plan: driver.plan };
      driver.installed.push(files);
      driver.current = {
        ...driver.current,
        kakaoTalk: { installed: true, version: '25.1.0', loggedIn: false },
      };
      return {
        result: reason ? 'reinstalled' : 'installed',
        plan: driver.plan,
      };
    },
    async *logs(source: LogSource, signal: AbortSignal) {
      driver.calls.push(`logs:${source}`);
      driver.logSignal = signal;
      if (driver.fail.logs) throw driver.fail.logs;
      for (const line of driver.logLines) {
        yield line;
        await driver.logsHold;
        if (driver.failAfterHold) throw driver.failAfterHold;
      }
    },
    async backup() {},
    async restore() {},
    async openAdb(): Promise<AdbLease> {
      return { host: '127.0.0.1', port: 5555, close: async () => {} };
    },
  };
  return driver;
}

export function fakeSelector(driver: RuntimeDriver | null): DriverSelector & {
  selects: number;
} {
  const probes: DriverProbe[] = [
    {
      driver: 'direct',
      usable: driver !== null,
      checks: [{ level: driver ? 'ok' : 'fail', title: 'binder' }],
    },
    {
      driver: 'vm',
      usable: false,
      checks: [{ level: 'fail', title: '가속', detail: 'KVM 없음' }],
      accelerator: 'tcg',
    },
  ];
  const selector = {
    selects: 0,
    async select() {
      selector.selects += 1;
      return { driver, probes };
    },
  };
  return selector;
}

export function spec(id: ArtifactSpec['id'], version = '1.0.0'): ArtifactSpec {
  return {
    id,
    version,
    platform: 'any',
    arch: 'any',
    url: `https://example.invalid/${id}`,
    sha256: '0'.repeat(64),
    bytes: 1000,
    license: 'Apache-2.0',
    sourceUrl: `https://example.invalid/${id}/source`,
    notice: `${id} 고지`,
  };
}

export function fakeArtifacts(
  specs: ArtifactSpec[] = [],
  states: Record<string, ArtifactState> = {}
): ArtifactStore & { installs: string[]; fail?: unknown } {
  const store = {
    installs: [] as string[],
    fail: undefined as unknown,
    required: () => specs,
    async state(id: ArtifactSpec['id']): Promise<ArtifactState> {
      return states[id] ?? { id, installed: false };
    },
    async install(
      item: ArtifactSpec,
      onProgress?: (received: number, total: number) => void
    ): Promise<ArtifactState> {
      store.installs.push(item.id);
      if (store.fail) throw store.fail;
      onProgress?.(500, 1000);
      onProgress?.(2000, 1000);
      onProgress?.(0, 0);
      states[item.id] = {
        id: item.id,
        installed: true,
        version: item.version,
      };
      return states[item.id] as ArtifactState;
    },
    async remove() {},
  };
  return store;
}

export interface FakeScreen extends ScreenViewer {
  opens: number;
  closes: number;
  /** 사용자가 scrcpy 창을 닫음 */
  closeWindow(error?: unknown): void;
}

export function fakeScreen(available = true): FakeScreen {
  let finish: (error?: unknown) => void = () => {};
  const screen: FakeScreen = {
    opens: 0,
    closes: 0,
    closeWindow: (error) => finish(error),
    available: async () => available,
    async open(driver: RuntimeDriver): Promise<ScreenSession> {
      if (!available) {
        const { IrisBoxError } = await import('@iris-box/core');
        throw new IrisBoxError('host', 'scrcpy를 찾지 못했습니다.');
      }
      await driver.openAdb();
      screen.opens += 1;
      const closed = new Promise<void>((resolve, reject) => {
        finish = (error) => (error ? reject(error) : resolve());
      });
      return {
        pid: 4321,
        closed,
        close: async () => {
          screen.closes += 1;
          finish();
        },
      };
    },
  };
  return screen;
}
