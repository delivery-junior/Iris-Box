// studio/ 의 JSON(프로젝트·방별 설정·기능)을 읽고 검증해 한 덩어리(Content)로 만든다.
// 바꿀 때는 덩어리를 통째로 갈아 끼운다 — 실행 중인 메시지는 옛 덩어리나 새 덩어리 중 하나만 본다.
// 검증에 실패한 파일은 반영하지 않고 옛 것을 유지한다 (반쯤 쓰인 파일도 JSON 으로 읽히지 않으므로 같은 길을 탄다).
import {
  EJECTED_DIR,
  FEATURES_DIR,
  PROJECT_FILE,
  ROOMS_FILE,
  isFeatureId,
  upgradeProject,
  type Feature,
  type LeafStep,
  type Project,
  type Rooms,
  type Step,
  type ValidationResult,
  type Validator,
} from '@iris-box/studio-core';
import { isTimeZone } from './clock.ts';
import type { Environment } from './environment.ts';

export interface Content {
  project: Project;
  rooms: Rooms;
  features: ReadonlyMap<string, Feature>;
}

export interface LoadResult {
  /** 하나라도 반영되지 않았으면 false */
  ok: boolean;
  /** 반영하지 못한 것들 (사람이 읽을 한 줄씩) */
  problems: string[];
}

const EMPTY_ROOMS: Rooms = { schemaVersion: 1, rooms: {} };

const leafShape = (step: LeafStep) => {
  switch (step.type) {
    case 'http':
      return { type: step.type, method: step.method, output: step.output };
    case 'code':
      return { type: step.type, ref: step.ref, output: step.output };
    default:
      return { type: step.type };
  }
};

/**
 * 생성 코드에 들어가는 "구조"(docs/STUDIO.md 4.1 의 왼쪽 칸). 이것이 바뀐 JSON 은 코드를 다시 만들고
 * 다시 시작해야 맞게 돈다 — 다시 읽기로는 반영하지 않고 옛 정의를 계속 쓴다.
 */
export function structureOf(feature: Feature): string {
  const trigger = feature.trigger;
  return JSON.stringify({
    id: feature.id,
    name: feature.name,
    description: feature.description,
    category: feature.category,
    help: feature.help?.show,
    trigger:
      trigger.type === 'command'
        ? [trigger.type, trigger.names, trigger.prefix, trigger.args]
        : [trigger.type],
    steps: feature.steps.map((step: Step) =>
      step.type === 'branch'
        ? {
            type: step.type,
            cases: step.cases.map((c) => c.do.map(leafShape)),
            otherwise: step.otherwise?.map(leafShape),
          }
        : leafShape(step)
    ),
  });
}

function messages(file: string, result: ValidationResult): string {
  const errors = result.issues.filter((issue) => issue.severity === 'error');
  return `${file}: ${errors.map((issue) => `${issue.code} ${issue.message}`).join(' / ')}`;
}

async function readJson(
  env: Environment,
  path: string
): Promise<{ value?: unknown; problem?: string; missing?: boolean }> {
  const text = await env.readText(path);
  if (text === undefined) return { missing: true };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return {
      problem: 'JSON 으로 읽을 수 없습니다 (쓰는 중이었을 수 있습니다)',
    };
  }
}

export interface LoadOptions {
  env: Environment;
  projectDir: string;
  validator: Validator;
  /** 손코드 명령 이름 (X001 검사용) */
  codeCommandNames: string[];
  /** 지금 쓰고 있는 것. 처음이면 null */
  previous: Content | null;
  /** 처음 불러온 기능의 구조. 다시 읽을 때 구조가 바뀐 기능은 옛 정의를 유지한다 */
  structures: Map<string, string>;
}

export async function loadContent(
  options: LoadOptions
): Promise<{ content: Content | null; result: LoadResult }> {
  const { env, projectDir, validator, previous } = options;
  const at = (path: string) => `${projectDir}/${path}`;
  const problems: string[] = [];

  // ── 프로젝트 ──
  let project = previous?.project ?? null;
  const projectFile = await readJson(env, at(PROJECT_FILE));
  if (projectFile.value !== undefined) {
    // 검증기는 v1 파일을 v1 스키마로 먼저 본다. 통과하면 메모리에서는 지금 버전(v2)으로 올려 쓴다 (STUDIO.md 2.5)
    const checked = validator.project(projectFile.value);
    const candidate = upgradeProject(projectFile.value) as Project;
    if (!checked.ok) problems.push(messages(PROJECT_FILE, checked));
    else if (!isTimeZone(candidate.bot.timezone)) {
      problems.push(
        `${PROJECT_FILE}: 시간대 ${candidate.bot.timezone} 를 알 수 없습니다`
      );
    } else project = candidate;
  } else {
    problems.push(
      `${PROJECT_FILE}: ${projectFile.problem ?? '파일이 없습니다'}`
    );
  }
  if (project === null)
    return { content: null, result: { ok: false, problems } };

  // ── 기능 (features/ 가 먼저, ejected/ 는 코드로 넘긴 기능이 F 를 계속 쓸 수 있도록) ──
  const raw = new Map<string, unknown>();
  const files = new Map<string, string>();
  for (const dir of [EJECTED_DIR, FEATURES_DIR]) {
    for (const name of await env.listDir(at(dir))) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -'.json'.length);
      const file = `${dir}/${name}`;
      const read = await readJson(env, at(file));
      files.set(id, file);
      if (read.problem !== undefined) {
        problems.push(`${file}: ${read.problem}`);
        raw.set(id, undefined);
      } else if (read.value !== undefined) raw.set(id, read.value);
    }
  }

  // ── 방별 설정 ──
  let rooms = previous?.rooms ?? EMPTY_ROOMS;
  const roomsFile = await readJson(env, at(ROOMS_FILE));
  if (roomsFile.missing) rooms = EMPTY_ROOMS;
  else if (roomsFile.problem !== undefined) {
    problems.push(`${ROOMS_FILE}: ${roomsFile.problem}`);
  } else {
    const checked = validator.rooms(roomsFile.value, {
      featureIds: [...raw.keys()],
    });
    if (checked.ok) rooms = roomsFile.value as Rooms;
    else problems.push(messages(ROOMS_FILE, checked));
  }

  const features = new Map<string, Feature>();
  const candidates = [...raw.values()].filter(
    (value): value is Feature => value !== undefined
  );
  for (const [id, value] of raw) {
    const keep = previous?.features.get(id);
    const file = files.get(id) as string;
    if (value === undefined) {
      if (keep) features.set(id, keep);
      continue;
    }
    const checked = validator.feature(value, {
      project,
      rooms,
      features: candidates,
      codeCommandNames: options.codeCommandNames,
    });
    const feature = value as Feature;
    let problem: string | null = null;
    if (!checked.ok) problem = messages(file, checked);
    else if (!isFeatureId(id) || feature.id !== id) {
      problem = `${file}: 기능 ID ${feature.id} 가 파일 이름과 다릅니다`;
    } else if (
      feature.trigger.type === 'schedule' &&
      feature.trigger.timezone !== undefined &&
      !isTimeZone(feature.trigger.timezone)
    ) {
      problem = `${file}: 시간대 ${feature.trigger.timezone} 를 알 수 없습니다`;
    } else {
      const structure = structureOf(feature);
      const first = options.structures.get(id);
      if (first === undefined) options.structures.set(id, structure);
      else if (first !== structure) {
        problem = `${file}: 구조가 바뀌었습니다. 코드를 다시 만들고 봇을 다시 시작해야 반영됩니다`;
      }
    }
    if (problem === null) features.set(id, feature);
    else {
      problems.push(problem);
      if (keep) features.set(id, keep);
    }
  }

  return {
    content: { project, rooms, features },
    result: { ok: problems.length === 0, problems },
  };
}
