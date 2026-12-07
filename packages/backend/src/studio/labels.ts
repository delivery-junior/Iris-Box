// 기능 목록의 "언제" 칸 (docs/STUDIO.md 화면 4): 키워드 "안녕" 외 1 · 명령 /점수 · 매일 09:00 (월–금) · 입장.
import type { Feature, Project } from '@iris-box/studio-core';

const DAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

function dayLabel(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 7) return '';
  const consecutive = sorted.every(
    (day, index) => index === 0 || day === (sorted[index - 1] as number) + 1
  );
  const names = sorted.map((day) => DAYS[day] as string);
  if (consecutive && sorted.length >= 3) {
    return ` (${names[0] as string}–${names[names.length - 1] as string})`;
  }
  return ` (${names.join('·')})`;
}

export function triggerLabel(
  trigger: Feature['trigger'],
  project: Pick<Project, 'bot'>
): string {
  switch (trigger.type) {
    case 'keyword': {
      const more = trigger.patterns.length - 1;
      return `키워드 "${trigger.patterns[0] as string}"${more > 0 ? ` 외 ${String(more)}` : ''}`;
    }
    case 'command':
      return `명령 ${trigger.prefix ?? project.bot.prefix}${trigger.names[0] as string}`;
    case 'join':
      return '입장';
    case 'leave':
      return trigger.kinds?.length === 1
        ? trigger.kinds[0] === 'left'
          ? '퇴장 (나감)'
          : '퇴장 (내보내짐)'
        : '퇴장';
    case 'schedule': {
      const when = trigger.when;
      if (when.kind === 'interval') return `${String(when.minutes)}분마다`;
      if (when.kind === 'daily') {
        return `매일 ${when.at}${when.days ? dayLabel(when.days) : ''}`;
      }
      return `cron ${when.expression}`;
    }
  }
}
