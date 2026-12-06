import { describe, expect, it } from 'vitest';
import type { ScheduleWhen } from '@iris-box/studio-core';
import type { LocalTime } from '../src/clock.ts';
import {
  cronMatches,
  isExcluded,
  parseCron,
  timeMatches,
} from '../src/schedule.ts';

const at = (
  hour: number,
  minute: number,
  extra: Partial<LocalTime> = {}
): LocalTime => ({
  year: 2026,
  month: 12,
  day: 7,
  hour,
  minute,
  second: 0,
  weekday: 1, // 월요일
  ...extra,
});

describe('parseCron — 5칸 cron', () => {
  it('목록·범위·간격·별표를 편다', () => {
    const cron = parseCron('0,30 9-11 */10 1-12/6 1-5');
    expect([...cron.minutes]).toEqual([0, 30]);
    expect([...cron.hours]).toEqual([9, 10, 11]);
    expect([...cron.days]).toEqual([1, 11, 21, 31]);
    expect([...cron.months]).toEqual([1, 7]);
    expect([...cron.weekdays]).toEqual([1, 2, 3, 4, 5]);
    expect(cron.anyDay).toBe(false);
    expect(cron.anyWeekday).toBe(false);
  });

  it('"5/15" 는 5 부터 끝까지 15 간격, 요일 7 은 일요일', () => {
    const cron = parseCron(' 5/15 * * * 7 ');
    expect([...cron.minutes]).toEqual([5, 20, 35, 50]);
    expect(cron.weekdays.has(0)).toBe(true);
    expect(cron.anyDay).toBe(true);
  });

  it.each([
    ['* * * *', '다섯 칸'],
    ['x * * * *', '읽을 수 없습니다'],
    ['60 * * * *', '범위가 아닙니다'],
    ['* * 0 * *', '범위가 아닙니다'],
    ['5-1 * * * *', '범위가 아닙니다'],
    ['*/0 * * * *', '범위가 아닙니다'],
  ])('%s 은 던진다', (expression, message) => {
    expect(() => parseCron(expression)).toThrow(message);
  });
});

describe('cronMatches', () => {
  it('분·시·월이 맞아야 한다', () => {
    const cron = parseCron('30 9 * 12 *');
    expect(cronMatches(cron, at(9, 30))).toBe(true);
    expect(cronMatches(cron, at(9, 31))).toBe(false);
    expect(cronMatches(cron, at(10, 30))).toBe(false);
    expect(cronMatches(cron, at(9, 30, { month: 11 }))).toBe(false);
  });

  it('일·요일 중 하나가 별표면 둘 다 맞아야, 둘 다 정해지면 하나만 맞아도 된다', () => {
    const weekdayOnly = parseCron('0 9 * * 2');
    expect(cronMatches(weekdayOnly, at(9, 0))).toBe(false);
    expect(cronMatches(weekdayOnly, at(9, 0, { weekday: 2 }))).toBe(true);
    const both = parseCron('0 9 15 * 2');
    expect(cronMatches(both, at(9, 0, { day: 15 }))).toBe(true);
    expect(cronMatches(both, at(9, 0, { weekday: 2 }))).toBe(true);
    expect(cronMatches(both, at(9, 0))).toBe(false);
  });
});

describe('isExcluded — 보내지 않을 시간대 [from, to)', () => {
  it('보통 구간', () => {
    const exclude = [{ from: '06:00', to: '06:10' }];
    expect(isExcluded(exclude, at(6, 0))).toBe(true);
    expect(isExcluded(exclude, at(6, 9))).toBe(true);
    expect(isExcluded(exclude, at(6, 10))).toBe(false);
    expect(isExcluded(undefined, at(6, 0))).toBe(false);
  });

  it('자정을 넘는 구간', () => {
    const exclude = [{ from: '23:00', to: '07:00' }];
    expect(isExcluded(exclude, at(23, 30))).toBe(true);
    expect(isExcluded(exclude, at(3, 0))).toBe(true);
    expect(isExcluded(exclude, at(7, 0))).toBe(false);
    expect(isExcluded(exclude, at(12, 0))).toBe(false);
  });
});

describe('timeMatches', () => {
  it('daily: 시각과 요일', () => {
    const weekdays: ScheduleWhen = {
      kind: 'daily',
      at: '09:00',
      days: [1, 2, 3, 4, 5],
    };
    expect(timeMatches(weekdays, at(9, 0), 0, undefined)).toBe(true);
    expect(timeMatches(weekdays, at(9, 1), 0, undefined)).toBe(false);
    expect(timeMatches(weekdays, at(9, 0, { weekday: 0 }), 0, undefined)).toBe(
      false
    );
    const everyDay = { kind: 'daily', at: '09:00' } as const;
    expect(timeMatches(everyDay, at(9, 0, { weekday: 6 }), 0, undefined)).toBe(
      true
    );
  });

  it('interval + 정각 정렬', () => {
    const when = { kind: 'interval', minutes: 30, alignToClock: true } as const;
    expect(timeMatches(when, at(9, 30), 0, undefined)).toBe(true);
    expect(timeMatches(when, at(9, 31), 0, undefined)).toBe(false);
  });

  it('interval: 처음이거나 마지막 실행에서 그만큼 지났을 때', () => {
    const when = {
      kind: 'interval',
      minutes: 10,
      alignToClock: false,
    } as const;
    const now = 100 * 60_000;
    expect(timeMatches(when, at(1, 40), now, undefined)).toBe(true);
    expect(timeMatches(when, at(1, 40), now, now - 9 * 60_000)).toBe(false);
    expect(timeMatches(when, at(1, 40), now, now - 10 * 60_000)).toBe(true);
  });

  it('cron: 식이 틀리면 던진다', () => {
    expect(
      timeMatches({ kind: 'cron', expression: '0 9 * * 1' }, at(9, 0), 0, 0)
    ).toBe(true);
    expect(() =>
      timeMatches({ kind: 'cron', expression: 'bad cron' }, at(9, 0), 0, 0)
    ).toThrow();
  });
});
