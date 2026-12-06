// 문구 엔진과 검증기는 studio-core 가 만든다 (docs/WORK-BREAKDOWN.md WP-04). 런타임은 인터페이스(TemplateEngine,
// Validator)만 안다. 만드는 함수의 이름은 하위 경로 모듈에서 찾는다:
//   @iris-box/studio-core/template — createTemplateEngine({ timeZone }) : TemplateEngine
//   @iris-box/studio-core/validate — createValidator() : Validator
// 엔진은 시간대마다 하나다(date 서식이 프로젝트의 시간대로 날짜를 센다).
import type { TemplateEngine, Validator } from '@iris-box/studio-core';

export type EngineFactory = (timeZone: string) => TemplateEngine;

type Module = Readonly<Record<string, unknown>>;

export const BRIDGE_MESSAGES = {
  missing: (what: string) =>
    `${what}을(를) 찾지 못했습니다. @iris-box/studio-core 가 이 런타임과 맞는 버전인지 확인해 주세요.`,
} as const;

function factory(module: Module, name: string, what: string): unknown {
  const found = module[name];
  if (typeof found !== 'function')
    throw new Error(BRIDGE_MESSAGES.missing(what));
  return found;
}

export function engineFactoryFrom(module: Module): EngineFactory {
  const create = factory(
    module,
    'createTemplateEngine',
    '문구 엔진'
  ) as (options: { timeZone: string }) => TemplateEngine;
  return (timeZone) => create({ timeZone });
}

export function validatorFrom(module: Module): Validator {
  const create = factory(
    module,
    'createValidator',
    '검증기'
  ) as () => Validator;
  return create();
}

export async function loadEngineFactory(): Promise<EngineFactory> {
  return engineFactoryFrom(await import('@iris-box/studio-core/template'));
}

export async function loadValidator(): Promise<Validator> {
  return validatorFrom(await import('@iris-box/studio-core/validate'));
}
