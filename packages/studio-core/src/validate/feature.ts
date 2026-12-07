// 기능 하나의 뜻 규칙(F001~F016, X001). 스키마를 통과한 값에만 부른다. 규칙과 문구: docs/STUDIO.md 2.4.
import { COMMAND_VARS, COMMON_VARS, SENDER_VARS } from '../api/template.ts';
import type { Feature, LeafStep, Step } from '../api/model.ts';
import type { ProjectSnapshot, ValidationIssue } from '../api/validate.ts';
import { characterNumber, parseTemplate } from '../template/parse.ts';
import { cronProblem, isTimeZone } from './cron.ts';
import {
  CODE_FEATURE_LABEL,
  GUARD_LABELS,
  MESSAGES,
  REASONS,
} from './messages.ts';
import { regexProblem } from './regex.ts';
import { itemLabel, toPointer } from './schema.ts';
import { allowRules } from './network.ts';
import { urlProblem } from './url.ts';

type Path = string[];

/** 단계 하나와 그 자리. order 는 실행 순서(분기 안은 분기 단계 뒤에 이어서), top 은 맨 위 단계 번호(0부터) */
interface StepAt {
  step: Step | LeafStep;
  path: Path;
  order: number;
  top: number;
  /** 들어 있는 단계 목록 (맨 위는 'steps', 분기 안은 'steps/1/cases/0/do' 처럼) */
  list: string;
}

/** 글자를 쓰는 때와 곳 — 결과 변수를 쓸 수 있는지 판단한다 */
interface Use {
  /** 실행 순서. 조건(가드)의 문구는 -1 (어느 단계보다 먼저) */
  order: number;
  list: string;
}

/** 문구 키를 쓰는 곳 */
interface TemplateRef extends Use {
  key: string;
  path: Path;
  /** onLimited 문구는 {seconds} 를 쓸 수 있다 */
  limited: boolean;
}

/** 변수를 쓸 수 있는 글자(문구 말고 단계 안의 값) */
interface TextField extends Use {
  text: string;
  path: Path;
}

/** Studio 가 값을 채우는 변수 — output 이름으로 쓸 수 없다 */
const RESERVED = [
  ...COMMON_VARS,
  ...SENDER_VARS,
  ...COMMAND_VARS,
  'seconds',
] as readonly string[];
const PEOPLE_TRIGGERS = ['command', 'keyword', 'join', 'leave'];
const SCHEDULE_ONLY = ['minActivity', 'skipIfSameAsLast'];

function listSteps(steps: readonly Step[]): {
  all: StepAt[];
  lists: { steps: readonly (Step | LeafStep)[]; path: Path }[];
} {
  const all: StepAt[] = [];
  const lists: { steps: readonly (Step | LeafStep)[]; path: Path }[] = [
    { steps, path: ['steps'] },
  ];
  steps.forEach((step, top) => {
    all.push({
      step,
      path: ['steps', String(top)],
      order: all.length,
      top,
      list: 'steps',
    });
    if (step.type !== 'branch') return;
    const nested: { steps: readonly LeafStep[]; path: Path }[] = step.cases.map(
      (c, i) => ({
        steps: c.do,
        path: ['steps', String(top), 'cases', String(i), 'do'],
      })
    );
    if (step.otherwise !== undefined)
      nested.push({
        steps: step.otherwise,
        path: ['steps', String(top), 'otherwise'],
      });
    for (const list of nested) {
      lists.push(list);
      list.steps.forEach((inner, i) =>
        all.push({
          step: inner,
          path: [...list.path, String(i)],
          order: all.length,
          top,
          list: list.path.join('/'),
        })
      );
    }
  });
  return { all, lists };
}

function templateRefs(feature: Feature, steps: StepAt[]): TemplateRef[] {
  const refs: TemplateRef[] = [];
  feature.guards.forEach((guard, i) => {
    const at = ['guards', String(i)];
    if ('onDenied' in guard && guard.onDenied !== undefined)
      refs.push({
        key: guard.onDenied,
        path: [...at, 'onDenied'],
        order: -1,
        list: 'guards',
        limited: false,
      });
    if ('onLimited' in guard && guard.onLimited !== undefined)
      refs.push({
        key: guard.onLimited,
        path: [...at, 'onLimited'],
        order: -1,
        list: 'guards',
        limited: true,
      });
  });
  for (const { step, path, order, list } of steps) {
    const ref = (field: string, key: string) =>
      refs.push({ key, path: [...path, field], order, list, limited: false });
    if (step.type === 'reply' || step.type === 'send')
      ref('template', step.template);
    if (step.type === 'kakaolink') ref('fallback', step.fallback);
    if (step.type === 'http' || step.type === 'code')
      ref('onError', step.onError);
  }
  return refs;
}

function textFields(steps: StepAt[]): TextField[] {
  const fields: TextField[] = [];
  for (const { step, path, order, list } of steps) {
    const add = (text: string, ...at: string[]) =>
      fields.push({ text, path: [...path, ...at], order, list });
    if (step.type === 'reply' && step.imageUrl !== undefined)
      add(step.imageUrl, 'imageUrl');
    if (step.type === 'kakaolink')
      for (const [name, text] of Object.entries(step.args))
        add(text, 'args', name);
    if (step.type === 'http') {
      add(step.url, 'url');
      for (const [name, text] of Object.entries(step.query ?? {}))
        add(text, 'query', name);
      for (const [name, value] of Object.entries(step.headers ?? {}))
        if (typeof value === 'string') add(value, 'headers', name);
      if (step.body !== undefined) add(step.body, 'body');
    }
    if (step.type === 'branch')
      step.cases.forEach((c, i) => {
        const at = ['cases', String(i), 'when'];
        add(c.when.left, ...at, 'left');
        if (typeof c.when.right === 'string') add(c.when.right, ...at, 'right');
      });
  }
  return fields;
}

export function featureIssues(
  feature: Feature,
  context: ProjectSnapshot
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const error = (code: ValidationIssue['code'], path: Path, message: string) =>
    issues.push({ code, severity: 'error', path: toPointer(path), message });
  const warning = (
    code: ValidationIssue['code'],
    path: Path,
    message: string
  ) =>
    issues.push({ code, severity: 'warning', path: toPointer(path), message });

  const trigger = feature.trigger;
  const project = context.project;
  const schedule = trigger.type === 'schedule';
  const { all: steps, lists } = listSteps(feature.steps);
  const refs = templateRefs(feature, steps);
  const templates = new Map(Object.entries(feature.templates));

  // F001 — 없는 문구
  for (const ref of refs)
    if (!templates.has(ref.key))
      error('F001', ref.path, MESSAGES.F001(ref.key));

  // F013 — output 이름: 정해 둔 이름, 두 번 만들기
  const outputs = new Map<string, StepAt>();
  for (const at of steps) {
    const { step } = at;
    if (
      (step.type !== 'http' && step.type !== 'code') ||
      step.output === undefined
    )
      continue;
    const path = [...at.path, 'output'];
    const earlier = outputs.get(step.output);
    if (RESERVED.includes(step.output))
      error('F013', path, MESSAGES.F013reserved(step.output));
    else if (earlier !== undefined)
      error('F013', path, MESSAGES.F013duplicate(step.output, earlier.top + 1));
    else outputs.set(step.output, at);
  }

  // F002 · F003 · F013 — 문구와 단계 안의 글자에 쓴 변수
  const allowed = new Set<string>(COMMON_VARS);
  if (PEOPLE_TRIGGERS.includes(trigger.type))
    SENDER_VARS.forEach((v) => allowed.add(v));
  if (trigger.type === 'command') COMMAND_VARS.forEach((v) => allowed.add(v));
  const config = project.config ?? {};

  const checkText = (
    text: string,
    label: string,
    path: Path,
    uses: readonly Use[],
    seconds: boolean
  ) => {
    const { parts, errors } = parseTemplate(text);
    for (const problem of errors)
      error(
        'F002',
        path,
        MESSAGES.F002(
          label,
          characterNumber(text, problem.start),
          problem.message
        )
      );
    const warned = new Set<string>();
    for (const part of parts) {
      if (part.kind !== 'var') continue;
      const [root] = part.path as [string];
      const variable = part.path.join('.');
      const output = outputs.get(root);
      if (output !== undefined) {
        if (warned.has(root)) continue;
        warned.add(root);
        // 만들기 전에 쓰는 곳이 하나라도 있으면 그것을, 아니면 다른 갈래에서 쓰는 곳을 알린다
        if (uses.some((use) => use.order <= output.order))
          error('F013', path, MESSAGES.F013(root, output.top + 1));
        else if (
          output.list !== 'steps' &&
          uses.some((use) => use.list !== output.list)
        )
          error('F013', path, MESSAGES.F013branch(root, output.top + 1));
        continue;
      }
      const known =
        root === 'config'
          ? part.path.length === 2 &&
            Object.prototype.hasOwnProperty.call(config, part.path[1] as string)
          : allowed.has(root) || (seconds && root === 'seconds');
      if (!known && !warned.has(variable)) {
        warned.add(variable);
        warning('F003', path, MESSAGES.F003(label, variable));
      }
    }
  };

  for (const [key, text] of templates) {
    const uses = refs.filter((r) => r.key === key);
    // {seconds} 는 onLimited 로만 쓰는 문구에서 값이 있다 (다른 곳에서도 쓰면 거기서는 빈 칸)
    const seconds = uses.length > 0 && uses.every((r) => r.limited);
    checkText(text, key, ['templates', key], uses, seconds);
  }
  for (const field of textFields(steps))
    checkText(field.text, itemLabel(field.path), field.path, [field], false);

  // F004 · F010 · F011 · F012 · F014 — 단계마다
  const secrets = new Set(project.secrets ?? []);
  const policy = {
    rules: allowRules(project.network),
    irisHosts: context.irisHosts ?? [],
  };
  for (const { step, path } of steps) {
    if (schedule && step.type === 'reply')
      error('F004', path, MESSAGES.F004reply);
    if (step.type === 'kakaolink') {
      if (schedule) error('F004', path, MESSAGES.F004card);
      if (project.kakaoLink === undefined) error('F010', path, MESSAGES.F010);
    }
    if (step.type === 'http') {
      for (const [name, value] of Object.entries(step.headers ?? {}))
        if (typeof value !== 'string' && !secrets.has(value.secret))
          error(
            'F011',
            [...path, 'headers', name],
            MESSAGES.F011(value.secret)
          );
      const problem = urlProblem(step.url, config, policy);
      if (problem !== null)
        error('F012', [...path, 'url'], MESSAGES.F012(problem));
    }
    if (step.type === 'branch')
      step.cases.forEach(({ when }, i) => {
        const at = [...path, 'cases', String(i), 'when'];
        const unary = when.op === 'empty' || when.op === 'notEmpty';
        if (unary && when.right !== undefined)
          error('F014', [...at, 'right'], MESSAGES.F014empty);
        if (!unary && when.right === undefined)
          error('F014', at, MESSAGES.F014missing);
      });
  }

  // F005 · F015 — 조건
  const seenGuards = new Set<string>();
  feature.guards.forEach((guard, i) => {
    const path = ['guards', String(i)];
    if (!schedule && SCHEDULE_ONLY.includes(guard.type))
      error('F005', path, MESSAGES.F005);
    if (seenGuards.has(guard.type))
      error('F015', path, MESSAGES.F015(GUARD_LABELS[guard.type]));
    seenGuards.add(guard.type);
  });

  // F006 · F007 — 방
  const { scope } = feature;
  if (scope.rooms === 'list' && (scope.roomIds ?? []).length === 0)
    error('F006', ['scope'], MESSAGES.F006);
  if (schedule && scope.rooms === 'enabled') {
    const enabledSomewhere = Object.values(context.rooms.rooms).some(
      (room) => room.features[feature.id]?.enabled ?? feature.enabledByDefault
    );
    if (!enabledSomewhere) error('F007', ['scope'], MESSAGES.F007);
  }

  // F008 · F009 — 트리거
  if (trigger.type === 'keyword' && trigger.match === 'regex')
    trigger.patterns.forEach((pattern, i) => {
      const problem = regexProblem(pattern);
      if (problem !== null)
        error(
          'F008',
          ['trigger', 'patterns', String(i)],
          MESSAGES.F008(pattern, problem)
        );
    });
  if (trigger.type === 'schedule') {
    if (trigger.when.kind === 'cron') {
      const problem = cronProblem(trigger.when.expression);
      if (problem !== null)
        error(
          'F009',
          ['trigger', 'when', 'expression'],
          MESSAGES.F009(problem)
        );
    }
    if (trigger.timezone !== undefined && !isTimeZone(trigger.timezone))
      error(
        'F009',
        ['trigger', 'timezone'],
        MESSAGES.F009(REASONS.timezone(trigger.timezone))
      );
  }

  // F016 — 끝내기 뒤의 단계
  for (const list of lists) {
    const stop = list.steps.findIndex((s) => s.type === 'stop');
    if (stop >= 0 && stop < list.steps.length - 1)
      warning('F016', [...list.path, String(stop)], MESSAGES.F016);
  }

  // X001 — 명령 이름 겹침 (같은 ID 의 기능은 이 기능의 저장된 모습으로 보고 비교하지 않는다)
  if (trigger.type === 'command') {
    const owners = new Map<string, string>();
    for (const name of context.codeCommandNames)
      owners.set(name, CODE_FEATURE_LABEL);
    for (const other of context.features)
      if (other.id !== feature.id && other.trigger.type === 'command')
        for (const name of other.trigger.names)
          if (!owners.has(name)) owners.set(name, other.id);
    trigger.names.forEach((name, i) => {
      const owner = owners.get(name);
      if (owner !== undefined)
        error(
          'X001',
          ['trigger', 'names', String(i)],
          MESSAGES.X001(name, owner)
        );
    });
  }

  return issues;
}
