// 오래 사는 자식 프로세스(사용자 봇, scrcpy, …)를 띄우고 지켜보는 기본 부품.
// 띄우는 것은 주입받은 ProcessHost(@iris-box/core)다 — 테스트는 가짜, 진짜는 WP-01 의 createProcessHost.
//
// 정해 둔 것:
// - 죽어도 다시 띄우지 않는다 (docs/ARCHITECTURE.md "사용자 봇은 항상 별도 프로세스"). 끝난 것을 알리기만 한다.
// - 끝내기(Lifecycle)에 자식마다 정리할 일을 등록하고, 스스로 끝나면 뺀다.
// - 비밀값은 spec.env 로만 넘긴다. 로그에는 명령과 인자만 적고 환경 변수는 적지 않는다.
// - 자식의 출력 줄은 남기거나(lastLines) 넘기기(onLine) 전에 가린다 — 자식이 환경 변수의 토큰을 찍어도 새지 않게.
// - 정지는 (메시지 → 기다림) → 종료 신호 → 기다림 → 강제 종료. 신호부터의 단계는 ChildHandle.stop 이 한다.
import {
  IrisBoxError,
  type ChildExit,
  type ChildHandle,
  type ChildSpec,
  type ProcessHost,
} from '@iris-box/core';
import type { SourceLogger } from '../logging/logger.ts';
import type { Redactor } from '../logging/redact.ts';
import { SHUTDOWN_ORDER, type Lifecycle } from './lifecycle.ts';
import { TIMED_OUT, withTimeout } from './timeout.ts';

export interface StopPlan {
  /** 먼저 IPC 로 보낼 메시지 (예: 봇의 { type: 'shutdown' }). 없으면 바로 신호 */
  message?: unknown;
  /** 메시지를 보낸 뒤 기다리는 시간. 기본 5초 */
  messageGraceMs?: number;
  /** 종료 신호 뒤 강제 종료까지. 기본 5초 */
  signalGraceMs?: number;
}

export const DEFAULT_GRACE_MS = 5_000;

/** 보냈으면 true. IPC 가 이미 닫혔으면 false — 기다리지 않고 신호로 넘어간다 */
function trySend(handle: ChildHandle, message: unknown): boolean {
  try {
    handle.send(message);
    return true;
  } catch {
    return false;
  }
}

/** 정지 단계를 밟는다. 이미 끝난 자식이면 그 결과를 바로 돌려준다 */
export async function stopChild(
  handle: ChildHandle,
  plan: StopPlan = {}
): Promise<ChildExit> {
  if (plan.message !== undefined && trySend(handle, plan.message)) {
    const exited = await withTimeout(
      handle.exited,
      plan.messageGraceMs ?? DEFAULT_GRACE_MS
    );
    if (exited !== TIMED_OUT) return exited;
  }
  return handle.stop(plan.signalGraceMs ?? DEFAULT_GRACE_MS);
}

export interface SuperviseOptions {
  stop?: StopPlan;
  /** 끝내기 순서 (SHUTDOWN_ORDER). 기본 children */
  order?: number;
  /** 정리할 일의 시간 제한. 기본은 정지 단계의 합 + 1초 */
  shutdownTimeoutMs?: number;
  /** 줄을 하나씩 받는다 (봇 로그를 화면에 흘려보낼 때). 가린 뒤의 줄이며, 신뢰할 수 없는 글이다 */
  onLine?: (stream: 'stdout' | 'stderr', line: string) => void;
}

export interface SupervisedChild {
  readonly name: string;
  readonly pid: number | undefined;
  readonly exited: Promise<ChildExit>;
  /** 최근 줄 (오래된 것부터). crashed 상태에서 마지막 오류 줄을 보여 줄 때 */
  lastLines(): string[];
  /** 정지 단계를 밟는다. 여러 번 불러도 한 번만 한다 */
  stop(): Promise<ChildExit>;
}

export const DEFAULT_KEPT_LINES = 200;

export class ChildSupervisor {
  private readonly host: ProcessHost;
  private readonly lifecycle: Lifecycle;
  private readonly log: SourceLogger;
  private readonly redactor: Redactor;
  private readonly keptLines: number;
  private readonly children = new Set<SupervisedChild>();

  constructor(
    host: ProcessHost,
    lifecycle: Lifecycle,
    log: SourceLogger,
    redactor: Redactor,
    keptLines = DEFAULT_KEPT_LINES
  ) {
    this.host = host;
    this.lifecycle = lifecycle;
    this.log = log;
    this.redactor = redactor;
    this.keptLines = keptLines;
  }

  /** 지금 떠 있는 자식 */
  running(): SupervisedChild[] {
    return [...this.children];
  }

  start(
    name: string,
    spec: ChildSpec,
    options: SuperviseOptions = {}
  ): SupervisedChild {
    if (this.lifecycle.closing) {
      throw new IrisBoxError(
        'runtime',
        '앱을 종료하는 중이라 새로 시작하지 않습니다.'
      );
    }
    const plan = options.stop ?? {};
    const handle = this.host.spawn(spec);
    this.log.info(`시작: ${name}`, {
      pid: handle.pid,
      cmd: spec.cmd,
      args: spec.args,
    });

    const lines: string[] = [];
    handle.onLine((stream, raw) => {
      const line = this.redactor.redact(raw);
      lines.push(line);
      if (lines.length > this.keptLines) lines.shift();
      options.onLine?.(stream, line);
    });

    let stopping: Promise<ChildExit> | undefined;
    const child: SupervisedChild = {
      name,
      pid: handle.pid,
      exited: handle.exited,
      lastLines: () => [...lines],
      stop: () => (stopping ??= stopChild(handle, plan)),
    };

    const graceTotal =
      (plan.message === undefined
        ? 0
        : (plan.messageGraceMs ?? DEFAULT_GRACE_MS)) +
      (plan.signalGraceMs ?? DEFAULT_GRACE_MS);
    const unregister = this.lifecycle.onShutdown({
      name,
      order: options.order ?? SHUTDOWN_ORDER.children,
      timeoutMs: options.shutdownTimeoutMs ?? graceTotal + 1_000,
      run: async () => void (await child.stop()),
    });

    this.children.add(child);
    void handle.exited.then((exit) => {
      this.children.delete(child);
      unregister();
      const fields = { pid: handle.pid, code: exit.code, signal: exit.signal };
      if (stopping === undefined && exit.code !== 0) {
        this.log.warn(`스스로 끝남: ${name}`, fields);
      } else {
        this.log.info(`끝남: ${name}`, fields);
      }
    });
    return child;
  }
}
