// 언제 확인하고 누구에게 알리나: 앱이 시작할 때 한 번, 그 뒤 24시간마다. 사용자가 끄면(<설정 폴더>/update.json) 묻지 않는다.
// 새 판을 찾으면 onAvailable 을 판마다 한 번만 부른다 (main 이 트레이 메뉴·알림으로 보여 준다).
// 받기·설치는 하지 않는다 — UPDATE_MODE.
import { join } from 'node:path';
import type { SmallFiles } from '../files.ts';
import type { AvailableRelease, UpdateCheck } from './check.ts';

/** 서명하지 않은 빌드의 갱신 방식: 알림과 릴리스 페이지 주소만. 받거나 설치하는 길은 이 앱에 없다 */
export const UPDATE_MODE = 'notify-only';
export const UPDATE_SETTINGS_FILE = 'update.json';
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateSettings {
  /** 새 버전 확인을 할지. 기본 켬 */
  enabled: boolean;
}

export async function loadUpdateSettings(
  homeDir: string,
  files: SmallFiles
): Promise<UpdateSettings> {
  try {
    const text = await files.read(join(homeDir, UPDATE_SETTINGS_FILE));
    const parsed: unknown = text === undefined ? undefined : JSON.parse(text);
    // 사람이 고친 파일일 수 있다: 끄라는 뜻이 분명할 때(false)만 끈다
    const enabled = (parsed as { enabled?: unknown } | undefined)?.enabled;
    return { enabled: enabled !== false };
  } catch {
    return { enabled: true };
  }
}

export function saveUpdateSettings(
  homeDir: string,
  files: SmallFiles,
  settings: UpdateSettings
): Promise<void> {
  return files.write(
    join(homeDir, UPDATE_SETTINGS_FILE),
    `${JSON.stringify({ enabled: settings.enabled })}\n`
  );
}

export interface TimerLike {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface UpdateNotifierOptions {
  homeDir: string;
  files: SmallFiles;
  check: () => Promise<UpdateCheck>;
  onAvailable: (release: AvailableRelease) => void;
  /** 확인할 때마다 결과 (로그용). 기본은 아무것도 하지 않음 */
  onResult?: (result: UpdateCheck) => void;
  timer?: TimerLike;
  intervalMs?: number;
}

export class UpdateNotifier {
  private enabled = true;
  /** stop() 뒤에는 끝나지 않은 시작·확인이 타이머를 걸거나 알리지 않는다 */
  private stopped = false;
  private handle: unknown;
  private notified: string | undefined;
  private latestRelease: AvailableRelease | undefined;
  private readonly timer: TimerLike;
  private readonly options: UpdateNotifierOptions;

  constructor(options: UpdateNotifierOptions) {
    this.options = options;
    this.timer = options.timer ?? {
      setInterval: (callback, ms) => {
        const handle = setInterval(callback, ms);
        // 확인 타이머 때문에 프로세스가 끝나지 못하는 일이 없게
        handle.unref();
        return handle;
      },
      clearInterval: (handle) => {
        clearInterval(handle as ReturnType<typeof setInterval>);
      },
    };
  }

  /** 설정을 읽고, 켜져 있으면 바로 한 번 확인한 뒤 주기 확인을 건다 */
  async start(): Promise<void> {
    const settings = await loadUpdateSettings(
      this.options.homeDir,
      this.options.files
    );
    if (this.stopped) return;
    this.enabled = settings.enabled;
    if (this.enabled) await this.schedule();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** 지금까지 찾은 새 판 (없으면 undefined). 확인을 꺼도 이미 찾은 것은 남는다 */
  latest(): AvailableRelease | undefined {
    return this.latestRelease;
  }

  /** 사용자가 켜고 끈다. 파일에 먼저 남기고(못 쓰면 그대로 두고 오류), 켜면 바로 한 번 확인한다 */
  async setEnabled(enabled: boolean): Promise<void> {
    if (enabled === this.enabled) return;
    await saveUpdateSettings(this.options.homeDir, this.options.files, {
      enabled,
    });
    this.enabled = enabled;
    if (enabled && !this.stopped) await this.schedule();
    else this.cancel();
  }

  /** 확인을 한 번 한다. 꺼져 있으면 아무것도 묻지 않는다 */
  async checkNow(): Promise<UpdateCheck | undefined> {
    if (!this.enabled) return undefined;
    const result = await this.options.check();
    // 결과가 오는 사이에 꺼졌거나 멈췄으면 알리지 않는다
    if (!this.enabled || this.stopped) return result;
    this.options.onResult?.(result);
    if (result.status === 'available') {
      this.latestRelease = result.latest;
      if (this.notified !== result.latest.version) {
        this.notified = result.latest.version;
        this.options.onAvailable(result.latest);
      }
    }
    return result;
  }

  stop(): void {
    this.stopped = true;
    this.cancel();
  }

  private async schedule(): Promise<void> {
    this.cancel();
    this.handle = this.timer.setInterval(() => {
      void this.checkNow();
    }, this.options.intervalMs ?? CHECK_INTERVAL_MS);
    await this.checkNow();
  }

  private cancel(): void {
    if (this.handle === undefined) return;
    this.timer.clearInterval(this.handle);
    this.handle = undefined;
  }
}
