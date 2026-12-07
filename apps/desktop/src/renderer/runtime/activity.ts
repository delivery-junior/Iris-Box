// 홈의 "활동 기록". 예전에는 홈 화면 안의 상태라서 다른 메뉴로 갔다 오거나, 처음 설정을 열거나, 백엔드와 다시 이어지면
// 비어 버렸다. 이제 화면 틀(Shell)이 앱이 켜져 있는 동안 내내 이벤트를 받아 여기에 쌓고, 이 화면 쪽(localStorage)에 최근
// ACTIVITY_LIMIT 줄을 남긴다 — 화면을 다시 그리거나 백엔드가 다시 떠도, 앱을 다시 열어도 그대로다.
// 줄은 늘 시각의 역순(새 것이 위)이다. 백엔드 로그(app.log)는 구독할 때 최근 줄을 다시 보내므로 같은 줄은 한 번만 남긴다.
import type { EventPayload, RpcClient } from '@iris-box/contract';
import { useState, useSyncExternalStore } from 'react';
import { HOME, PHASE } from './copy.ts';
import type { ChoiceStore } from './driver-choice.ts';
import { useEvent } from './rpc.ts';

export interface ActivityEntry {
  /** 들어온 순서 (같은 시각이면 나중 것이 위) */
  id: number;
  atMs: number;
  text: string;
  /** 같은 줄을 두 번 남기지 않기 위한 표 (백엔드 로그 줄) */
  key?: string;
}

export interface ActivityLog {
  /** 새 것이 위. 바뀌지 않았으면 같은 배열을 돌려준다 */
  entries: () => readonly ActivityEntry[];
  add: (entry: { text: string; atMs: number; key?: string }) => void;
  subscribe: (listener: () => void) => () => void;
}

export const ACTIVITY_STORAGE_KEY = 'iris-box.activity';
export const ACTIVITY_LIMIT = 100;

function isEntry(value: unknown): value is ActivityEntry {
  if (typeof value !== 'object' || value === null) return false;
  const { id, atMs, text, key } = value as Record<string, unknown>;
  return (
    typeof id === 'number' &&
    typeof atMs === 'number' &&
    typeof text === 'string' &&
    (key === undefined || typeof key === 'string')
  );
}

function load(store: ChoiceStore): ActivityEntry[] {
  const raw = store.getItem(ACTIVITY_STORAGE_KEY);
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isEntry) : [];
  } catch {
    return [];
  }
}

/** 새 것이 위: 시각의 역순, 같은 시각이면 나중에 들어온 것이 위 */
function newestFirst(a: ActivityEntry, b: ActivityEntry): number {
  return b.atMs - a.atMs || b.id - a.id;
}

export function createActivityLog(
  store: ChoiceStore = window.localStorage,
  limit = ACTIVITY_LIMIT
): ActivityLog {
  let entries: readonly ActivityEntry[] = load(store)
    .sort(newestFirst)
    .slice(0, limit);
  const listeners = new Set<() => void>();
  return {
    entries: () => entries,
    add: ({ text, atMs, key }) => {
      if (key !== undefined && entries.some((e) => e.key === key)) return;
      const id = entries.reduce((max, e) => Math.max(max, e.id), 0) + 1;
      // 같은 글이 잇달아 오면(진행 알림이 되풀이될 때) 한 줄만
      const last = entries.find((e) => e.id === id - 1);
      if (key === undefined && last?.text === text) return;
      const entry: ActivityEntry =
        key === undefined ? { id, atMs, text } : { id, atMs, text, key };
      entries = [entry, ...entries].sort(newestFirst).slice(0, limit);
      store.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(entries));
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * 활동 기록을 만들고, 백엔드와 이어져 있는 동안 이벤트를 받아 쌓는다. 화면 틀(Shell)이 한 번 부른다 —
 * 어느 메뉴를 보고 있든 기록되고, 다시 이어지면(client 가 바뀌면) 새 연결에서 이어 듣는다.
 */
export function useActivityLog(client: RpcClient | undefined): ActivityLog {
  const [log] = useState(() => createActivityLog());
  useEvent(client, 'runtime.statusChanged', {}, (next) =>
    log.add({
      text: `${HOME.android} ${PHASE[next.phase].text}`,
      atMs: Date.now(),
    })
  );
  useEvent(client, 'runtime.progress', {}, (progress) =>
    log.add({ text: progress.message, atMs: Date.now() })
  );
  useEvent(client, 'app.log', {}, (entry: EventPayload<'app.log'>) => {
    if (entry.level === 'warn' || entry.level === 'error') {
      log.add({
        text: entry.message,
        atMs: entry.timeMs,
        key: `${entry.timeMs}|${entry.level}|${entry.source}|${entry.message}`,
      });
    }
  });
  return log;
}

/** 활동 기록의 줄 (바뀌면 다시 그린다) */
export function useActivityEntries(log: ActivityLog): readonly ActivityEntry[] {
  return useSyncExternalStore(log.subscribe, log.entries);
}
