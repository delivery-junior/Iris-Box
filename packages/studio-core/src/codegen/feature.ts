// 기능 하나 → src/studio/generated/<id>.ts (docs/STUDIO.md 4.1, 4.7).
// 생성 코드는 얇다: 데코레이터(트리거 연결)와 단계의 순서·모양만 있고, 문구·주소·한도 값은 런타임(F)이 실행할 때
// 원본 JSON 에서 읽는다. 사람이 쓴 글(이름·설명·명령 이름·접두사)은 이스케이프해서만 넣는다 (text.ts).
import {
  GENERATED_IMPORTS,
  GENERATOR_VERSION,
  type GeneratedFile,
} from '../api/codegen.ts';
import {
  GENERATED_INDEX,
  controllerClassName,
  generatedFile,
  scheduleId,
} from '../api/layout.ts';
import {
  SCHEMA_VERSION,
  type Feature,
  type LeafStep,
  type Project,
  type Step,
} from '../api/model.ts';
import { renderHeader } from '../managed/header.ts';
import { hashPieces, normalizedPieces } from '../managed/normalize.ts';
import { sha256Text } from '../managed/sha256.ts';
import { CodegenError } from './errors.ts';
import { parseHookRef } from './hooks.ts';
import {
  arrayLines,
  call,
  decoratorWithArrayAndObject,
  importDeclaration,
} from './print.ts';
import { commentText, stringLiteral } from './text.ts';

/** `vars.<이름> = …` 이 Object.prototype 의 것을 덮어 형 검사와 문구 렌더링을 깨뜨리는 이름 */
const PROTOTYPE_NAMES = new Set([
  'constructor',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'toString',
  'valueOf',
]);

/** 생성 파일 목록(index.ts)의 기능 ID 자리. 같은 이름의 기능은 만들 수 없다 */
export const INDEX_ID = 'index';

/** 받은 메시지가 없는 트리거(스케줄)에서는 쓸 수 없는 단계 */
const NEEDS_MESSAGE: Readonly<Record<string, string>> = {
  reply: '"이 방에 답하기"',
  kakaolink: '"카드 보내기"',
  code: '"코드 함수"',
};

function checkId(id: string): void {
  generatedFile(id); // 모양이 틀리면(경로를 벗어나는 값 등) 여기서 RangeError
  if (id === INDEX_ID) {
    throw new CodegenError(
      '기능 ID "index" 는 생성 파일 목록(index.ts)과 이름이 같아 쓸 수 없습니다. 다른 ID 를 골라 주세요.'
    );
  }
}

function checkOutput(name: string): void {
  if (PROTOTYPE_NAMES.has(name)) {
    throw new CodegenError(
      `결과 변수 이름 "${name}" 은 쓸 수 없습니다. 다른 이름을 골라 주세요.`
    );
  }
}

/** 원본에서 "구조"(코드에 들어가는 것)만 뽑는다. 키 순서가 정해져 있어 같은 기능은 같은 글자가 된다 */
function stepStructure(step: Step | LeafStep): unknown {
  switch (step.type) {
    case 'http':
      return { type: step.type, output: step.output };
    case 'code':
      return { type: step.type, ref: step.ref, output: step.output ?? null };
    case 'branch':
      return {
        type: step.type,
        cases: step.cases.map((c) => c.do.map(stepStructure)),
        otherwise: (step.otherwise ?? []).map(stepStructure),
      };
    default:
      return { type: step.type };
  }
}

function triggerStructure(feature: Feature, project: Project): unknown {
  const trigger = feature.trigger;
  if (trigger.type !== 'command') return { type: trigger.type };
  return {
    type: trigger.type,
    names: trigger.names,
    prefix: trigger.prefix ?? project.bot.prefix,
    args: trigger.args,
  };
}

/**
 * 원본 해시 (docs/STUDIO.md 4.1 의 "구조" 열). 생성기 버전도 넣는다 — 생성 코드의 모양이 바뀌면 모든 파일이
 * stale 이 되어 다시 만들어진다.
 */
export function sourceHash(feature: Feature, project: Project): string {
  return sha256Text(
    JSON.stringify({
      generator: GENERATOR_VERSION,
      id: feature.id,
      name: feature.name,
      description: feature.description ?? null,
      category: feature.category ?? null,
      helpShow: feature.help?.show ?? null,
      trigger: triggerStructure(feature, project),
      steps: feature.steps.map(stepStructure),
    })
  );
}

interface Emit {
  /** 받은 메시지: 'context' 또는 (스케줄) 'null' */
  context: 'context' | 'null';
  /** 코드 함수 ref → import 별칭 (처음 나온 순서로 hook1, hook2 …) */
  hooks: Map<string, string>;
}

/** 단계 하나의 줄. spaced 면 앞뒤를 빈 줄로 띄우고 위에 주석을 단다 (예제 2 의 모양) */
interface Block {
  lines: string[];
  spaced: boolean;
}

function joinBlocks(blocks: readonly Block[]): string[] {
  const lines: string[] = [];
  blocks.forEach((block, i) => {
    const previous = blocks[i - 1];
    if (previous !== undefined && (previous.spaced || block.spaced)) {
      lines.push('');
    }
    lines.push(...block.lines);
  });
  return lines;
}

function guarded(
  indent: string,
  path: string,
  emit: Emit,
  attempt: string[]
): string[] {
  return [
    `${indent}try {`,
    ...attempt,
    `${indent}} catch (error) {`,
    ...call(`${indent}  `, 'await F.fail', [
      emit.context,
      stringLiteral(path),
      'vars',
      'error',
    ]),
    `${indent}  return;`,
    `${indent}}`,
  ];
}

function stepBlock(
  step: Step | LeafStep,
  path: string,
  indent: string,
  emit: Emit
): Block {
  const at = stringLiteral(path);
  if (emit.context === 'null' && step.type in NEEDS_MESSAGE) {
    throw new CodegenError(
      `정해진 때 실행하는 기능에는 ${NEEDS_MESSAGE[step.type]} 단계를 쓸 수 없습니다 (${path}). "다른 방으로 보내기"를 쓰세요.`
    );
  }
  switch (step.type) {
    case 'reply':
      return {
        lines: call(indent, 'await F.reply', [emit.context, at, 'vars']),
        spaced: false,
      };
    case 'send':
      return {
        lines: call(indent, 'await F.send', [emit.context, at, 'vars']),
        spaced: false,
      };
    case 'stop':
      return { lines: [`${indent}return;`], spaced: false };
    case 'kakaolink':
      return {
        lines: [
          `${indent}// ${path} kakaolink (못 보내면 폴백 문구를 보낸다)`,
          ...call(indent, 'await F.card', [emit.context, at, 'vars']),
        ],
        spaced: true,
      };
    case 'http':
      checkOutput(step.output);
      return {
        lines: [
          `${indent}// ${path} http → ${step.output}`,
          ...guarded(
            indent,
            path,
            emit,
            call(`${indent}  `, `vars.${step.output} = await F.http`, [
              at,
              'vars',
            ])
          ),
        ],
        spaced: true,
      };
    case 'code': {
      parseHookRef(step.ref);
      const alias =
        emit.hooks.get(step.ref) ?? `hook${String(emit.hooks.size + 1)}`;
      emit.hooks.set(step.ref, alias);
      if (step.output !== undefined) checkOutput(step.output);
      const head =
        step.output === undefined
          ? 'await F.code'
          : `vars.${step.output} = await F.code`;
      const arrow = step.output === undefined ? '' : ` → ${step.output}`;
      return {
        lines: [
          `${indent}// ${path} code ${step.ref}${arrow}`,
          ...guarded(
            indent,
            path,
            emit,
            call(`${indent}  `, head, [emit.context, at, 'vars', alias])
          ),
        ],
        spaced: true,
      };
    }
    case 'branch': {
      const lines = [`${indent}// ${path} branch`];
      step.cases.forEach((branchCase, i) => {
        const when = stringLiteral(`${path}/cases/${String(i)}/when`);
        const open = i === 0 ? `${indent}if` : `${indent}} else if`;
        lines.push(
          `${open} (F.test(${when}, vars)) {`,
          ...stepLines(
            branchCase.do,
            `${path}/cases/${String(i)}/do`,
            `${indent}  `,
            emit
          )
        );
      });
      const otherwise = step.otherwise ?? [];
      if (otherwise.length > 0) {
        lines.push(
          `${indent}} else {`,
          ...stepLines(otherwise, `${path}/otherwise`, `${indent}  `, emit)
        );
      }
      lines.push(`${indent}}`);
      return { lines, spaced: true };
    }
  }
}

/** 단계 목록. stop 뒤의 단계는 실행되지 않으므로 만들지 않는다 (F016) */
function stepBlocks(
  steps: ReadonlyArray<Step | LeafStep>,
  base: string,
  indent: string,
  emit: Emit
): Block[] {
  const blocks: Block[] = [];
  for (const [i, step] of steps.entries()) {
    blocks.push(stepBlock(step, `${base}/${String(i)}`, indent, emit));
    if (step.type === 'stop') break;
  }
  return blocks;
}

function stepLines(
  steps: ReadonlyArray<Step | LeafStep>,
  base: string,
  indent: string,
  emit: Emit
): string[] {
  return joinBlocks(stepBlocks(steps, base, indent, emit));
}

interface Shape {
  /** node-iris 에서 가져올 이름 */
  imports: string[];
  classDecorators: string[];
  /** 메서드 위의 줄 (데코레이터) */
  methodDecorators: string[];
  signature: string;
  /** 단계 앞의 줄: 트리거 확인, 조건, 변수 */
  preamble: string[];
  context: Emit['context'];
}

const IN = '    ';
const ENABLED_IN =
  '  @HasRole((context: ChatContext) => F.isEnabledIn(context), "켜진 방")';

function shape(feature: Feature, project: Project): Shape {
  const allows = `${IN}if (!(await F.allows(context))) return;`;
  const vars = `${IN}const vars = await F.vars(context);`;
  const matches = `${IN}if (!F.matches(context)) return;`;
  const run = '  async run(context: ChatContext) {';
  const trigger = feature.trigger;
  switch (trigger.type) {
    case 'command': {
      const options: Array<readonly [string, string]> = [
        ['description', stringLiteral(feature.description ?? feature.name)],
      ];
      if (feature.category !== undefined) {
        options.push(['category', stringLiteral(feature.category)]);
      }
      const hasParam = trigger.args === 'required';
      return {
        imports: [
          'BotCommand',
          'ChatContext',
          ...(hasParam ? ['HasParam'] : []),
          'HasRole',
          'MessageController',
          'Prefix',
        ],
        classDecorators: [
          `@Prefix(${stringLiteral(trigger.prefix ?? project.bot.prefix)})`,
          '@MessageController',
        ],
        methodDecorators: [
          ...decoratorWithArrayAndObject(
            '  ',
            'BotCommand',
            trigger.names.map(stringLiteral),
            options
          ),
          ENABLED_IN,
          ...(hasParam ? ['  @HasParam'] : []),
        ],
        signature: run,
        preamble: [allows, vars],
        context: 'context',
      };
    }
    case 'keyword':
      return {
        imports: ['ChatContext', 'MessageController', 'OnMessage'],
        classDecorators: ['@MessageController'],
        methodDecorators: ['  @OnMessage'],
        signature: run,
        preamble: [matches, allows, vars],
        context: 'context',
      };
    case 'join':
      return {
        imports: ['ChatContext', 'Command', 'NewMemberController'],
        classDecorators: ['@NewMemberController'],
        methodDecorators: ['  @Command'],
        signature: run,
        preamble: [allows, vars],
        context: 'context',
      };
    case 'leave':
      // 나간 방식(kinds)은 내용이라 런타임의 F.matches 가 본다
      return {
        imports: ['ChatContext', 'Command', 'DeleteMemberController'],
        classDecorators: ['@DeleteMemberController'],
        methodDecorators: ['  @Command'],
        signature: run,
        preamble: [matches, allows, vars],
        context: 'context',
      };
    case 'schedule':
      return {
        imports: ['BatchController', 'Schedule'],
        classDecorators: ['@BatchController'],
        methodDecorators: [
          '  // 20초마다 깨어나 "지금이 보낼 때인지"를 런타임이 프로젝트 시간대로 판단한다 (같은 분에 두 번 보내지 않는다)',
          `  @Schedule(20_000, ${stringLiteral(scheduleId(feature.id))})`,
        ],
        signature: '  async tick() {',
        preamble: [
          `${IN}if (!(await F.due())) return;`,
          `${IN}const vars = await F.vars(null);`,
        ],
        context: 'null',
      };
  }
}

/** 본문(머리 제외)과 그 정규화 해시를 붙여 완성된 파일을 만든다 */
export function finish(
  featureId: string,
  path: string,
  source: string,
  lines: readonly string[]
): GeneratedFile {
  const body = `${lines.join('\n')}\n`;
  const bodyHash = hashPieces(normalizedPieces(body));
  const header = renderHeader({
    version: 1,
    featureId,
    sourceHash: source,
    bodyHash,
  });
  return {
    path,
    text: header + body,
    featureId,
    sourceHash: source,
    bodyHash,
  };
}

/** 기능 하나의 생성 파일. 만들 수 없는 기능이면 CodegenError(한국어) 또는 RangeError(ID 모양) */
export function generateFeature(
  feature: Feature,
  project: Project
): GeneratedFile {
  checkId(feature.id);
  if (feature.schemaVersion !== SCHEMA_VERSION) {
    throw new CodegenError(
      '이 Studio 보다 새로운 형식의 기능입니다. 코드를 만들 수 없습니다.'
    );
  }
  const s = shape(feature, project);
  const emit: Emit = { context: s.context, hooks: new Map() };
  const body = joinBlocks([
    { lines: s.preamble, spaced: false },
    ...stepBlocks(feature.steps, 'steps', IN, emit),
  ]);

  // 코드 함수 import: 파일 경로 순, 한 파일 안에서는 별칭 순
  const byFile = new Map<string, string[]>();
  for (const [ref, alias] of emit.hooks) {
    const hook = parseHookRef(ref);
    const names = byFile.get(hook.importPath) ?? [];
    names.push(`${hook.name} as ${alias}`);
    byFile.set(hook.importPath, names);
  }
  // 경로에는 쉼표가 없으므로(스키마) [경로, 이름들] 을 글자로 정렬하면 경로 순이다
  const hookImports = [...byFile.entries()]
    .sort()
    .flatMap(([from, names]) => importDeclaration(names, from));

  const comment = [commentText(feature.name)];
  if (feature.description !== undefined) {
    comment.push('—', commentText(feature.description));
  }

  const lines = [
    ...importDeclaration([...s.imports].sort(), GENERATED_IMPORTS.nodeIris),
    `import { studio } from ${stringLiteral(GENERATED_IMPORTS.runtime)};`,
    ...hookImports,
    '',
    `const F = studio.feature(${stringLiteral(feature.id)});`,
    '',
    `// ${comment.join(' ')}`.trimEnd(),
    ...s.classDecorators,
    `export class ${controllerClassName(feature.id)} {`,
    ...s.methodDecorators,
    s.signature,
    ...body,
    '  }',
    '}',
  ];
  return finish(
    feature.id,
    generatedFile(feature.id),
    sourceHash(feature, project),
    lines
  );
}

/**
 * src/studio/generated/index.ts — 등록할 컨트롤러 목록. 같은 머리를 가지며 기능 ID 자리에는 "index" 를 적는다.
 * 원본 해시는 기능 ID 목록(정렬)과 생성기 버전의 해시다.
 */
export function generateIndex(featureIds: readonly string[]): GeneratedFile {
  const ids = [...featureIds].sort();
  ids.forEach((id, i) => {
    checkId(id);
    if (ids[i - 1] === id) {
      throw new CodegenError(`기능 ID "${id}" 가 두 번 있습니다.`);
    }
  });
  const classes = ids.map(controllerClassName);
  const lines = [
    `import { studio } from ${stringLiteral(GENERATED_IMPORTS.runtime)};`,
    ...ids.map(
      (id) =>
        `import { ${controllerClassName(id)} } from ${stringLiteral(`./${id}`)};`
    ),
    '',
    '// studio.controllers: 런타임이 가진 컨트롤러 (방별 대화 수 세기 등)',
    ...arrayLines(
      '',
      'export const studioControllers = ',
      ['...studio.controllers', ...classes],
      ';'
    ),
  ];
  const source = sha256Text(
    JSON.stringify({ generator: GENERATOR_VERSION, features: ids })
  );
  return finish(INDEX_ID, GENERATED_INDEX, source, lines);
}
