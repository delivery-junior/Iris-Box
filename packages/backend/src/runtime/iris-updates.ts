// Iris-EX 업데이트: 새 판 확인을 언제 하고, 결과를 어떻게 기억·알리나. 받기·확인·고른 판 남기기는 core 의 IrisUpdater 가 한다.
//
// - 확인은 앱이 시작한 뒤 처음 물을 때(화면이 상태를 물을 때)와 안드로이드를 시작할 때 한다. 마지막 확인 뒤 CHECK_INTERVAL_MS 가
//   지나지 않았으면 다시 묻지 않는다(refresh 를 주면 바로). 확인할 수 없으면(앱의 "새 버전 확인"을 껐거나 포장 전 실행) 묻지 않는다.
// - 자동(auto)은 안드로이드를 시작할 때만 받는다 — 그때는 어차피 다시 시작하는 중이라 봇을 따로 멈추지 않는다.
//   큰 변경(isMajorUpdate)은 자동으로 받지 않고 알림만 한다. 이미 실행 중인 안드로이드를 자동으로 다시 시작하지는 않는다.
// - 상태가 바뀌면 runtime.irisExUpdateChanged 로 알린다(retain — 트레이·늦게 연 화면도 받는다).
import type { MethodOutput } from '@iris-box/contract';
import { isIrisBoxError } from '@iris-box/core';
import {
  compareIrisVersions,
  parseIrisVersion,
  type IrisUpdateMode,
  type IrisUpdateOffer,
  type IrisUpdater,
} from '@iris-box/core/driver';
import type { EventBus } from '../events/event-bus.ts';
import type { SourceLogger } from '../logging/logger.ts';

export type IrisExUpdateState = MethodOutput<'runtime.irisExUpdate'>;

export interface IrisUpdateDeps {
  updater: IrisUpdater;
  /** 새 판을 물어도 되는가 (데스크톱: 포장한 앱이고 "새 버전 확인"이 켜져 있음). 부를 때마다 묻는다 */
  checksAllowed(): Promise<boolean>;
}

/** 이보다 오래된 확인은 다시 한다 */
export const IRIS_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export const IRIS_UPDATE_MESSAGES = {
  checkFailed: 'Iris-EX 새 버전을 확인하지 못했습니다.',
  updateFailed: 'Iris-EX를 업데이트하지 못했습니다.',
  own: '직접 지정한 Iris-EX APK를 사용 중이라 업데이트하지 않습니다.',
  restartFailed:
    'Iris-EX 새 버전을 받았지만 안드로이드를 다시 시작하지 못했습니다. 안드로이드 화면의 오류를 확인해 주세요.',
} as const;

const firstLine = (text: string) => text.split('\n', 1)[0] as string;
const oneLine = (error: unknown, fallback: string) =>
  isIrisBoxError(error) ? firstLine(error.message) : fallback;

export class IrisUpdates {
  private readonly deps: IrisUpdateDeps;
  private readonly events: EventBus;
  private readonly log: SourceLogger;
  private readonly running: () => string | undefined;
  private readonly now: () => number;
  private latest: IrisUpdateOffer | null = null;
  private error: string | undefined;
  private checkedAt: number | undefined;
  private checking: Promise<void> | undefined;

  constructor(
    deps: IrisUpdateDeps,
    events: EventBus,
    log: SourceLogger,
    running: () => string | undefined,
    now: () => number = Date.now
  ) {
    this.deps = deps;
    this.events = events;
    this.log = log;
    this.running = running;
    this.now = now;
  }

  /** 지금 아는 상태 (묻지 않는다) */
  async snapshot(): Promise<IrisExUpdateState> {
    const { updater } = this.deps;
    const { version } = updater.installed();
    const state: IrisExUpdateState = {
      installed: version,
      mode: updater.mode(),
      checks: await this.deps.checksAllowed(),
    };
    const running = this.running();
    if (running !== undefined) state.running = running;
    // 받은 뒤(또는 앱을 업데이트해 고정 판이 올라간 뒤)에는 다음에 쓸 판보다 높을 때만 알린다
    if (
      this.latest &&
      version !== null &&
      parseIrisVersion(version) &&
      compareIrisVersions(this.latest.version, version) > 0
    )
      state.latest = { ...this.latest };
    if (this.error !== undefined) state.error = this.error;
    return state;
  }

  /** 상태를 알리고 돌려준다 */
  async publish(): Promise<IrisExUpdateState> {
    const state = await this.snapshot();
    this.events.publish('runtime.irisExUpdateChanged', state, {
      retain: true,
    });
    return state;
  }

  /** 확인이 오래됐거나 force 면 다시 묻는다. 겹친 호출은 같은 확인을 기다린다. 실패는 상태의 error 로 */
  async refresh(force = false): Promise<IrisExUpdateState> {
    const fresh =
      this.checkedAt !== undefined &&
      this.now() - this.checkedAt < IRIS_CHECK_INTERVAL_MS;
    if ((force || !fresh) && (await this.deps.checksAllowed())) {
      this.checking ??= this.check().finally(() => {
        this.checking = undefined;
      });
      await this.checking;
    }
    return this.publish();
  }

  private async check(): Promise<void> {
    try {
      this.latest = await this.deps.updater.check();
      this.error = undefined;
      if (this.latest)
        this.log.info('Iris-EX 새 버전이 있습니다', {
          version: this.latest.version,
          major: this.latest.major,
        });
    } catch (error) {
      this.error = IRIS_UPDATE_MESSAGES.checkFailed;
      this.log.warn(IRIS_UPDATE_MESSAGES.checkFailed, { error });
    }
    this.checkedAt = this.now();
  }

  /**
   * 안드로이드를 시작하기 전에(prepare 가 APK 를 넣기 전에) 부른다. 확인하고, 자동이면 큰 변경이 아닌 새 판을 받는다.
   * 실패해도 시작은 계속한다 — 지금 판으로 켠다.
   */
  async beforeStart(): Promise<void> {
    // 확인·설정 읽기·받기 어느 것이 실패해도 안드로이드는 지금 판으로 켠다 — 여기서는 절대 던지지 않는다
    try {
      await this.refresh(true);
      const offer = this.latest;
      if (this.deps.updater.mode() !== 'auto' || !offer || offer.major) return;
      await this.install(offer.version);
      this.log.info('Iris-EX를 자동으로 업데이트했습니다', {
        version: offer.version,
      });
    } catch (error) {
      this.log.warn('시작 전 Iris-EX 업데이트 확인을 건너뜁니다', { error });
    }
  }

  /** 그 판을 받아 다음 시작부터 쓴다. 실패하면 상태의 error 에 남기고 IrisBoxError 를 그대로 던진다 */
  async install(version: string): Promise<void> {
    try {
      await this.deps.updater.install(version);
      this.error = undefined;
    } catch (error) {
      this.error = oneLine(error, IRIS_UPDATE_MESSAGES.updateFailed);
      this.log.warn(IRIS_UPDATE_MESSAGES.updateFailed, { version, error });
      await this.publish();
      throw error;
    }
    await this.publish();
  }

  async setMode(mode: IrisUpdateMode): Promise<IrisExUpdateState> {
    this.deps.updater.setMode(mode);
    this.log.info('Iris-EX 업데이트 방식을 변경했습니다', { mode });
    return this.publish();
  }
}
