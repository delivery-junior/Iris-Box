// 생성 결과의 글자: docs/STUDIO.md 의 예제와 같은지, 기대 파일(golden)과 같은지, Prettier 3 기본값을 통과하는지,
// 같은 입력이면 같은 글자인지, 원본 해시가 "구조" 만 보는지.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  GENERATOR_VERSION,
  HEADER,
  HEADER_NOTICE,
  type Feature,
} from '@iris-box/studio-core';
import {
  CodegenError,
  INDEX_ID,
  commentText,
  createCodeGenerator,
  generateIndex,
  sourceHash,
} from '@iris-box/studio-core/codegen';
import { bodyHash, readHeader } from '@iris-box/studio-core/managed';
import { codeHook, hello, lookupScore, welcome } from '../fixtures.ts';
import {
  allSteps,
  escapes,
  everyShape,
  examples,
  goodbye,
  hourly,
  prettierFormat,
  project,
  random,
  randomFeature,
} from './support.ts';

const generator = createCodeGenerator();
const docs = readFileSync(
  new URL('../../../../docs/STUDIO.md', import.meta.url),
  'utf8'
);
const golden = (name: string) =>
  new URL(`./golden/${name}.ts.golden`, import.meta.url);

/** docs/STUDIO.md 4.7 의 `src/studio/generated/<이름>.ts` 바로 아래 코드 블록 */
function documented(name: string): string {
  const pattern = new RegExp(
    `\`src/studio/generated/${name}\\.ts\`[^\\n]*\\n\\n\`\`\`ts\\n([\\s\\S]*?)\`\`\``
  );
  const match = pattern.exec(docs);
  if (match === null) throw new Error(`문서에 ${name}.ts 예제가 없습니다`);
  return match[1] as string;
}

const lines = (text: string) => text.split('\n');

describe('docs/STUDIO.md 4.7 의 예제', () => {
  it.each(examples.map((feature) => [feature.id, feature] as const))(
    '%s.ts 는 문서의 코드와 글자까지 같다 (머리의 해시 값 제외)',
    (id, feature) => {
      const doc = lines(documented(id));
      const out = lines(generator.feature(feature, project).text);
      expect(doc[0]?.startsWith(`${HEADER.managed} — `)).toBe(true);
      expect(doc[1]).toBe(`${HEADER.feature}${id}`);
      expect(doc[2]).toBe(`${HEADER.source}…`);
      expect(doc[3]).toBe(`${HEADER.hash}…`);
      expect(out.slice(4)).toEqual(doc.slice(4));
    }
  );

  it('index.ts 는 문서의 코드와 같다 (머리 네 줄 제외)', () => {
    const out = lines(
      generator.index(examples.map((feature) => feature.id)).text
    );
    expect(out.slice(4)).toEqual(lines(documented('index')));
  });
});

describe('기대 파일 (test/codegen/golden)', () => {
  const cases = [
    ...everyShape.map((feature) => ({
      name: feature.id,
      text: generator.feature(feature, project).text,
    })),
    {
      name: 'index',
      text: generator.index(everyShape.map((feature) => feature.id)).text,
    },
    { name: 'index-empty', text: generateIndex([]).text },
    { name: 'index-one', text: generateIndex(['hello']).text },
  ];

  it.each(cases.map((c) => [c.name, c.text] as const))(
    '%s 는 기대 파일과 글자까지 같다',
    (name, text) => {
      // 생성 코드의 모양을 바꿨다면 GOLDEN=write 로 다시 쓰고, 차이를 눈으로 확인한 뒤 GENERATOR_VERSION 을 올린다
      if (process.env.GOLDEN === 'write' || !existsSync(golden(name))) {
        writeFileSync(golden(name), text);
      }
      expect(text).toBe(readFileSync(golden(name), 'utf8'));
    }
  );

  it.each(cases.map((c) => [c.name, c.text] as const))(
    '%s 는 Prettier 3 기본값으로 다시 써도 글자가 같다',
    async (_name, text) => {
      expect(await prettierFormat(text)).toBe(text);
    }
  );

  it('머리 네 줄이 맞고, 머리의 본문 해시는 파일의 본문 해시와 같다', () => {
    for (const { name, text } of cases) {
      const header = readHeader(text);
      expect(header?.featureId).toBe(
        name.startsWith('index') ? INDEX_ID : name
      );
      expect(header?.bodyHash).toBe(bodyHash(text));
      expect(lines(text)[0]).toBe(`${HEADER.managed} — ${HEADER_NOTICE}`);
    }
  });
});

describe('Prettier 3 기본값과 같은 모양 (난수 기능)', () => {
  it('난수로 만든 기능 300 개가 모두 prettier --check 를 통과한다', async () => {
    const next = random(7);
    for (let i = 0; i < 300; i++) {
      const feature = randomFeature(next, `f${String(i)}`);
      const { text } = generator.feature(feature, project);
      const formatted = await prettierFormat(text);
      if (formatted !== text) {
        // 실패하면 어느 기능인지 보이게
        expect({ feature, text }).toEqual({ feature, text: formatted });
      }
    }
  }, 120_000);

  it('긴 기능 ID 목록의 index.ts 도 통과한다', async () => {
    const ids = Array.from(
      { length: 12 },
      (_, i) => `${'a'.repeat(36)}-${String(i).padStart(2, '0')}`
    );
    const { text } = generateIndex(ids);
    expect(await prettierFormat(text)).toBe(text);
  });
});

describe('결정적', () => {
  it('같은 기능은 몇 번을 만들어도 바이트까지 같다', () => {
    for (const feature of everyShape) {
      const first = generator.feature(feature, project);
      const copy = JSON.parse(JSON.stringify(feature)) as Feature;
      expect(generator.feature(copy, project)).toEqual(first);
    }
  });

  it('객체의 키 순서가 달라도 같다 (JSON 을 다시 읽어 순서가 바뀐 경우)', () => {
    const reversed = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reversed)
        : value !== null && typeof value === 'object'
          ? Object.fromEntries(
              Object.entries(value)
                .reverse()
                .map(([k, v]) => [k, reversed(v)])
            )
          : value;
    for (const feature of everyShape) {
      expect(
        generator.feature(reversed(feature) as Feature, project).text
      ).toBe(generator.feature(feature, project).text);
    }
  });

  it('index.ts 는 기능 ID 를 정렬해서 쓴다 (넘겨준 순서와 무관)', () => {
    expect(generateIndex(['welcome', 'hello']).text).toBe(
      generateIndex(['hello', 'welcome']).text
    );
  });
});

describe('원본 해시는 "구조" 만 본다 (docs/STUDIO.md 4.1)', () => {
  const base = sourceHash(lookupScore, project);
  const changed = (patch: Partial<Feature>) =>
    sourceHash({ ...lookupScore, ...patch }, project);

  it('내용만 바꾸면 같다: 문구, 켜짐 기본값, 범위, 조건, 단계의 문구 키·주소·카드 값, 조건의 값, 도움말 사용법', () => {
    expect(changed({ templates: { quota: '다른 문구' } })).toBe(base);
    expect(changed({ enabledByDefault: true })).toBe(base);
    expect(changed({ scope: { rooms: 'list', roomIds: ['1'] } })).toBe(base);
    expect(changed({ guards: [] })).toBe(base);
    expect(changed({ help: { show: true, usage: '/다른' } })).toBe(base);
    const steps = JSON.parse(
      JSON.stringify(lookupScore.steps)
    ) as Feature['steps'];
    const [http, branch, card] = steps as [
      Extract<Feature['steps'][number], { type: 'http' }>,
      Extract<Feature['steps'][number], { type: 'branch' }>,
      Extract<Feature['steps'][number], { type: 'kakaolink' }>,
    ];
    http.url = 'https://other.example/x';
    http.timeoutMs = 100;
    http.onError = 'quota';
    (branch.cases[0] as { when: { right?: number } }).when.right = 5;
    card.templateId = 99;
    card.args = {};
    expect(changed({ steps })).toBe(base);
    expect(
      sourceHash(hello, project) ===
        sourceHash(
          {
            ...hello,
            trigger: { type: 'keyword', match: 'regex', patterns: ['x'] },
          },
          project
        )
    ).toBe(true);
  });

  it('구조를 바꾸면 다르다: 이름·설명·분류·도움말 표시, 명령 이름·접두사·인자, 단계 종류·순서·출력 이름·분기 모양·코드 ref', () => {
    expect(changed({ name: '다른 이름' })).not.toBe(base);
    expect(changed({ description: undefined })).not.toBe(base);
    expect(changed({ category: '다른' })).not.toBe(base);
    expect(changed({ help: { show: false } })).not.toBe(base);
    expect(
      changed({
        trigger: {
          ...lookupScore.trigger,
          names: ['score', '점수'],
        } as Feature['trigger'],
      })
    ).not.toBe(base);
    expect(
      changed({
        trigger: {
          ...lookupScore.trigger,
          args: 'optional',
        } as Feature['trigger'],
      })
    ).not.toBe(base);
    expect(
      sourceHash(lookupScore, {
        ...project,
        bot: { ...project.bot, prefix: '!' },
      })
    ).not.toBe(base);
    expect(changed({ steps: [...lookupScore.steps].reverse() })).not.toBe(base);
    expect(changed({ steps: lookupScore.steps.slice(1) })).not.toBe(base);
    const renamed = JSON.parse(
      JSON.stringify(lookupScore.steps)
    ) as Feature['steps'];
    (renamed[0] as { output: string }).output = 'other';
    expect(changed({ steps: renamed })).not.toBe(base);
    const reshaped = JSON.parse(
      JSON.stringify(lookupScore.steps)
    ) as Feature['steps'];
    (reshaped[1] as { otherwise?: unknown[] }).otherwise = [{ type: 'stop' }];
    expect(changed({ steps: reshaped })).not.toBe(base);
    expect(
      sourceHash(
        {
          ...codeHook,
          steps: [
            {
              ...(codeHook.steps[0] as object),
              ref: 'src/hooks/other.ts#summary',
            } as Feature['steps'][number],
          ],
        },
        project
      )
    ).not.toBe(
      sourceHash(
        { ...codeHook, steps: [codeHook.steps[0] as Feature['steps'][number]] },
        project
      )
    );
    expect(sourceHash(welcome, project)).not.toBe(
      sourceHash({ ...welcome, trigger: { type: 'leave' } }, project)
    );
  });

  it('명령 접두사가 없으면 프로젝트의 접두사가 구조에 들어간다', () => {
    expect(sourceHash(lookupScore, project)).toBe(
      changed({
        trigger: { ...lookupScore.trigger, prefix: '/' } as Feature['trigger'],
      })
    );
  });

  it('생성기 버전이 들어간다 (모양이 바뀌면 모두 stale)', () => {
    expect(GENERATOR_VERSION).toBe('1.0.0');
    expect(generator.feature(hello, project).sourceHash).toBe(
      sourceHash(hello, project)
    );
  });
});

describe('사람이 쓴 글은 코드의 모양을 바꾸지 못한다', () => {
  const text = generator.feature(escapes, project).text;

  it('이름의 줄바꿈·양방향 글자는 주석 한 줄 안에 공백으로 들어간다', () => {
    const comment = lines(text).find((line) => line.startsWith('// 이름에'));
    expect(comment).toBe(
      '// 이름에 "따옴표" 와 \\ 와 줄바꿈 */ 그리고 양방향 — 설명: \'a\' "b" `c` ${d} \\n 😀 é — 길게 쓴 설명이 80칸을 넘으면 Prettier 는 콜론 뒤에서 줄을 바꿉니다'
    );
    expect(commentText('a\u2028b\u202ec\u3164d\u0000e')).toBe('a b c d e');
  });

  it('문자열에는 모르는 글자와 제어 글자가 \\uXXXX 로 들어가 원래 값으로 되돌아간다', () => {
    const description = /description:\n\s+("[^\n]*"),/.exec(text)?.[1];
    expect(description).toBeDefined();
    expect(JSON.parse(description ?? '')).toBe(escapes.description);
    expect(text).not.toMatch(/[\u2028\u2029\u202e\u0000]/);
    expect(text).toContain('@Prefix("\\"\'\\\\")');
  });

  it('난수 이름·설명·명령도 따옴표를 벗어나지 않는다: 생성 결과의 문자열을 다시 읽으면 원래 값이다', () => {
    const next = random(99);
    for (let i = 0; i < 200; i++) {
      const feature = randomFeature(next);
      if (feature.trigger.type !== 'command') continue;
      const out = generator.feature(feature, project).text;
      const decorator =
        /@BotCommand\(([\s\S]*?)\n {2}@HasRole/.exec(out)?.[1] ?? '';
      // 생성된 TypeScript 의 리터럴(따옴표 둘 다)을 JSON 으로 바꿔 읽는다
      const literals = [
        ...decorator.matchAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g),
      ].map((m) => {
        const raw = m[0];
        const inner = raw.slice(1, -1);
        return JSON.parse(
          raw.startsWith("'")
            ? `"${inner.replace(/\\'/g, "'").replace(/"/g, '\\"')}"`
            : raw
        ) as string;
      });
      const expected = [
        ...feature.trigger.names,
        feature.description ?? feature.name,
      ];
      if (feature.category !== undefined) expected.push(feature.category);
      expect(literals).toEqual(expected);
    }
  });
});

describe('만들 수 없는 기능은 한국어 오류', () => {
  const bad = (patch: Partial<Feature>) => () =>
    generator.feature({ ...hello, ...patch } as Feature, project);

  it('기능 ID 가 경로를 벗어나거나 모양이 틀리면 RangeError', () => {
    for (const id of ['../x', 'a/b', 'A', '', 'a'.repeat(41), 'x.ts']) {
      expect(bad({ id })).toThrow(/기능 ID 로 쓸 수 없는 값입니다/);
      expect(bad({ id })).toThrow(RangeError);
    }
    expect(() => generateIndex(['../escape'])).toThrow(RangeError);
  });

  it('기능 ID "index" 는 목록 파일과 겹치므로 거절', () => {
    expect(bad({ id: 'index' })).toThrow(CodegenError);
    expect(bad({ id: 'index' })).toThrow(/index/);
    expect(() => generateIndex(['index'])).toThrow(CodegenError);
  });

  it('index 의 기능 ID 가 겹치면 거절', () => {
    expect(() => generateIndex(['a', 'b', 'a'])).toThrow(/두 번/);
  });

  it('더 새로운 스키마 버전', () => {
    expect(bad({ schemaVersion: 2 } as unknown as Partial<Feature>)).toThrow(
      /새로운 형식/
    );
  });

  it('스케줄 트리거에는 받은 메시지가 필요한 단계를 쓸 수 없다', () => {
    for (const step of [
      { type: 'reply', template: 'reply' },
      { type: 'kakaolink', templateId: 1, args: {}, fallback: 'reply' },
      { type: 'code', ref: 'src/hooks/a.ts#b', onError: 'reply' },
    ] as const) {
      expect(() =>
        generator.feature({ ...hourly, steps: [step] }, project)
      ).toThrow(/정해진 때 실행하는 기능/);
      expect(() =>
        generator.feature(
          {
            ...hourly,
            steps: [
              {
                type: 'branch',
                cases: [{ when: { left: 'a', op: 'empty' }, do: [step] }],
              },
            ],
          },
          project
        )
      ).toThrow(/steps\/0\/cases\/0\/do\/0/);
    }
  });

  it('결과 변수 이름이 Object.prototype 의 것과 같으면 거절', () => {
    for (const output of ['constructor', 'toString', 'valueOf']) {
      expect(() =>
        generator.feature(
          {
            ...allSteps,
            steps: [
              {
                type: 'http',
                method: 'GET',
                url: 'https://a.example',
                timeoutMs: 100,
                output,
                onError: 'reply',
              },
            ],
          },
          project
        )
      ).toThrow(/결과 변수 이름/);
      expect(() =>
        generator.feature(
          {
            ...allSteps,
            steps: [
              {
                type: 'code',
                ref: 'src/hooks/a.ts#b',
                output,
                onError: 'reply',
              },
            ],
          },
          project
        )
      ).toThrow(/결과 변수 이름/);
    }
  });

  it('코드 함수 위치가 틀리면 거절', () => {
    for (const ref of [
      'src/hooks//a.ts#b',
      'src/hooks/../a.ts#b',
      'src/a.ts#b',
      'src/hooks/a.ts',
    ]) {
      expect(() =>
        generator.feature(
          { ...allSteps, steps: [{ type: 'code', ref, onError: 'reply' }] },
          project
        )
      ).toThrow(/코드 함수 위치/);
    }
  });
});

describe('그 밖의 모양', () => {
  it('퇴장 트리거는 F.matches 로 나간 방식을 런타임에 맡긴다', () => {
    const text = generator.feature(goodbye, project).text;
    expect(text).toContain('@DeleteMemberController');
    expect(text).toContain('if (!F.matches(context)) return;');
  });

  it('stop 뒤의 단계는 만들지 않는다', () => {
    const text = generator.feature(allSteps, project).text;
    expect(text.match(/"steps\/12"/g)).toBeNull();
    expect(text).not.toContain('"steps/6/cases/0/do/5"');
  });
});
