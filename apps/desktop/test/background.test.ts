import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ActivityTracker,
  IDLE,
  QUIT_SETTINGS_FILE,
  activityLines,
  androidRunning,
  backgroundNotice,
  isBusy,
  isQuitBehavior,
  loadQuitBehavior,
  irisUpdateLine,
  parseActivity,
  planClose,
  planQuit,
  quitDetail,
  quitMessage,
  saveQuitBehavior,
  trayPlace,
  trayToolTip,
  type Activity,
} from '../src/main/background.ts';
import type { SmallFiles } from '../src/main/files.ts';

const home = '/nonexistent/home';

function memoryFiles(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  const files: SmallFiles = {
    read: async (file) => store.get(file),
    write: async (file, text) => void store.set(file, text),
  };
  return { files, store };
}

describe('실행 중인 것', () => {
  it('백엔드가 보낸 값은 모양이 맞을 때만 받는다', () => {
    expect(parseActivity({ android: 'ready', bots: 1 })).toEqual({
      android: 'ready',
      bots: 1,
    });
    expect(parseActivity({ android: null, bots: 0 })).toEqual(IDLE);
    // Iris-EX 새 판은 판 번호 모양일 때만 (아니면 그 칸만 버린다)
    expect(
      parseActivity({ android: null, bots: 0, irisExUpdate: '0.3.1' })
    ).toEqual({ android: null, bots: 0, irisExUpdate: '0.3.1' });
    for (const odd of ['0.3.1\n악성', 3, '1.0'])
      expect(
        parseActivity({ android: null, bots: 0, irisExUpdate: odd })
      ).toEqual(IDLE);
    expect(irisUpdateLine('0.3.1')).toBe('Iris-EX 새 버전 0.3.1 업데이트…');
    for (const bad of [
      null,
      undefined,
      'ready',
      { android: 1, bots: 0 },
      { android: null },
      { android: null, bots: -1 },
      { android: null, bots: 0.5 },
    ]) {
      expect(parseActivity(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it('안드로이드는 중지됨·준비 전·모름이 아니면 실행 중으로 본다 (오류도)', () => {
    const at = (android: string | null): Activity => ({ android, bots: 0 });
    expect(androidRunning(at(null))).toBe(false);
    expect(androidRunning(at('absent'))).toBe(false);
    expect(androidRunning(at('stopped'))).toBe(false);
    for (const phase of ['starting', 'booting', 'ready', 'stopping', 'error']) {
      expect(androidRunning(at(phase)), phase).toBe(true);
    }
    expect(isBusy(IDLE)).toBe(false);
    expect(isBusy({ android: 'stopped', bots: 1 })).toBe(true);
    expect(isBusy(at('booting'))).toBe(true);
  });
});

describe('판단', () => {
  const busy: Activity = { android: 'ready', bots: 0 };

  it('끝내기: 실행 중인 것이 없으면 그냥 끝내고, 있으면 설정대로 (기본은 묻기)', () => {
    expect(planQuit(IDLE, 'ask', 'user')).toBe('quit');
    expect(planQuit(IDLE, 'stop', 'user')).toBe('quit');
    expect(planQuit(busy, 'ask', 'user')).toBe('ask');
    expect(planQuit(busy, 'background', 'user')).toBe('background');
    expect(planQuit(busy, 'stop', 'user')).toBe('stop-all');
  });

  it('운영체제 종료 중이면 묻지도 남기지도 않는다', () => {
    expect(planQuit(busy, 'ask', 'system')).toBe('stop-all');
    expect(planQuit(busy, 'background', 'system')).toBe('stop-all');
    expect(planQuit(IDLE, 'ask', 'system')).toBe('stop-all');
  });

  it('창 닫기: 실행 중인 것이 있으면 숨기고, 없으면 닫는다', () => {
    expect(planClose(busy)).toBe('hide');
    expect(planClose({ android: null, bots: 2 })).toBe('hide');
    expect(planClose(IDLE)).toBe('close');
  });
});

describe('설정 (quit.json)', () => {
  it('없거나 깨졌거나 모르는 값이면 묻기', async () => {
    const file = join(home, QUIT_SETTINGS_FILE);
    expect(await loadQuitBehavior(home, memoryFiles().files)).toBe('ask');
    for (const text of ['{', '"stop"', '{"behavior":"never"}', 'null']) {
      expect(
        await loadQuitBehavior(home, memoryFiles({ [file]: text }).files),
        text
      ).toBe('ask');
    }
    expect(
      await loadQuitBehavior(
        home,
        memoryFiles({ [file]: '{"behavior":"background"}' }).files
      )
    ).toBe('background');
  });

  it('쓴 값을 다시 읽는다', async () => {
    const { files, store } = memoryFiles();
    await saveQuitBehavior(home, files, 'stop');
    expect(store.get(join(home, QUIT_SETTINGS_FILE))).toBe(
      '{"behavior":"stop"}\n'
    );
    expect(await loadQuitBehavior(home, files)).toBe('stop');
    expect(isQuitBehavior('ask')).toBe(true);
    expect(isQuitBehavior('quit')).toBe(false);
  });
});

describe('문구', () => {
  it('트레이 아이콘이 있는 곳은 운영체제마다 부르는 이름으로', () => {
    expect(trayPlace('darwin')).toBe('메뉴 막대');
    expect(trayPlace('win32')).toBe('작업 표시줄 알림 영역');
    expect(trayPlace('linux')).toBe('트레이');
    expect(quitDetail('darwin')).toContain('메뉴 막대의 Iris-Box 아이콘');
    expect(backgroundNotice('darwin')).toBe(
      '봇과 안드로이드는 계속 실행됩니다. 메뉴 막대의 Iris-Box 아이콘에서 다시 열거나 종료할 수 있습니다.'
    );
    // 트레이가 보이지 않는 데스크톱이 있다: 다시 실행하면 창이 열린다
    expect(backgroundNotice('linux')).toContain(
      'Iris-Box를 다시 실행하면 창이 열립니다.'
    );
  });

  it('묻기 창의 한 줄은 무엇이 실행 중인지에 따라', () => {
    expect(quitMessage({ android: 'ready', bots: 1 })).toBe(
      '안드로이드와 봇이 실행 중입니다.'
    );
    expect(quitMessage({ android: 'booting', bots: 0 })).toBe(
      '안드로이드가 실행 중입니다.'
    );
    expect(quitMessage({ android: 'stopped', bots: 2 })).toBe(
      '봇 2개가 실행 중입니다.'
    );
  });

  it('트레이의 상태 줄과 풍선 도움말', () => {
    expect(activityLines(IDLE)).toEqual([
      '안드로이드 중지됨',
      '실행 중인 봇 없음',
    ]);
    expect(activityLines({ android: 'absent', bots: 1 })).toEqual([
      '안드로이드 중지됨',
      '실행 중인 봇 1개',
    ]);
    expect(activityLines({ android: 'starting', bots: 0 })[0]).toBe(
      '안드로이드 시작 중'
    );
    expect(activityLines({ android: 'error', bots: 0 })[0]).toBe(
      '안드로이드 오류'
    );
    expect(trayToolTip(IDLE, undefined)).toBe('Iris-Box');
    expect(trayToolTip({ android: 'booting', bots: 0 }, '1.3.0')).toBe(
      'Iris-Box — 새 버전 1.3.0 · 안드로이드 부팅 중'
    );
  });
});

describe('ActivityTracker', () => {
  it('보고를 받으면 기억하고 알린다. 새로 묻기는 다음 보고를 기다린다', async () => {
    const onChange = vi.fn();
    const request = vi.fn(() => true);
    const tracker = new ActivityTracker({ request, onChange });
    expect(tracker.last).toEqual(IDLE);
    const fresh = tracker.fresh(1_000);
    expect(request).toHaveBeenCalledTimes(1);
    tracker.update({ android: 'ready', bots: 0 });
    await expect(fresh).resolves.toEqual({ android: 'ready', bots: 0 });
    expect(onChange).toHaveBeenCalledWith({ android: 'ready', bots: 0 });
    expect(tracker.last).toEqual({ android: 'ready', bots: 0 });
  });

  it('물을 곳이 없으면 기다리지 않고, 답이 늦으면 마지막 값', async () => {
    let fire: () => void = () => {};
    const cancelled = vi.fn();
    const tracker = new ActivityTracker({
      request: () => false,
      onChange: () => {},
      setTimer: (run) => {
        fire = run;
        return cancelled;
      },
    });
    await expect(tracker.fresh()).resolves.toEqual(IDLE);

    const slow = new ActivityTracker({
      request: () => true,
      onChange: () => {},
      setTimer: (run) => {
        fire = run;
        return cancelled;
      },
    });
    slow.update({ android: null, bots: 1 });
    const waiting = slow.fresh();
    fire();
    await expect(waiting).resolves.toEqual({ android: null, bots: 1 });
    expect(cancelled).toHaveBeenCalledTimes(1);
    // 늦게 온 보고는 끝난 기다림에 가지 않는다
    slow.update(IDLE);
    expect(cancelled).toHaveBeenCalledTimes(1);
  });
});
