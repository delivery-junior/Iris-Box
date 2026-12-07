// 홈의 "활동 기록". 예전에는 홈 화면 안의 상태라서 다른 메뉴로 갔다 오거나, 처음 설정을 열거나, 백엔드와 다시 이어지면
// 비어 버렸다. 이제 화면 틀(Shell)이 앱이 켜져 있는 동안 내내 이벤트를 받아 여기에 쌓고, 이 화면 쪽(localStorage)에 최근
// ACTIVITY_LIMIT 줄을 남긴다 — 화면을 다시 그리거나 백엔드가 다시 떠도, 앱을 다시 열어도 그대로다.
// 줄은 늘 시각의 역순(새 것이 위)이다. 백엔드 로그(app.log)는 구독할 때 최근 줄을 다시 보내므로 같은 줄은 한 번만 남긴다.
import type { EventPayload, RpcClient } from '@iris-box/contract';
import type { Tone } from '@iris-box/ui';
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
  /** 줄 앞의 상태 아이콘 (정상 · 주의 · 오류). 진행 알림처럼 상태가 없는 줄은 없음 */
  tone?: ActivityTone;
}

export type ActivityTone = Exclude<Tone, 'neutral'>;
const ACTIVITY_TONES: readonly unknown[] = ['good', 'warn', 'bad'];

export interface ActivityLog {
  /** 새 것이 위. 바뀌지 않았으면 같은 배열을 돌려준다 */
  entries: () => readonly ActivityEntry[];
  add: (entry: {
    text: string;
    atMs: number;
    key?: string;
    tone?: ActivityTone;
    /** 진행 알림처럼 되풀이되는 줄: 바로 앞 줄과 글이 같고 REPEAT_WINDOW_MS 안이면 남기지 않는다 */
    collapse?: boolean;
  }) => void;
  subscribe: (listener: () => void) => () => void;
}

export const ACTIVITY_STORAGE_KEY = 'iris-box.activity';
export const ACTIVITY_LIMIT = 100;
/** 되풀이되는 진행 알림을 한 줄로 묶는 시간 */
export const REPEAT_WINDOW_MS = 60_000;
/** 한 줄의 최대 글자 수 — 긴 로그 줄이 저장 공간을 차지하지 않게 */
export const ACTIVITY_TEXT_LIMIT = 300;

function isEntry(value: unknown): value is ActivityEntry {
  if (typeof value !== 'object' || value === null) return false;
  const { id, atMs, text, key, tone } = value as Record<string, unknown>;
  return (
    typeof id === 'number' &&
    typeof atMs === 'number' &&
    typeof text === 'string' &&
    (key === undefined || typeof key === 'string') &&
    (tone === undefined || ACTIVITY_TONES.includes(tone))
  );
}

/**
 * 아이콘(tone)이 생기기 전에 저장한 백엔드 로그 줄은 표(key)의 수준으로 아이콘을 되살린다 —
 * 같은 줄이 다시 와도 표가 같아 새로 남지 않으므로, 여기서 채우지 않으면 아이콘 없이 남는다
 */
function withTone(entry: ActivityEntry): ActivityEntry {
  if (entry.tone !== undefined || entry.key === undefined) return entry;
  const level = entry.key.split('|')[1];
  if (level === 'error') return { ...entry, tone: 'bad' };
  if (level === 'warn') return { ...entry, tone: 'warn' };
  return entry;
}

function load(store: ChoiceStore): ActivityEntry[] {
  const raw = store.getItem(ACTIVITY_STORAGE_KEY);
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isEntry).map(withTone) : [];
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
    add: ({ text: full, atMs, key, tone, collapse = false }) => {
      if (key !== undefined && entries.some((e) => e.key === key)) return;
      const text =
        full.length > ACTIVITY_TEXT_LIMIT
          ? `${full.slice(0, ACTIVITY_TEXT_LIMIT)}…`
          : full;
      const id = entries.reduce((max, e) => Math.max(max, e.id), 0) + 1;
      // 같은 진행 알림이 잇달아 되풀이되면 한 줄만 (조금 지나 다시 오면 새 줄)
      const last = entries.find((e) => e.id === id - 1);
      if (
        collapse &&
        last?.text === text &&
        atMs - last.atMs < REPEAT_WINDOW_MS
      ) {
        return;
      }
      const entry: ActivityEntry = { id, atMs, text };
      if (key !== undefined) entry.key = key;
      if (tone !== undefined) entry.tone = tone;
      entries = [entry, ...entries].sort(newestFirst).slice(0, limit);
      try {
        store.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(entries));
      } catch {
        // 저장 공간이 꽉 찼거나 쓸 수 없어도 화면의 기록은 이어 간다 (다시 열면 그 전까지의 것만 남는다)
      }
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
  useEvent(client, 'runtime.statusChanged', {}, (next) => {
    const { text, tone } = PHASE[next.phase];
    log.add({
      text: `${HOME.android} ${text}`,
      atMs: Date.now(),
      ...(tone === 'neutral' ? {} : { tone }),
    });
  });
  useEvent(client, 'runtime.progress', {}, (progress) => {
    log.add({ text: progress.message, atMs: Date.now(), collapse: true });
  });
  useEvent(client, 'app.log', {}, (entry: EventPayload<'app.log'>) => {
    if (entry.level === 'warn' || entry.level === 'error') {
      log.add({
        text: entry.message,
        atMs: entry.timeMs,
        key: `${entry.timeMs}|${entry.level}|${entry.source}|${entry.message}`,
        tone: entry.level === 'error' ? 'bad' : 'warn',
      });
    }
  });
  return log;
}

/** 활동 기록의 줄 (바뀌면 다시 그린다) */
export function useActivityEntries(log: ActivityLog): readonly ActivityEntry[] {
  return useSyncExternalStore(log.subscribe, log.entries);
}
