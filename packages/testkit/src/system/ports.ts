// 켜기 전 포트 확인(core 의 PortProbe)의 가짜. 진짜 포트를 열지 않는다.
import type { PortProbe } from '@iris-box/core/driver';

export interface FakePorts extends PortProbe {
  /** 다른 프로그램이 쓰고 있다고 할 포트 (바꿀 수 있다) */
  readonly busy: Set<number>;
  /** isFree 로 물은 것 ("주소:포트") */
  readonly asked: string[];
}

/**
 * busy 에 든 포트는 쓰고 있다고, 그 밖은 비어 있다고 답한다. freePort 는 picks 를 차례로 주고, 다 쓰면
 * 그중 가장 큰 값(없으면 40999)의 다음부터 1 씩
 */
export function fakePorts(
  busy: Iterable<number> = [],
  picks: readonly number[] = [41000]
): FakePorts {
  const queue = [...picks];
  let after = Math.max(40999, ...picks) + 1;
  const probe: FakePorts = {
    busy: new Set(busy),
    asked: [],
    isFree(host, port) {
      probe.asked.push(`${host}:${port}`);
      return Promise.resolve(!probe.busy.has(port));
    },
    freePort() {
      return Promise.resolve(queue.shift() ?? after++);
    },
  };
  return probe;
}
