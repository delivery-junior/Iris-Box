// 문구 템플릿 엔진과 한국어 서식 (api/template.ts 의 구현). docs/STUDIO.md 2.2.
//
//   import { createTemplateEngine } from '@iris-box/studio-core/template';
//   const engine = createTemplateEngine({ timeZone: project.bot.timezone });
//   engine.render('{nickname|mask}님 {now|date}', { nickname: '홍길동' }, new Date());
export {
  createTemplateEngine,
  lookup,
  type TemplateEngineOptions,
} from './engine.ts';
export {
  DEFAULT_DATE_FORMAT,
  FOLD_TEXT,
  formatAgo,
  formatNumber,
  formatPercent,
  isMissing,
  lengthOf,
  maskName,
  toDate,
} from './format.ts';
export {
  MAX_PERCENT_DIGITS,
  TEMPLATE_MESSAGES,
  characterNumber,
  parseTemplate,
} from './parse.ts';
