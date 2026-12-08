// 백엔드 프로세스(utilityProcess)를 띄우고 지켜본다.
// - 끝내라고 하지 않았는데 끝나면 다시 띄운다: 60초 안에 3번까지, 1초 · 2초 · 4초 기다렸다가. 그보다 많이 죽으면 failed 에서 멈춘다
//   (같은 이유로 계속 죽는 것을 되풀이하지 않는다 — 앱을 다시 시작해야 한다).
// - 상태(starting / ready / restarting / failed)를 알린다. main 이 화면에 띠로 보여 준다.
// - 비밀값 요청은 그 요청을 보낸 프로세스에게만 답한다.
import type { BackendEnvironment } from '@iris-box/backend';
import type { HostMessage, HostReport } from '../backend-host/protocol.ts';
import { parseActivity, type Activity } from './background.ts';

export type BackendState = 'starting' | 'ready' | 'restarting' | 'failed';

export const RESTART_LIMIT = 3;
export const RESTART_WINDOW_MS = 60_000;
export const RESTART_BASE_DELAY_MS = 1_000;
/** 끝내라고 한 뒤 이만큼 기다려도 끝나지 않으면 강제로 끝낸다 */
export const SHUTDOWN_TIMEOUT_MS = 15_000;

/** Electron UtilityProcess 가운데 쓰는 부분 */
export interface UtilityProcessLike {
  postMessage(message: HostMessage, transfer?: unknown[]): void;
  on(event: 'message', listener: (message: unknown) => void): void;
  on(event: 'exit', listener: (code: number) => void): void;
  kill(): boolean;
}

export interface SupervisorDeps {
  fork(): UtilityProcessLike;
  environment: BackendEnvironment;
  /** 상태가 바뀔 때마다 */
  onState(state: BackendState): void;
  /** 새 프로세스에 init 을 보낸 직후. 창마다 포트를 새로 잇고 고른 경로를 다시 알린다 */
  onSpawn(): void;
  /** 비밀값 요청 하나에 답한다. 거절하면 그 오류의 message 만 돌려보낸다 */
  answerSecret(request: unknown): Promise<unknown>;
  /** 백엔드가 알려 준 실행 중인 것 (모양을 확인한 값) */
  onActivity(activity: Activity): void;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => () => void;
}

const defaultTimer = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export class BackendSupervisor {
  private child: UtilityProcessLike | undefined;
  private current: BackendState = 'starting';
  private readonly restarts: number[] = [];
  private cancelRestart: (() => void) | undefined;
  private stopping: Promise<void> | undefined;
  private readonly now: () => number;
  private readonly setTimer: (run: () => void, ms: number) => () => void;

  private readonly deps: SupervisorDeps;

  constructor(deps: SupervisorDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.setTimer = deps.setTimer ?? defaultTimer;
  }

  get state(): BackendState {
    return this.current;
  }

  start(): void {
    this.setState('starting');
    this.spawn();
  }

  /** 지금 떠 있는 프로세스에 보낸다. 없으면(다시 띄우기 전) 버린다 — 새 프로세스가 뜰 때 onSpawn 이 다시 잇는다 */
  post(message: HostMessage, transfer?: unknown[]): boolean {
    if (!this.child) return false;
    if (transfer) this.child.postMessage(message, transfer);
    else this.child.postMessage(message);
    return true;
  }

  /**
   * 끝내라고 알리고 끝날 때까지 기다린다. 늦으면 강제로 끝낸다. 다시 띄우지 않는다.
   * stopAndroid: 안드로이드(VM·컨테이너)도 중지하라고 함께 알린다 ("모두 중지하고 종료")
   */
  stop(
    timeoutMs = SHUTDOWN_TIMEOUT_MS,
    options: { stopAndroid?: boolean } = {}
  ): Promise<void> {
    this.stopping ??= new Promise<void>((resolve) => {
      this.cancelRestart?.();
      this.cancelRestart = undefined;
      const child = this.child;
      if (!child) return resolve();
      const cancelTimeout = this.setTimer(() => {
        child.kill();
        resolve();
      }, timeoutMs);
      child.on('exit', () => {
        cancelTimeout();
        resolve();
      });
      child.postMessage(
        options.stopAndroid
          ? { type: 'shutdown', stopAndroid: true }
          : { type: 'shutdown' }
      );
    });
    return this.stopping;
  }

  private setState(state: BackendState): void {
    this.current = state;
    this.deps.onState(state);
  }

  private spawn(): void {
    const child = this.deps.fork();
    this.child = child;
    child.on('message', (message) => this.receive(child, message));
    child.on('exit', () => this.exited(child));
    child.postMessage({ type: 'init', environment: this.deps.environment });
    this.deps.onSpawn();
  }

  private receive(child: UtilityProcessLike, raw: unknown): void {
    if (child !== this.child) return;
    const report = raw as HostReport | { type?: undefined } | null;
    if (report?.type === 'ready') {
      this.setState('ready');
    } else if (report?.type === 'activity') {
      const activity = parseActivity(report.activity);
      if (activity) this.deps.onActivity(activity);
    } else if (report?.type === 'secret' && Number.isInteger(report.id)) {
      const { id } = report;
      this.deps.answerSecret(report.request).then(
        (answer) => {
          if (child === this.child) {
            child.postMessage({ type: 'secret-answer', id, answer });
          }
        },
        (error: Error) => {
          if (child === this.child) {
            child.postMessage({
              type: 'secret-answer',
              id,
              error: error.message,
            });
          }
        }
      );
    }
    // 그 밖의 값은 버린다
  }

  private exited(child: UtilityProcessLike): void {
    if (child !== this.child) return;
    this.child = undefined;
    if (this.stopping) return;
    const now = this.now();
    while (
      this.restarts.length > 0 &&
      now - this.restarts[0]! >= RESTART_WINDOW_MS
    ) {
      this.restarts.shift();
    }
    if (this.restarts.length >= RESTART_LIMIT) {
      this.setState('failed');
      return;
    }
    const delay = RESTART_BASE_DELAY_MS * 2 ** this.restarts.length;
    this.restarts.push(now);
    this.setState('restarting');
    this.cancelRestart = this.setTimer(() => {
      this.cancelRestart = undefined;
      this.spawn();
    }, delay);
  }
}
