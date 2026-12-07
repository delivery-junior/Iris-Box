// 수명 주기: 끝내기 순서(Lifecycle)와 자식 프로세스 지켜보기(ChildSupervisor).
export {
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  Lifecycle,
  SHUTDOWN_ORDER,
  type ShutdownTask,
} from './lifecycle.ts';
export {
  ChildSupervisor,
  DEFAULT_GRACE_MS,
  DEFAULT_KEPT_LINES,
  stopChild,
  type StopPlan,
  type SuperviseOptions,
  type SupervisedChild,
} from './supervisor.ts';
export { TIMED_OUT, withTimeout } from './timeout.ts';
