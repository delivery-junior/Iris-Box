import { describe, expect, it } from 'vitest';
import {
  clockOf,
  dayKey,
  isTimeZone,
  localTime,
  msUntilNextDay,
} from '../src/clock.ts';

const SEOUL = 'Asia/Seoul';
const NEW_YORK = 'America/New_York';

describe('localTime · dayKey · clockOf', () => {
  it('프로세스의 TZ와 무관하게 그 시간대로 읽는다', () => {
    // 2026-12-06 15:30:05 UTC = 서울 12월 7일 00:30:05 (월요일)
    const ms = Date.UTC(2026, 11, 6, 15, 30, 5);
    expect(localTime(ms, SEOUL)).toEqual({
      year: 2026,
      month: 12,
      day: 7,
      hour: 0,
      minute: 30,
      second: 5,
      weekday: 1,
    });
    expect(dayKey(ms, SEOUL)).toBe('2026-12-07');
    expect(dayKey(ms, 'UTC')).toBe('2026-12-06');
    expect(clockOf(localTime(ms, SEOUL))).toBe('00:30');
  });

  it('isTimeZone: 알 수 없는 시간대를 거른다', () => {
    expect(isTimeZone(SEOUL)).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('msUntilNextDay — 그 시간대의 다음 자정까지', () => {
  it('서울: 23:59:30이면 30초', () => {
    const ms = Date.UTC(2026, 11, 7, 14, 59, 30); // 서울 23:59:30
    expect(msUntilNextDay(ms, SEOUL)).toBe(30_000);
  });

  it('밀리초가 있어도 자정까지 정확히 센다', () => {
    const ms = Date.UTC(2026, 11, 7, 14, 59, 59, 250);
    expect(msUntilNextDay(ms, SEOUL)).toBe(750);
  });

  it('서머타임이 시작하는 날(23시간)', () => {
    // 2026-03-08 은 뉴욕의 서머타임 시작일. 00:30 EST(05:30 UTC) → 다음 자정 00:00 EDT(04:00 UTC 3월 9일)
    const ms = Date.UTC(2026, 2, 8, 5, 30);
    expect(msUntilNextDay(ms, NEW_YORK)).toBe(22.5 * 3_600_000);
  });

  it('서머타임이 끝나는 날(25시간)', () => {
    // 2026-11-01 은 뉴욕의 서머타임 끝. 00:30 EDT(04:30 UTC) → 다음 자정 00:00 EST(05:00 UTC 11월 2일)
    const ms = Date.UTC(2026, 10, 1, 4, 30);
    expect(msUntilNextDay(ms, NEW_YORK)).toBe(24.5 * 3_600_000);
  });
});
