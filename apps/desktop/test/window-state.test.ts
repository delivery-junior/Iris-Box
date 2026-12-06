import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SmallFiles } from '../src/main/files.ts';
import {
  DEFAULT_SIZE,
  WINDOW_STATE_FILE,
  loadWindowState,
  sanitizeWindowState,
  saveWindowState,
} from '../src/main/window-state.ts';

const screen = [{ x: 0, y: 0, width: 1920, height: 1080 }];
const fallback = { ...DEFAULT_SIZE, maximized: false };

describe('sanitizeWindowState', () => {
  it('보이는 곳의 값은 그대로 살린다', () => {
    expect(
      sanitizeWindowState(
        { x: 10, y: 20, width: 1000, height: 700, maximized: true },
        screen
      )
    ).toEqual({ x: 10, y: 20, width: 1000, height: 700, maximized: true });
  });

  it('화면 밖이면 위치만 버린다 (모니터를 뗀 경우)', () => {
    expect(
      sanitizeWindowState({ x: 5000, y: 20, width: 1000, height: 700 }, screen)
    ).toEqual({ width: 1000, height: 700, maximized: false });
    expect(
      sanitizeWindowState({ x: 1850, y: 20, width: 1000, height: 700 }, screen)
    ).toEqual({ width: 1000, height: 700, maximized: false });
    expect(
      sanitizeWindowState({ x: 10, y: 1000, width: 1000, height: 700 }, screen)
    ).toEqual({ width: 1000, height: 700, maximized: false });
    expect(
      sanitizeWindowState({ x: 1.5, y: 20, width: 1000, height: 700 }, screen)
    ).toEqual({ width: 1000, height: 700, maximized: false });
  });

  it('모르는 모양·너무 작은 크기는 기본 크기', () => {
    for (const value of [
      undefined,
      null,
      'x',
      {},
      { width: 500, height: 700 },
      { width: 1000, height: 100 },
      { width: 99_999, height: 700 },
      { width: '1000', height: 700 },
    ]) {
      expect(sanitizeWindowState(value, screen), JSON.stringify(value)).toEqual(
        fallback
      );
    }
  });
});

describe('창 위치 파일', () => {
  it('남긴 것을 다시 읽는다', async () => {
    const store = new Map<string, string>();
    const files: SmallFiles = {
      read: async (file) => store.get(file),
      write: async (file, text) => void store.set(file, text),
    };
    await saveWindowState(
      '/home',
      files,
      { x: 1, y: 2, width: 1000, height: 700 },
      false
    );
    expect([...store.keys()]).toEqual([join('/home', WINDOW_STATE_FILE)]);
    await expect(loadWindowState('/home', files, screen)).resolves.toEqual({
      x: 1,
      y: 2,
      width: 1000,
      height: 700,
      maximized: false,
    });
  });

  it('없거나 깨졌거나 읽지 못하면 기본 크기', async () => {
    const read = vi
      .fn<SmallFiles['read']>()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('{')
      .mockRejectedValueOnce(new Error('EACCES'));
    const files: SmallFiles = { read, write: vi.fn() };
    for (let i = 0; i < 3; i += 1) {
      await expect(loadWindowState('/home', files, screen)).resolves.toEqual(
        fallback
      );
    }
  });
});
