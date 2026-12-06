// 프로젝트 틀 (docs/STUDIO.md 3장): templates/ 가 create-node-iris-app 의 simple 템플릿에서 달라진 곳은 문서에 적힌
// 것뿐인지, src/codegen/project-template.ts 가 templates/ 와 같은지, 새 프로젝트 파일이 안전하게 채워지는지.
//
// create-node-iris-app-simple/ 은 delivery-junior/create-node-iris-app (MIT) 696e9c9 의 templates/simple 에서
// 비교에 쓰는 파일만 글자 그대로 옮긴 것이다(.txt 로 — 이 저장소의 서식·형 검사 대상에서 빼려고). FILES.txt 는 그
// 템플릿의 파일 목록이다.
import { readFileSync } from 'node:fs';
import * as prettier from 'prettier';
import { describe, expect, it } from 'vitest';
import {
  CodegenError,
  NODE_IRIS_VERSION,
  fillTemplate,
  generateIndex,
  scaffoldProject,
} from '@iris-box/studio-core/codegen';
import { readHeader } from '@iris-box/studio-core/managed';
import { project } from '../fixtures.ts';
import {
  TARGET,
  TEMPLATES_DIR,
  readTree,
  render,
} from './write-project-template.ts';

const simple = (name: string) =>
  readFileSync(
    new URL(
      `./create-node-iris-app-simple/${name.replaceAll('/', '_')}.txt`,
      import.meta.url
    ),
    'utf8'
  );
const templates = readTree(TEMPLATES_DIR);

/** 한 번만 나오는 글자를 바꾼다 (없거나 둘 이상이면 실패 — 문서와 틀이 어긋난 것) */
function replaceOnce(text: string, from: string, to: string): string {
  expect(text.split(from)).toHaveLength(2);
  return text.replace(from, to);
}

describe('templates/ 와 create-node-iris-app 의 simple 템플릿', () => {
  it('파일 목록: 예제 컨트롤러 아홉 개와 README 는 옮기지 않고, Studio 의 세 파일을 더한다', () => {
    const upstream = readFileSync(
      new URL('./create-node-iris-app-simple/FILES.txt', import.meta.url),
      'utf8'
    )
      .trim()
      .split('\n');
    const omitted = upstream.filter((name) => !(name in templates));
    expect(omitted).toEqual([
      'README.md',
      ...[
        'Batch',
        'Bootstrap',
        'Chat',
        'DeleteMember',
        'Error',
        'Feed',
        'Message',
        'NewMember',
        'Unknown',
      ].map((kind) => `src/controllers/Custom${kind}Controller.ts`),
    ]);
    expect(
      Object.keys(templates).filter((name) => !upstream.includes(name))
    ).toEqual(['_prettierignore', '_vscode/settings.json']);
  });

  it('tsconfig.json · src/index.ts 는 글자까지 같다', () => {
    expect(templates['tsconfig.json']).toBe(simple('tsconfig.json'));
    expect(templates['src/index.ts']).toBe(simple('src/index.ts'));
  });

  it('package.json: 런타임 의존성 한 줄만 더한다', () => {
    expect(templates['package.json']).toBe(
      replaceOnce(
        simple('package.json'),
        '    "@delivery-junior/node-iris": "{{NODE_IRIS_VERSION}}",\n',
        '    "@delivery-junior/node-iris": "{{NODE_IRIS_VERSION}}",\n    "@iris-box/studio-runtime": "{{STUDIO_RUNTIME_VERSION}}",\n'
      )
    );
  });

  it('.gitignore: .studio/ 를 더한다', () => {
    expect(templates._gitignore).toBe(`${simple('_gitignore')}.studio/\n`);
  });

  it('.env.example: IRIS_TOKEN · IRIS_TLS_FINGERPRINT · TZ 와 비밀값 이름 자리를 IRIS_URL 뒤에 더한다', () => {
    expect(templates['.env.example']).toBe(
      replaceOnce(
        simple('.env.example'),
        'IRIS_URL=127.0.0.1:3000\n',
        [
          'IRIS_URL=127.0.0.1:3000',
          '',
          '# Iris-EX 접속 토큰과 자체 서명 인증서의 지문 (Iris-EX 의 /ex/info 에서 확인)',
          'IRIS_TOKEN=',
          'IRIS_TLS_FINGERPRINT=',
          '',
          '# 프로젝트 시간대 (스케줄·하루 한도는 studio/project.json 의 시간대를 따릅니다)',
          'TZ={{TIMEZONE}}',
          '',
          '# 이 프로젝트가 쓰는 비밀값 (Studio 의 설정 → 비밀값에 등록한 이름)',
          '{{SECRETS}}',
          '',
        ].join('\n')
      )
    );
  });

  it('src/app.ts: Studio 컨트롤러를 등록하는 세 가지(import, 컨트롤러 목록, 토큰·studio.start)와 봇 이름 자리만 다르다', () => {
    let expected = simple('src/app.ts');
    expected = replaceOnce(
      expected,
      'import "dotenv/config";\n\n// Import controller classes\n',
      'import { studio } from "@iris-box/studio-runtime";\nimport "dotenv/config";\nimport { studioControllers } from "./studio/generated";\n'
    );
    expected = expected.replace(
      /import Custom\w+ from "\.\/controllers\/Custom\w+";\n/g,
      ''
    );
    expected = replaceOnce(
      expected,
      '"Create-Node-Iris-App"',
      '"{{BOT_NAME}}"'
    );
    expected = expected.replace(
      /const controllers = \[\n( {2}Custom\w+,\n)+\];/,
      'const controllers = [...studioControllers /* , 손으로 쓴 컨트롤러 */];'
    );
    expected = replaceOnce(
      expected,
      '    this.bot = new Bot(appName, process.env.IRIS_URL, {\n',
      '    // Iris-EX 는 토큰이 필요하다\n    this.bot = new Bot(appName, process.env.IRIS_URL, {\n      token: process.env.IRIS_TOKEN || undefined,\n      tlsFingerprint: process.env.IRIS_TLS_FINGERPRINT || undefined,\n'
    );
    expected = replaceOnce(
      expected,
      '      await this.bot.run();',
      '      await studio.start({ bot: this.bot });\n      await this.bot.run();'
    );
    expect(templates['src/app.ts']).toBe(expected);
  });

  it('src/codegen/project-template.ts 는 templates/ 에서 만든 것과 글자까지 같다', async () => {
    // 다르면: node --experimental-strip-types packages/studio-core/test/codegen/write-project-template.ts
    expect(readFileSync(TARGET, 'utf8')).toBe(await render());
  });
});

describe('scaffoldProject', () => {
  const files = scaffoldProject(project, {
    runtimeVersion: '^0.1.0',
    author: '막내',
  });
  const byPath = new Map(files.map((file) => [file.path, file.text]));

  it('경로 순으로, 점 파일 이름을 고쳐서 돌려준다', () => {
    expect(files.map((file) => file.path)).toEqual([
      '.env.example',
      '.gitignore',
      '.prettierignore',
      '.vscode/settings.json',
      'package.json',
      'src/app.ts',
      'src/index.ts',
      'src/studio/generated/index.ts',
      'studio/project.json',
      'studio/rooms.json',
      'tsconfig.json',
    ]);
    for (const { text } of files) expect(text).not.toMatch(/\{\{/);
  });

  it('값을 채운다', () => {
    const pkg = JSON.parse(byPath.get('package.json') ?? '') as Record<
      string,
      unknown
    >;
    expect(pkg).toMatchObject({
      name: 'my-bot',
      description: '우리 방 봇',
      author: '막내',
      dependencies: {
        '@delivery-junior/node-iris': NODE_IRIS_VERSION,
        '@iris-box/studio-runtime': '^0.1.0',
      },
    });
    expect(byPath.get('src/app.ts')).toContain('const appName = "막내봇";');
    expect(byPath.get('.env.example')).toContain('TZ=Asia/Seoul\n');
    expect(byPath.get('.env.example')).toContain(
      '\nKAKAOLINK_APP_KEY=\nSCORE_API_KEY=\n'
    );
    expect(JSON.parse(byPath.get('studio/project.json') ?? '')).toEqual(
      project
    );
    expect(JSON.parse(byPath.get('studio/rooms.json') ?? '')).toEqual({
      schemaVersion: 1,
      rooms: {},
    });
    expect(byPath.get('src/studio/generated/index.ts')).toBe(
      generateIndex([]).text
    );
    expect(
      readHeader(byPath.get('src/studio/generated/index.ts') ?? '')?.featureId
    ).toBe('index');
    const noSecrets = scaffoldProject(
      { ...project, secrets: undefined },
      { runtimeVersion: '1.0.0' }
    );
    expect(
      noSecrets.find((file) => file.path === '.env.example')?.text
    ).toContain('\n# (없음)\n');
    expect(
      JSON.parse(
        noSecrets.find((file) => file.path === 'package.json')?.text ?? ''
      )
    ).toMatchObject({ author: '' });
  });

  it('사람의 파일은 Prettier 3 기본값을 통과한다 (새 프로젝트에는 서식 설정이 없다)', async () => {
    for (const path of [
      'src/app.ts',
      'src/index.ts',
      'package.json',
      'tsconfig.json',
      '.vscode/settings.json',
    ]) {
      const text = byPath.get(path) ?? '';
      expect(await prettier.format(text, { filepath: path })).toBe(text);
    }
  });

  it('이름에 무엇이 있어도 파일의 모양이 바뀌지 않는다 (JSON 은 그대로 읽히고, 봇 이름은 문자열 하나)', () => {
    const tricky = '"; process.exit(1); //\n\\   \ud800 */ ${x} `';
    const out = scaffoldProject(
      { ...project, name: tricky, bot: { ...project.bot, name: tricky } },
      { runtimeVersion: '1.0.0', author: tricky }
    );
    const pkg = JSON.parse(
      out.find((file) => file.path === 'package.json')?.text ?? ''
    ) as Record<string, string>;
    expect(pkg.description).toBe(tricky);
    expect(pkg.author).toBe(tricky);
    const app = out.find((file) => file.path === 'src/app.ts')?.text ?? '';
    const line =
      app.split('\n').find((l) => l.startsWith('const appName = ')) ?? '';
    expect(line).toMatch(/^const appName = '.*';$/);
    expect(app).not.toContain(' ');
    expect(
      JSON.parse(
        out.find((file) => file.path === 'studio/project.json')?.text ?? ''
      )
    ).toMatchObject({ name: tricky });
  });

  it('.env 한 줄에 들어가는 값(시간대·비밀값 이름)과 런타임 버전은 좁게 받는다', () => {
    const bad =
      (patch: Partial<typeof project>, version = '1.0.0') =>
      () =>
        scaffoldProject({ ...project, ...patch }, { runtimeVersion: version });
    expect(
      bad({ bot: { ...project.bot, timezone: 'Asia/Seoul\nIRIS_URL=evil' } })
    ).toThrow(/시간대/);
    expect(bad({ bot: { ...project.bot, timezone: '../x' } })).toThrow(
      CodegenError
    );
    expect(bad({ secrets: ['OK', 'BAD\nX=1'] })).toThrow(/비밀값 이름/);
    expect(bad({ secrets: ['lower'] })).toThrow(/비밀값 이름/);
    expect(bad({}, '1.0.0"')).toThrow(/런타임 버전/);
    expect(bad({}, '')).toThrow(/런타임 버전/);
    expect(
      bad({ bot: { ...project.bot, timezone: 'Etc/GMT+9' } })
    ).not.toThrow();
  });

  it('같은 입력이면 같은 글자', () => {
    expect(
      scaffoldProject(project, { runtimeVersion: '^0.1.0', author: '막내' })
    ).toEqual(files);
  });

  it('fillTemplate: 모르는 자리는 오류', () => {
    expect(fillTemplate('a {{X}} "{{Y}}"', { X: '1', Y: '"2"' })).toBe(
      'a 1 "2"'
    );
    expect(() => fillTemplate('{{NOPE}}', {})).toThrow(/모르는 자리/);
  });
});
