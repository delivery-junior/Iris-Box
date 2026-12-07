import type { Feature } from '@iris-box/studio-core';
import { describe, expect, it } from 'vitest';
import {
  hello,
  lookupScore,
  morningNotice,
  project,
  rooms,
  welcome,
} from '../../studio-core/test/fixtures.ts';
import { type Content, loadContent, structureOf } from '../src/content.ts';
import { type FakeEnv, fakeEnv, fakeValidator } from './fakes.ts';

const DIR = '/bot';
const put = (env: FakeEnv, path: string, value: unknown) =>
  env.files.set(
    `${DIR}/${path}`,
    typeof value === 'string' ? value : JSON.stringify(value)
  );

function projectEnv(): FakeEnv {
  const env = fakeEnv();
  put(env, 'studio/project.json', project);
  put(env, 'studio/rooms.json', rooms);
  put(env, 'studio/features/hello.json', hello);
  put(env, 'studio/features/welcome.json', welcome);
  put(env, 'studio/features/notes.txt', 'json 이 아닌 파일은 건너뛴다');
  return env;
}

async function load(
  env: FakeEnv,
  previous: Content | null = null,
  structures = new Map<string, string>()
) {
  const validator = fakeValidator();
  const loaded = await loadContent({
    env,
    projectDir: DIR,
    validator,
    codeCommandNames: ['도움말'],
    previous,
    structures,
  });
  return { ...loaded, validator, structures };
}

describe('loadContent — 처음 읽기', () => {
  it('v1 프로젝트 파일은 검증한 뒤 메모리에서 v2 로 올려 쓴다 (STUDIO.md 2.5)', async () => {
    const env = projectEnv();
    put(env, 'studio/project.json', { ...project, schemaVersion: 1 });
    const { content, result, validator } = await load(env);
    expect(result.ok).toBe(true);
    expect(content?.project.schemaVersion).toBe(2);
    expect(content?.project.bot).toEqual(project.bot);
    // 검증기는 파일의 값 그대로(v1)를 받는다
    expect(validator.projects[0]).toMatchObject({ schemaVersion: 1 });
  });

  it('프로젝트·방별 설정·기능을 한 덩어리로 읽는다', async () => {
    const { content, result, validator } = await load(projectEnv());
    expect(result).toEqual({ ok: true, problems: [] });
    expect(content?.project).toEqual(project);
    expect(content?.rooms).toEqual(rooms);
    expect([...(content?.features.keys() ?? [])]).toEqual(['hello', 'welcome']);
    // 검증기는 프로젝트 전체(다른 기능, 손코드 명령 이름)를 함께 받는다
    expect(validator.snapshots[0]).toMatchObject({
      project,
      rooms,
      codeCommandNames: ['도움말'],
    });
  });

  it('project.json 이 없거나 깨지거나 틀리면 아무것도 쓰지 않는다', async () => {
    const env = fakeEnv();
    expect((await load(env)).result).toEqual({
      ok: false,
      problems: ['studio/project.json: 파일이 없습니다'],
    });
    put(env, 'studio/project.json', '{"schemaVersion":');
    expect((await load(env)).result.problems).toEqual([
      'studio/project.json: JSON 으로 읽을 수 없습니다 (쓰는 중이었을 수 있습니다)',
    ]);
    put(env, 'studio/project.json', { schemaVersion: 1 });
    const invalid = await load(env);
    expect(invalid.content).toBeNull();
    expect(invalid.result.problems).toEqual([
      'studio/project.json: S001 프로젝트가 올바르지 않습니다',
    ]);
    put(env, 'studio/project.json', {
      ...project,
      bot: { ...project.bot, timezone: 'Mars/Olympus' },
    });
    expect((await load(env)).result.problems).toEqual([
      'studio/project.json: 시간대 Mars/Olympus 를 알 수 없습니다',
    ]);
  });

  it('rooms.json 이 없으면 빈 방별 설정', async () => {
    const env = projectEnv();
    env.files.delete(`${DIR}/studio/rooms.json`);
    const { content, result } = await load(env);
    expect(result.ok).toBe(true);
    expect(content?.rooms).toEqual({ schemaVersion: 1, rooms: {} });
  });

  it('ejected/ 의 정의도 읽는다 (코드로 넘긴 기능이 F 를 계속 쓰도록). features/ 가 이긴다', async () => {
    const env = projectEnv();
    put(env, 'studio/ejected/lookup-score.json', lookupScore);
    put(env, 'studio/ejected/hello.json', { ...hello, name: '옛 인사' });
    const { content } = await load(env);
    expect(content?.features.get('lookup-score')).toEqual(lookupScore);
    expect(content?.features.get('hello')?.name).toBe('인사');
  });

  it('틀린 기능은 빼고 이유를 남긴다', async () => {
    const env = projectEnv();
    put(env, 'studio/features/bad.json', {
      ...hello,
      id: 'bad',
      name: 'INVALID',
    });
    put(env, 'studio/features/other.json', { ...hello, id: 'different' });
    put(env, 'studio/features/Upper.json', { ...hello, id: 'Upper' });
    put(env, 'studio/features/broken.json', '{"id":');
    put(env, 'studio/features/zone.json', {
      ...morningNotice,
      id: 'zone',
      trigger: { ...morningNotice.trigger, timezone: 'Mars/Olympus' },
    });
    put(env, 'studio/features/zoned.json', {
      ...morningNotice,
      id: 'zoned',
      trigger: { ...morningNotice.trigger, timezone: 'Europe/Berlin' },
    });
    const { content, result } = await load(env);
    expect([...(content?.features.keys() ?? [])].sort()).toEqual([
      'hello',
      'welcome',
      'zoned',
    ]);
    expect(result.ok).toBe(false);
    expect(result.problems.sort()).toEqual([
      'studio/features/Upper.json: 기능 ID Upper 가 파일 이름과 다릅니다',
      'studio/features/bad.json: S001 기능이 올바르지 않습니다',
      'studio/features/broken.json: JSON 으로 읽을 수 없습니다 (쓰는 중이었을 수 있습니다)',
      'studio/features/other.json: 기능 ID different 가 파일 이름과 다릅니다',
      'studio/features/zone.json: 시간대 Mars/Olympus 를 알 수 없습니다',
    ]);
  });

  it('목록을 읽은 뒤 사라진 파일은 건너뛴다', async () => {
    const env = projectEnv();
    const read = env.readText;
    env.readText = async (path) =>
      path.endsWith('welcome.json') ? undefined : read(path);
    const { content } = await load(env);
    expect([...(content?.features.keys() ?? [])]).toEqual(['hello']);
  });
});

describe('loadContent — 다시 읽기', () => {
  it('내용만 바뀐 것은 반영한다', async () => {
    const env = projectEnv();
    const first = await load(env);
    put(env, 'studio/features/hello.json', {
      ...hello,
      templates: { ...hello.templates, reply: '바뀐 인사' },
    });
    const second = await load(env, first.content, first.structures);
    expect(second.result.ok).toBe(true);
    expect(second.content?.features.get('hello')?.templates.reply).toBe(
      '바뀐 인사'
    );
  });

  it('검증에 실패하거나 반쯤 쓰인 파일은 옛 것을 유지한다', async () => {
    const env = projectEnv();
    const first = await load(env);
    put(env, 'studio/project.json', { nope: true });
    put(env, 'studio/rooms.json', '{"rooms":');
    put(env, 'studio/features/hello.json', { ...hello, name: 'INVALID' });
    put(env, 'studio/features/welcome.json', '{"id":"wel');
    const second = await load(env, first.content, first.structures);
    expect(second.result.ok).toBe(false);
    expect(second.result.problems).toHaveLength(4);
    expect(second.content?.project).toBe(first.content?.project);
    expect(second.content?.rooms).toBe(first.content?.rooms);
    expect(second.content?.features.get('hello')).toEqual(hello);
    expect(second.content?.features.get('welcome')).toEqual(welcome);
  });

  it('틀린 rooms.json 은 옛 것을 유지한다', async () => {
    const env = projectEnv();
    const first = await load(env);
    put(env, 'studio/rooms.json', { schemaVersion: 1 });
    const second = await load(env, first.content, first.structures);
    expect(second.result.problems).toEqual([
      'studio/rooms.json: S001 방별 설정이 올바르지 않습니다',
    ]);
    expect(second.content?.rooms).toBe(first.content?.rooms);
  });

  it('구조가 바뀐 기능은 옛 정의를 유지한다 (생성 코드와 맞지 않으므로)', async () => {
    const env = projectEnv();
    const first = await load(env);
    const changed: Feature = {
      ...hello,
      steps: [...hello.steps, { type: 'stop' }],
    };
    put(env, 'studio/features/hello.json', changed);
    const second = await load(env, first.content, first.structures);
    expect(second.result.problems).toEqual([
      'studio/features/hello.json: 구조가 바뀌었습니다. 코드를 다시 만들고 봇을 다시 시작해야 반영됩니다',
    ]);
    expect(second.content?.features.get('hello')).toEqual(hello);
  });

  it('새로 생긴 기능은 옛 정의가 없으므로 그냥 뺀다', async () => {
    const env = projectEnv();
    const first = await load(env);
    put(env, 'studio/features/fresh.json', '{');
    const second = await load(env, first.content, first.structures);
    expect(second.content?.features.has('fresh')).toBe(false);
  });
});

describe('structureOf — 코드에 들어가는 부분만', () => {
  it('문구·키워드·한도 값은 구조가 아니다', () => {
    const content: Feature = {
      ...hello,
      trigger: { type: 'keyword', match: 'contains', patterns: ['하이'] },
      guards: [],
      templates: { reply: '다른 글' },
      enabledByDefault: true,
    };
    expect(structureOf(content)).toBe(structureOf(hello));
  });

  it('명령 이름, 단계 종류, 분기 모양, output, code 의 ref 는 구조다', () => {
    const base = structureOf(lookupScore);
    const renamed: Feature = {
      ...lookupScore,
      trigger: { type: 'command', names: ['점수'], args: 'required' },
    };
    expect(structureOf(renamed)).not.toBe(base);
    const otherwise: Feature = {
      ...lookupScore,
      steps: lookupScore.steps.map((s) =>
        s.type === 'branch' ? { ...s, otherwise: [{ type: 'stop' }] } : s
      ),
    };
    expect(structureOf(otherwise)).not.toBe(base);
    const code: Feature = {
      ...hello,
      steps: [
        {
          type: 'code',
          ref: 'src/hooks/a.ts#run',
          output: 'x',
          onError: 'reply',
        },
      ],
    };
    const otherRef: Feature = {
      ...code,
      steps: [
        {
          type: 'code',
          ref: 'src/hooks/b.ts#run',
          output: 'x',
          onError: 'reply',
        },
      ],
    };
    expect(structureOf(code)).not.toBe(structureOf(otherRef));
  });
});
