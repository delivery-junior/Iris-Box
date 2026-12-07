// 기능·프로젝트·방별 설정 검증과 한국어 오류 문구 (api/validate.ts 의 구현). docs/STUDIO.md 2.4.
//
//   import { createValidator } from '@iris-box/studio-core/validate';
//   const result = createValidator().feature(JSON.parse(text), snapshot);
//
// 순서: 모양(schemaVersion → 스키마) → 뜻. 모양이 틀리면 뜻 규칙은 보지 않는다(값을 믿을 수 없으므로).
import { upgradeProject } from '../api/migrate.ts';
import {
  Feature,
  PROJECT_SCHEMA_VERSION,
  Project,
  ProjectV1,
  Rooms,
  SCHEMA_VERSION,
  type Feature as FeatureValue,
  type Project as ProjectValue,
  type Rooms as RoomsValue,
} from '../api/model.ts';
import type {
  ValidationIssue,
  ValidationResult,
  Validator,
} from '../api/validate.ts';
import { characterNumber, parseTemplate } from '../template/parse.ts';
import { isTimeZone } from './cron.ts';
import { featureIssues } from './feature.ts';
import { MESSAGES, PROJECT_ITEMS, REASONS, type FileKind } from './messages.ts';
import { parseAllowedHost, ruleKey, type HostProblem } from './network.ts';
import { itemLabel, schemaProblems, toPointer } from './schema.ts';

export {
  CODE_FEATURE_LABEL,
  GUARD_LABELS,
  MESSAGES,
  PROJECT_ITEMS,
  REASONS,
  SCHEMA_DETAILS,
} from './messages.ts';
export { cronProblem, isTimeZone } from './cron.ts';
export {
  MAX_REGEX_LENGTH,
  hasNestedRepetition,
  regexProblem,
} from './regex.ts';
export { urlProblem, type UrlPolicy } from './url.ts';
export {
  DEFAULT_ALLOWED_PORTS,
  WIDEST_RANGE,
  allowRules,
  allowsAddress,
  allowsAddressOnOtherPort,
  classifyAddress,
  isAllowablePrivate,
  isIrisHost,
  parseAllowedHost,
  parseIp,
  ruleKey,
  urlHost,
  urlPort,
  type AddressKind,
  type AllowRule,
  type HostProblem,
  type HostRule,
  type IpAddress,
} from './network.ts';

function result(issues: ValidationIssue[]): ValidationResult {
  return { ok: issues.every((i) => i.severity !== 'error'), issues };
}

/** schemaVersion 이 더 높으면 S002 하나, 스키마 위반이면 S001 들. 통과하면 null */
function shapeIssues(
  kind: FileKind,
  schema: object,
  input: unknown,
  current: number = SCHEMA_VERSION
): ValidationIssue[] | null {
  const version =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>).schemaVersion
      : undefined;
  if (
    typeof version === 'number' &&
    Number.isInteger(version) &&
    version > current
  )
    return [
      {
        code: 'S002',
        severity: 'error',
        path: '/schemaVersion',
        message: MESSAGES.S002(kind),
      },
    ];
  const problems = schemaProblems(schema, input);
  if (problems.length === 0) return null;
  return problems.map(({ path, detail }) => ({
    code: 'S001',
    severity: 'error',
    path: toPointer(path),
    message: MESSAGES.S001(itemLabel(path), detail),
  }));
}

/** http(s) 의 출처(origin) 하나: 아이디·비밀번호·경로·?·# 없이. 끝의 / 하나는 된다 */
function isWebOrigin(text: string): boolean {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/' &&
    !/[?#]/.test(text)
  );
}

function projectIssues(project: ProjectValue): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const p001 = (path: string[], item: string, reason: string) =>
    issues.push({
      code: 'P001',
      severity: 'error',
      path: toPointer(path),
      message: MESSAGES.P001(item, reason),
    });
  const zone = project.bot.timezone;
  if (!isTimeZone(zone))
    p001(['bot', 'timezone'], PROJECT_ITEMS.timezone, REASONS.timezone(zone));
  const link = project.kakaoLink;
  if (link !== undefined) {
    if (!(project.secrets ?? []).includes(link.appKeySecret))
      p001(
        ['kakaoLink', 'appKeySecret'],
        PROJECT_ITEMS.kakaoLinkKey,
        REASONS.secretMissing(link.appKeySecret)
      );
    if (!isWebOrigin(link.origin))
      p001(
        ['kakaoLink', 'origin'],
        PROJECT_ITEMS.kakaoLinkOrigin,
        REASONS.urlScheme
      );
  }
  const seen = new Set<string>();
  (project.network?.allowedHosts ?? []).forEach(({ host }, i) => {
    const at = ['network', 'allowedHosts', String(i), 'host'];
    const parsed = parseAllowedHost(host);
    if (parsed.problem !== null) {
      const warning = parsed.problem.kind === 'public';
      issues.push({
        code: 'P001',
        severity: warning ? 'warning' : 'error',
        path: toPointer(at),
        message: MESSAGES.P001(
          PROJECT_ITEMS.allowedHost,
          hostReason(host, parsed.problem)
        ),
      });
    }
    if (!('rule' in parsed)) return;
    const key = ruleKey(parsed.rule);
    if (seen.has(key))
      p001(at, PROJECT_ITEMS.allowedHost, REASONS.hostDuplicate(host));
    seen.add(key);
  });
  return issues;
}

function hostReason(host: string, problem: HostProblem): string {
  switch (problem.kind) {
    case 'unreadable':
      return REASONS.hostUnreadable(host);
    case 'tooWide':
      return REASONS.hostTooWide(host);
    case 'notStart':
      return REASONS.hostNotStart(host, problem.start);
    case 'notAllowable':
      return REASONS.hostNotAllowable(host);
    case 'public':
      return REASONS.hostPublic(host);
  }
}

function roomsIssues(
  rooms: RoomsValue,
  featureIds: readonly string[]
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const [roomId, room] of Object.entries(rooms.rooms)) {
    for (const [featureId, settings] of Object.entries(room.features)) {
      const at = ['rooms', roomId, 'features', featureId];
      if (!featureIds.includes(featureId))
        issues.push({
          code: 'P001',
          severity: 'warning',
          path: toPointer(at),
          message: MESSAGES.P001(
            PROJECT_ITEMS.room(roomId),
            REASONS.unknownFeature(featureId)
          ),
        });
      for (const [key, text] of Object.entries(settings.templates ?? {}))
        for (const problem of parseTemplate(text).errors)
          issues.push({
            code: 'F002',
            severity: 'error',
            path: toPointer([...at, 'templates', key]),
            message: MESSAGES.F002(
              key,
              characterNumber(text, problem.start),
              problem.message
            ),
          });
    }
  }
  return issues;
}

/**
 * 기능 ID 와 파일 이름이 같은지 (X002). Validator.feature 는 파일 이름을 받지 않으므로 파일을 읽는 쪽이 따로 부른다.
 * 파일 이름이 ID 와 같으면 같은 ID 의 기능이 두 파일에 있을 수 없다 — "ID 가 겹침" 도 이것으로 잡힌다.
 * @param fileName `hello.json` 또는 `studio/features/hello.json`
 */
export function featureFileIssue(
  id: string,
  fileName: string
): ValidationIssue | null {
  const base = fileName.split(/[\\/]/).pop() as string;
  if (base === `${id}.json`) return null;
  return {
    code: 'X002',
    severity: 'error',
    path: '/id',
    message: MESSAGES.X002(id),
  };
}

export function createValidator(): Validator {
  return {
    feature(input, context) {
      const shape = shapeIssues('feature', Feature, input);
      if (shape !== null) return result(shape);
      return result(featureIssues(input as FeatureValue, context));
    },
    project(input) {
      // 옛 버전(v1)은 v1 스키마로 먼저 본다(v1 에 없는 network 를 적은 v1 파일은 S001), 맞으면 올려서 본다
      const upgraded = upgradeProject(input);
      const shape =
        upgraded === input
          ? shapeIssues('project', Project, input, PROJECT_SCHEMA_VERSION)
          : shapeIssues('project', ProjectV1, input);
      if (shape !== null) return result(shape);
      return result(projectIssues(upgraded as ProjectValue));
    },
    rooms(input, context) {
      const shape = shapeIssues('rooms', Rooms, input);
      if (shape !== null) return result(shape);
      return result(roomsIssues(input as RoomsValue, context.featureIds));
    },
  };
}

/** 상태가 없으므로 하나를 함께 써도 된다 */
export const validator: Validator = createValidator();
