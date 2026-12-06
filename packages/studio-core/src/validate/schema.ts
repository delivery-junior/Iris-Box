// 스키마 위반(S001)을 사람이 읽을 문장으로. model.ts 의 TypeBox 스키마가 쓰는 JSON Schema 낱말만 안다
// (type, properties, required, additionalProperties, patternProperties, anyOf, const, enum, items,
//  min/maxItems, uniqueItems, min/maxLength, pattern, minimum, maximum).
//
// TypeBox 의 오류 목록은 anyOf(트리거·단계 종류)에서 첫 가지의 오류만 내므로 쓰지 않고, 같은 규칙을 직접 걷는다.
// 종류가 있는 묶음(type·kind)은 그 값으로 가지를 골라 그 가지의 오류만 낸다. 표에 없는 조합은 세부 없이
// "`항목` 의 값이 올바르지 않습니다." 로 떨어진다. 결과가 TypeBox 의 Value.Check 와 같은지는 테스트가 확인한다.
import { SCHEMA_DETAILS as D } from './messages.ts';

type Schema = { readonly [key: string]: unknown };

export interface SchemaProblem {
  path: string[];
  detail?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const codePoints = (text: string) => Array.from(text).length;

const DISCRIMINATORS = ['type', 'kind'];

function discriminator(branches: Schema[]): string | undefined {
  return DISCRIMINATORS.find((key) =>
    branches.every((branch) => {
      const props = branch.properties as Record<string, Schema> | undefined;
      return props?.[key] !== undefined && 'const' in props[key];
    })
  );
}

function jsonType(value: unknown): string {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  if (typeof value === 'number')
    return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function walkUnion(
  branches: Schema[],
  value: unknown,
  path: string[],
  out: SchemaProblem[]
): void {
  const key = discriminator(branches);
  if (key !== undefined) {
    if (!isObject(value)) {
      out.push({ path });
      return;
    }
    if (!(key in value)) {
      out.push({ path: [...path, key], detail: D.required });
      return;
    }
    const chosen = branches.find(
      (branch) =>
        (branch.properties as Record<string, Schema>)[key]?.const === value[key]
    );
    if (chosen === undefined)
      out.push({ path: [...path, key], detail: D.oneOf });
    else walk(chosen, value, path, out);
    return;
  }
  const attempts = branches.map((branch) => {
    const found: SchemaProblem[] = [];
    walk(branch, value, path, found);
    return found;
  });
  if (attempts.some((found) => found.length === 0)) return;
  const type = jsonType(value);
  const index = branches.findIndex(
    (branch) =>
      branch.type === type || (branch.type === 'number' && type === 'integer')
  );
  if (index < 0) out.push({ path });
  else out.push(...(attempts[index] as SchemaProblem[]));
}

function walkObject(
  schema: Schema,
  value: unknown,
  path: string[],
  out: SchemaProblem[]
): void {
  if (!isObject(value)) {
    out.push({ path });
    return;
  }
  const properties = (schema.properties ?? {}) as Record<string, Schema>;
  const patterns = Object.entries(
    (schema.patternProperties ?? {}) as Record<string, Schema>
  );
  for (const name of (schema.required ?? []) as string[])
    if (!(name in value))
      out.push({ path: [...path, name], detail: D.required });
  for (const [name, item] of Object.entries(value)) {
    const at = [...path, name];
    if (Object.prototype.hasOwnProperty.call(properties, name)) {
      walk(properties[name] as Schema, item, at, out);
      continue;
    }
    const pattern = patterns.find(([p]) => new RegExp(p, 'u').test(name));
    // model.ts 의 객체는 모두 additionalProperties: false — 어디에도 맞지 않는 항목은 모르는 항목이다
    if (pattern !== undefined) walk(pattern[1], item, at, out);
    else
      out.push(
        schema.properties === undefined
          ? { path: at }
          : { path: at, detail: D.unknown }
      );
  }
}

function walkArray(
  schema: Schema,
  value: unknown,
  path: string[],
  out: SchemaProblem[]
): void {
  if (!Array.isArray(value)) {
    out.push({ path });
    return;
  }
  if (typeof schema.minItems === 'number' && value.length < schema.minItems)
    out.push({ path, detail: D.minItems(schema.minItems) });
  if (typeof schema.maxItems === 'number' && value.length > schema.maxItems)
    out.push({ path, detail: D.maxItems(schema.maxItems) });
  if (schema.uniqueItems === true) {
    const seen = new Set(value.map((item) => JSON.stringify(item)));
    if (seen.size !== value.length) out.push({ path, detail: D.uniqueItems });
  }
  value.forEach((item, i) =>
    walk(schema.items as Schema, item, [...path, String(i)], out)
  );
}

function walkString(
  schema: Schema,
  value: unknown,
  path: string[],
  out: SchemaProblem[]
): void {
  if (typeof value !== 'string') {
    out.push({ path, detail: D.string });
    return;
  }
  const length = codePoints(value);
  if (typeof schema.maxLength === 'number' && length > schema.maxLength)
    out.push({ path, detail: D.maxLength(schema.maxLength) });
  else if (typeof schema.minLength === 'number' && length < schema.minLength)
    out.push({ path, detail: D.minLength(schema.minLength) });
  else if (
    typeof schema.pattern === 'string' &&
    !new RegExp(schema.pattern, 'u').test(value)
  )
    out.push({ path });
}

function walkNumber(
  schema: Schema,
  value: unknown,
  path: string[],
  out: SchemaProblem[]
): void {
  const integer = schema.type === 'integer';
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    (integer && !Number.isInteger(value))
  ) {
    out.push({ path, detail: integer ? D.integer : D.number });
    return;
  }
  if (typeof schema.minimum === 'number' && value < schema.minimum)
    out.push({ path, detail: D.minimum(schema.minimum) });
  if (typeof schema.maximum === 'number' && value > schema.maximum)
    out.push({ path, detail: D.maximum(schema.maximum) });
}

export function walk(
  schema: Schema,
  value: unknown,
  path: string[],
  out: SchemaProblem[]
): void {
  if (Array.isArray(schema.anyOf)) {
    walkUnion(schema.anyOf as Schema[], value, path, out);
    return;
  }
  if ('const' in schema) {
    if (value !== schema.const) out.push({ path, detail: D.oneOf });
    return;
  }
  if (Array.isArray(schema.enum)) {
    if (!schema.enum.includes(value)) out.push({ path, detail: D.oneOf });
    return;
  }
  switch (schema.type) {
    case 'object':
      walkObject(schema, value, path, out);
      return;
    case 'array':
      walkArray(schema, value, path, out);
      return;
    case 'string':
      walkString(schema, value, path, out);
      return;
    case 'integer':
    case 'number':
      walkNumber(schema, value, path, out);
      return;
    default:
      // boolean (model.ts 에 남은 형은 이것뿐이다)
      if (typeof value !== 'boolean') out.push({ path });
  }
}

/** 스키마 위반 목록 (없으면 빈 배열) */
export function schemaProblems(
  schema: object,
  value: unknown
): SchemaProblem[] {
  const out: SchemaProblem[] = [];
  walk(schema as Schema, value, [], out);
  return out;
}

/** ['steps', '0', 'template'] → '/steps/0/template' (JSON Pointer, ~ 와 / 는 바꿔 쓴다) */
export function toPointer(path: readonly string[]): string {
  return path
    .map((segment) => '/' + segment.replaceAll('~', '~0').replaceAll('/', '~1'))
    .join('');
}

/** 화면에 보일 항목 이름: steps.0.template. 파일 전체이면 '(전체)' */
export function itemLabel(path: readonly string[]): string {
  return path.length === 0 ? '(전체)' : path.join('.');
}
