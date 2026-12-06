// 프로젝트 시간대로 시각을 읽는 도우미. 프로세스의 TZ 와 무관하게 Intl 로 계산한다.
// 하루 한도·카드 차단의 "자정"과 스케줄의 "몇 시 몇 분"이 모두 여기서 나온다.

export interface LocalTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0=일 … 6=토 */
  weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (!found) {
    // 잘못된 시간대면 RangeError 를 던진다 (불러올 때 isTimeZone 으로 먼저 거른다)
    found = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    });
    formatters.set(timeZone, found);
  }
  return found;
}

export function isTimeZone(value: string): boolean {
  try {
    formatter(value);
    return true;
  } catch {
    return false;
  }
}

export function localTime(ms: number, timeZone: string): LocalTime {
  const parts: Record<string, string> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(ms))) {
    parts[part.type] = part.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday as string),
  };
}

const two = (n: number) => String(n).padStart(2, '0');

/** 그 시간대의 날짜: "2026-12-07" */
export function dayKey(ms: number, timeZone: string): string {
  const t = localTime(ms, timeZone);
  return `${t.year}-${two(t.month)}-${two(t.day)}`;
}

/** 그 시간대의 "HH:mm" */
export function clockOf(t: LocalTime): string {
  return `${two(t.hour)}:${two(t.minute)}`;
}

/**
 * 그 시간대의 다음 자정(날짜가 바뀌는 첫 순간)까지 남은 밀리초.
 * 하루가 23·25시간인 날(서머타임)도 맞게 세려고, 날짜가 바뀐 시각을 이분 탐색으로 찾는다.
 */
export function msUntilNextDay(ms: number, timeZone: string): number {
  const today = dayKey(ms, timeZone);
  const t = localTime(ms, timeZone);
  const elapsed = (t.hour * 3600 + t.minute * 60 + t.second) * 1000;
  let high = ms - (ms % 1000) + 86_400_000 - elapsed;
  while (dayKey(high, timeZone) === today) high += 3_600_000;
  let low = ms;
  while (high - low > 1000) {
    const middle = low + Math.floor((high - low) / 2);
    if (dayKey(middle, timeZone) === today) low = middle;
    else high = middle;
  }
  // 경계는 항상 정확한 초이므로 (low, high] 안의 유일한 정수 초가 경계다
  return high - (high % 1000) - ms;
}
