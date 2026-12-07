// 처음 설정이 어디까지 됐는지. 3~6단계(받기·켜기·설치·로그인)는 백엔드 상태(runtime.status)로 알 수 있지만,
// 1·2단계(알아 둘 것·점검)와 마지막 7단계(연결 확인)는 상태로 알 수 없다. 그래서 그 셋은 이 화면 쪽(localStorage)에 남긴다 —
// 7단계를 마치기 전에는 홈이 "설정이 끝났다"고 보지 않는다. "나중에 하기"는 아무것도 끝냈다고 적지 않는다.
// 설정을 마치기 전에 앱을 닫았다가 다시 열면 마법사를 늘 1단계부터 보인다 (끝낸 단계의 "완료"는 그대로, 다시 하지는 않는다).
// 같은 실행 안에서는 "나중에 하기"로 홈에 갈 수 있고, 마법사를 다시 열면 다음에 할 단계부터다 — 이 실행 동안만의 기억(SetupRun).
import type { MethodOutput } from '@iris-box/contract';
import type { ChoiceStore } from './driver-choice.ts';

type Status = MethodOutput<'runtime.status'>;

export const LOCAL_STEPS = [
  'notice',
  'check',
  'download',
  'android',
  'kakao',
  'login',
  'verify',
] as const;
export const REMOTE_STEPS = ['notice', 'check', 'remote'] as const;
export type StepId = (typeof LOCAL_STEPS)[number] | 'remote';
/** 이 컴퓨터에서 안드로이드를 켜는 길(local) / 이미 있는 Iris 에 연결하는 길(remote) */
export type SetupPath = 'local' | 'remote';

export interface SavedSetup {
  path: SetupPath;
  /** 끝낸 단계. 읽을 때는 상태로 알 수 없는 단계(SAVED_ONLY)만 믿는다 */
  done: StepId[];
}

export const SETUP_STORAGE_KEY = 'iris-box.setup';

/** 상태로는 알 수 없어 저장한 값만 믿는 단계 */
const SAVED_ONLY: readonly StepId[] = ['notice', 'check', 'verify', 'remote'];
const ALL_STEPS: readonly StepId[] = [...LOCAL_STEPS, 'remote'];

const EMPTY: SavedSetup = { path: 'local', done: [] };

/** 저장한 진행. 없거나 망가졌으면 처음부터 */
export function readSetup(
  store: ChoiceStore = window.localStorage
): SavedSetup {
  const raw = store.getItem(SETUP_STORAGE_KEY);
  if (raw === null) return EMPTY;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  if (typeof value !== 'object' || value === null) return EMPTY;
  const { path, done } = value as { path?: unknown; done?: unknown };
  return {
    path: path === 'remote' ? 'remote' : 'local',
    done: Array.isArray(done)
      ? ALL_STEPS.filter((step) => done.includes(step))
      : [],
  };
}

export function writeSetup(
  saved: SavedSetup,
  store: ChoiceStore = window.localStorage
): void {
  store.setItem(SETUP_STORAGE_KEY, JSON.stringify(saved));
}

/** 처음 설정이 끝났는지: 마지막 단계(연결 확인, 또는 이미 있는 Iris 에 연결)를 마쳤을 때만 */
export function isSetupComplete(saved: SavedSetup): boolean {
  return saved.done.includes('verify') || saved.done.includes('remote');
}

/** 상태로 알 수 있는 끝난 단계 */
export function doneFromStatus(status: Status): Set<StepId> {
  const done = new Set<StepId>();
  // 준비 전(absent)이거나 오류(error — 받기·만들기가 중간에 실패했을 수 있다)면 받기부터 다시: 받을 것의 동의를 다시 받는다
  if (status.phase !== 'absent' && status.phase !== 'error') {
    done.add('notice').add('check').add('download');
  }
  if (status.android.booted) done.add('android');
  if (status.kakaoTalk.installed) done.add('kakao');
  if (status.kakaoTalk.loggedIn === true) done.add('login');
  return done;
}

/** 끝난 단계 = 상태로 알 수 있는 것 + 저장해 둔 1·2·7단계. 상태를 아직 모르면 저장한 것만 */
export function mergeDone(
  status: Status | undefined,
  saved: SavedSetup
): Set<StepId> {
  const done = status ? doneFromStatus(status) : new Set<StepId>();
  for (const step of saved.done) {
    if (SAVED_ONLY.includes(step)) done.add(step);
  }
  return done;
}

export function stepsFor(path: SetupPath): readonly StepId[] {
  return path === 'local' ? LOCAL_STEPS : REMOTE_STEPS;
}

/** 다음에 할 단계. 모두 끝났으면 마지막 단계 */
export function firstOpenStep(
  done: ReadonlySet<StepId>,
  path: SetupPath = 'local'
): StepId {
  const steps = stepsFor(path);
  return (
    steps.find((step) => !done.has(step)) ?? (steps[steps.length - 1] as StepId)
  );
}

/** "01" · "02" … 이미 있는 Iris 에 연결은 7단계(연결 확인) 자리 */
export function stepNumber(id: StepId, index: number): string {
  return String(id === 'remote' ? 7 : index + 1).padStart(2, '0');
}

/**
 * 이번 실행(앱을 연 뒤 닫을 때까지)의 처음 설정. 저장하지 않는다 — 앱을 다시 열면 새로 만들어져
 * 설정이 끝나지 않은 한 마법사를 다시 1단계부터 보인다. 화면 틀(Shell)이 하나를 쥐고 홈에 넘긴다 (메뉴를 옮겨도 남게)
 */
export interface SetupRun {
  /** 이번 실행에서 "나중에 하기"로 마법사를 닫았다 — 홈은 마법사 대신 진행 카드를 보인다 */
  deferred: boolean;
  /** 이번 실행에서 마법사를 이미 열었다 — 다시 열면 1단계가 아니라 다음에 할 단계부터 */
  opened: boolean;
}

export function newSetupRun(): SetupRun {
  return { deferred: false, opened: false };
}

/** 홈 대신 마법사를 먼저 보일지: 설정이 끝나지 않았고 이번 실행에서 "나중에 하기"를 누르지 않았을 때 */
export function showWizardFirst(saved: SavedSetup, run: SetupRun): boolean {
  return !isSetupComplete(saved) && !run.deferred;
}

/** 마법사를 열 때 보일 단계: 이번 실행에서 처음 열면 늘 1단계, 그 뒤로는 다음에 할 단계 */
export function openingStep(
  done: ReadonlySet<StepId>,
  path: SetupPath,
  fromStart: boolean
): StepId {
  return fromStart ? (stepsFor(path)[0] as StepId) : firstOpenStep(done, path);
}
