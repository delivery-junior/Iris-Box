// 화면 ↔ main 의 채널 (docs/ARCHITECTURE.md "preload 가 내놓는 것"). 이 넷 밖의 채널은 없다.
//   iris-box:port           main → 화면  백엔드와 이어진 MessagePort
//   iris-box:backend-state  main → 화면  백엔드 상태
//   iris-box:pick           화면 → main  고르기 창. 경로가 아니라 표(grant)를 돌려준다
//   iris-box:window         화면 → main  창 최소화·닫기·테마
// 화면 → main 의 처리기는 보낸 쪽이 우리 창의 최상위 프레임(app://iris-box)인지 먼저 확인한다.
import { randomUUID } from 'node:crypto';
import {
  GRANT_LIMIT,
  PICK_KINDS,
  type PickKind,
} from '../backend-host/protocol.ts';
import type { BackendState } from './backend-supervisor.ts';
import type { SecretProtection } from './secrets.ts';
import { isAppUrl } from './security.ts';

export const CHANNEL_PORT = 'iris-box:port';
export const CHANNEL_BACKEND_STATE = 'iris-box:backend-state';
export const CHANNEL_PICK = 'iris-box:pick';
export const CHANNEL_WINDOW = 'iris-box:window';
export const CHANNELS = [
  CHANNEL_PORT,
  CHANNEL_BACKEND_STATE,
  CHANNEL_PICK,
  CHANNEL_WINDOW,
] as const;

/** 화면이 받는 백엔드 상태. 비밀값은 "어떻게 지켜지는지"만 간다 */
export interface BackendStatePayload {
  state: BackendState;
  secretProtection: SecretProtection;
}

export type PickResult = { grants: string[] } | { canceled: true };

export type WindowRequest =
  | { action: 'minimize' }
  | { action: 'close' }
  | { action: 'theme'; theme: 'light' | 'dark' | 'system' };

/** 고르기 창 한 번에 받는 파일 수 (runtime.installKakaoTalk 의 files 와 같은 한도) */
export const MAX_PICKED = 20;

export interface FrameLike {
  url: string;
}

export interface InvokeEventLike {
  sender: unknown;
  senderFrame: FrameLike | null;
}

/** 보낸 쪽이 우리 창의 최상위 프레임이고 주소가 우리 화면인지 */
export function isTrustedSender(
  event: InvokeEventLike,
  window: { webContents: { mainFrame: unknown } } | undefined
): boolean {
  const frame = event.senderFrame;
  return (
    window !== undefined &&
    frame !== null &&
    event.sender === window.webContents &&
    frame === window.webContents.mainFrame &&
    isAppUrl(frame.url)
  );
}

export function isPickKind(value: unknown): value is PickKind {
  return (PICK_KINDS as readonly unknown[]).includes(value);
}

export function parseWindowRequest(value: unknown): WindowRequest | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const request = value as Record<string, unknown>;
  const keys = Object.keys(request).sort().join(',');
  if (
    (request.action === 'minimize' || request.action === 'close') &&
    keys === 'action'
  ) {
    return { action: request.action };
  }
  if (
    request.action === 'theme' &&
    keys === 'action,theme' &&
    (request.theme === 'light' ||
      request.theme === 'dark' ||
      request.theme === 'system')
  ) {
    return { action: 'theme', theme: request.theme };
  }
  return undefined;
}

/** 고르기 창의 설정 (Electron dialog.showOpenDialog 의 옵션) */
export interface OpenDialogOptions {
  title: string;
  /** 처음 여는 폴더 */
  defaultPath?: string;
  properties: (
    'openFile' | 'openDirectory' | 'multiSelections' | 'createDirectory'
  )[];
  filters?: { name: string; extensions: string[] }[];
}

export const PICK_DIALOGS: Record<PickKind, OpenDialogOptions> = {
  apk: {
    title: '카카오톡 APK 고르기',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '안드로이드 앱 (APK)', extensions: ['apk'] }],
  },
  'project-dir': {
    title: '봇 프로젝트 폴더 고르기',
    properties: ['openDirectory', 'createDirectory'],
  },
  'backup-file': {
    title: '백업 파일 고르기',
    properties: ['openFile'],
    filters: [{ name: '백업 (tar)', extensions: ['tar'] }],
  },
};

export interface GrantEntry {
  grant: string;
  kind: PickKind;
  path: string;
}

/** 고른 경로의 표. main 이 쥐고 있다가 백엔드가 다시 뜨면 다시 알린다. 오래된 것부터 잊는다 */
export class GrantTable {
  private readonly entries = new Map<string, GrantEntry>();

  private readonly limit: number;
  private readonly newId: () => string;

  constructor(limit = GRANT_LIMIT, newId: () => string = randomUUID) {
    this.limit = limit;
    this.newId = newId;
  }

  add(kind: PickKind, path: string): GrantEntry {
    const entry = { grant: this.newId(), kind, path };
    this.entries.set(entry.grant, entry);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.limit) break;
      this.entries.delete(oldest);
    }
    return entry;
  }

  all(): GrantEntry[] {
    return [...this.entries.values()];
  }
}
