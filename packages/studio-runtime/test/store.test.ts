import { describe, expect, it } from 'vitest';
import {
  STATE_MESSAGES,
  type StateData,
  StateStore,
  emptyState,
  parseState,
} from '../src/store.ts';
import { fakeEnv, settle } from './fakes.ts';

const PATH = '/bot/.studio/state.json';
const NOW = Date.UTC(2026, 11, 7, 3, 0, 0);

describe('parseState', () => {
  it('JSON 이 아니거나, 판이 다르거나, 칸이 빠지면 null', () => {
    expect(parseState('{')).toBeNull();
    expect(parseState('[]')).toBeNull();
    expect(parseState('null')).toBeNull();
    expect(
      parseState(JSON.stringify({ ...emptyState(), version: 2 }))
    ).toBeNull();
    const missing: Partial<StateData> = emptyState();
    delete missing.activity;
    expect(parseState(JSON.stringify(missing))).toBeNull();
    expect(
      parseState(JSON.stringify({ ...emptyState(), throttle: [] }))
    ).toBeNull();
  });

  it('칸 안의 모양이 틀린 항목만 버리고 나머지는 살린다', () => {
    const text = JSON.stringify({
      version: 1,
      throttle: { good: [1, 2], text: 'x', bad: [1, 'x'], neg: [-1] },
      daily: {
        good: { day: '2026-12-07', count: 2 },
        bad: { day: 1, count: 2 },
      },
      cards: { good: { day: '2026-12-07', failures: 1 }, bad: null },
      schedule: { good: { minute: 'm', at: 5 }, bad: { minute: 'm', at: 'x' } },
      lastSent: { good: { hash: 'h', activity: 0 }, bad: { hash: 'h' } },
      activity: { good: 3, bad: Number.MAX_VALUE * 0 - 1, nan: 'NaN' },
    });
    expect(parseState(text)).toEqual({
      version: 1,
      throttle: { good: [1, 2] },
      daily: { good: { day: '2026-12-07', count: 2 } },
      cards: { good: { day: '2026-12-07', failures: 1 } },
      schedule: { good: { minute: 'm', at: 5 } },
      lastSent: { good: { hash: 'h', activity: 0 } },
      activity: { good: 3 },
    });
  });
});

describe('StateStore', () => {
  it('파일이 없으면 비어 있는 상태로 시작한다', async () => {
    const env = fakeEnv({ now: NOW });
    const store = new StateStore(env, PATH);
    await store.load();
    expect(store.data).toEqual(emptyState());
    expect(env.logs).toEqual([]);
  });

  it('깨진 파일: 기본값으로 시작하고 경고하고, 깨진 글을 옆에 남긴다', async () => {
    const env = fakeEnv({ now: NOW });
    env.files.set(PATH, '{"version":1,"thro');
    const store = new StateStore(env, PATH);
    await store.load();
    expect(store.data).toEqual(emptyState());
    expect(env.logs).toEqual([
      { level: 'warn', message: STATE_MESSAGES.broken(PATH) },
    ]);
    expect(env.files.get(`${PATH}.broken`)).toBe('{"version":1,"thro');
  });

  it('깨진 글을 남기지 못해도 시작한다', async () => {
    const env = fakeEnv({ now: NOW });
    env.files.set(PATH, 'garbage');
    env.failWrites = true;
    const store = new StateStore(env, PATH);
    await expect(store.load()).resolves.toBeUndefined();
    expect(store.data).toEqual(emptyState());
  });

  it('읽을 때 다시 쓸 일이 없는 기록을 버린다', async () => {
    const env = fakeEnv({ now: NOW });
    env.files.set(
      PATH,
      JSON.stringify({
        ...emptyState(),
        throttle: {
          old: [NOW - 90_000_000],
          mixed: [NOW - 90_000_000, NOW - 1000],
        },
        daily: {
          today: { day: '2026-12-07', count: 1 },
          old: { day: '2026-12-01', count: 9 },
        },
        cards: {
          old: { day: '2026-11-30', failures: 2 },
          recent: { day: '2026-12-05', failures: 1 },
        },
      })
    );
    const store = new StateStore(env, PATH);
    await store.load();
    expect(store.data.throttle).toEqual({ mixed: [NOW - 1000] });
    expect(store.data.daily).toEqual({
      today: { day: '2026-12-07', count: 1 },
    });
    expect(store.data.cards).toEqual({
      recent: { day: '2026-12-05', failures: 1 },
    });
  });

  it('다시 만들어도 기록이 남는다 (원자적 쓰기)', async () => {
    const env = fakeEnv({ now: NOW });
    const first = new StateStore(env, PATH);
    first.data.activity['1'] = 4;
    await first.save();
    const second = new StateStore(env, PATH);
    await second.load();
    expect(second.data.activity).toEqual({ '1': 4 });
  });

  it('쓰는 중에 여러 번 바뀌어도 쓰기는 모아서 한다', async () => {
    const env = fakeEnv({ now: NOW });
    const store = new StateStore(env, PATH);
    store.data.activity['1'] = 1;
    const a = store.save();
    store.data.activity['1'] = 2;
    const b = store.save();
    expect(a).toBe(b);
    await b;
    expect(env.writes).toEqual([PATH]);
    expect(JSON.parse(env.files.get(PATH) as string).activity).toEqual({
      '1': 2,
    });
    // 쓰기가 시작된 뒤의 변경은 다음 쓰기가 맡는다
    store.data.activity['1'] = 3;
    await store.save();
    expect(env.writes).toEqual([PATH, PATH]);
  });

  it('쓰지 못하면 경고만 남긴다', async () => {
    const env = fakeEnv({ now: NOW });
    env.failWrites = true;
    const store = new StateStore(env, PATH);
    await store.save();
    expect(env.logs).toEqual([
      {
        level: 'warn',
        message: STATE_MESSAGES.saveFailed('디스크가 가득 찼습니다'),
      },
    ]);
  });

  it('saveLater: 모아서 한 번, 그 사이의 save 는 기다리던 쓰기를 대신한다', async () => {
    const env = fakeEnv({ now: NOW });
    const store = new StateStore(env, PATH);
    store.saveLater(5000);
    store.saveLater(5000);
    expect(env.timers.filter((t) => !t.cleared)).toHaveLength(1);
    env.advance(5000);
    await settle();
    expect(env.writes).toEqual([PATH]);

    store.saveLater(5000);
    await store.save();
    expect(env.timers.every((t) => t.cleared)).toBe(true);
    expect(env.writes).toEqual([PATH, PATH]);
  });

  it('flush: 기다리는 쓰기가 있으면 지금 쓴다', async () => {
    const env = fakeEnv({ now: NOW });
    const store = new StateStore(env, PATH);
    await store.flush();
    expect(env.writes).toEqual([]);
    store.saveLater(5000);
    await store.flush();
    expect(env.writes).toEqual([PATH]);
  });

  it('경로가 없으면(샌드박스) 메모리에만 둔다', async () => {
    const env = fakeEnv({ now: NOW });
    const store = new StateStore(env, null);
    await store.load();
    store.saveLater(10);
    await store.save();
    expect(env.timers).toEqual([]);
    expect(env.writes).toEqual([]);
  });

  it('copy: 지금 상태를 복사하고 원본에 쓰지 않는다', async () => {
    const env = fakeEnv({ now: NOW });
    const store = new StateStore(env, PATH);
    store.data.activity['1'] = 1;
    const copy = store.copy();
    copy.data.activity['1'] = 99;
    await copy.save();
    expect(store.data.activity['1']).toBe(1);
    expect(env.writes).toEqual([]);
  });
});
