// 숫자·시각·운영체제 판정. 숫자에는 단위를 붙이고, 시각은 24시간제에 연도를 넣는다 (docs/STUDIO.md 7장 "글").
import type { HostOs } from './copy.ts';

const MB = 1000 * 1000;
const GB = 1000 * MB;

/** 바이트 → "17.9MB" · "1.2GB" · "512KB". 0 이하나 숫자가 아니면 null (크기를 모름) */
export function formatBytes(bytes: number): string | null {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)}GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1000))}KB`;
}

/** 지난 시간 → "3초 전" · "2분 전" · "1시간 전" */
export function formatAgo(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}초 전`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분 전`;
  return `${Math.floor(minutes / 60)}시간 전`;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** 시각 → "2026-12-07 14:03:09" (이 컴퓨터의 시간대, 24시간제) */
export function formatTime(ms: number): string {
  const d = new Date(ms);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/** 활동 기록의 시각 → 오늘이면 "14:03:09", 다른 날이면 연도를 넣어 "2026-12-06 14:03:09" (이 컴퓨터의 시간대) */
export function formatClock(ms: number, nowMs: number): string {
  const full = formatTime(ms);
  return full.slice(0, 10) === formatTime(nowMs).slice(0, 10)
    ? full.slice(11)
    : full;
}

/** 진행 비율(0~1) → 0~100 의 정수 */
export function percent(fraction: number | undefined): number {
  if (fraction === undefined || !Number.isFinite(fraction)) return 0;
  return Math.round(Math.min(1, Math.max(0, fraction)) * 100);
}

/** 화면이 알 수 있는 운영체제 (고치는 방법 안내용). 모르면 linux */
export function detectOs(userAgent: string): HostOs {
  if (/Windows/i.test(userAgent)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(userAgent)) return 'mac';
  return 'linux';
}
