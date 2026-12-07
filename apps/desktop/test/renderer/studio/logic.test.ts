// Studio 화면의 순수 도우미: 블록 기본값이 스키마에 맞는지, 구조 판정, 고칠 곳 나누기, 본문 중괄호, diff, 상태 태그.
import {
  Feature,
  GUARD_TYPES,
  STEP_TYPES,
  TRIGGER_TYPES,
} from '@iris-box/studio-core';
import { createTemplateEngine } from '@iris-box/studio-core/template';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';
import { STEP, TRIGGER } from '../../../src/renderer/studio/copy.ts';
import { parseUnifiedDiff } from '../../../src/renderer/studio/diff.ts';
import { missingFallback } from '../../../src/renderer/studio/editor/FeatureEditor.tsx';
import { previewVars } from '../../../src/renderer/studio/editor/TemplatesEditor.tsx';
import {
  errorCount,
  hasSender,
  isFeatureId,
  isKakaoId,
  isTemplateKey,
  issuesUnder,
  mergeIssues,
  moveItem,
  newFeature,
  newGuard,
  newLeafStep,
  newStep,
  newTrigger,
  newWhen,
  omit,
  outputsOf,
  sectionOf,
  structureChanged,
  uniqueName,
  usedTemplates,
  variablesFor,
  type Issue,
} from '../../../src/renderer/studio/editor/draft.ts';
import {
  bodyShape,
  escapeBody,
} from '../../../src/renderer/studio/editor/bodyBraces.ts';
import { errorText } from '../../../src/renderer/studio/load.ts';
import {
  isHandEdited,
  needsRegenerate,
  stateTags,
} from '../../../src/renderer/studio/status.ts';
import { traceLabel } from '../../../src/renderer/studio/trace.ts';
import { DIFF, hello, morning, project, score } from './fixtures.ts';

const valid = (feature: unknown) => Value.Check(Feature, feature);

describe('블록 기본값 — 만들어지는 JSON 이 스키마에 맞는다', () => {
  it('트리거 다섯 종류 (명령 · 키워드는 이름 · 키워드가 비어 검증이 알려 준다)', () => {
    for (const type of TRIGGER_TYPES) {
      const feature = { ...hello, trigger: newTrigger(type) };
      const empty = type === 'command' || type === 'keyword';
      expect(valid(feature), type).toBe(!empty);
    }
    expect(
      valid({ ...hello, trigger: { ...newTrigger('command'), names: ['a'] } })
    ).toBe(true);
    expect(
      valid({
        ...hello,
        trigger: { ...newTrigger('keyword'), patterns: ['a'] },
      })
    ).toBe(true);
  });

  it('정해진 때의 세 가지', () => {
    for (const kind of ['interval', 'daily', 'cron'] as const)
      expect(
        valid({
          ...morning,
          trigger: { type: 'schedule', when: newWhen(kind) },
        })
      ).toBe(true);
  });

  it('조건 여섯 종류', () => {
    for (const type of GUARD_TYPES)
      expect(valid({ ...hello, guards: [newGuard(type)] }), type).toBe(true);
  });

  it('동작 일곱 종류 — 문구가 필요하면 빈 문구를 함께 만든다', () => {
    for (const type of STEP_TYPES) {
      const { step, templates } = newStep(type, hello);
      const feature = { ...hello, steps: [step], templates };
      // 카드는 템플릿 ID 를 사람이 넣어야 한다 (0 은 스키마가 받지 않는다)
      expect(valid(feature), type).toBe(type !== 'kakaolink');
    }
    const card = newStep('kakaolink', hello);
    expect(card.templates.cardFallback).toBe('');
    expect(
      valid({
        ...hello,
        steps: [{ ...card.step, templateId: 7 }],
        templates: card.templates,
      })
    ).toBe(true);
  });

  it('분기 안 동작과 겹치지 않는 이름', () => {
    const { step, templates } = newLeafStep('reply', hello);
    expect(step).toEqual({ type: 'reply', template: 'reply2' });
    expect(Object.keys(templates)).toEqual(['reply', 'reply2']);
    const http = newStep('http', score);
    expect(http.step).toMatchObject({
      output: 'result2',
      onError: 'httpError2',
    });
    expect(uniqueName('a', ['a', 'a2'])).toBe('a3');
  });

  it('시작 틀 네 개', () => {
    for (const starter of ['keyword', 'command', 'join', 'schedule'] as const) {
      const feature = newFeature('new-one', '새 기능 하나', starter);
      expect(valid(feature), starter).toBe(true);
    }
    expect(newFeature('x', '도움 말', 'command').trigger).toEqual({
      type: 'command',
      names: ['도움말'],
      args: 'optional',
    });
  });
});

describe('작은 도우미', () => {
  it('omit · moveItem · 모양 검사', () => {
    expect(omit({ a: 1, b: 2 } as { a: number; b?: number }, 'b')).toEqual({
      a: 1,
    });
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(isFeatureId('hello-1')).toBe(true);
    expect(isFeatureId('Hello')).toBe(false);
    expect(isTemplateKey('reply_1')).toBe(true);
    expect(isTemplateKey('1reply')).toBe(false);
    expect(isKakaoId('-123')).toBe(true);
    expect(isKakaoId('12a')).toBe(false);
  });

  it('결과 변수와 쓰는 문구 (분기 안까지)', () => {
    expect(outputsOf(score.steps)).toEqual(['result']);
    const withCode = [
      {
        type: 'code' as const,
        ref: 'src/hooks/a.ts#run',
        output: 'calc',
        onError: 'e',
      },
      { type: 'code' as const, ref: 'src/hooks/a.ts#run', onError: 'e' },
      {
        type: 'branch' as const,
        cases: [
          {
            when: { left: '{a}', op: 'empty' as const },
            do: [{ type: 'stop' as const }],
          },
        ],
      },
    ];
    expect(outputsOf(withCode)).toEqual(['calc']);
    expect([...usedTemplates(score)].sort()).toEqual([
      'denied',
      'httpError',
      'limited',
      'none',
      'scoreText',
    ]);
    const guards = {
      ...hello,
      guards: [
        { type: 'botAdmin' as const, onDenied: 'nope' },
        {
          type: 'throttle' as const,
          key: 'user' as const,
          max: 1,
          windowSeconds: 1,
        },
        { type: 'role' as const, allow: ['HOST' as const] },
      ],
      steps: [
        {
          type: 'send' as const,
          to: { kind: 'adminRoom' as const },
          template: '',
        },
        ...withCode,
      ],
    };
    expect([...usedTemplates(guards)].sort()).toEqual(['e', 'nope']);
  });

  it('구조가 바뀌었는지 (docs/STUDIO.md 4.1 — 문구 · 키워드는 내용)', () => {
    expect(structureChanged(null, hello, project)).toBe(true);
    expect(
      structureChanged(
        hello,
        { ...hello, templates: { reply: '다른 글' } },
        project
      )
    ).toBe(false);
    expect(
      structureChanged(
        hello,
        {
          ...hello,
          trigger: { type: 'keyword', match: 'contains', patterns: ['x'] },
        },
        project
      )
    ).toBe(false);
    expect(
      structureChanged(hello, { ...hello, name: '다른 이름' }, project)
    ).toBe(true);
    expect(
      structureChanged(
        hello,
        { ...hello, steps: [...hello.steps, { type: 'stop' }] },
        project
      )
    ).toBe(true);
  });

  it('쓸 수 있는 변수', () => {
    expect(variablesFor(hello, project)).toEqual([
      'room',
      'now',
      '전체보기',
      'config.site',
      'nickname',
      'nickname_masked',
    ]);
    expect(variablesFor(score, { ...project, config: undefined })).toEqual([
      'room',
      'now',
      '전체보기',
      'nickname',
      'nickname_masked',
      'command',
      'args',
      'result',
      'seconds',
    ]);
    expect(variablesFor(morning, project)).toEqual([
      'room',
      'now',
      '전체보기',
      'config.site',
    ]);
    expect(hasSender(morning.trigger)).toBe(false);
  });

  it('고칠 곳의 구획 · 묶기 · 합치기', () => {
    expect(sectionOf('/trigger/names/0')).toBe('when');
    expect(sectionOf('/guards/1')).toBe('guards');
    expect(sectionOf('/steps/0/url')).toBe('steps');
    expect(sectionOf('/templates/reply')).toBe('templates');
    expect(sectionOf('/scope')).toBe('rooms');
    expect(sectionOf('/enabledByDefault')).toBe('rooms');
    expect(sectionOf('/name')).toBeNull();
    expect(sectionOf('')).toBeNull();
    const a: Issue = {
      code: 'F001',
      severity: 'error',
      path: '/steps/1',
      message: 'a',
    };
    const b: Issue = {
      code: 'F016',
      severity: 'warning',
      path: '/steps/10',
      message: 'b',
    };
    const c: Issue = {
      code: 'F001',
      severity: 'error',
      path: '/steps/1/template',
      message: 'c',
    };
    expect(issuesUnder([a, b, c], '/steps/1')).toEqual([a, c]);
    expect(errorCount([a, b, c])).toBe(2);
    expect(mergeIssues([a, b], [a, c])).toEqual([a, b, c]);
  });
});

describe('HTTP 본문의 중괄호 (WP-04: 본문은 문구 문법이라 JSON 의 { } 는 {{ }})', () => {
  const engine = createTemplateEngine({ timeZone: 'Asia/Seoul' });
  const now = new Date(0);

  it('보통의 JSON 을 바꿔 넣으면 render 결과가 원래 글에 값이 들어간 것과 같다', () => {
    const json =
      '{"name": "{args}", "n": {count}, "nested": {"a": [1, {"b": "{x|number}"}]}}';
    const body = escapeBody(json);
    expect(body).toBe(
      '{{"name": "{args}", "n": {count}, "nested": {{"a": [1, {{"b": "{x|number}"}}]}}}}'
    );
    expect(
      engine.render(body, { args: '홍길동', count: 3, x: 1234 }, now)
    ).toBe('{"name": "홍길동", "n": 3, "nested": {"a": [1, {"b": "1,234"}]}}');
  });

  it('변수가 아닌 중괄호는 모두 바꾼다 (빈 객체, 끝의 {, 닫히지 않은 것, 잘못된 이름)', () => {
    expect(escapeBody('{}')).toBe('{{}}');
    expect(escapeBody('a{')).toBe('a{{');
    expect(escapeBody('{a')).toBe('{{a');
    expect(escapeBody('{a b}')).toBe('{{a b}}');
    // 안쪽 {x} 는 변수 — 값의 앞뒤에 중괄호 글자가 붙는다
    expect(escapeBody('{{x}}')).toBe('{{{x}}}');
  });

  it('보낼 때 JSON 모양인지', () => {
    expect(bodyShape('{{"a": {n}}}')).toBe('json');
    expect(bodyShape('{{"a": "{n}"}}')).toBe('json');
    expect(bodyShape('{"a": 1}')).toBe('template');
    expect(bodyShape('a=1')).toBe('not-json');
  });
});

describe('그 밖의 것', () => {
  it('통합 diff → 줄', () => {
    expect(parseUnifiedDiff(DIFF.replace(/\n/g, '\r\n'))).toEqual([
      {
        kind: 'same',
        text: 'export class MorningNotice {',
        oldNo: 10,
        newNo: 10,
      },
      { kind: 'del', text: '  @Schedule("0 9 * * 1-5")', oldNo: 11 },
      { kind: 'add', text: '  @Schedule("0 8 * * 1-5")', newNo: 11 },
      { kind: 'add', text: '  // 8시로 당김', newNo: 12 },
      { kind: 'same', text: '  async run() {', oldNo: 12, newNo: 13 },
    ]);
    expect(parseUnifiedDiff('')).toEqual([]);
  });

  it('상태 태그 여섯 가지 — 직접 수정됨은 warn, 주황은 없다', () => {
    const row = (
      managed: string | undefined,
      errors = 0,
      origin: 'studio' | 'code' = 'studio'
    ) => ({
      origin,
      managed: managed as never,
      issues: Array.from({ length: errors }, () => ({
        code: 'F001',
        severity: 'error' as const,
        path: '',
        message: '',
      })),
    });
    expect(stateTags(row('managed'))).toEqual([{ tone: 'good', text: '정상' }]);
    expect(stateTags(row(undefined))).toEqual([{ tone: 'good', text: '정상' }]);
    expect(stateTags(row('stale'))).toEqual([
      { tone: 'neutral', text: '다시 만들기 필요' },
    ]);
    expect(stateTags(row('missing'))).toEqual([
      { tone: 'neutral', text: '다시 만들기 필요' },
    ]);
    expect(stateTags(row('modified'))).toEqual([
      { tone: 'warn', text: '직접 수정됨' },
    ]);
    expect(stateTags(row('unmarked'))).toEqual([
      { tone: 'warn', text: '직접 수정됨' },
    ]);
    expect(stateTags(row('managed', 2))).toEqual([
      { tone: 'bad', text: '고칠 곳 2' },
    ]);
    expect(stateTags(row('modified', 1))).toEqual([
      { tone: 'warn', text: '직접 수정됨' },
      { tone: 'bad', text: '고칠 곳 1' },
    ]);
    expect(stateTags(row('unsupported'))).toEqual([
      { tone: 'neutral', text: '읽기 전용' },
    ]);
    expect(stateTags(row(undefined, 0, 'code'))).toEqual([
      { tone: 'neutral', text: '코드' },
    ]);
    expect(isHandEdited(row('stale'))).toBe(false);
    expect(needsRegenerate(row('managed'))).toBe(false);
  });

  it('실행 기록의 "어디서"', () => {
    expect(traceLabel('trigger')).toBe('언제');
    expect(traceLabel('scope')).toBe('방');
    expect(traceLabel('guard:throttle')).toBe('횟수 제한');
    expect(traceLabel('guard:mystery')).toBe('guard:mystery');
    expect(traceLabel('guard')).toBe('guard');
    expect(traceLabel('step:2:http')).toBe('2 HTTP 요청');
    expect(traceLabel('step:2:mystery')).toBe('step:2:mystery');
    expect(traceLabel('step:2')).toBe('step:2');
    expect(traceLabel('other')).toBe('other');
  });

  it('오류 글', () => {
    expect(errorText(new Error('백엔드가 준 글'), '기본')).toBe(
      '백엔드가 준 글'
    );
    expect(errorText(new Error(''), '기본')).toBe('기본');
    expect(errorText('문자열', '기본')).toBe('기본');
  });
});

describe('글 · 미리보기 값 · 카드 폴백', () => {
  it('빈 값의 글', () => {
    expect(TRIGGER.prefixDefault('')).toBe('프로젝트 기본 (없음)');
    expect(STEP.rowRemove('헤더', '')).toBe('헤더 (이름 없음) 지우기');
  });

  it('미리보기 변수: 명령 이름이 없으면 글의 첫 낱말, 상수가 없으면 빈 것', () => {
    const command = {
      ...hello,
      trigger: {
        type: 'command' as const,
        names: [],
        args: 'optional' as const,
      },
    };
    expect(
      previewVars(
        command,
        { ...project, config: undefined },
        { room: '방', nickname: '이', text: '/도움 a b' }
      )
    ).toEqual({
      room: '방',
      nickname: '이',
      config: {},
      seconds: 42,
      command: '/도움',
      args: 'a b',
    });
  });

  it('카드의 폴백 문구가 없거나 비었으면 (분기 안까지)', () => {
    const card = (fallback: string) => ({
      type: 'kakaolink' as const,
      templateId: 1,
      args: {},
      fallback,
    });
    expect(missingFallback({ ...hello, steps: [card('reply')] })).toBe(false);
    expect(missingFallback({ ...hello, steps: [card('')] })).toBe(true);
    expect(missingFallback({ ...hello, steps: [card('nokey')] })).toBe(true);
    expect(
      missingFallback({
        ...hello,
        templates: { reply: '  ' },
        steps: [card('reply')],
      })
    ).toBe(true);
    expect(
      missingFallback({
        ...hello,
        steps: [
          {
            type: 'branch',
            cases: [
              { when: { left: '{a}', op: 'empty' }, do: [{ type: 'stop' }] },
            ],
            otherwise: [card('')],
          },
        ],
      })
    ).toBe(true);
    expect(missingFallback(score)).toBe(false);
  });
});
