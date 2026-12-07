// 프로젝트의 원본 JSON(studio/*.json)을 읽어 검증까지 한 값. studio 영역과 bot 영역이 함께 쓴다.
import type {
  Feature,
  Project,
  Rooms,
  ValidationIssue,
} from '@iris-box/studio-core';
import {
  PROJECT_FILE,
  ROOMS_FILE,
  upgradeProject,
} from '@iris-box/studio-core';
import { validator } from '@iris-box/studio-core/validate';
import type { ProjectFiles } from './project-files.ts';

export const MODEL_MESSAGES = {
  notJson: (path: string) =>
    `${path} 를 JSON 으로 읽을 수 없습니다. 편집기에서 고쳐 주세요.`,
  missing: (path: string) => `${path} 가 없습니다.`,
} as const;

/** JSON 으로 읽을 수 없으면 undefined (값 undefined 는 JSON 에 없으므로 구분된다) */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** 파일 하나 전체에 대한 문제 (모양 검사 앞에서 막힘) */
export function fileIssue(message: string): ValidationIssue {
  return { code: 'S001', severity: 'error', path: '', message };
}

export interface Loaded<T> {
  /** 모양이 맞을 때만 (뜻 규칙의 오류가 있어도 값은 있다) */
  value: T | null;
  /** 읽은 그대로의 값 (모양이 틀려도) */
  raw: unknown;
  issues: ValidationIssue[];
}

function shapeOk(issues: readonly ValidationIssue[]): boolean {
  return !issues.some(
    (issue) => issue.code === 'S001' || issue.code === 'S002'
  );
}

async function readJson(
  files: ProjectFiles,
  path: string
): Promise<{ raw: unknown; issue?: ValidationIssue }> {
  const text = await files.readText(path);
  if (text === null) {
    return { raw: undefined, issue: fileIssue(MODEL_MESSAGES.missing(path)) };
  }
  const raw = parseJson(text);
  if (raw === undefined) {
    return { raw, issue: fileIssue(MODEL_MESSAGES.notJson(path)) };
  }
  return { raw };
}

export async function loadProject(
  files: ProjectFiles
): Promise<Loaded<Project>> {
  const { raw, issue } = await readJson(files, PROJECT_FILE);
  if (issue) return { value: null, raw, issues: [issue] };
  // 옛 버전(v1)은 지금 버전으로 올린 값을 돌려준다 (검증기는 v1 을 v1 스키마로 먼저 본다)
  const { issues } = validator.project(raw);
  return {
    value: shapeOk(issues) ? (upgradeProject(raw) as Project) : null,
    raw,
    issues,
  };
}

export async function loadRooms(
  files: ProjectFiles,
  featureIds: string[]
): Promise<Loaded<Rooms>> {
  const { raw, issue } = await readJson(files, ROOMS_FILE);
  if (issue) return { value: null, raw, issues: [issue] };
  const { issues } = validator.rooms(raw, { featureIds });
  return { value: shapeOk(issues) ? (raw as Rooms) : null, raw, issues };
}

export type { Feature, Project, Rooms };
