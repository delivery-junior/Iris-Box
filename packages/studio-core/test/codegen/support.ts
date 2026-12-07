// 코드 생성 테스트가 함께 쓰는 것: 블록 종류를 모두 쓰는 기능들, 실제 Prettier·TypeScript 로 확인하는 도구, 난수 기능.
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as prettier from 'prettier';
import ts from 'typescript';
import { Value } from 'typebox/value';
import { Feature, type LeafStep, type Step } from '@iris-box/studio-core';
import type { Project } from '@iris-box/studio-core';
import {
  codeHook,
  hello,
  lookupScore,
  morningNotice,
  project,
  welcome,
} from '../fixtures.ts';

export { project };

const repo = new URL('../../../../', import.meta.url).pathname;

/** 단계·트리거 종류를 모두 한 번 이상 쓰는 기능들 (docs/STUDIO.md 의 예제 네 개 + 그 밖의 모양) */
export const allSteps: Feature = {
  schemaVersion: 1,
  id: 'all-steps',
  name: '모든 단계',
  enabledByDefault: true,
  trigger: { type: 'command', names: ['전부'], prefix: '!', args: 'optional' },
  scope: { rooms: 'list', roomIds: ['1'] },
  guards: [{ type: 'botAdmin' }],
  steps: [
    {
      type: 'http',
      method: 'POST',
      url: 'https://api.example.com/a',
      body: '{"q":"{args}"}',
      timeoutMs: 1000,
      output: 'first',
      onError: 'error',
    },
    {
      type: 'code',
      ref: 'src/hooks/calc.ts#score',
      output: 'score',
      onError: 'error',
    },
    { type: 'code', ref: 'src/hooks/calc.ts#log', onError: 'error' },
    {
      type: 'code',
      ref: 'src/hooks/deep/nested/rank.ts#default',
      output: 'rank',
      onError: 'error',
    },
    {
      type: 'code',
      ref: 'src/hooks/calc.ts#score',
      output: 'again',
      onError: 'error',
    },
    {
      type: 'kakaolink',
      templateId: 1,
      args: { A: '{args}' },
      fallback: 'reply',
    },
    {
      type: 'branch',
      cases: [
        {
          when: { left: '{score}', op: 'gt', right: 10 },
          do: [
            {
              type: 'http',
              method: 'GET',
              url: 'https://api.example.com/b',
              timeoutMs: 1000,
              output: 'second',
              onError: 'error',
            },
            { type: 'reply', template: 'reply' },
            { type: 'code', ref: 'src/hooks/calc.ts#log', onError: 'error' },
            { type: 'kakaolink', templateId: 2, args: {}, fallback: 'reply' },
            { type: 'stop' },
            { type: 'reply', template: 'reply' },
          ],
        },
        {
          when: { left: '{args}', op: 'empty' },
          do: [
            {
              type: 'send',
              to: { kind: 'room', roomId: '2' },
              template: 'reply',
            },
          ],
        },
      ],
      otherwise: [
        { type: 'send', to: { kind: 'adminRoom' }, template: 'reply' },
        { type: 'stop' },
      ],
    },
    {
      type: 'branch',
      cases: [
        { when: { left: '{a}', op: 'notEmpty' }, do: [{ type: 'stop' }] },
      ],
      otherwise: [],
    },
    { type: 'reply', template: 'reply', imageUrl: 'https://example.com/a.png' },
    { type: 'send', to: { kind: 'scopeRooms' }, template: 'reply' },
    { type: 'stop' },
    { type: 'reply', template: 'reply' },
  ],
  templates: { reply: '안녕', error: '실패' },
};

export const goodbye: Feature = {
  schemaVersion: 1,
  id: 'goodbye',
  name: '퇴장 알림',
  description: '누가 나가면 운영진 방에 알립니다',
  enabledByDefault: false,
  trigger: { type: 'leave', kinds: ['kicked'] },
  scope: { rooms: 'enabled' },
  guards: [],
  steps: [{ type: 'send', to: { kind: 'adminRoom' }, template: 'note' }],
  templates: { note: '[퇴장] {nickname}' },
};

export const hourly: Feature = {
  schemaVersion: 1,
  id: 'hourly',
  name: '매시 시세',
  category: '알림',
  enabledByDefault: false,
  trigger: {
    type: 'schedule',
    when: { kind: 'interval', minutes: 60, alignToClock: true },
  },
  scope: { rooms: 'enabled' },
  guards: [],
  steps: [
    {
      type: 'http',
      method: 'GET',
      url: 'https://api.example.com/price',
      timeoutMs: 2000,
      output: 'price',
      onError: 'error',
    },
    {
      type: 'branch',
      cases: [
        {
          when: { left: '{price.up}', op: 'eq', right: 'true' },
          do: [{ type: 'send', to: { kind: 'scopeRooms' }, template: 'up' }],
        },
      ],
      otherwise: [
        { type: 'send', to: { kind: 'scopeRooms' }, template: 'down' },
      ],
    },
  ],
  templates: { up: '올랐어요', down: '내렸어요', error: '못 읽었어요' },
};

/** 사람이 쓴 글에 들어갈 수 있는 까다로운 글자를 모두 넣은 명령 */
export const escapes: Feature = {
  schemaVersion: 1,
  id: 'escapes',
  name: '이름에 "따옴표" 와 \\ 와\n줄바꿈 */ 그리고 \u202e양방향',
  description:
    '설명: \'a\' "b" `c` ${d} \\n \u2028 \u0000 \ud800 😀 é — 길게 쓴 설명이 80칸을 넘으면 Prettier 는 콜론 뒤에서 줄을 바꿉니다',
  category: '분류 "x"',
  enabledByDefault: false,
  trigger: {
    type: 'command',
    names: [
      '"',
      "'",
      '\\',
      '😀',
      '${x}',
      '`',
      '*/',
      '명령이름이아주길어서한줄에들어가지않는다',
    ],
    prefix: '"\'\\',
    args: 'none',
  },
  scope: { rooms: 'enabled' },
  guards: [],
  steps: [{ type: 'reply', template: 'reply' }],
  templates: { reply: '네' },
};

export const examples = [hello, lookupScore, morningNotice, welcome];
export const everyShape = [
  ...examples,
  codeHook,
  allSteps,
  goodbye,
  hourly,
  escapes,
];

/** 실제 Prettier 3 기본값으로 다시 쓴 글자 (생성 결과가 이것과 같으면 `prettier --check` 를 통과한다) */
export function prettierFormat(text: string): Promise<string> {
  return prettier.format(text, { parser: 'typescript' });
}

/**
 * 생성기가 만든 문자열 리터럴을 원래 값으로 되읽는다 (eval 없이). 생성기가 쓰는 이스케이프는 \\ · \" · \' · \uXXXX 뿐이다.
 */
export function readLiteral(literal: string): string {
  const quote = literal[0];
  if ((quote !== '"' && quote !== "'") || literal.at(-1) !== quote) {
    throw new Error(`문자열 리터럴이 아닙니다: ${literal}`);
  }
  return literal
    .slice(1, -1)
    .replace(/\\(u[0-9a-f]{4}|.)/g, (_match, escaped: string) =>
      escaped.length === 5
        ? String.fromCharCode(parseInt(escaped.slice(1), 16))
        : escaped
    );
}

/** 작은 결정적 난수 (mulberry32). 테스트가 실패하면 같은 씨앗으로 다시 볼 수 있다 */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHABET = [
  ...'abcXYZ019 _-"\'\\`${}/*#@!?.,()[]',
  '가',
  '힣',
  'ㅎ',
  '—',
  '·',
  '…',
  '「',
  '漢',
  'Ａ',
  'é',
  '😀',
  '\n',
  '\t',
  '\u2028',
  '\u202e',
  '\u3164',
  '\ud800',
];

export function randomText(next: () => number, max: number, min = 1): string {
  const length = min + Math.floor(next() * (max - min + 1));
  let text = '';
  for (let i = 0; i < length; i++) {
    text += ALPHABET[Math.floor(next() * ALPHABET.length)] as string;
  }
  return text.slice(0, max);
}

function pick<T>(next: () => number, items: readonly T[]): T {
  return items[Math.floor(next() * items.length)] as T;
}

function randomVar(next: () => number): string {
  return `v${'abcdefghijklmnopqrstuvwxyz0123456789_'.slice(0, Math.floor(next() * 31))}`;
}

function randomLeaf(next: () => number, schedule: boolean): LeafStep {
  const kinds = schedule
    ? ['send', 'http', 'stop']
    : ['reply', 'send', 'kakaolink', 'http', 'code', 'stop'];
  switch (pick(next, kinds)) {
    case 'reply':
      return { type: 'reply', template: 't' };
    case 'send':
      return { type: 'send', to: { kind: 'scopeRooms' }, template: 't' };
    case 'kakaolink':
      return { type: 'kakaolink', templateId: 1, args: {}, fallback: 't' };
    case 'http':
      return {
        type: 'http',
        method: 'GET',
        url: 'https://a.example',
        timeoutMs: 100,
        output: randomVar(next),
        onError: 't',
      };
    case 'code': {
      const path = pick(next, [
        'a',
        'b/c',
        'a_very_long_directory_name/with/several/levels/and_a_long_file-name',
      ]);
      const name = pick(next, [
        'run',
        'default',
        'class',
        'aVeryLongExportedFunctionNameThatKeepsGoing',
      ]);
      const step: LeafStep = {
        type: 'code',
        ref: `src/hooks/${path}.ts#${name}`,
        onError: 't',
      };
      return next() < 0.5 ? { ...step, output: randomVar(next) } : step;
    }
    default:
      return { type: 'stop' };
  }
}

/** 스키마에 맞는 임의의 기능 (생성기가 받아야 하는 것들) */
export function randomFeature(next: () => number, id = 'f'): Feature {
  const triggerType = pick(next, [
    'command',
    'keyword',
    'join',
    'leave',
    'schedule',
  ] as const);
  const schedule = triggerType === 'schedule';
  const trigger: Feature['trigger'] =
    triggerType === 'command'
      ? {
          type: 'command',
          names: [
            ...new Set(
              Array.from({ length: 1 + Math.floor(next() * 10) }, () =>
                randomText(next, 30).replace(/\s/g, 'x')
              )
            ),
          ],
          ...(next() < 0.5 ? { prefix: randomText(next, 5, 0) } : {}),
          args: pick(next, ['none', 'optional', 'required'] as const),
        }
      : triggerType === 'keyword'
        ? { type: 'keyword', match: 'exact', patterns: ['a'] }
        : triggerType === 'schedule'
          ? {
              type: 'schedule',
              when: { kind: 'interval', minutes: 5, alignToClock: false },
            }
          : { type: triggerType };
  const steps: Step[] = Array.from(
    { length: 1 + Math.floor(next() * 6) },
    () => {
      if (next() < 0.25) {
        return {
          type: 'branch',
          cases: Array.from({ length: 1 + Math.floor(next() * 3) }, () => ({
            when: { left: '{a}', op: 'empty' as const },
            do: Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
              randomLeaf(next, schedule)
            ),
          })),
          otherwise: Array.from({ length: Math.floor(next() * 3) }, () =>
            randomLeaf(next, schedule)
          ),
        };
      }
      return randomLeaf(next, schedule);
    }
  );
  const feature: Feature = {
    schemaVersion: 1,
    id,
    name: randomText(next, 40),
    ...(next() < 0.7 ? { description: randomText(next, 200, 0) } : {}),
    ...(next() < 0.5 ? { category: randomText(next, 20) } : {}),
    enabledByDefault: false,
    trigger,
    scope: { rooms: 'enabled' },
    guards: [],
    steps,
    templates: { t: 'x' },
  };
  if (!Value.Check(Feature, feature)) {
    throw new Error(
      `스키마에 맞지 않는 난수 기능: ${JSON.stringify([...Value.Errors(Feature, feature)][0])}`
    );
  }
  return feature;
}

/** studio-runtime 의 인터페이스 파일(실제 원본)로 만든 형 선언. 구현 없이 생성 코드의 호출을 형 검사한다 */
export function runtimeDeclaration(): string {
  const source = readFileSync(
    join(repo, 'packages/studio-runtime/src/index.ts'),
    'utf8'
  );
  const importLine =
    "import type { RecordedSend } from '@iris-box/studio-core';";
  if (!source.includes(importLine)) {
    throw new Error(
      'studio-runtime 의 인터페이스 파일 모양이 바뀌었습니다. 이 도우미를 고쳐 주세요.'
    );
  }
  // 인터페이스 아래의 구현 부분(`export const studio` 와 그 import)은 빼고, studio 는 선언으로만 둔다
  const marker = source.indexOf('// ── 구현');
  const interfaces = marker === -1 ? source : source.slice(0, marker);
  return `${interfaces.replace(importLine, 'type RecordedSend = unknown;')}\nexport declare const studio: StudioRuntime;\n`;
}

/**
 * 봇 프로젝트 하나를 임시 폴더에 쓰고 실제 TypeScript 로 형 검사한다. node-iris 는 저장소에 설치된 진짜 패키지
 * (`@delivery-junior/node-iris`, studio-core 의 개발 의존성)의 형을 쓴다. 오류 문장 목록을 돌려준다.
 */
export function typecheck(
  files: ReadonlyArray<{ path: string; text: string }>
): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'iris-box-codegen-'));
  try {
    for (const file of files) {
      mkdirSync(dirname(join(dir, file.path)), { recursive: true });
      writeFileSync(join(dir, file.path), file.text);
    }
    symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'dir');
    mkdirSync(join(dir, 'runtime'));
    writeFileSync(join(dir, 'runtime/index.d.ts'), runtimeDeclaration());

    const tsconfig = files.find((file) => file.path === 'tsconfig.json');
    const raw = JSON.parse(
      tsconfig?.text ?? '{"compilerOptions":{},"include":["src/**/*"]}'
    ) as {
      compilerOptions: Record<string, unknown>;
    };
    raw.compilerOptions = {
      ...raw.compilerOptions,
      noEmit: true,
      // 봇 프로젝트는 TypeScript 5.9 를 쓴다. 여기서는 저장소의 TypeScript 6 으로 검사하므로 commonjs 의
      // 기본 모듈 해석(node10)이 "곧 없어짐" 으로 막히는 것만 푼다
      ignoreDeprecations: '6.0',
      paths: { '@iris-box/studio-runtime': ['./runtime/index.d.ts'] },
    };
    const parsed = ts.parseJsonConfigFileContent(raw, ts.sys, dir);
    const program = ts.createProgram(parsed.fileNames, parsed.options);
    return [...parsed.errors, ...ts.getPreEmitDiagnostics(program)].map((d) => {
      const where = d.file
        ? `${d.file.fileName.slice(dir.length + 1)}:${String(d.file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1)} `
        : '';
      return where + ts.flattenDiagnosticMessageText(d.messageText, '\n');
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export type { Project };
