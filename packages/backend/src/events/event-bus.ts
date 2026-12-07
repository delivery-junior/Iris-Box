// 계약의 이벤트(runtime.progress, bot.statusChanged, …)를 서비스와 처리기 사이에서 나르는 버스.
// 서비스는 publish 로 내기만 하고 누가 듣는지 모른다. 처리기(@MessagePattern 의 이벤트 원천)는 on 으로 받은 Observable 을
// 그대로 돌려준다 — 구독·해지·포트 닫힘 때 정리는 전송 계층(PortServer)이 한다.
//
// scope: 같은 이벤트를 나누는 값. 구독 인자가 있는 이벤트에서 쓴다 (bot.* 는 projectId, runtime.log 는 source).
// 상태 이벤트(…statusChanged)는 retain 으로 마지막 값을 남겨 두면, 늦게 구독한 화면이 지금 상태를 바로 받는다.
import type { EventName, EventPayload } from '@iris-box/contract';
import { Observable, Subject, filter, map } from 'rxjs';

interface Published {
  event: EventName;
  scope: string;
  payload: unknown;
}

const key = (event: EventName, scope: string) => `${event}\u0000${scope}`;

export class EventBus {
  private readonly subject = new Subject<Published>();
  private readonly retained = new Map<string, unknown>();
  private ended = false;

  /** 이벤트를 낸다. retain 이면 (event, scope) 마다 마지막 값을 남긴다. 끝난 버스에는 아무 일도 하지 않는다 */
  publish<E extends EventName>(
    event: E,
    payload: EventPayload<E>,
    options: { scope?: string; retain?: boolean } = {}
  ): void {
    if (this.ended) return;
    const scope = options.scope ?? '';
    if (options.retain) this.retained.set(key(event, scope), payload);
    this.subject.next({ event, scope, payload });
  }

  /**
   * 이벤트를 받는다. scope 를 주면 그 scope 의 것만, 주지 않으면 모든 scope 의 것을 받는다.
   * 남겨 둔 값이 있으면(scope 가 정확히 같을 때) 그것을 먼저 보낸다.
   */
  on<E extends EventName>(
    event: E,
    scope?: string
  ): Observable<EventPayload<E>> {
    return new Observable<EventPayload<E>>((subscriber) => {
      // 먼저 실제 구독을 걸고, 남겨 둔 값을 주는 동안 들어온 것은 모았다가 그 뒤에 순서대로 준다 —
      // 남겨 둔 값을 받은 쪽이 그 자리에서 publish 해도 빠지거나 앞뒤가 바뀌지 않는다.
      let replaying = true;
      const pending: EventPayload<E>[] = [];
      const live = this.subject
        .pipe(
          filter(
            (item) =>
              item.event === event &&
              (scope === undefined || item.scope === scope)
          ),
          map((item) => item.payload as EventPayload<E>)
        )
        .subscribe({
          next: (payload) => {
            if (replaying) pending.push(payload);
            else subscriber.next(payload);
          },
          complete: () => {
            subscriber.complete();
          },
        });
      const retainedKey = key(event, scope ?? '');
      if (this.retained.has(retainedKey)) {
        subscriber.next(this.retained.get(retainedKey) as EventPayload<E>);
      }
      for (let index = 0; index < pending.length; index += 1) {
        subscriber.next(pending[index] as EventPayload<E>);
      }
      replaying = false;
      pending.length = 0;
      return live;
    });
  }

  /** 남겨 둔 마지막 값 */
  latest<E extends EventName>(
    event: E,
    scope?: string
  ): EventPayload<E> | undefined {
    return this.retained.get(key(event, scope ?? '')) as
      EventPayload<E> | undefined;
  }

  /** 모든 구독을 끝낸다 (화면에는 end 가 간다). 백엔드가 끝날 때 */
  complete(): void {
    this.ended = true;
    this.retained.clear();
    this.subject.complete();
  }
}
