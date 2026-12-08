// runtime.* 의 일: 드라이버 고르기, 상태, 켜기·끄기, 카카오톡 설치, 화면(scrcpy), 로그.
// 드라이버는 인터페이스의 좁은 부분(probe·prepare·up·down·status·installApk·logs, 화면은 ScreenViewer 가 openAdb)만 쓴다 —
// WP-02 가 드라이버를 옮기며 모양을 바꿔도 여기는 덜 흔들리게 (docs/WORK-BREAKDOWN.md WP-08 "위험").
//
// 지키는 것
// - 켜기·끄기·설치는 한 번에 하나. 진행 중에 또 부르면 runtime 오류로 바로 답한다.
// - 실패한 단계에서 멈추고 상태를 error + 한 줄 메시지로 바꿔 runtime.statusChanged 로 알린다.
//   한 줄은 IrisBoxError 의 문구이거나(첫 줄만) 정해진 문구다. 그 밖의 오류 글·경로·스택은 백엔드 로그에만 남는다.
// - 카카오톡 APK 는 main 이 알려 준 표(grant)에 있는 것만. 표에 없는 값은 denied.
// - android 셸·adb 포트는 화면으로 가지 않는다.
import type { EventPayload, MethodOutput } from '@iris-box/contract';
import {
  DRIVER_IDS,
  IrisBoxError,
  type AcceleratorStatus,
  type ControlChannelStatus,
  type EnableAcceleratorResult,
  isIrisBoxError,
  type KakaoInstallResult,
  type ArtifactStore,
  type DriverId,
  type DriverSelector,
  type LogSource,
  type Progress,
  type RuntimeDriver,
  type RuntimeStatus,
  type ScreenSession,
  type ScreenViewer,
} from '@iris-box/core';
import { Observable } from 'rxjs';
import type { EventBus } from '../events/event-bus.ts';
import { SHUTDOWN_ORDER, type Lifecycle } from '../lifecycle/lifecycle.ts';
import type { SourceLogger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import { notImplemented } from '../transport/errors.ts';
import { noApkGrants, type ApkGrants } from './grants.ts';
import {
  IRIS_UPDATE_MESSAGES,
  IrisUpdates,
  type IrisExUpdateState,
  type IrisUpdateDeps,
} from './iris-updates.ts';

/**
 * 이 앱이 띄우는 인스턴스의 설정과 접속 토큰. 데스크톱은 설정을 <설정 폴더>/.env(토큰 없음)에, 토큰을 SecretStore 에 둔다
 * (apps/desktop 의 backend-host). 드라이버는 그 토큰을 받아 안드로이드에 넣는다.
 */
export interface LocalInstance {
  /** 설정이 없으면 만들고, 토큰이 없으면 만들어 둔다. 접속 토큰을 돌려준다 */
  ensure(): Promise<string>;
}

/** 켠 인스턴스의 Iris-EX 를 'local' 접속 정보로 등록한다 (iris 영역의 IrisService) */
export interface LocalRegistrar {
  registerLocal(url: string, token: string): Promise<void>;
}

/**
 * vm 드라이버의 가상화 가속 (core 의 createAcceleratorControl). status 는 부를 때마다 새로 묻는다 —
 * 컴퓨터를 다시 시작한 뒤 화면이 다시 물으면 바뀐 상태를 받는다.
 */
export interface AcceleratorControl {
  status(): Promise<AcceleratorStatus>;
  /** Windows 는 UAC 창이 뜬다. 화면에서 누른 뒤에만 부른다 */
  enable(): Promise<EnableAcceleratorResult>;
}

/**
 * vm 드라이버의 제어 채널 허용 (core 의 createControlChannelControl). Windows 는 인증 없는 127.0.0.1 TCP 로 VM 을 다뤄야 해서
 * 사용자가 허용해야 vm 방식이 켜진다. 허용은 이 앱의 설정 파일(<설정 폴더>/.env)에 남는다.
 */
export interface ControlChannelControl {
  status(): Promise<ControlChannelStatus>;
  /** 화면에서 사용자가 고른 뒤에만 부른다 */
  set(allowed: boolean): Promise<ControlChannelStatus>;
}

export interface RuntimeDeps {
  selector: DriverSelector;
  artifacts: ArtifactStore;
  screen: ScreenViewer;
  /** main 이 알려 준 APK 경로의 표. 기본: 아무 표도 모름 (설치는 모두 denied) */
  apkGrants?: ApkGrants;
  /**
   * 백엔드가 끝날 때 안드로이드도 끌지. 기본은 끄지 않는다 — "끄기 전에 한 번 묻는다"(docs/ARCHITECTURE.md "수명 주기")는
   * main·화면의 일이고, 그 답을 여기로 넘긴다.
   */
  stopOnShutdown?: () => boolean | Promise<boolean>;
  /** 없으면 설정 파일을 만들지 않고 'local' 접속 정보도 등록하지 않는다 (설정은 CLI 의 init 이 만든 것을 쓴다) */
  instance?: LocalInstance;
  /** 없으면 runtime.accelerator · runtime.enableAccelerator 는 "아직 만들지 않은 기능" */
  accelerator?: AcceleratorControl;
  /** 없으면 runtime.controlChannel · runtime.setControlChannel 은 "아직 만들지 않은 기능" */
  controlChannel?: ControlChannelControl;
  /** 없으면 Iris-EX 업데이트(runtime.irisExUpdate 등)는 "아직 만들지 않은 기능"이고, 시작할 때 새 판을 묻지 않는다 */
  irisUpdates?: IrisUpdateDeps;
}

/** 로그 한 줄의 최대 글자 수 (화면으로 가는 값) */
export const MAX_LOG_LINE_CHARS = 2000;
/** 끝낼 때 안드로이드를 끄는 데 기다리는 시간 (VM 은 정상 종료에 30초까지 쓴다) */
export const RUNTIME_SHUTDOWN_TIMEOUT_MS = 60_000;

export const RUNTIME_MESSAGES = {
  noDriver:
    '이 컴퓨터에서 안드로이드를 실행할 방법을 찾지 못했습니다. 점검 결과를 확인해 주세요.',
  busy: '다른 작업이 진행 중입니다. 완료된 뒤 다시 시도해 주세요.',
  upFailed: (step: string) =>
    `안드로이드를 시작하지 못했습니다 (단계: ${step}). 로그를 확인해 주세요.`,
  downFailed: '안드로이드를 중지하지 못했습니다. 로그를 확인해 주세요.',
  notReady: '안드로이드가 실행 중일 때만 할 수 있습니다.',
  denied: '선택한 파일이 아닙니다. 파일을 다시 선택해 주세요.',
  installFailed: '카카오톡을 설치하지 못했습니다. 로그를 확인해 주세요.',
  inspectFailed: '설치 파일을 확인하지 못했습니다. 로그를 확인해 주세요.',
  closing: '앱을 종료하는 중입니다.',
  driverUnusable: (driver: string) =>
    `이 컴퓨터에서는 ${driver} 방식을 사용할 수 없습니다. 점검 결과를 확인해 주세요.`,
  switchBusy: (driver: string) =>
    `현재 ${driver} 방식으로 실행 중입니다. 중지한 뒤 실행 방식을 변경해 주세요.`,
} as const;

/** 이 상태에서만 다른 드라이버로 바꿀 수 있다 (켜져 있거나 켜고 끄는 중이면 안 된다) */
const SWITCHABLE: ReadonlySet<RuntimeStatus['phase']> = new Set([
  'absent',
  'stopped',
  'error',
]);

const firstLine = (text: string) => text.split('\n', 1)[0] as string;

/** 사용자에게 보여 줄 한 줄. IrisBoxError 가 아니면 정해진 문구 */
function oneLine(error: unknown, fallback: string): string {
  return isIrisBoxError(error) ? firstLine(error.message) : fallback;
}

/** 설치 오류: 파일 문제(input — 카카오톡이 아님, 암호화됨 …)는 그대로, 나머지는 runtime 한 줄로 */
function installError(error: unknown, fallback: string): IrisBoxError {
  return new IrisBoxError(
    isIrisBoxError(error) && error.code === 'input' ? 'input' : 'runtime',
    oneLine(error, fallback)
  );
}

export class RuntimeService {
  private readonly deps: RuntimeDeps;
  private readonly events: EventBus;
  private readonly log: SourceLogger;
  private readonly redactor: Redactor;
  private readonly lifecycle: Lifecycle;
  private chosen: RuntimeDriver | undefined;
  /** 드라이버 고르기를 줄 세운다 */
  private selecting: Promise<void> = Promise.resolve();
  private last: RuntimeStatus | undefined;
  /** 진행 중인 켜기·끄기·설치. 끝낼 때 이것이 끝나기를 기다린 뒤 끈다 */
  private running: Promise<void> | undefined;
  /** 여는 중인 화면 (겹친 열기는 같은 것을 기다린다) */
  private opening: Promise<ScreenSession> | undefined;
  private session: ScreenSession | undefined;
  private readonly registrar: LocalRegistrar | undefined;
  private configuring: Promise<void> | undefined;
  /** 진행 중인 가속 켜기 (UAC 창을 두 번 띄우지 않는다) */
  private enabling: Promise<EnableAcceleratorResult> | undefined;
  private readonly iris: IrisUpdates | undefined;

  constructor(
    deps: RuntimeDeps,
    events: EventBus,
    log: SourceLogger,
    redactor: Redactor,
    lifecycle: Lifecycle,
    registrar?: LocalRegistrar
  ) {
    this.deps = deps;
    this.registrar = registrar;
    this.events = events;
    this.log = log;
    this.redactor = redactor;
    this.lifecycle = lifecycle;
    this.iris =
      deps.irisUpdates &&
      new IrisUpdates(
        deps.irisUpdates,
        events,
        log,
        () => this.last?.irisEx.version
      );
    lifecycle.onShutdown({
      name: 'screen',
      order: SHUTDOWN_ORDER.screen,
      run: () => this.closeScreen(),
    });
    lifecycle.onShutdown({
      name: 'runtime',
      order: SHUTDOWN_ORDER.runtime,
      timeoutMs: RUNTIME_SHUTDOWN_TIMEOUT_MS,
      run: () => this.stopOnShutdown(),
    });
  }

  async probe(): Promise<MethodOutput<'runtime.probe'>> {
    const { driver, probes } = await this.deps.selector.select();
    this.chosen ??= driver ?? undefined;
    return { selected: driver?.id ?? null, probes };
  }

  /**
   * 쓸 드라이버. prefer(runtime.up 의 driver)를 주면 그것으로 — 다른 드라이버가 켜져 있으면(백엔드가 다시 떠서 기억이 없어도)
   * 끈 뒤에만 바꾼다. 고르기는 한 번에 하나씩 한다(status 의 자동 고르기와 up 의 고르기가 엇갈려 덮어쓰지 않게).
   * 고른 것은 이 백엔드가 떠 있는 동안만 기억한다 (다시 뜨면 자동 고르기)
   * configure: 설정 파일·접속 토큰을 마련할지. 상태 묻기(status)는 마련하지 않는다 — 읽기만 하는 질문이 비밀값을 만들지 않게
   */
  private async driver(
    prefer?: DriverId,
    configure = true
  ): Promise<RuntimeDriver> {
    const next = this.selecting.then(() => this.pick(prefer));
    this.selecting = next.then(
      () => {},
      () => {}
    );
    const driver = await next;
    if (!configure) return driver;
    // 드라이버의 켜기·설치·로그는 설정 파일을 읽는다. 처음 쓰기 전에 한 번 마련한다
    // 겹친 호출은 같은 마련을 기다린다 (토큰을 두 번 만들지 않게). 실패하면 다음 호출이 다시 해 본다
    this.configuring ??= this.configure().catch((error: unknown) => {
      this.configuring = undefined;
      throw error;
    });
    await this.configuring;
    return driver;
  }

  private async pick(prefer?: DriverId): Promise<RuntimeDriver> {
    if (this.chosen && (!prefer || this.chosen.id === prefer)) {
      return this.chosen;
    }
    if (prefer) await this.ensureOthersStopped(prefer);
    const { driver } = await this.deps.selector.select(prefer);
    if (!driver) {
      throw new IrisBoxError(
        'host',
        prefer
          ? RUNTIME_MESSAGES.driverUnusable(prefer)
          : RUNTIME_MESSAGES.noDriver
      );
    }
    this.chosen = driver;
    return driver;
  }

  private async configure(): Promise<void> {
    const token = await this.deps.instance?.ensure();
    // 드라이버의 출력·오류에 섞여도 로그에서 가려지게
    if (token) this.redactor.remember(token);
  }

  /**
   * 켜진 인스턴스의 Iris-EX 를 'local' 접속 정보로 등록한다. 실패해도 켜기는 성공이다
   * (예: 이 컴퓨터에서 비밀값을 암호화해 둘 수 없음) — 원인은 로그에, 접속 정보는 사용자가 따로 넣을 수 있다.
   */
  private async registerLocal(driver: RuntimeDriver): Promise<void> {
    const { instance } = this.deps;
    if (!instance || !this.registrar) return;
    try {
      // ensure 는 같은 토큰을 돌려준다(이미 있으면 그대로). 그래도 받은 값은 가림에 등록한다
      const token = await instance.ensure();
      this.redactor.remember(token);
      const { irisUrl } = await driver.endpoints();
      await this.registrar.registerLocal(irisUrl, token);
    } catch (error) {
      this.log.warn('이 컴퓨터의 Iris-EX를 연결 정보로 등록하지 못했습니다', {
        error,
      });
    }
  }

  /** prefer 가 아닌 드라이버가 켜져 있거나 켜고 끄는 중이면 거절한다 */
  private async ensureOthersStopped(prefer: DriverId): Promise<void> {
    for (const id of DRIVER_IDS) {
      if (id === prefer) continue;
      const other =
        this.chosen?.id === id
          ? this.chosen
          : (await this.deps.selector.select(id)).driver;
      if (!other) continue;
      const now = await other.status();
      if (!SWITCHABLE.has(now.phase)) {
        throw new IrisBoxError('runtime', RUNTIME_MESSAGES.switchBusy(id));
      }
    }
  }

  /** 상태를 기억하고, 바뀌었으면 runtime.statusChanged 로 알린다 */
  private remember(status: RuntimeStatus): RuntimeStatus {
    const before = this.last;
    if (JSON.stringify(status) !== JSON.stringify(before)) {
      this.events.publish('runtime.statusChanged', status, { retain: true });
    }
    this.last = status;
    // 실행 중인 Iris-EX 의 판이 바뀌면(켜짐·꺼짐·업데이트 적용) 업데이트 상태도 다시 알린다
    if (this.iris && status.irisEx.version !== before?.irisEx.version)
      void this.iris.publish().catch(() => {});
    return status;
  }

  async status(): Promise<RuntimeStatus> {
    // 켜기·끄기·설치 중에는 이 서비스가 정한 상태(starting·stopping)를 드라이버의 중간 상태로 덮지 않는다
    if (this.running && this.last) return this.last;
    // 설정·토큰을 마련하지 않는다. 드라이버는 켜져 있는지를 토큰 없이 보고, 켜져 있을 때만(이미 켠 적이 있어 토큰이 있을 때) 읽는다
    const driver = await this.driver(undefined, false);
    return this.remember(await driver.status());
  }

  /** 지금 상태의 phase 만 바꾼 것 (켜는 중·끄는 중·실패) */
  private withPhase(
    base: RuntimeStatus,
    phase: RuntimeStatus['phase'],
    message?: string
  ): RuntimeStatus {
    const next: RuntimeStatus = { ...base, phase };
    delete next.message;
    if (message !== undefined) next.message = message;
    return this.remember(next);
  }

  private progress(progress: Progress): void {
    this.events.publish('runtime.progress', progress);
  }

  /** 한 번에 하나만 */
  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.lifecycle.closing) {
      throw new IrisBoxError('runtime', RUNTIME_MESSAGES.closing);
    }
    if (this.running) throw new IrisBoxError('runtime', RUNTIME_MESSAGES.busy);
    const run = work();
    this.running = run.then(
      () => {},
      () => {}
    );
    try {
      return await run;
    } finally {
      this.running = undefined;
    }
  }

  up(prefer?: DriverId): Promise<RuntimeStatus> {
    return this.exclusive(() => this.start(prefer));
  }

  /** 켜기 (exclusive 안에서) */
  private async start(prefer?: DriverId): Promise<RuntimeStatus> {
    const driver = await this.driver(prefer);
    const before = this.remember(await driver.status());
    if (before.phase === 'ready') {
      await this.registerLocal(driver);
      return before;
    }
    let step = 'download';
    const onProgress = (progress: Progress) => {
      step = progress.step;
      this.progress(progress);
    };
    try {
      this.withPhase(before, 'starting');
      // Iris-EX 새 판 확인 (자동이면 여기서 받는다 — 아래 prepare 가 그 판을 넣는다). 실패해도 지금 판으로 켠다
      await this.iris?.beforeStart();
      await this.download(onProgress);
      step = 'prepare';
      await driver.prepare(onProgress);
      step = 'up';
      await driver.up(onProgress);
    } catch (error) {
      this.log.error('안드로이드를 시작하지 못했습니다', { step, error });
      return this.withPhase(
        before,
        'error',
        oneLine(error, RUNTIME_MESSAGES.upFailed(step))
      );
    }
    await this.registerLocal(driver);
    try {
      return this.remember(await driver.status());
    } catch (error) {
      // 켠 뒤 상태를 읽지 못해도 starting 에 머물지 않게 error 로 알린다
      this.log.error('안드로이드를 시작한 뒤 상태를 읽지 못했습니다', {
        error,
      });
      return this.withPhase(
        before,
        'error',
        oneLine(error, RUNTIME_MESSAGES.upFailed('status'))
      );
    }
  }

  /** 아직 받지 않은 것을 받는다 (처음 실행 화면이 동의를 받은 뒤에만 up 을 부른다) */
  private async download(onProgress: (progress: Progress) => void) {
    const { artifacts } = this.deps;
    for (const spec of artifacts.required()) {
      const state = await artifacts.state(spec.id);
      if (state.installed && state.version === spec.version) continue;
      const step = `download-${spec.id}`;
      onProgress({ step, message: `${spec.id} 다운로드 중`, fraction: 0 });
      await artifacts.install(spec, (received, total) =>
        onProgress({
          step,
          message: `${spec.id} 다운로드 중`,
          fraction: total > 0 ? Math.min(1, received / total) : 0,
        })
      );
    }
  }

  down(): Promise<RuntimeStatus> {
    return this.exclusive(() => this.stop());
  }

  /** 끄기 (exclusive 안에서) */
  private async stop(): Promise<RuntimeStatus> {
    const driver = await this.driver();
    const before = this.remember(await driver.status());
    if (before.phase === 'absent' || before.phase === 'stopped') {
      return before;
    }
    try {
      this.withPhase(before, 'stopping');
      await this.closeScreen();
      await driver.down();
      return this.remember(await driver.status());
    } catch (error) {
      this.log.error('안드로이드를 중지하지 못했습니다', { error });
      return this.withPhase(
        before,
        'error',
        oneLine(error, RUNTIME_MESSAGES.downFailed)
      );
    }
  }

  /** 끄고 다시 켠다. 끄지 못했으면 켜지 않고 그 상태(error)를 돌려준다 */
  restart(): Promise<RuntimeStatus> {
    return this.exclusive(() => this.restartNow());
  }

  private async restartNow(): Promise<RuntimeStatus> {
    const stopped = await this.stop();
    if (stopped.phase === 'error') return stopped;
    return this.start();
  }

  private requireIris(method: string): IrisUpdates {
    if (!this.iris) throw notImplemented(method);
    return this.iris;
  }

  /** Iris-EX 업데이트 상태. refresh 면 바로 다시 확인한다 */
  irisExUpdate(refresh = false): Promise<IrisExUpdateState> {
    return this.requireIris('runtime.irisExUpdate').refresh(refresh);
  }

  setIrisExUpdateMode(mode: 'notify' | 'auto'): Promise<IrisExUpdateState> {
    return this.requireIris('runtime.setIrisExUpdateMode').setMode(mode);
  }

  /**
   * 그 판을 받아 둔다. 안드로이드가 켜져 있으면(또는 켜는 중·오류) 다시 시작해 바로 적용한다 — 컨테이너 안의 APK 만 바꾸지 않는
   * 까닭은 docs/ARCHITECTURE.md "갱신". 켜기·끄기와 한 줄로 세운다
   */
  updateIrisEx(version: string): Promise<IrisExUpdateState> {
    const iris = this.requireIris('runtime.updateIrisEx');
    return this.exclusive(async () => {
      await iris.install(version);
      const driver = await this.driver();
      const now = this.remember(await driver.status());
      if (now.phase !== 'absent' && now.phase !== 'stopped') {
        // 받기는 됐어도 다시 시작이 실패하면 성공으로 돌려주지 않는다 (상태의 오류 한 줄은 런타임 상태에 이미 실렸다)
        const after = await this.restartNow();
        if (after.phase === 'error')
          throw new IrisBoxError('runtime', IRIS_UPDATE_MESSAGES.restartFailed);
      }
      return iris.snapshot();
    });
  }

  /** 고른 설치 파일로 무엇이 바뀌는지. 표는 지우지 않는다 (사용자가 본 뒤 같은 표로 설치한다) */
  inspectKakaoTalk(
    grants: readonly string[]
  ): Promise<MethodOutput<'runtime.inspectKakaoTalk'>> {
    return this.exclusive(async () => {
      const driver = await this.driver();
      const files = await this.grantedApks(driver, grants);
      try {
        return await driver.inspectApk(files);
      } catch (error) {
        throw installError(error, RUNTIME_MESSAGES.inspectFailed);
      }
    });
  }

  /**
   * 설치·버전 바꾸기. 지우고 다시 설치해야 하는데 reinstall 이 아니면(needsReinstall) 표를 남겨 둔다 —
   * 사용자가 "데이터가 지워진다"를 확인한 뒤 같은 표로 다시 부른다. 그 밖에는(성공·실패) 쓴 표를 지운다.
   */
  installKakaoTalk(
    grants: readonly string[],
    reinstall = false
  ): Promise<MethodOutput<'runtime.installKakaoTalk'>> {
    return this.exclusive(async () => {
      const driver = await this.driver();
      const files = await this.grantedApks(driver, grants);
      let outcome: KakaoInstallResult;
      try {
        outcome = await driver.installApk(
          files,
          (progress) => {
            this.progress(progress);
          },
          { reinstall }
        );
      } catch (error) {
        this.apkGrants.take(grants);
        this.log.error('카카오톡을 설치하지 못했습니다', { error });
        throw installError(error, RUNTIME_MESSAGES.installFailed);
      }
      if (outcome.result !== 'needsReinstall') this.apkGrants.take(grants);
      return {
        ...outcome,
        status: this.remember(await driver.status()),
      };
    });
  }

  /** 표를 받는 곳. 아직 없으면(데스크톱 연결 전, headless) 모든 표를 모른다 */
  private get apkGrants(): ApkGrants {
    return this.deps.apkGrants ?? noApkGrants;
  }

  /**
   * 켜져 있을 때만 표를 경로로 바꾼다 (꺼져 있어 못 한 설치 때문에 사용자가 파일을 다시 고르지 않게).
   * 표는 아직 지우지 않는다 (peek) — 지우는 것은 설치를 마친 뒤
   */
  private async grantedApks(
    driver: RuntimeDriver,
    grants: readonly string[]
  ): Promise<string[]> {
    const before = this.remember(await driver.status());
    if (before.phase !== 'ready') {
      throw new IrisBoxError('runtime', RUNTIME_MESSAGES.notReady);
    }
    const files = this.apkGrants.peek(grants);
    if (!files) throw new IrisBoxError('denied', RUNTIME_MESSAGES.denied);
    return files;
  }

  async artifacts(): Promise<MethodOutput<'runtime.artifacts'>> {
    const { artifacts } = this.deps;
    const list = await Promise.all(
      artifacts.required().map(async (spec) => {
        const state = await artifacts.state(spec.id);
        return {
          id: spec.id,
          version: spec.version,
          bytes: spec.bytes,
          license: spec.license,
          sourceUrl: spec.sourceUrl,
          notice: spec.notice,
          installed: state.installed && state.version === spec.version,
        };
      })
    );
    return { artifacts: list };
  }

  async accelerator(): Promise<MethodOutput<'runtime.accelerator'>> {
    const control = this.deps.accelerator;
    if (!control) throw notImplemented('runtime.accelerator');
    return control.status();
  }

  /** 겹쳐 누르면 같은 켜기를 기다린다. 끝나면(성공·실패) 로그에 한 줄 */
  async enableAccelerator(): Promise<
    MethodOutput<'runtime.enableAccelerator'>
  > {
    const control = this.deps.accelerator;
    if (!control) throw notImplemented('runtime.enableAccelerator');
    if (!this.enabling) {
      this.log.info('가속 켜기를 요청합니다 (Windows는 UAC 창)');
      this.enabling = control
        .enable()
        .then(
          (result) => {
            this.log.info('가속 켜기가 끝났습니다', { ...result });
            return result;
          },
          (error: unknown) => {
            this.log.warn('가속을 켜지 못했습니다', {
              error: oneLine(error, String(error)),
            });
            throw error;
          }
        )
        .finally(() => {
          this.enabling = undefined;
        });
    }
    return this.enabling;
  }

  async controlChannel(): Promise<MethodOutput<'runtime.controlChannel'>> {
    const control = this.deps.controlChannel;
    if (!control) throw notImplemented('runtime.controlChannel');
    return control.status();
  }

  /**
   * 제어 채널 허용을 바꾼다. 켜기·끄기·설치와 한 줄로 세운다 — 켜는 도중에 허용을 끄면 그 VM 을 다루지 못하게 된다
   * (드라이버도 켜져 있는 VM 이면 끄기를 거절한다)
   */
  async setControlChannel(
    allowed: boolean
  ): Promise<MethodOutput<'runtime.setControlChannel'>> {
    const control = this.deps.controlChannel;
    if (!control) throw notImplemented('runtime.setControlChannel');
    return this.exclusive(async () => {
      const result = await control.set(allowed);
      this.log.info('vm 제어 채널 허용을 변경했습니다', {
        allowed: result.allowed,
      });
      return result;
    });
  }

  async openScreen(): Promise<MethodOutput<'runtime.openScreen'>> {
    if (this.lifecycle.closing) return { opened: false };
    if (this.session) return { opened: true };
    // 이미 여는 중이면 그것을 기다린다 (scrcpy 를 두 번 띄우지 않는다)
    this.opening ??= this.startScreen().finally(() => {
      this.opening = undefined;
    });
    await this.opening;
    return { opened: true };
  }

  private async startScreen(): Promise<ScreenSession> {
    const driver = await this.driver();
    const status = this.remember(await driver.status());
    if (status.phase !== 'ready') {
      throw new IrisBoxError('runtime', RUNTIME_MESSAGES.notReady);
    }
    const session = await this.deps.screen.open(driver);
    // 여는 사이에 끝내기가 시작됐으면 바로 닫는다
    if (this.lifecycle.closing) {
      await session.close();
      return session;
    }
    this.session = session;
    const forget = () => {
      if (this.session === session) this.session = undefined;
    };
    session.closed.then(forget, (error: unknown) => {
      this.log.warn('화면 보기가 끝났습니다', { error });
      forget();
    });
    return session;
  }

  private async closeScreen(): Promise<void> {
    // 여는 중이면 다 열린 뒤에 닫는다
    if (this.opening) await Promise.allSettled([this.opening]);
    const session = this.session;
    this.session = undefined;
    await session?.close();
  }

  /**
   * 진행 중인 켜기를 기다리지 않고 안드로이드를 중지한다 (트레이의 "안드로이드 중지").
   * 첫 부팅은 안드로이드를 기다리는 데 수십 분이 걸리고, 그동안 runtime.down 은 "다른 작업이 진행 중"으로 거절된다.
   * 진행 중인 일이 없으면 runtime.down 과 같다.
   */
  async stopNow(): Promise<void> {
    if (!this.running) {
      await this.down();
      return;
    }
    this.log.info('진행 중인 작업을 기다리지 않고 안드로이드를 중지합니다');
    await this.downDuring();
  }

  /**
   * 진행 중인 일과 겹쳐 드라이버의 down 을 부른다. vm 드라이버는 안드로이드를 기다리는 동안 작업 잠금을 풀어 두므로
   * 그사이에도 끌 수 있다(켜기는 "VM 이 꺼졌습니다"로 끝난다). 잠금을 쥔 단계(준비·VM 켜기·설치)라 거절되면
   * 그 일이 끝난 뒤 한 번 더 시도한다.
   */
  private async downDuring(): Promise<void> {
    const driver = this.chosen;
    if (!driver) return;
    try {
      await driver.down();
    } catch (error) {
      this.log.warn('진행 중인 작업 때문에 중지를 미룹니다', { error });
      await this.running;
      await driver.down();
    }
  }

  private async stopOnShutdown(): Promise<void> {
    const stop = (await this.deps.stopOnShutdown?.()) ?? false;
    if (!stop) return;
    // 진행 중인 켜기(첫 부팅은 수십 분)를 기다리지 않는다 — 기다리면 끝내기의 시간 제한에 걸려 VM 이 남는다
    await this.downDuring();
  }

  /** 드라이버의 로그를 줄마다. 비밀값은 가리고 길이는 자른다. 구독이 끊기면 읽기를 멈춘다 */
  logs(source: LogSource): Observable<EventPayload<'runtime.log'>> {
    return new Observable((subscriber) => {
      const abort = new AbortController();
      void (async () => {
        const driver = await this.driver();
        for await (const line of driver.logs(source, abort.signal)) {
          if (abort.signal.aborted) return;
          subscriber.next({
            line: this.redactor.redact(line).slice(0, MAX_LOG_LINE_CHARS),
          });
        }
        subscriber.complete();
      })().catch((error: unknown) => {
        if (!abort.signal.aborted) subscriber.error(error);
      });
      return () => abort.abort();
    });
  }
}
