// studio.diff 가 주는 통합 diff 글자를 DiffView 의 줄로. 파일 머리(--- / +++)와 "\ No newline" 줄은 뺀다.
import type { DiffLine } from '@iris-box/ui/components';

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parseUnifiedDiff(diff: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const raw of diff.replace(/\r\n/g, '\n').split('\n')) {
    const hunk = HUNK.exec(raw);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      continue;
    }
    if (
      raw.startsWith('--- ') ||
      raw.startsWith('+++ ') ||
      raw.startsWith('\\')
    )
      continue;
    if (raw.startsWith('+')) {
      lines.push({ kind: 'add', text: raw.slice(1), newNo });
      newNo += 1;
    } else if (raw.startsWith('-')) {
      lines.push({ kind: 'del', text: raw.slice(1), oldNo });
      oldNo += 1;
    } else if (raw.startsWith(' ')) {
      lines.push({ kind: 'same', text: raw.slice(1), oldNo, newNo });
      oldNo += 1;
      newNo += 1;
    }
  }
  return lines;
}
