// 창을 닫을 때와 앱을 끝낼 때의 판단, 트레이 메뉴의 실행 상태 (docs/ARCHITECTURE.md "수명 주기").
// - 창 닫기: 안드로이드나 봇이 실행 중이면 창만 숨기고 백그라운드에서 계속 실행한다(그 실행에서 처음 한 번 알림). 아무것도 없으면 끝낸다.
// - 끝내기(Cmd+Q, 트레이·앱 메뉴의 종료): 실행 중인 것이 있으면 묻는다 — 백그라운드에서 계속 실행 / 모두 중지하고 종료 / 취소.
//   "다시 묻지 않기"를 고르면 그 답을 설정(<설정 폴더>/quit.json)에 남기고, 설정 화면에서 바꿀 수 있다.
// - 운영체제 종료·로그아웃: 묻지 않고 모두 중지를 짧게 시도한다 (운영체제를 붙잡지 않는다).
// 실행 중인 것은 백엔드가 알려 준다 (backend-host 의 activity 보고). 여기는 Electron 을 모른다 — 판단과 문구만.
import { join } from 'node:path';
import type { SmallFiles } from './files.ts';

/** 백엔드가 알려 주는 실행 중인 것 (@iris-box/backend 의 BackendActivity 와 같은 모양) */
export interface Activity {
  /** 안드로이드의 단계 (RuntimePhase). 모르면 null */
  android: string | null;
  /** 설치·시작·실행·정지 중인 봇의 수 */
  bots: number;
  /** Iris-EX 의 새 판. 없으면 없다 */
  irisExUpdate?: string;
}

export const IDLE: Activity = { android: null, bots: 0 };

const IRIS_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

/** 백엔드가 보낸 값의 모양을 확인한다. 틀리면 undefined (버린다) */
export function parseActivity(value: unknown): Activity | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { android, bots, irisExUpdate } = value as Record<string, unknown>;
  if (android !== null && typeof android !== 'string') return undefined;
  if (typeof bots !== 'number' || !Number.isInteger(bots) || bots < 0) {
    return undefined;
  }
  const activity: Activity = { android, bots };
  // 트레이에 그대로 적으므로 판 번호 모양일 때만
  if (typeof irisExUpdate === 'string' && IRIS_VERSION.test(irisExUpdate))
    activity.irisExUpdate = irisExUpdate;
  return activity;
}

/** 트레이의 Iris-EX 새 판 한 줄 (누르면 창을 연다) */
export const irisUpdateLine = (version: string): string =>
  `Iris-EX 새 버전 ${version} 업데이트…`;

/** 안드로이드가 실행 중으로 보이는지: 중지됨·준비 전·모름이 아니면 모두 (오류여도 VM 은 살아 있을 수 있다) */
export function androidRunning(activity: Activity): boolean {
  const { android } = activity;
  return android !== null && android !== 'absent' && android !== 'stopped';
}

export function isBusy(activity: Activity): boolean {
  return androidRunning(activity) || activity.bots > 0;
}

// ── 설정 ─────────────────────────────────────────────────────────────

/** 끝낼 때 실행 중인 것이 있으면: 묻기(기본) / 백그라운드에서 계속 / 모두 중지 */
export const QUIT_BEHAVIORS = ['ask', 'background', 'stop'] as const;
export type QuitBehavior = (typeof QUIT_BEHAVIORS)[number];
export const QUIT_SETTINGS_FILE = 'quit.json';

export function isQuitBehavior(value: unknown): value is QuitBehavior {
  return (QUIT_BEHAVIORS as readonly unknown[]).includes(value);
}

export async function loadQuitBehavior(
  homeDir: string,
  files: SmallFiles
): Promise<QuitBehavior> {
  try {
    const text = await files.read(join(homeDir, QUIT_SETTINGS_FILE));
    const parsed: unknown = text === undefined ? undefined : JSON.parse(text);
    const behavior = (parsed as { behavior?: unknown } | undefined)?.behavior;
    // 사람이 고친 파일일 수 있다: 모르는 값이면 기본(묻기)
    return isQuitBehavior(behavior) ? behavior : 'ask';
  } catch {
    return 'ask';
  }
}

export function saveQuitBehavior(
  homeDir: string,
  files: SmallFiles,
  behavior: QuitBehavior
): Promise<void> {
  return files.write(
    join(homeDir, QUIT_SETTINGS_FILE),
    `${JSON.stringify({ behavior })}\n`
  );
}

// ── 판단 ─────────────────────────────────────────────────────────────

/** user: 사용자가 끝냄(Cmd+Q, 메뉴). system: 운영체제 종료·로그아웃 */
export type QuitReason = 'user' | 'system';
/** quit: 그냥 끝냄 · ask: 묻기 창 · background: 창만 숨김 · stop-all: 안드로이드까지 중지하고 끝냄 */
export type QuitPlan = 'quit' | 'ask' | 'background' | 'stop-all';

export function planQuit(
  activity: Activity,
  behavior: QuitBehavior,
  reason: QuitReason
): QuitPlan {
  // 운영체제가 끝나는 중에는 묻지 않는다. 남겨 두어도 운영체제가 끝내므로 정상 종료를 시도한다
  if (reason === 'system') return 'stop-all';
  if (!isBusy(activity)) return 'quit';
  if (behavior === 'background') return 'background';
  if (behavior === 'stop') return 'stop-all';
  return 'ask';
}

/** 창을 닫을 때: 실행 중인 것이 있으면 숨기고(백그라운드), 없으면 닫는다(앱이 끝난다) */
export function planClose(activity: Activity): 'hide' | 'close' {
  return isBusy(activity) ? 'hide' : 'close';
}

/** 끝낼 때 백엔드를 기다리는 시간. 모두 중지: 봇(최대 11초) → 화면 → 안드로이드(최대 60초) 뒤 여유 */
export const STOP_ALL_TIMEOUT_MS = 90_000;
/** 운영체제 종료 중에는 짧게만 기다린다 */
export const SYSTEM_STOP_TIMEOUT_MS = 10_000;
/** 끝내기 전에 실행 중인 것을 새로 묻고 기다리는 시간. 넘으면 마지막으로 받은 값으로 판단한다 */
export const ACTIVITY_WAIT_MS = 3_000;
/** 실행 중인 것이 있는 동안 상태를 다시 묻는 간격 (VM 이 밖에서 끝난 것을 트레이에 맞춘다) */
export const ACTIVITY_POLL_MS = 30_000;

// ── 문구 (docs/COPY.md) ──────────────────────────────────────────────

/** 트레이 아이콘이 있는 곳의 이름 */
export function trayPlace(platform: string): string {
  if (platform === 'darwin') return '메뉴 막대';
  if (platform === 'win32') return '작업 표시줄 알림 영역';
  return '트레이';
}

/** 묻기 창의 버튼 순서 (response 번호) */
export const QUIT_ANSWERS = ['background', 'stop-all', 'cancel'] as const;
export type QuitAnswer = (typeof QUIT_ANSWERS)[number];

export const QUIT_COPY = {
  title: 'Iris-Box 종료',
  buttons: ['백그라운드에서 계속 실행', '모두 중지하고 종료', '취소'],
  remember: '다시 묻지 않기',
  backgroundTitle: 'Iris-Box가 백그라운드에서 계속 실행됩니다',
  open: 'Iris-Box 열기',
  stopAndroid: '안드로이드 중지',
  quit: '종료',
  quitting: '모두 중지하고 종료하는 중…',
  stoppingAndroid: '안드로이드 중지 중…',
} as const;

/** 묻기 창의 굵은 한 줄: 무엇이 실행 중인지 */
export function quitMessage(activity: Activity): string {
  const android = androidRunning(activity);
  if (android && activity.bots > 0) return '안드로이드와 봇이 실행 중입니다.';
  if (android) return '안드로이드가 실행 중입니다.';
  return `봇 ${activity.bots}개가 실행 중입니다.`;
}

/** 묻기 창의 설명: 두 선택지가 무엇을 하는지 */
export function quitDetail(platform: string): string {
  return [
    `백그라운드에서 계속 실행하면 창만 닫히고 봇·안드로이드·Iris-EX는 계속 실행됩니다. ${trayPlace(platform)}의 Iris-Box 아이콘에서 다시 열거나 종료할 수 있습니다.`,
    '모두 중지하고 종료하면 봇과 안드로이드를 안전하게 중지한 뒤 종료합니다. 1분 정도 걸릴 수 있습니다.',
  ].join('\n\n');
}

/** 창을 숨길 때 한 번 띄우는 알림의 본문 */
export function backgroundNotice(platform: string): string {
  const reopen =
    platform === 'linux'
      ? ' 아이콘이 보이지 않으면 Iris-Box를 다시 실행하면 창이 열립니다.'
      : '';
  return `봇과 안드로이드는 계속 실행됩니다. ${trayPlace(platform)}의 Iris-Box 아이콘에서 다시 열거나 종료할 수 있습니다.${reopen}`;
}

const ANDROID_PHASE: Record<string, string> = {
  starting: '시작 중',
  booting: '부팅 중',
  ready: '실행 중',
  stopping: '중지 중',
  error: '오류',
};

/** 트레이 메뉴의 상태 두 줄 (누를 수 없음): 안드로이드 · 봇 */
export function activityLines(activity: Activity): [string, string] {
  const phase =
    activity.android === null ? undefined : ANDROID_PHASE[activity.android];
  return [
    `안드로이드 ${phase ?? '중지됨'}`,
    activity.bots > 0 ? `실행 중인 봇 ${activity.bots}개` : '실행 중인 봇 없음',
  ];
}

/** 트레이 아이콘에 마우스를 올렸을 때 */
export function trayToolTip(
  activity: Activity,
  latestVersion: string | undefined
): string {
  const parts = [
    latestVersion ? `Iris-Box — 새 버전 ${latestVersion}` : 'Iris-Box',
  ];
  if (androidRunning(activity)) parts.push(activityLines(activity)[0]);
  if (activity.bots > 0) parts.push(`봇 ${activity.bots}개 실행 중`);
  return parts.join(' · ');
}

// ── 실행 중인 것을 기다리기 ────────────────────────────────────────────

export type SetTimer = (run: () => void, ms: number) => () => void;

const defaultTimer: SetTimer = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/**
 * 백엔드가 알려 준 마지막 값을 쥐고, 새로 묻고 답을 기다린다 (기다림에는 끝이 있다).
 * request 는 백엔드에 묻기를 보낸다. 보낼 곳이 없으면(백엔드가 다시 뜨는 중) false — 기다리지 않고 마지막 값을 쓴다.
 */
export class ActivityTracker {
  private current: Activity = IDLE;
  private readonly waiting = new Set<(activity: Activity) => void>();
  private readonly request: () => boolean;
  private readonly setTimer: SetTimer;
  private readonly onChange: (activity: Activity) => void;

  constructor(options: {
    request: () => boolean;
    onChange: (activity: Activity) => void;
    setTimer?: SetTimer;
  }) {
    this.request = options.request;
    this.onChange = options.onChange;
    this.setTimer = options.setTimer ?? defaultTimer;
  }

  get last(): Activity {
    return this.current;
  }

  /** 백엔드의 보고 하나 */
  update(activity: Activity): void {
    this.current = activity;
    for (const resolve of [...this.waiting]) resolve(activity);
    this.onChange(activity);
  }

  /** 새로 묻고 다음 보고를 기다린다. timeoutMs 안에 오지 않으면 마지막 값 */
  fresh(timeoutMs = ACTIVITY_WAIT_MS): Promise<Activity> {
    if (!this.request()) return Promise.resolve(this.current);
    return new Promise((resolve) => {
      const finish = (activity: Activity) => {
        this.waiting.delete(finish);
        cancel();
        resolve(activity);
      };
      this.waiting.add(finish);
      const cancel = this.setTimer(() => finish(this.current), timeoutMs);
    });
  }
}
