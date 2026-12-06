// 창 위치·크기를 <설정 폴더>/window-state.json 에 두었다가 다음에 그대로 연다.
// 파일은 사람이 고칠 수도 있고 모니터 구성이 바뀌었을 수도 있으므로, 읽은 값은 검사하고 화면 밖이면 위치를 버린다.
import { join } from 'node:path';
import type { SmallFiles } from './files.ts';

export const WINDOW_STATE_FILE = 'window-state.json';
export const DEFAULT_SIZE = { width: 1200, height: 800 } as const;
export const MIN_SIZE = { width: 960, height: 600 } as const;
/** 창의 이만큼은 어느 화면 안에 보여야 위치를 살린다 */
const VISIBLE = 100;
const MAX_SIDE = 16_384;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  width: number;
  height: number;
  /** 없으면 운영체제가 정한다 (가운데) */
  x?: number;
  y?: number;
  maximized: boolean;
}

const isInt = (value: unknown, min: number, max: number): value is number =>
  Number.isInteger(value) &&
  (value as number) >= min &&
  (value as number) <= max;

function overlaps(a: Rect, b: Rect): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width >= VISIBLE && height >= VISIBLE;
}

/** 읽은 값을 검사한다. 모르는 모양이면 기본 크기 */
export function sanitizeWindowState(
  value: unknown,
  workAreas: readonly Rect[]
): WindowState {
  const fallback: WindowState = { ...DEFAULT_SIZE, maximized: false };
  if (typeof value !== 'object' || value === null) return fallback;
  const saved = value as Record<string, unknown>;
  if (
    !isInt(saved.width, MIN_SIZE.width, MAX_SIDE) ||
    !isInt(saved.height, MIN_SIZE.height, MAX_SIDE)
  ) {
    return fallback;
  }
  const state: WindowState = {
    width: saved.width,
    height: saved.height,
    maximized: saved.maximized === true,
  };
  if (
    isInt(saved.x, -MAX_SIDE, MAX_SIDE) &&
    isInt(saved.y, -MAX_SIDE, MAX_SIDE) &&
    workAreas.some((area) =>
      overlaps({ x: saved.x as number, y: saved.y as number, ...state }, area)
    )
  ) {
    state.x = saved.x;
    state.y = saved.y;
  }
  return state;
}

export async function loadWindowState(
  homeDir: string,
  files: SmallFiles,
  workAreas: readonly Rect[]
): Promise<WindowState> {
  let parsed: unknown;
  try {
    const text = await files.read(join(homeDir, WINDOW_STATE_FILE));
    parsed = text === undefined ? undefined : JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return sanitizeWindowState(parsed, workAreas);
}

export function saveWindowState(
  homeDir: string,
  files: SmallFiles,
  bounds: Rect,
  maximized: boolean
): Promise<void> {
  const state: WindowState = { ...bounds, maximized };
  return files.write(
    join(homeDir, WINDOW_STATE_FILE),
    `${JSON.stringify(state)}\n`
  );
}
