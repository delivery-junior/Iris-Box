// TemplateEngine 구현: parse 는 parse.ts, 서식은 format.ts. 시간대는 만들 때 한 번 받는다
// (api/template.ts 의 render 는 시간대를 받지 않는다 — 프로젝트마다 엔진을 하나 만든다).
import type { TemplateEngine, TemplatePart } from '../api/template.ts';
import {
  DEFAULT_DATE_FORMAT,
  FOLD_TEXT,
  dateFieldsIn,
  formatAgo,
  formatDateFields,
  formatNumber,
  formatPercent,
  isMissing,
  lengthOf,
  maskName,
  toDate,
} from './format.ts';
import { parseTemplate } from './parse.ts';

export interface TemplateEngineOptions {
  /** IANA 시간대 (프로젝트의 bot.timezone). date 서식이 이 시간대로 날짜를 센다 */
  timeZone: string;
}

const hasOwn = (target: object, key: string) =>
  Object.prototype.hasOwnProperty.call(target, key);

/** 점 경로로 안쪽 값을 꺼낸다. 자기 항목만 본다(`__proto__`·`constructor` 같은 상속 값은 없다) */
export function lookup(root: unknown, path: readonly string[]): unknown {
  let value = root;
  for (const key of path) {
    if (Array.isArray(value)) {
      value = /^(0|[1-9][0-9]*)$/.test(key) ? value[Number(key)] : undefined;
    } else if (
      typeof value === 'object' &&
      value !== null &&
      hasOwn(value, key)
    ) {
      value = (value as Record<string, unknown>)[key];
    } else {
      return undefined;
    }
  }
  return value;
}

export function createTemplateEngine(
  options: TemplateEngineOptions
): TemplateEngine {
  // 시간대가 틀리면 여기서 RangeError 가 난다 — 검증(P001·F009)이 먼저 거른다
  const fieldsOf = dateFieldsIn(options.timeZone);
  const formatDate = (date: Date, pattern: string) =>
    formatDateFields(fieldsOf(date), pattern);

  function toText(value: unknown): string {
    if (isMissing(value)) return '';
    if (typeof value === 'string') return value;
    if (
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      typeof value === 'bigint'
    )
      return String(value);
    if (value instanceof Date)
      return toDate(value) === null
        ? ''
        : formatDate(value, DEFAULT_DATE_FORMAT);
    // 목록은 쉼표로 잇고, 그 밖의 묶음(객체)은 빈 글자
    if (Array.isArray(value))
      return value
        .filter((item) => typeof item !== 'object' || item instanceof Date)
        .map(toText)
        .join(', ');
    return '';
  }

  function applyFilters(
    part: Extract<TemplatePart, { kind: 'var' }>,
    start: unknown,
    now: Date
  ): unknown {
    let value = start;
    for (const { name, arg } of part.filters) {
      if (name === 'default') {
        if (isMissing(value)) value = arg;
        continue;
      }
      if (name === 'length') {
        value = lengthOf(value);
        continue;
      }
      if (isMissing(value)) continue;
      switch (name) {
        case 'number':
          value = formatNumber(value);
          break;
        case 'percent':
          value = formatPercent(value, arg === undefined ? 0 : Number(arg));
          break;
        case 'mask':
          value = maskName(value);
          break;
        case 'date': {
          const date = toDate(value);
          value = date && formatDate(date, arg ?? DEFAULT_DATE_FORMAT);
          break;
        }
        case 'ago': {
          const date = toDate(value);
          value = date && formatAgo(date, now);
          break;
        }
      }
    }
    return value;
  }

  return {
    parse: parseTemplate,
    render(text, vars, now) {
      let out = '';
      for (const part of parseTemplate(text).parts) {
        if (part.kind === 'text') {
          out += part.text;
          continue;
        }
        const [root, ...rest] = part.path as [string, ...string[]];
        let value: unknown;
        if (root === '전체보기') value = FOLD_TEXT;
        else if (root === 'now' && !hasOwn(vars, 'now')) value = now;
        else value = hasOwn(vars, root) ? vars[root] : undefined;
        value = lookup(value, rest);
        // 값은 값으로만 들어간다 — 그 안의 중괄호를 다시 읽지 않는다
        out += toText(applyFilters(part, value, now));
      }
      return out;
    },
  };
}
