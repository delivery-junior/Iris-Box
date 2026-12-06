// 실행 중 상태(.studio/state.json): 횟수 제한·하루 한도·카드 차단·스케줄 마지막 실행·마지막 발송·방별 대화 수.
// 봇을 다시 시작해도 남는다. 쓰기는 항상 임시 파일 → 이름 바꾸기이고, 깨진 파일은 기본값으로 시작하며 경고를 남긴다.
import type { Environment } from './environment.ts';

export interface StateData {
  version: 1;
  /** 횟수 제한: 키 → 구간 안의 호출 시각(ms) */
  throttle: Record<string, number[]>;
  /** 하루 한도: 키 → 그날(프로젝트 시간대)과 횟수 */
  daily: Record<string, { day: string; count: number }>;
  /** 카드: 방 ID → 그날의 연속 실패 수 */
  cards: Record<string, { day: string; failures: number }>;
  /** 스케줄: 기능 ID → 마지막으로 실행한 분("2026-12-07 09:00")과 시각 */
  schedule: Record<string, { minute: string; at: number }>;
  /** 스케줄: "기능 ID 방 ID" → 마지막으로 보낸 글의 해시와, 그때의 그 방 대화 수 */
  lastSent: Record<string, { hash: string; activity: number }>;
  /** 방 ID → 런타임이 센 대화 수 */
  activity: Record<string, number>;
}

export function emptyState(): StateData {
  return {
    version: 1,
    throttle: {},
    daily: {},
    cards: {},
    schedule: {},
    lastSent: {},
    activity: {},
  };
}

type Plain = Record<string, unknown>;
const isRecord = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isText = (value: unknown): value is string => typeof value === 'string';

/** 한 칸의 항목 가운데 모양이 맞는 것만 남긴다 (손으로 고친 파일의 이상한 값이 계산을 망치지 않게) */
function keep<T>(
  section: Plain,
  check: (value: unknown) => value is T
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(section)) {
    if (check(value)) out[key] = value;
  }
  return out;
}

const entry =
  <K extends string, L extends string>(
    a: K,
    isA: (v: unknown) => boolean,
    b: L,
    isB: (v: unknown) => boolean
  ) =>
  (value: unknown): value is Record<K, never> & Record<L, never> =>
    isRecord(value) && isA(value[a]) && isB(value[b]);

const SECTIONS = [
  'throttle',
  'daily',
  'cards',
  'schedule',
  'lastSent',
  'activity',
] as const;

/** 모양이 맞으면 그 값(안쪽의 틀린 항목은 버림), 아니면 null */
export function parseState(text: string): StateData | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || value.version !== 1) return null;
  if (!SECTIONS.every((key) => isRecord(value[key]))) return null;
  const at = (key: (typeof SECTIONS)[number]) => value[key] as Plain;
  return {
    version: 1,
    throttle: keep(
      at('throttle'),
      (v): v is number[] => Array.isArray(v) && v.every(isCount)
    ),
    daily: keep(at('daily'), entry('day', isText, 'count', isCount)),
    cards: keep(at('cards'), entry('day', isText, 'failures', isCount)),
    schedule: keep(at('schedule'), entry('minute', isText, 'at', isCount)),
    lastSent: keep(at('lastSent'), entry('hash', isText, 'activity', isCount)),
    activity: keep(at('activity'), isCount),
  } as StateData;
}

export const STATE_MESSAGES = {
  broken: (path: string) =>
    `실행 상태 파일(${path})을 읽을 수 없어 비어 있는 상태로 시작합니다. 횟수 제한 기록이 초기화됩니다.`,
  saveFailed: (reason: string) => `실행 상태를 저장하지 못했습니다: ${reason}`,
} as const;

const DAY_MS = 86_400_000;

export class StateStore {
  data: StateData = emptyState();
  private readonly env: Environment;
  /** null 이면 메모리에만 둔다 (샌드박스의 임시 기록) */
  private readonly path: string | null;
  private writing: Promise<void> = Promise.resolve();
  private pending = false;
  private timer: unknown = null;

  constructor(env: Environment, path: string | null) {
    this.env = env;
    this.path = path;
  }

  /** 샌드박스용: 지금 상태를 복사한, 디스크에 쓰지 않는 기록 */
  copy(): StateStore {
    const copy = new StateStore(this.env, null);
    copy.data = structuredClone(this.data);
    return copy;
  }

  async load(): Promise<void> {
    if (this.path === null) return;
    const text = await this.env.readText(this.path);
    if (text === undefined) return;
    const parsed = parseState(text);
    if (parsed) {
      this.data = parsed;
      this.prune(this.env.now());
      return;
    }
    this.env.log('warn', STATE_MESSAGES.broken(this.path));
    // 깨진 파일은 옆에 남겨 둔다 (사람이 볼 수 있게). 남기지 못해도 시작은 한다
    await this.env
      .writeAtomic(`${this.path}.broken`, text)
      .catch(() => undefined);
  }

  /** 다시 쓸 일이 없는 기록을 버린다 (구간은 길어야 하루, 날짜 기록은 이틀 전까지만 둔다) */
  prune(now: number): void {
    const { throttle, daily, cards } = this.data;
    const oldest = new Date(now - 2 * DAY_MS).toISOString().slice(0, 10);
    for (const [key, hits] of Object.entries(throttle)) {
      const kept = hits.filter((at) => at > now - DAY_MS);
      if (kept.length > 0) throttle[key] = kept;
      else delete throttle[key];
    }
    for (const section of [daily, cards]) {
      for (const [key, item] of Object.entries(section)) {
        if (item.day < oldest) delete section[key];
      }
    }
  }

  /** 바꾼 뒤 디스크에 쓴다. 쓰는 중에 또 바뀌면 끝난 뒤 한 번 더 쓴다 */
  save(): Promise<void> {
    if (this.path === null) return Promise.resolve();
    this.cancelLater();
    if (!this.pending) {
      this.pending = true;
      const path = this.path;
      this.writing = this.writing.then(async () => {
        // 여기서부터 생긴 변경은 다음 쓰기가 맡는다
        this.pending = false;
        try {
          await this.env.writeAtomic(path, JSON.stringify(this.data));
        } catch (error) {
          this.env.log(
            'warn',
            STATE_MESSAGES.saveFailed((error as Error).message)
          );
        }
      });
    }
    return this.writing;
  }

  /** 자주 바뀌는 값(방별 대화 수)은 모아서 쓴다. 이미 기다리는 중이면 그 쓰기에 맡긴다 */
  saveLater(delayMs: number): void {
    if (this.path === null || this.timer !== null) return;
    this.timer = this.env.setTimeout(() => {
      this.timer = null;
      void this.save();
    }, delayMs);
  }

  private cancelLater(): void {
    if (this.timer === null) return;
    this.env.clearTimeout(this.timer);
    this.timer = null;
  }

  /** 기다리는 쓰기까지 모두 끝낸다 (끝낼 때) */
  flush(): Promise<void> {
    return this.timer === null ? this.writing : this.save();
  }
}
