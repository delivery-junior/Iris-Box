import { describe, expect, it, vi } from 'vitest';
import type { SmallFiles } from '../../src/main/files.ts';
import {
  CHECK_INTERVAL_MS,
  UPDATE_MODE,
  UPDATE_SETTINGS_FILE,
  UpdateNotifier,
  createUpdateNotifier,
  loadUpdateSettings,
  type UpdateCheck,
} from '../../src/main/update/index.ts';

const HOME = '/home/test/.config/Iris-Box';
const SETTINGS = `${HOME}/${UPDATE_SETTINGS_FILE}`;

function memoryFiles(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const files: SmallFiles = {
    read: async (file) => store.get(file),
    write: async (file, text) => {
      store.set(file, text);
    },
  };
  return { store, files };
}

function fakeTimer() {
  const timers = new Map<number, { callback: () => void; ms: number }>();
  let next = 1;
  return {
    timers,
    timer: {
      setInterval: (callback: () => void, ms: number) => {
        const id = next++;
        timers.set(id, { callback, ms });
        return id;
      },
      clearInterval: (id: unknown) => {
        timers.delete(id as number);
      },
    },
    fire() {
      for (const { callback } of timers.values()) callback();
    },
  };
}

const available = (version: string): UpdateCheck => ({
  status: 'available',
  current: '0.1.0',
  latest: {
    version,
    url: `https://github.com/delivery-junior/Iris-Box/releases/tag/app-v${version}`,
  },
});

describe('loadUpdateSettings', () => {
  it('파일이 없거나 깨졌거나 모르는 값이면 켬, false 일 때만 끔', async () => {
    const cases: [string | undefined, boolean][] = [
      [undefined, true],
      ['{', true],
      ['null', true],
      ['{"enabled":"no"}', true],
      ['{"enabled":true}', true],
      ['{"enabled":false}', false],
    ];
    for (const [text, enabled] of cases) {
      const { files } = memoryFiles(
        text === undefined ? {} : { [SETTINGS]: text }
      );
      expect(await loadUpdateSettings(HOME, files), String(text)).toEqual({
        enabled,
      });
    }
  });
});

describe('UpdateNotifier', () => {
  it('갱신은 알림만 한다 (받지도 설치하지도 않음)', () => {
    expect(UPDATE_MODE).toBe('notify-only');
  });

  it('시작할 때 한 번, 그 뒤 24시간마다 확인하고 새 판은 한 번만 알린다', async () => {
    const { files } = memoryFiles();
    const { timer, timers, fire } = fakeTimer();
    const results = [
      available('0.2.0'),
      available('0.2.0'),
      available('0.3.0'),
    ];
    const check = vi.fn(async () => results.shift()!);
    const onAvailable = vi.fn();
    const onResult = vi.fn();
    const notifier = new UpdateNotifier({
      homeDir: HOME,
      files,
      check,
      onAvailable,
      onResult,
      timer,
    });
    await notifier.start();
    expect(notifier.isEnabled()).toBe(true);
    expect(check).toHaveBeenCalledTimes(1);
    expect([...timers.values()].map((t) => t.ms)).toEqual([CHECK_INTERVAL_MS]);
    expect(onAvailable).toHaveBeenCalledTimes(1);
    expect(notifier.latest()?.version).toBe('0.2.0');

    fire();
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    expect(onAvailable).toHaveBeenCalledTimes(1); // 같은 판은 다시 알리지 않음

    fire();
    await vi.waitFor(() => expect(onAvailable).toHaveBeenCalledTimes(2));
    expect(onAvailable).toHaveBeenLastCalledWith({
      version: '0.3.0',
      url: 'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v0.3.0',
    });
    expect(onResult).toHaveBeenCalledTimes(3);

    notifier.stop();
    expect(timers.size).toBe(0);
    notifier.stop(); // 두 번 멈춰도 괜찮다
  });

  it('새 판이 없거나 오류면 알리지 않는다', async () => {
    const { files } = memoryFiles();
    const onAvailable = vi.fn();
    const results: UpdateCheck[] = [
      { status: 'current', current: '0.1.0' },
      { status: 'error', current: '0.1.0', reason: 'network' },
    ];
    const notifier = new UpdateNotifier({
      homeDir: HOME,
      files,
      check: async () => results.shift()!,
      onAvailable,
      timer: fakeTimer().timer,
    });
    await notifier.start();
    expect(await notifier.checkNow()).toEqual({
      status: 'error',
      current: '0.1.0',
      reason: 'network',
    });
    expect(onAvailable).not.toHaveBeenCalled();
    expect(notifier.latest()).toBeUndefined();
  });

  it('꺼 두면 묻지 않고, 켜면 파일에 남기고 바로 확인한다', async () => {
    const { files, store } = memoryFiles({ [SETTINGS]: '{"enabled":false}\n' });
    const { timer, timers } = fakeTimer();
    const check = vi.fn(async () => available('0.2.0'));
    const notifier = new UpdateNotifier({
      homeDir: HOME,
      files,
      check,
      onAvailable: () => {},
      timer,
    });
    await notifier.start();
    expect(notifier.isEnabled()).toBe(false);
    expect(await notifier.checkNow()).toBeUndefined();
    expect(check).not.toHaveBeenCalled();
    expect(timers.size).toBe(0);

    await notifier.setEnabled(false); // 이미 꺼짐 — 아무것도 하지 않음
    expect(store.get(SETTINGS)).toBe('{"enabled":false}\n');

    await notifier.setEnabled(true);
    expect(store.get(SETTINGS)).toBe('{"enabled":true}\n');
    expect(check).toHaveBeenCalledTimes(1);
    expect(timers.size).toBe(1);

    await notifier.setEnabled(false);
    expect(store.get(SETTINGS)).toBe('{"enabled":false}\n');
    expect(timers.size).toBe(0);
    // 이미 찾은 판은 남는다
    expect(notifier.latest()?.version).toBe('0.2.0');
  });

  it('확인하는 사이에 끄면 알리지 않는다', async () => {
    const { files } = memoryFiles();
    let answer: (result: UpdateCheck) => void = () => {};
    const onAvailable = vi.fn();
    const notifier = new UpdateNotifier({
      homeDir: HOME,
      files,
      check: () => new Promise((resolve) => (answer = resolve)),
      onAvailable,
      timer: fakeTimer().timer,
    });
    const started = notifier.start();
    await vi.waitFor(async () => {
      await Promise.resolve();
      expect(answer).not.toBeUndefined();
    });
    await notifier.setEnabled(false);
    answer(available('0.2.0'));
    await started;
    expect(onAvailable).not.toHaveBeenCalled();
    expect(notifier.latest()).toBeUndefined();
  });

  it('설정을 쓰지 못하면 켜고 끈 상태를 바꾸지 않는다', async () => {
    const { timer, timers } = fakeTimer();
    const notifier = new UpdateNotifier({
      homeDir: HOME,
      files: {
        read: async () => undefined,
        write: async () => {
          throw new Error('디스크가 꽉 참');
        },
      },
      check: async () => ({ status: 'current', current: '0.1.0' }),
      onAvailable: () => {},
      timer,
    });
    await notifier.start();
    await expect(notifier.setEnabled(false)).rejects.toThrow('디스크가 꽉 참');
    expect(notifier.isEnabled()).toBe(true);
    expect(timers.size).toBe(1);
  });

  it('멈춘 뒤에는 끝나지 않은 시작·확인이 타이머를 걸거나 알리지 않는다', async () => {
    // 설정을 읽는 사이에 멈춤
    let release: () => void = () => {};
    const { timer, timers } = fakeTimer();
    const check = vi.fn(async () => available('0.2.0'));
    const onAvailable = vi.fn();
    const slow = new UpdateNotifier({
      homeDir: HOME,
      files: {
        read: () =>
          new Promise<string | undefined>((resolve) => {
            release = () => resolve(undefined);
          }),
        write: async () => {},
      },
      check,
      onAvailable,
      timer,
    });
    const starting = slow.start();
    slow.stop();
    release();
    await starting;
    expect(timers.size).toBe(0);
    expect(check).not.toHaveBeenCalled();
    // 멈춘 뒤 켜도 타이머를 걸지 않는다
    await slow.setEnabled(false);
    await slow.setEnabled(true);
    expect(timers.size).toBe(0);

    // 확인하는 사이에 멈춤
    let answer: (result: UpdateCheck) => void = () => {};
    const pending = new UpdateNotifier({
      homeDir: HOME,
      files: memoryFiles().files,
      check: () => new Promise((resolve) => (answer = resolve)),
      onAvailable,
      timer: fakeTimer().timer,
    });
    const started = pending.start();
    await vi.waitFor(async () => {
      await Promise.resolve();
      expect(answer).not.toBeUndefined();
    });
    pending.stop();
    answer(available('0.2.0'));
    await started;
    expect(onAvailable).not.toHaveBeenCalled();
  });

  it('기본 타이머는 프로세스를 붙잡지 않고, 멈추면 지운다', async () => {
    const { files } = memoryFiles();
    const unref = vi.fn();
    const handle = { unref };
    const set = vi
      .spyOn(globalThis, 'setInterval')
      .mockReturnValue(handle as unknown as ReturnType<typeof setInterval>);
    const clear = vi
      .spyOn(globalThis, 'clearInterval')
      .mockImplementation(() => {});
    try {
      const notifier = new UpdateNotifier({
        homeDir: HOME,
        files,
        check: async () => ({ status: 'current', current: '0.1.0' }),
        onAvailable: () => {},
      });
      await notifier.start();
      expect(set).toHaveBeenCalledWith(expect.any(Function), CHECK_INTERVAL_MS);
      expect(unref).toHaveBeenCalled();
      // 타이머가 부르는 함수는 확인을 한다
      (set.mock.calls[0]?.[0] as () => void)();
      notifier.stop();
      expect(clear).toHaveBeenCalledWith(handle);
    } finally {
      set.mockRestore();
      clear.mockRestore();
    }
  });
});

describe('createUpdateNotifier', () => {
  it('주어진 fetch 와 판으로 릴리스 목록을 묻는다', async () => {
    const { files } = memoryFiles();
    const asked: string[] = [];
    const onAvailable = vi.fn();
    const notifier = createUpdateNotifier({
      homeDir: HOME,
      files,
      version: '0.1.0',
      url: 'http://127.0.0.1:9/releases',
      fetch: async (url) => {
        asked.push(url);
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          body: new Response(
            JSON.stringify([
              { tag_name: 'app-v0.2.0', draft: false, prerelease: false },
            ])
          ).body,
        };
      },
      onAvailable,
      timer: fakeTimer().timer,
    });
    await notifier.start();
    expect(asked).toEqual(['http://127.0.0.1:9/releases']);
    expect(onAvailable).toHaveBeenCalledWith({
      version: '0.2.0',
      url: 'https://github.com/delivery-junior/Iris-Box/releases/tag/app-v0.2.0',
    });
    notifier.stop();
  });
});
