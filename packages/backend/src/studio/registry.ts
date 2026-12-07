// 이 앱이 아는 Studio 프로젝트: 프로젝트 id → 폴더. <설정 폴더>/studio-projects.json 에 둔다 (폴더 경로뿐, 비밀값 없음).
// createBackend(…, { projects }) 로 넘기면 app.openInEditor 도 같은 표로 폴더를 찾는다.
import { IrisBoxError } from '@iris-box/core';
import { PATTERNS } from '@iris-box/studio-core';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import type { BackendFiles } from '../config/files.ts';
import type { ProjectDirectory } from '../foundation.ts';

export const REGISTRY_FILE = 'studio-projects.json';
/** 기억하는 프로젝트의 수 */
export const MAX_PROJECTS = 100;

const RegistryData = Type.Object(
  {
    projects: Type.Array(
      Type.Object(
        {
          id: Type.String({ pattern: PATTERNS.featureId }),
          dir: Type.String({ minLength: 1 }),
        },
        { additionalProperties: false }
      ),
      { maxItems: MAX_PROJECTS }
    ),
  },
  { additionalProperties: false }
);
type RegistryData = Static<typeof RegistryData>;

export interface RegisteredProject {
  id: string;
  dir: string;
}

const ID = new RegExp(PATTERNS.featureId);

function trimHyphen(text: string): string {
  return text.endsWith('-') ? text.slice(0, -1) : text;
}

/** 폴더 이름에서 프로젝트 id 의 바탕을 만든다 (소문자·숫자·하이픈, 글자로 시작). 쓸 수 없으면 'bot' */
export function slugOf(name: string): string {
  // 하이픈을 하나로 모은 뒤에는 끝의 하이픈도 많아야 하나다 (/-+$/ 처럼 되돌아가며 찾는 식을 쓰지 않는다)
  const slug = trimHyphen(
    trimHyphen(
      name
        .slice(0, 256)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^[^a-z]+/, '')
    ).slice(0, 32)
  );
  return ID.test(slug) ? slug : 'bot';
}

export class ProjectRegistry implements ProjectDirectory {
  private readonly files: BackendFiles;
  private readonly path: string;

  /** files 는 설정 폴더(homeDir) 안만 다루는 BackendFiles, path 는 그 안의 이 파일 */
  constructor(files: BackendFiles, homeDir: string) {
    this.files = files;
    this.path = `${homeDir}/${REGISTRY_FILE}`;
  }

  list(): RegisteredProject[] {
    const text = this.files.read(this.path);
    if (text === undefined) return [];
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return [];
    }
    return Value.Check(RegistryData, value) ? value.projects : [];
  }

  async resolve(projectId: string): Promise<string | undefined> {
    return this.list().find((project) => project.id === projectId)?.dir;
  }

  /** 이 폴더가 이미 있으면 그 id. 없으면 preferred 를 바탕으로 겹치지 않는 id 를 지어 더한다 */
  add(dir: string, preferred: string): string {
    const projects = this.list();
    const known = projects.find((project) => project.dir === dir);
    if (known) return known.id;
    if (projects.length >= MAX_PROJECTS) {
      throw new IrisBoxError(
        'input',
        `프로젝트는 ${String(MAX_PROJECTS)}개까지 등록할 수 있습니다. 사용하지 않는 프로젝트를 목록에서 제거해 주세요.`
      );
    }
    const base = ID.test(preferred) ? preferred.slice(0, 36) : 'bot';
    let id = base;
    for (let n = 2; projects.some((project) => project.id === id); n += 1) {
      id = `${base}-${String(n)}`;
    }
    const next: RegistryData = { projects: [...projects, { id, dir }] };
    this.files.writeAtomic(this.path, `${JSON.stringify(next, null, 2)}\n`);
    return id;
  }
}
