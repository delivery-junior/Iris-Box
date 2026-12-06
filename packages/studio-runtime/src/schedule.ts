// 스케줄 트리거의 "지금이 그때인가" 계산. 시각은 모두 프로젝트(또는 기능)의 시간대로 읽는다.
// node-iris 의 @Schedule 은 20초마다 깨우기만 하고, 판단은 여기서 한다 (docs/STUDIO.md 2.1).
import type { ScheduleTrigger } from '@iris-box/studio-core';
import { type LocalTime, clockOf } from './clock.ts';

interface CronField {
  min: number;
  max: number;
}
const FIELDS: CronField[] = [
  { min: 0, max: 59 }, // 분
  { min: 0, max: 23 }, // 시
  { min: 1, max: 31 }, // 일
  { min: 1, max: 12 }, // 월
  { min: 0, max: 7 }, // 요일 (0 과 7 은 일요일)
];

export interface Cron {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  /** 일·요일 칸이 '*' 였는지 (둘 다 제한되면 "어느 하나라도 맞으면" — 보통의 cron 규칙) */
  anyDay: boolean;
  anyWeekday: boolean;
}

function parseField(text: string, field: CronField): Set<number> {
  const values = new Set<number>();
  for (const item of text.split(',')) {
    const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(item);
    if (!match) throw new Error(`"${item}" 을 읽을 수 없습니다`);
    const [, range, from, to, stepText] = match;
    const step = stepText === undefined ? 1 : Number(stepText);
    let low = field.min;
    let high = field.max;
    if (range !== '*') {
      low = Number(from);
      // "5/15" 는 5 부터 끝까지 15 간격
      high = to !== undefined ? Number(to) : stepText ? field.max : low;
    }
    if (low < field.min || high > field.max || low > high || step < 1) {
      throw new Error(`"${item}" 은 ${field.min}~${field.max} 범위가 아닙니다`);
    }
    for (let v = low; v <= high; v += step) values.add(v);
  }
  return values;
}

/** cron 5칸(분 시 일 월 요일). 잘못되면 던진다 */
export function parseCron(expression: string): Cron {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error('cron 식은 다섯 칸(분 시 일 월 요일)이어야 합니다');
  }
  const [minutes, hours, days, months, weekdays] = parts.map((p, i) =>
    parseField(p, FIELDS[i] as CronField)
  ) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  if (weekdays.has(7)) weekdays.add(0);
  return {
    minutes,
    hours,
    days,
    months,
    weekdays,
    anyDay: parts[2] === '*',
    anyWeekday: parts[4] === '*',
  };
}

export function cronMatches(cron: Cron, t: LocalTime): boolean {
  if (!cron.minutes.has(t.minute) || !cron.hours.has(t.hour)) return false;
  if (!cron.months.has(t.month)) return false;
  const day = cron.days.has(t.day);
  const weekday = cron.weekdays.has(t.weekday);
  if (cron.anyDay || cron.anyWeekday) return day && weekday;
  return day || weekday;
}

const minutesOf = (clock: string) =>
  Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));

/** 제외 시간대 [from, to). from > to 이면 자정을 넘는다 */
export function isExcluded(
  exclude: ScheduleTrigger['exclude'],
  t: LocalTime
): boolean {
  const now = t.hour * 60 + t.minute;
  return (exclude ?? []).some(({ from, to }) => {
    const a = minutesOf(from);
    const b = minutesOf(to);
    return a <= b ? now >= a && now < b : now >= a || now < b;
  });
}

/**
 * 시각만 본다 (같은 분 중복과 제외 시간대는 부르는 쪽이 본다).
 * lastRunMs: 정각 정렬이 아닌 interval 에서 마지막으로 실행한 시각.
 */
export function timeMatches(
  when: ScheduleTrigger['when'],
  t: LocalTime,
  nowMs: number,
  lastRunMs: number | undefined
): boolean {
  switch (when.kind) {
    case 'daily':
      return (
        clockOf(t) === when.at && (when.days ?? [t.weekday]).includes(t.weekday)
      );
    case 'interval':
      if (when.alignToClock) {
        return (t.hour * 60 + t.minute) % when.minutes === 0;
      }
      return (
        lastRunMs === undefined ||
        Math.floor(nowMs / 60_000) - Math.floor(lastRunMs / 60_000) >=
          when.minutes
      );
    case 'cron':
      return cronMatches(parseCron(when.expression), t);
  }
}
