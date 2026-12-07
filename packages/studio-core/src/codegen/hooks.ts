// "코드 함수" 단계(code)의 ref: `src/hooks/<경로>.ts#<함수>`.
// 생성 코드는 그 함수를 import 해서 런타임에 넘긴다. 파일이 없을 때 Studio 가 한 번만 만드는 틀도 여기서 만든다.
import { GENERATED_IMPORTS } from '../api/codegen.ts';
import { HOOKS_DIR } from '../api/layout.ts';
import { PATTERNS } from '../api/model.ts';
import { CodegenError } from './errors.ts';
import { stringLiteral } from './text.ts';

const CODE_REF = new RegExp(PATTERNS.codeRef);

export interface HookRef {
  /** 프로젝트 폴더 기준 파일 경로: src/hooks/score.ts */
  file: string;
  /** 생성 파일(src/studio/generated/<id>.ts)에서 본 import 경로: ../../hooks/score */
  importPath: string;
  /** 내보낸 이름 */
  name: string;
}

/**
 * ref 를 나눈다. 모양이 틀리거나 빈 경로 조각(`src/hooks//x.ts`)이 있으면 CodegenError.
 * 경로 조각에는 점을 쓸 수 없으므로(스키마) `..` 로 src/hooks 밖을 가리킬 수 없다.
 */
export function parseHookRef(ref: string): HookRef {
  const [file = '', name = ''] = ref.split('#');
  const inner = file.slice(HOOKS_DIR.length + 1, -'.ts'.length);
  if (!CODE_REF.test(ref) || inner.split('/').includes('')) {
    throw new CodegenError(
      `코드 함수 위치 ${JSON.stringify(ref)} 를 쓸 수 없습니다. "src/hooks/파일.ts#함수" 모양이어야 합니다.`
    );
  }
  return { file, importPath: `../../hooks/${inner}`, name };
}

/** JavaScript 에서 변수 이름으로 쓸 수 없는 낱말 (export const <이름> 을 만들 수 없다) */
const RESERVED = new Set(
  (
    'await break case catch class const continue debugger default delete do else enum export extends false ' +
    'finally for function if implements import in instanceof interface let new null package private protected ' +
    'public return static super switch this throw true try typeof var void while with yield'
  ).split(' ')
);

/**
 * src/hooks/<경로>.ts 를 처음 만들 때 쓰는 틀. 이 파일은 사람의 것이다 — Studio 는 파일이 없을 때 한 번만 쓰고
 * 머리 표식도 달지 않는다. 같은 파일에 함수를 더할 때는 쓰지 않는다(사람의 파일을 해석하지 않으므로).
 */
export function hookStub(ref: string): { path: string; text: string } {
  const { file, name } = parseHookRef(ref);
  const runtime = stringLiteral(GENERATED_IMPORTS.runtime);
  const body = [
    '  // vars: 이 기능의 변수 (nickname, room, args, 앞 단계의 결과 …)',
    '  // secret("이름"): 프로젝트에 등록한 비밀값 (값은 코드에 적지 않습니다)',
    '  // 돌려준 값은 단계의 "결과 변수" 에 담깁니다. 던지면 그 단계의 실패 문구가 나갑니다.',
    '  return null;',
  ];
  const declaration = RESERVED.has(name)
    ? [
        `const hook_${name}: CodeHook = async ({ context, vars, secret }) => {`,
        ...body,
        '};',
        '',
        `export { hook_${name} as ${name} };`,
      ]
    : [
        `export const ${name}: CodeHook = async ({ context, vars, secret }) => {`,
        ...body,
        '};',
      ];
  const text = [
    `import type { CodeHook } from ${runtime};`,
    '',
    '// Studio 의 "코드 함수" 단계가 부르는 함수입니다. 이 파일은 직접 고치는 파일이며 Studio 가 다시 쓰지 않습니다.',
    ...declaration,
    '',
  ].join('\n');
  return { path: file, text };
}
