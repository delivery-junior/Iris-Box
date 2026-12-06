// Prettier 3 기본값(printWidth 80, 큰따옴표, 세미콜론, 끝 쉼표 all)이 만드는 모양 그대로 줄을 찍는 작은 도구.
// 생성 코드에 나오는 모양 몇 가지(호출, import, 배열, 객체 속성)만 다룬다. 줄을 나눌지는 Prettier 와 같이
// "한 줄로 80칸 안에 들어가는가" 로 정한다. 테스트가 실제 Prettier 의 결과와 글자까지 비교한다.
import { PRINT_WIDTH, stringLiteral, width } from './text.ts';

const fits = (line: string): boolean => width(line) <= PRINT_WIDTH;

/**
 * `head(a, b, c)tail` — 한 줄에 들어가면 한 줄, 아니면 인자마다 한 줄.
 * 인자는 식별자와 짧은 문자열뿐이라 Prettier 의 "마지막 인자 끌어안기" 가 일어나지 않는다.
 */
export function call(
  indent: string,
  head: string,
  args: readonly string[],
  tail = ';'
): string[] {
  const flat = `${indent}${head}(${args.join(', ')})${tail}`;
  if (fits(flat)) return [flat];
  return [
    `${indent}${head}(`,
    ...args.map((arg) => `${indent}  ${arg},`),
    `${indent})${tail}`,
  ];
}

/** `import { a, b } from "x";` — 이름이 하나면 Prettier 는 길어도 나누지 않는다 */
export function importDeclaration(
  names: readonly string[],
  from: string
): string[] {
  const source = stringLiteral(from);
  const flat = `import { ${names.join(', ')} } from ${source};`;
  if (names.length === 1 || fits(flat)) return [flat];
  return [
    'import {',
    ...names.map((name) => `  ${name},`),
    `} from ${source};`,
  ];
}

/** 배열 하나가 줄의 끝까지 오는 경우: `${start}[a, b]${end}` */
export function arrayLines(
  indent: string,
  start: string,
  items: readonly string[],
  end: string
): string[] {
  const flat = `${indent}${start}[${items.join(', ')}]${end}`;
  if (fits(flat)) return [flat];
  return [
    `${indent}${start}[`,
    ...items.map((item) => `${indent}  ${item},`),
    `${indent}]${end}`,
  ];
}

/** 펼친 객체 안의 속성 `key: "값",` — 넘치면 Prettier 는 콜론 뒤에서 줄을 바꾼다 (문자열 값) */
export function property(indent: string, key: string, value: string): string[] {
  const flat = `${indent}${key}: ${value},`;
  if (fits(flat)) return [flat];
  return [`${indent}${key}:`, `${indent}  ${value},`];
}

/**
 * 마지막 인자가 펼친 객체인 데코레이터 호출 `@name([…], { … })`.
 * 첫 줄 `@name([…], {` 이 들어가면 객체를 끌어안고, 아니면 인자마다 한 줄 (Prettier 의 conditionalGroup).
 */
export function decoratorWithArrayAndObject(
  indent: string,
  name: string,
  items: readonly string[],
  properties: ReadonlyArray<readonly [string, string]>
): string[] {
  const hug = `${indent}@${name}([${items.join(', ')}], {`;
  if (fits(hug)) {
    return [
      hug,
      ...properties.flatMap(([key, value]) =>
        property(`${indent}  `, key, value)
      ),
      `${indent}})`,
    ];
  }
  const inner = `${indent}  `;
  return [
    `${indent}@${name}(`,
    ...arrayLines(inner, '', items, ','),
    `${inner}{`,
    ...properties.flatMap(([key, value]) => property(`${inner}  `, key, value)),
    `${inner}},`,
    `${indent})`,
  ];
}
