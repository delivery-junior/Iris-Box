// 기능 편집의 순수 도우미: 블록 종류마다의 기본값, 문구 키 만들기, 구조가 바뀌었는지, 고칠 곳을 구획으로 나누기.
// 화면 부품은 이 함수들로 Feature(스키마 모양 그대로)를 고친다 — 편집 중에도 값은 늘 계약의 모양이다.
import {
  COMMAND_VARS,
  COMMON_VARS,
  PATTERNS,
  SCHEMA_VERSION,
  SENDER_VARS,
  type Feature,
  type Guard,
  type GuardType,
  type LeafStep,
  type Project,
  type ScheduleWhen,
  type Step,
  type StepType,
  type Trigger,
  type TriggerType,
} from '@iris-box/studio-core';
import { sourceHash } from '@iris-box/studio-core/codegen';
import type { SectionKey } from '../copy.ts';

export interface Issue {
  code: string;
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

/**
 * 선택 항목 key 를 뺀 얕은 복사 (값을 비울 때 빈 값을 남기지 않는다).
 * 형은 그대로 T — 선택 항목에만 쓴다 (형의 합집합이 풀리지 않게)
 */
export function omit<T extends object>(value: T, key: keyof T): T {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

export function newTrigger(type: TriggerType): Trigger {
  switch (type) {
    case 'command':
      return { type, names: [], args: 'none' };
    case 'keyword':
      return { type, match: 'exact', patterns: [] };
    case 'schedule':
      return { type, when: newWhen('daily') };
    default:
      return { type };
  }
}

export function newWhen(kind: ScheduleWhen['kind']): ScheduleWhen {
  switch (kind) {
    case 'interval':
      return { kind, minutes: 60, alignToClock: true };
    case 'daily':
      return { kind, at: '09:00' };
    default:
      return { kind, expression: '0 9 * * 1-5' };
  }
}

export function newGuard(type: GuardType): Guard {
  switch (type) {
    case 'role':
      return { type, allow: ['HOST', 'MANAGER'] };
    case 'throttle':
      return { type, key: 'user', max: 3, windowSeconds: 60 };
    case 'dailyQuota':
      return { type, key: 'user', max: 20 };
    case 'minActivity':
      return { type, messages: 10 };
    default:
      return { type };
  }
}

/** base, base2, base3 … 가운데 아직 없는 첫 이름 */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}${n}`)) n += 1;
  return `${base}${n}`;
}

/** 동작이 만드는 결과 변수 이름 (분기 안 포함) */
export function outputsOf(steps: readonly (Step | LeafStep)[]): string[] {
  const names: string[] = [];
  for (const step of steps) {
    if (step.type === 'http') names.push(step.output);
    else if (step.type === 'code' && step.output) names.push(step.output);
    else if (step.type === 'branch')
      for (const list of [...step.cases.map((c) => c.do), step.otherwise ?? []])
        names.push(...outputsOf(list));
  }
  return names;
}

/** 단계·조건이 쓰는 문구 키 */
export function usedTemplates(feature: Feature): Set<string> {
  const keys = new Set<string>();
  const visit = (step: Step | LeafStep) => {
    switch (step.type) {
      case 'reply':
      case 'send':
        keys.add(step.template);
        break;
      case 'kakaolink':
        keys.add(step.fallback);
        break;
      case 'http':
      case 'code':
        keys.add(step.onError);
        break;
      case 'branch':
        step.cases.forEach((c) => c.do.forEach(visit));
        (step.otherwise ?? []).forEach(visit);
        break;
    }
  };
  feature.steps.forEach(visit);
  for (const guard of feature.guards) {
    if ((guard.type === 'role' || guard.type === 'botAdmin') && guard.onDenied)
      keys.add(guard.onDenied);
    if (
      (guard.type === 'throttle' || guard.type === 'dailyQuota') &&
      guard.onLimited
    )
      keys.add(guard.onLimited);
  }
  keys.delete('');
  return keys;
}

/**
 * 새 동작. 문구가 필요한 동작이면 빈 문구를 함께 만들어 templates 에 더한다.
 * 결과 이름(http)도 겹치지 않게 고른다.
 */
export function newStep(
  type: StepType,
  feature: Feature
): { step: Step; templates: Record<string, string> } {
  const templates = { ...feature.templates };
  const key = (base: string) => {
    const name = uniqueName(base, Object.keys(templates));
    templates[name] = '';
    return name;
  };
  const step = ((): Step => {
    switch (type) {
      case 'reply':
        return { type, template: key('reply') };
      case 'send':
        return { type, to: { kind: 'scopeRooms' }, template: key('notice') };
      case 'kakaolink':
        return { type, templateId: 0, args: {}, fallback: key('cardFallback') };
      case 'http':
        return {
          type,
          method: 'GET',
          url: 'https://',
          timeoutMs: 5000,
          output: uniqueName('result', outputsOf(feature.steps)),
          onError: key('httpError'),
        };
      case 'code':
        return {
          type,
          ref: `src/hooks/${feature.id}.ts#run`,
          onError: key('codeError'),
        };
      case 'branch':
        return {
          type,
          cases: [
            {
              when: { left: '{args}', op: 'notEmpty' },
              do: [{ type: 'reply', template: key('reply') }],
            },
          ],
        };
      default:
        return { type: 'stop' };
    }
  })();
  return { step, templates };
}

/** 분기 안에 넣을 동작 (분기 안의 분기는 v1 에 없다) */
export function newLeafStep(
  type: Exclude<StepType, 'branch'>,
  feature: Feature
): { step: LeafStep; templates: Record<string, string> } {
  return newStep(type, feature) as {
    step: LeafStep;
    templates: Record<string, string>;
  };
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1) as [T];
  next.splice(to, 0, item);
  return next;
}

/** 시작 틀 */
export type Starter = 'keyword' | 'command' | 'join' | 'schedule';

export function newFeature(
  id: string,
  name: string,
  starter: Starter
): Feature {
  const base = {
    schemaVersion: SCHEMA_VERSION as 1,
    id,
    name,
    enabledByDefault: false,
    scope: { rooms: 'enabled' as const },
    guards: [] as Guard[],
  };
  switch (starter) {
    case 'keyword':
      return {
        ...base,
        trigger: { type: 'keyword', match: 'exact', patterns: ['안녕'] },
        steps: [{ type: 'reply', template: 'reply' }],
        templates: { reply: '{nickname}님 안녕하세요!' },
      };
    case 'command':
      return {
        ...base,
        trigger: {
          type: 'command',
          names: [name.replace(/\s+/g, '')],
          args: 'optional',
        },
        steps: [{ type: 'reply', template: 'reply' }],
        templates: { reply: '{nickname}님, {command} 를 받았습니다. {args}' },
      };
    case 'join':
      return {
        ...base,
        trigger: { type: 'join' },
        steps: [{ type: 'reply', template: 'welcome' }],
        templates: { welcome: '{nickname}님 어서 오세요.' },
      };
    default:
      return {
        ...base,
        trigger: {
          type: 'schedule',
          when: { kind: 'daily', at: '09:00', days: [1, 2, 3, 4, 5] },
        },
        guards: [{ type: 'skipIfSameAsLast' }],
        steps: [
          { type: 'send', to: { kind: 'scopeRooms' }, template: 'notice' },
        ],
        templates: {
          notice: '좋은 아침입니다. 오늘은 {now|date:"M월 D일 dddd"} 입니다.',
        },
      };
  }
}

export const isFeatureId = (id: string) =>
  new RegExp(PATTERNS.featureId).test(id);
export const isTemplateKey = (key: string) =>
  new RegExp(PATTERNS.templateKey).test(key);
export const isKakaoId = (id: string) => new RegExp(PATTERNS.kakaoId).test(id);

/** 저장하면 코드를 다시 만들고 봇을 다시 시작해야 하는 변경인지 (docs/STUDIO.md 4.1 의 "구조") */
export function structureChanged(
  original: Feature | null,
  draft: Feature,
  project: Project
): boolean {
  if (original === null) return true;
  return sourceHash(original, project) !== sourceHash(draft, project);
}

/** 사람이 보낸 메시지가 있는 트리거인지 (nickname 을 쓸 수 있는지) */
export function hasSender(trigger: Trigger): boolean {
  return trigger.type !== 'schedule';
}

/** 문구에서 쓸 수 있는 변수 (칩으로 보여 준다) */
export function variablesFor(feature: Feature, project: Project): string[] {
  const vars: string[] = COMMON_VARS.filter((v) => v !== 'config');
  for (const name of Object.keys(project.config ?? {}))
    vars.push(`config.${name}`);
  if (hasSender(feature.trigger)) vars.push(...SENDER_VARS);
  if (feature.trigger.type === 'command') vars.push(...COMMAND_VARS);
  vars.push(...outputsOf(feature.steps));
  if (
    feature.guards.some((g) => g.type === 'throttle' || g.type === 'dailyQuota')
  )
    vars.push('seconds');
  return vars;
}

/** 고칠 곳의 경로(JSON Pointer)가 어느 구획인지. 기능 전체에 대한 것이면 null */
export function sectionOf(path: string): SectionKey | null {
  const head = path.split('/')[1] ?? '';
  if (head === 'trigger') return 'when';
  if (head === 'guards') return 'guards';
  if (head === 'steps') return 'steps';
  if (head === 'templates') return 'templates';
  if (head === 'scope' || head === 'enabledByDefault') return 'rooms';
  return null;
}

/** path 와 같거나 그 아래의 고칠 곳 */
export function issuesUnder(issues: readonly Issue[], path: string): Issue[] {
  return issues.filter(
    (issue) => issue.path === path || issue.path.startsWith(`${path}/`)
  );
}

export function errorCount(issues: readonly Issue[]): number {
  return issues.filter((issue) => issue.severity === 'error').length;
}

/**
 * 같은 고칠 곳이 두 번 나오지 않게 합친다 (화면에서 검증한 것 + 저장 때 백엔드가 준 것).
 * 백엔드만 알 수 있는 것(X001 명령 이름 겹침 등)은 저장한 뒤에만 보인다.
 */
export function mergeIssues(...lists: readonly (readonly Issue[])[]): Issue[] {
  const seen = new Set<string>();
  const out: Issue[] = [];
  for (const list of lists)
    for (const issue of list) {
      const key = `${issue.code}\u0000${issue.path}\u0000${issue.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(issue);
    }
  return out;
}
