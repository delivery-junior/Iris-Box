// F009: cron 식(5칸: 분 시 일 월 요일)과 시간대. 숫자만 받는다(JAN·MON 같은 이름, @daily 같은 줄임은 v1 에 없다).
// 한 칸: `*` · `5` · `1-5` · `*/15` · `1-30/5` · 이것들을 쉼표로 이은 것. 요일은 0~7 (0 과 7 이 일요일).
import { REASONS } from './messages.ts';

const FIELDS = [
  { name: '분', min: 0, max: 59 },
  { name: '시', min: 0, max: 23 },
  { name: '일', min: 1, max: 31 },
  { name: '월', min: 1, max: 12 },
  { name: '요일', min: 0, max: 7 },
] as const;

const ITEM = /^(\*|([0-9]+)(?:-([0-9]+))?)(?:\/([0-9]+))?$/;

function fieldProblem(
  text: string,
  field: (typeof FIELDS)[number]
): string | null {
  for (const item of text.split(',')) {
    const match = ITEM.exec(item);
    if (match === null) return REASONS.cronValue(field.name, item);
    const [, , low, high, step] = match;
    if (step !== undefined && Number(step) === 0)
      return REASONS.cronValue(field.name, item);
    const numbers = [low, high].filter((n) => n !== undefined).map(Number);
    if (numbers.some((n) => n < field.min || n > field.max))
      return REASONS.cronRange(field.name, field.min, field.max);
    if (numbers.length === 2 && (numbers[0] as number) > (numbers[1] as number))
      return REASONS.cronValue(field.name, item);
  }
  return null;
}

/** cron 식을 읽을 수 없는 이유. 문제가 없으면 null */
export function cronProblem(expression: string): string | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== FIELDS.length) return REASONS.cronFields(fields.length);
  for (const [i, field] of FIELDS.entries()) {
    const problem = fieldProblem(fields[i] as string, field);
    if (problem !== null) return problem;
  }
  return null;
}

/** IANA 시간대인지 (Intl 이 아는 이름). 화면과 Node 모두에서 돈다 */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
