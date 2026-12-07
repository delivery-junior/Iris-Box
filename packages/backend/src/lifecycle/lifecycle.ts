// 끝내기 순서. docs/ARCHITECTURE.md "수명 주기": 봇 정지 → scrcpy 닫기 → (설정에 따라) VM 정지 → 백엔드 종료.
// 영역 코드는 onShutdown 으로 정리할 일을 순서 번호와 함께 등록한다. 같은 번호끼리는 함께, 번호가 작은 것부터 차례로 돈다.
// 한 일이 실패하거나 시간을 넘겨도 나머지는 계속한다 (끝내기가 멈추면 사용자는 앱을 죽이게 되고 그게 더 나쁘다).
import type { SourceLogger } from '../logging/logger.ts';
import { TIMED_OUT, withTimeout } from './timeout.ts';

/** 정해 둔 순서 번호. 사이에 끼울 일은 사이 값을 쓴다 */
export const SHUTDOWN_ORDER = {
  /** 사용자 봇 (WP-09) */
  bot: 10,
  /** scrcpy·adb (WP-08) */
  screen: 20,
  /** 그 밖의 자식 프로세스 기본값 */
  children: 30,
  /** VM·컨테이너 — 설정에 따라 (WP-08) */
  runtime: 40,
  /** 이벤트 버스·로그 탭 구독을 끝낸다 (화면에 end) */
  events: 90,
} as const;

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 15_000;

export interface ShutdownTask {
  /** 로그에 적을 이름 */
  name: string;
  order: number;
  run(): Promise<void> | void;
  /** 기본 15초. VM 정지처럼 오래 걸리는 일은 늘린다 */
  timeoutMs?: number;
}

export class Lifecycle {
  private readonly log: SourceLogger;
  private readonly tasks = new Set<ShutdownTask>();
  private done: Promise<void> | undefined;

  constructor(log: SourceLogger) {
    this.log = log;
  }

  /** 끝내는 중이거나 끝났는지. 새 자식 프로세스를 띄우지 않는 데 쓴다 */
  get closing(): boolean {
    return this.done !== undefined;
  }

  /** 정리할 일을 등록한다. 돌려주는 함수를 부르면 뺀다 (그 일이 먼저 끝난 경우) */
  onShutdown(task: ShutdownTask): () => void {
    if (this.closing) {
      throw new Error(
        `끝내는 중에는 정리할 일을 더할 수 없습니다: ${task.name}`
      );
    }
    this.tasks.add(task);
    return () => void this.tasks.delete(task);
  }

  /** 한 번만 돈다. 두 번째 부르면 첫 번째의 끝을 기다린다 */
  shutdown(): Promise<void> {
    this.done ??= this.runAll();
    return this.done;
  }

  private async runAll(): Promise<void> {
    const orders = [...new Set([...this.tasks].map((task) => task.order))];
    orders.sort((a, b) => a - b);
    for (const order of orders) {
      const group = [...this.tasks].filter((task) => task.order === order);
      await Promise.all(group.map((task) => this.runOne(task)));
    }
    this.tasks.clear();
  }

  private async runOne(task: ShutdownTask): Promise<void> {
    const timeoutMs = task.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
    try {
      const outcome = await withTimeout(
        Promise.resolve().then(() => task.run()),
        timeoutMs
      );
      if (outcome === TIMED_OUT) {
        this.log.warn(
          `끝내기: ${task.name} 이(가) ${timeoutMs}ms 안에 끝나지 않아 넘어갑니다`
        );
      }
    } catch (error) {
      this.log.warn(`끝내기: ${task.name} 에서 오류가 나 넘어갑니다`, {
        error,
      });
    }
  }
}
