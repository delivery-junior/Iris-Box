// 지금 무엇이 실행 중인가 — 안드로이드의 단계와 실행 중인 봇 수. 데스크톱 main 이 창을 닫거나 앱을 끝낼 때
// "백그라운드에서 계속 / 모두 중지하고 종료"를 묻고, 트레이에 상태 한 줄을 적는 데 쓴다 (docs/ARCHITECTURE.md "수명 주기").
// 값은 이 백엔드가 이미 아는 것에서 만든다: 안드로이드는 마지막 runtime.statusChanged, 봇은 BotManager 의 상태,
// Iris-EX 새 판은 마지막 runtime.irisExUpdateChanged.
// refresh 는 드라이버에게 한 번 새로 묻는다 — 예전 판이 남긴 VM·컨테이너도 여기서 찾는다 (드라이버가 pid 파일·컨테이너로 본다).
import type { RuntimePhase } from '@iris-box/core';
import { merge } from 'rxjs';
import type { EventBus } from './events/event-bus.ts';

export interface BackendActivity {
  /** 안드로이드의 단계. 아직 모르거나(실행 방식이 없음, runtime 영역이 없음) 읽지 못했으면 null */
  android: RuntimePhase | null;
  /** 설치·시작·실행·정지 중인 봇의 수 */
  bots: number;
  /** Iris-EX 의 새 판 (트레이에 한 줄). 없거나 모르면 없다 */
  irisExUpdate?: string;
}

export interface ActivitySources {
  events: EventBus;
  /** runtime 영역 (RuntimeService). 없으면 안드로이드는 늘 null */
  runtime?: { status(): Promise<unknown>; stopNow(): Promise<void> };
  /** bot 영역 (BotManager). 없으면 봇은 늘 0 */
  bots?: { activeCount(): number };
}

export interface ActivityWatch {
  /** 지금 아는 값 (드라이버에게 묻지 않는다) */
  snapshot(): BackendActivity;
  /** 드라이버에게 새로 물은 뒤의 값. 묻다가 실패하면 아는 값 그대로 */
  refresh(): Promise<BackendActivity>;
  /** 안드로이드·봇 상태가 바뀔 때마다 (남겨 둔 안드로이드 상태가 있으면 그것으로 한 번 바로). 돌려준 함수로 그만 듣는다 */
  watch(listener: (activity: BackendActivity) => void): () => void;
  /** 안드로이드를 중지한다 (트레이의 "안드로이드 중지" — 진행 중인 켜기도 기다리지 않는다). runtime 영역이 없으면 아무 일도 하지 않는다 */
  stopAndroid(): Promise<void>;
}

export function activityWatch(sources: ActivitySources): ActivityWatch {
  const { events, runtime, bots } = sources;
  const snapshot = (): BackendActivity => {
    const activity: BackendActivity = {
      android: events.latest('runtime.statusChanged')?.phase ?? null,
      bots: bots?.activeCount() ?? 0,
    };
    const update = events.latest('runtime.irisExUpdateChanged')?.latest;
    if (update) activity.irisExUpdate = update.version;
    return activity;
  };
  return {
    snapshot,
    async refresh() {
      // status 가 바뀌었으면 runtime.statusChanged 로 알리므로 snapshot 이 새 값을 본다
      await runtime?.status().catch(() => {});
      return snapshot();
    },
    watch(listener) {
      const subscription = merge(
        events.on('runtime.statusChanged'),
        events.on('bot.statusChanged'),
        events.on('runtime.irisExUpdateChanged')
      ).subscribe(() => listener(snapshot()));
      return () => subscription.unsubscribe();
    },
    async stopAndroid() {
      await runtime?.stopNow();
    },
  };
}
