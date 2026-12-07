// 새 봇 프로젝트의 파일 (docs/STUDIO.md 3장). create-node-iris-app 의 simple 템플릿과 같은 모양의 평범한 node-iris
// 프로젝트에 Studio 의 몫(studio/, src/studio/generated/)을 더한 것이다. 쓰기는 ../managed 의 writeFileIfAbsent.
import { PROJECT_FILE, ROOMS_FILE } from '../api/layout.ts';
import { PATTERNS, SCHEMA_VERSION, type Project } from '../api/model.ts';
import { CodegenError } from './errors.ts';
import { generateIndex } from './feature.ts';
import { PROJECT_TEMPLATE } from './project-template.ts';
import { stringLiteral } from './text.ts';

/** 새 프로젝트의 package.json 에 적는 node-iris 버전 (생성 코드의 형 검사도 이 판으로 한다) */
export const NODE_IRIS_VERSION = '^1.9.0';

export interface ScaffoldOptions {
  /** package.json 의 @iris-box/studio-runtime 버전. 런타임의 배포 이름·판은 아직 정해지지 않았다 */
  runtimeVersion: string;
  /** package.json 의 author. 없으면 빈 글자 */
  author?: string;
}

const SECRET = new RegExp(PATTERNS.secretName);
/** IANA 시간대 이름 (.env 한 줄에 그대로 들어가므로 좁게 받는다) */
const TIMEZONE = /^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/;
/** npm 판 표기 (^1.2.3, 1.2.3-beta.1, file:…, 태그 이름 …) — JSON 문자열에 들어가므로 따옴표·제어 글자만 막는다 */
const VERSION = /^[^"\\\p{C}]{1,100}$/u;

/** templates/ 의 `_gitignore` 처럼 앞의 `_` 를 `.` 으로 (npm 이 점 파일을 빼고 배포하는 것을 피하는 관례) */
function outputPath(path: string): string {
  return path.startsWith('_') ? `.${path.slice(1)}` : path;
}

/** `{{이름}}`(따옴표로 둘러싸였으면 따옴표까지)을 값으로 바꾼다. 모르는 이름이면 CodegenError */
export function fillTemplate(
  text: string,
  values: Readonly<Record<string, string>>
): string {
  return text.replace(/"?\{\{([A-Z_]+)\}\}"?/g, (match, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new CodegenError(`틀에 모르는 자리 ${match} 가 있습니다.`);
    }
    return value;
  });
}

/**
 * 새 프로젝트의 모든 파일 (경로 순). 사람의 파일(package.json, src/app.ts …)과 Studio 의 파일(studio/*.json,
 * 생성 목록 index.ts)을 함께 돌려준다. 값은 모두 따옴표·이스케이프를 거쳐 들어가므로 이름에 무엇이 있어도
 * 파일의 모양이 바뀌지 않는다.
 */
export function scaffoldProject(
  project: Project,
  options: ScaffoldOptions
): Array<{ path: string; text: string }> {
  const secrets = project.secrets ?? [];
  if (!TIMEZONE.test(project.bot.timezone)) {
    throw new CodegenError(
      `시간대 ${JSON.stringify(project.bot.timezone)} 를 쓸 수 없습니다. "Asia/Seoul" 같은 이름이어야 합니다.`
    );
  }
  for (const name of secrets) {
    if (!SECRET.test(name)) {
      throw new CodegenError(
        `비밀값 이름 ${JSON.stringify(name)} 을 쓸 수 없습니다. 대문자·숫자·밑줄만 씁니다.`
      );
    }
  }
  if (!VERSION.test(options.runtimeVersion)) {
    throw new CodegenError(
      `런타임 버전 ${JSON.stringify(options.runtimeVersion)} 을 쓸 수 없습니다.`
    );
  }
  // JSON 안의 값은 따옴표까지 바꾼다 ("{{NAME}}" → JSON 문자열), TypeScript 도 마찬가지
  const json = {
    PROJECT_NAME: JSON.stringify(project.id),
    PROJECT_DESCRIPTION: JSON.stringify(project.name),
    AUTHOR_NAME: JSON.stringify(options.author ?? ''),
    NODE_IRIS_VERSION: JSON.stringify(NODE_IRIS_VERSION),
    STUDIO_RUNTIME_VERSION: JSON.stringify(options.runtimeVersion),
  };
  const values: Record<string, string> = {
    ...json,
    BOT_NAME: stringLiteral(project.bot.name),
    TIMEZONE: project.bot.timezone,
    SECRETS:
      secrets.length === 0
        ? '# (없음)'
        : secrets.map((name) => `${name}=`).join('\n'),
  };

  const files = Object.entries(PROJECT_TEMPLATE).map(([path, text]) => ({
    path: outputPath(path),
    text: fillTemplate(text, values),
  }));
  const index = generateIndex([]);
  files.push(
    { path: index.path, text: index.text },
    { path: PROJECT_FILE, text: `${JSON.stringify(project, null, 2)}\n` },
    {
      path: ROOMS_FILE,
      text: `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, rooms: {} }, null, 2)}\n`,
    }
  );
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}
