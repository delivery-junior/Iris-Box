// studio.* 의 프로젝트·기능 부분 (임시 폴더). docs/STUDIO.md 3장, 4.4, 5.4, docs/WORK-BREAKDOWN.md WP-09.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature, Project } from '@iris-box/studio-core';
import {
  NODE_IRIS_VERSION,
  scaffoldProject,
} from '@iris-box/studio-core/codegen';
import {
  STUDIO_MESSAGES,
  VENDOR_DIR,
  type RuntimePackage,
} from '../../src/studio/index.ts';
import {
  codeHook,
  hello,
  lookupScore,
  morningNotice,
  project as fixtureProject,
  rooms,
  welcome,
} from '../../../studio-core/test/fixtures.ts';
import { nodeProjectFs, type ProjectFs } from '../../src/studio/project-fs.ts';
import { GRANT, HOME, studioHarness } from './harness.ts';

const cleanups: (() => void)[] = [];
function setup(...args: Parameters<typeof studioHarness>) {
  const h = studioHarness(...args);
  cleanups.push(h.cleanup);
  return h;
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** 만든 프로젝트에 예제 프로젝트 설정(비밀값·카드 설정 포함)과 방별 설정을 넣는다 */
async function withFixtures(h: ReturnType<typeof setup>) {
  const projectId = await h.create();
  await h.service.saveProject({
    projectId,
    project: { ...fixtureProject, id: 'my-bot' },
  });
  await h.service.saveRooms({ projectId, rooms });
  return projectId;
}

describe('프로젝트 만들기·열기', () => {
  it('빈 폴더: create-node-iris-app 의 simple 모양 + studio/ 를 만들고 목록에 더한다', async () => {
    const h = setup();
    const projectId = await h.create();
    expect(projectId).toBe('my-bot');
    const project = JSON.parse(h.read('studio/project.json')) as Project;
    expect(project).toMatchObject({
      schemaVersion: 2,
      id: 'my-bot',
      name: '우리 방 봇',
      bot: { name: '우리 방 봇', prefix: '/', timezone: 'Asia/Seoul' },
      connection: { profile: 'local' },
    });
    const expected = scaffoldProject(project, { runtimeVersion: '0.0.1' });
    expect([...h.snapshot().keys()].sort()).toEqual(
      expected.map((file) => file.path).sort()
    );
    for (const file of expected) expect(h.read(file.path)).toBe(file.text);
    expect(await h.service.projects()).toEqual({
      projects: [{ id: 'my-bot', name: '우리 방 봇', dir: h.dir }],
    });
    expect(h.written.get(`${HOME}/studio-projects.json`)).toContain('my-bot');
  });

  it('고르기 창의 표가 아니면 denied', async () => {
    const h = setup();
    await expect(
      h.service.createProject({
        dir: h.dir,
        name: 'x',
        connectionProfile: 'local',
      })
    ).rejects.toMatchObject({
      code: 'denied',
      message: STUDIO_MESSAGES.noGrant,
    });
  });

  it('이미 있는 node-iris 프로젝트: studio/ 와 생성 폴더만 만들고 app.ts 는 건드리지 않는다', async () => {
    const h = setup();
    h.write('package.json', '{"name":"mine"}');
    h.write('src/app.ts', '// 내 코드\n');
    await h.create();
    const files = [...h.snapshot().keys()].sort();
    expect(files).toEqual([
      'package.json',
      'src/app.ts',
      'src/studio/generated/index.ts',
      'studio/project.json',
      'studio/rooms.json',
    ]);
    expect(h.read('package.json')).toBe('{"name":"mine"}');
    expect(h.read('src/app.ts')).toBe('// 내 코드\n');
  });

  it('studio/project.json 이 있으면 쓰지 않고 연다 (같은 폴더는 같은 id)', async () => {
    const h = setup();
    h.write(
      'studio/project.json',
      JSON.stringify({ ...fixtureProject, id: 'other-bot' })
    );
    const before = h.snapshot();
    expect(await h.create()).toBe('other-bot');
    expect(await h.create()).toBe('other-bot');
    expect(h.snapshot()).toEqual(before);
  });

  it('읽을 수 없는 프로젝트 파일이 있어도 열기는 한다 (폴더 이름으로 id)', async () => {
    const h = setup();
    h.write('studio/project.json', '{');
    expect(await h.create()).toBe('my-bot');
    expect(await h.service.projects()).toEqual({
      projects: [{ id: 'my-bot', name: 'my-bot', dir: h.dir }],
    });
  });

  it('id 가 겹치면 뒤에 수를 붙인다. 폴더가 없어진 프로젝트도 목록에는 남는다', async () => {
    const h = setup();
    await h.create();
    const second = join(h.root, 'my_bot');
    mkdirSync(second);
    h.grants.set('grant-2', second);
    const { projectId } = await h.service.createProject({
      dir: 'grant-2',
      name: '둘째',
      connectionProfile: 'local',
    });
    expect(projectId).toBe('my-bot-2');
    rmSync(second, { recursive: true });
    expect((await h.service.projects()).projects[1]).toEqual({
      id: 'my-bot-2',
      name: 'my-bot-2',
      dir: second,
    });
  });

  it('검증에 실패하는 설정이면 아무것도 쓰지 않는다', async () => {
    const h = setup();
    await expect(h.create('봇', '')).rejects.toMatchObject({ code: 'input' });
    expect(h.snapshot().size).toBe(0);
    expect(await h.service.projects()).toEqual({ projects: [] });
  });

  it('모르는 프로젝트는 input', async () => {
    const h = setup();
    await expect(h.service.project('nope')).rejects.toMatchObject({
      code: 'input',
      message: STUDIO_MESSAGES.noProject,
    });
  });
});

describe('이미 있는 프로젝트 열기 (studio.openProject)', () => {
  it('studio/project.json 이 있으면 쓰지 않고 목록에 더한다 (같은 폴더는 같은 id)', async () => {
    const h = setup();
    h.write(
      'studio/project.json',
      JSON.stringify({ ...fixtureProject, id: 'other-bot' })
    );
    const before = h.snapshot();
    expect(await h.service.openProject({ dir: GRANT })).toEqual({
      projectId: 'other-bot',
    });
    expect(await h.service.openProject({ dir: GRANT })).toEqual({
      projectId: 'other-bot',
    });
    expect(h.snapshot()).toEqual(before);
    expect((await h.service.projects()).projects).toHaveLength(1);
  });

  it('프로젝트 파일을 읽을 수 없어도 연다 (폴더 이름으로 id — 화면이 문제를 보여 준다)', async () => {
    const h = setup();
    h.write('studio/project.json', '{');
    expect(await h.service.openProject({ dir: GRANT })).toEqual({
      projectId: 'my-bot',
    });
  });

  it('Studio 프로젝트가 아닌 폴더(빈 폴더, 평범한 node-iris 프로젝트)는 input 이고 아무것도 쓰지 않는다', async () => {
    const h = setup();
    await expect(h.service.openProject({ dir: GRANT })).rejects.toMatchObject({
      code: 'input',
      message: STUDIO_MESSAGES.notProject,
    });
    h.write('package.json', '{"name":"mine"}');
    await expect(h.service.openProject({ dir: GRANT })).rejects.toMatchObject({
      code: 'input',
    });
    expect([...h.snapshot().keys()]).toEqual(['package.json']);
    expect(await h.service.projects()).toEqual({ projects: [] });
  });

  it('고르기 창의 표가 아니면 denied', async () => {
    const h = setup();
    await expect(h.service.openProject({ dir: h.dir })).rejects.toMatchObject({
      code: 'denied',
      message: STUDIO_MESSAGES.noGrant,
    });
  });
});

describe('새 폴더에 만들기 (createProject 의 folder)', () => {
  const create = (
    h: ReturnType<typeof setup>,
    folder: string,
    name = '내 봇'
  ) =>
    h.service.createProject({
      dir: GRANT,
      name,
      connectionProfile: 'local',
      folder,
    });

  it('고른 폴더 아래에 새 폴더를 만들어 거기에 만든다. id 는 폴더 이름에서 (한글뿐이면 bot)', async () => {
    const h = setup();
    expect(await create(h, '내 봇')).toEqual({ projectId: 'bot' });
    expect(await create(h, 'Ping Bot', '핑 봇')).toEqual({
      projectId: 'ping-bot',
    });
    const files = [...h.snapshot().keys()];
    expect(files).toContain('내 봇/studio/project.json');
    expect(files).toContain('내 봇/src/app.ts');
    expect(files).toContain('Ping Bot/package.json');
    expect(await h.service.projects()).toEqual({
      projects: [
        { id: 'bot', name: '내 봇', dir: join(h.dir, '내 봇') },
        { id: 'ping-bot', name: '핑 봇', dir: join(h.dir, 'Ping Bot') },
      ],
    });
  });

  it('그 이름이 이미 있으면(폴더든 파일이든) 덮어쓰지 않고 input', async () => {
    const h = setup();
    h.write('내 봇/메모.txt', '그대로');
    h.write('파일', 'x');
    for (const folder of ['내 봇', '파일']) {
      await expect(create(h, folder)).rejects.toMatchObject({
        code: 'input',
        message: STUDIO_MESSAGES.folderExists(folder),
      });
    }
    expect([...h.snapshot().keys()].sort()).toEqual(['내 봇/메모.txt', '파일']);
    expect(await h.service.projects()).toEqual({ projects: [] });
  });

  it('폴더 이름이 아닌 것은 (계약을 거치지 않고 불러도) input 이고 아무것도 만들지 않는다', async () => {
    const h = setup();
    for (const folder of ['../밖', 'a/b', '..', 'CON', 'bot.']) {
      await expect(create(h, folder)).rejects.toMatchObject({
        code: 'input',
        message: STUDIO_MESSAGES.badFolder,
      });
    }
    expect(h.snapshot().size).toBe(0);
    expect(readdirSync(h.root)).toEqual(['my-bot']);
  });

  it('설정 검증에 실패하면 폴더도 만들지 않는다', async () => {
    const h = setup();
    await expect(
      h.service.createProject({
        dir: GRANT,
        name: '봇',
        connectionProfile: '',
        folder: '새 봇',
      })
    ).rejects.toMatchObject({ code: 'input' });
    expect(readdirSync(h.dir)).toEqual([]);
  });

  it('런타임 묶음이 틀리면 폴더를 만들기 전에 config 오류 (빈 폴더를 남기지 않는다)', async () => {
    const h = setup({
      deps: {
        runtimePackages: async () => [
          { name: 'left-pad', fileName: 'x.tgz', bytes: new Uint8Array() },
        ],
      },
    });
    await expect(create(h, '새 봇')).rejects.toMatchObject({ code: 'config' });
    expect(readdirSync(h.dir)).toEqual([]);
  });

  it('폴더를 만든 뒤 쓰기에 실패하면 그 폴더를 지우고 처음 오류를 알린다 (다시 만들 수 있게)', async () => {
    const real = nodeProjectFs();
    let failWrites = true;
    let failRemove = false;
    const fs: ProjectFs = {
      ...real,
      writeNew: async (path, data) => {
        if (failWrites) throw new Error('ENOSPC');
        await real.writeNew(path, data);
      },
      removeTree: async (path) => {
        if (failRemove) throw new Error('EBUSY');
        await real.removeTree(path);
      },
    };
    const h = setup({ deps: { fs } });
    await expect(create(h, '새 봇')).rejects.toThrow('ENOSPC');
    expect(readdirSync(h.dir)).toEqual([]);
    expect(await h.service.projects()).toEqual({ projects: [] });
    // 지우기마저 실패해도 처음 오류
    failRemove = true;
    await expect(create(h, '둘째')).rejects.toThrow('ENOSPC');
    failWrites = false;
    expect(await create(h, '새 봇')).toEqual({ projectId: 'bot' });
  });

  it('고른 폴더 자체가 Studio 프로젝트여도 folder 가 있으면 그 아래에 새로 만든다', async () => {
    const h = setup();
    h.write('studio/project.json', JSON.stringify(fixtureProject));
    expect(await create(h, 'child')).toEqual({ projectId: 'child' });
    expect(existsSync(join(h.dir, 'child/studio/project.json'))).toBe(true);
  });
});

describe('런타임 묶음 (runtimePackages)', () => {
  const packages: RuntimePackage[] = [
    {
      name: '@iris-box/studio-runtime',
      fileName: 'iris-box-studio-runtime-0.0.1.tgz',
      bytes: new Uint8Array([1, 2, 3]),
    },
    {
      name: '@iris-box/studio-core',
      fileName: 'iris-box-studio-core-0.0.1.tgz',
      bytes: new Uint8Array([4, 5]),
    },
  ];

  it('새 프로젝트의 vendor/ 에 넣고 package.json 의 의존성이 그 파일을 가리킨다 (다른 값은 틀 그대로)', async () => {
    const h = setup({ deps: { runtimePackages: async () => packages } });
    await h.create();
    expect([
      ...readFileSync(join(h.dir, VENDOR_DIR, packages[0]!.fileName)),
    ]).toEqual([1, 2, 3]);
    expect([
      ...readFileSync(join(h.dir, 'vendor/iris-box-studio-core-0.0.1.tgz')),
    ]).toEqual([4, 5]);
    const manifest = JSON.parse(h.read('package.json')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(manifest.dependencies).toEqual({
      '@delivery-junior/node-iris': NODE_IRIS_VERSION,
      '@iris-box/studio-runtime':
        'file:vendor/iris-box-studio-runtime-0.0.1.tgz',
      '@iris-box/studio-core': 'file:vendor/iris-box-studio-core-0.0.1.tgz',
      dotenv: expect.any(String),
    });
    const template = scaffoldProject(
      JSON.parse(h.read('studio/project.json')) as Project,
      { runtimeVersion: '0.0.1' }
    ).find((file) => file.path === 'package.json')!;
    expect(manifest.devDependencies).toEqual(
      (JSON.parse(template.text) as typeof manifest).devDependencies
    );
  });

  it('묶음이 없거나 비었으면 runtimeVersion 을 적고 vendor/ 를 만들지 않는다', async () => {
    for (const runtimePackages of [undefined, async () => []]) {
      const h = setup({ deps: { runtimePackages } });
      await h.create();
      expect(
        (
          JSON.parse(h.read('package.json')) as {
            dependencies: Record<string, string>;
          }
        ).dependencies['@iris-box/studio-runtime']
      ).toBe('0.0.1');
      expect(existsSync(join(h.dir, VENDOR_DIR))).toBe(false);
    }
  });

  it('이미 있는 node-iris 프로젝트에는 넣지 않는다 (package.json 은 사람 것)', async () => {
    let asked = 0;
    const h = setup({
      deps: {
        runtimePackages: async () => {
          asked += 1;
          return packages;
        },
      },
    });
    h.write('package.json', '{"name":"mine"}');
    await h.create();
    expect(asked).toBe(0);
    expect(existsSync(join(h.dir, VENDOR_DIR))).toBe(false);
    expect(h.read('package.json')).toBe('{"name":"mine"}');
  });

  it('vendor/ 에 같은 내용이 이미 있으면 그대로 두고, 다른 것이 있으면 아무것도 쓰지 않고 input', async () => {
    const same = setup({ deps: { runtimePackages: async () => packages } });
    mkdirSync(join(same.dir, VENDOR_DIR));
    writeFileSync(
      join(same.dir, VENDOR_DIR, packages[0]!.fileName),
      new Uint8Array([1, 2, 3])
    );
    await same.create();
    expect(existsSync(join(same.dir, 'studio/project.json'))).toBe(true);

    const path = `${VENDOR_DIR}/${packages[1]!.fileName}`;
    for (const conflict of ['다름', 'folder', 'link']) {
      const h = setup({ deps: { runtimePackages: async () => packages } });
      mkdirSync(join(h.dir, VENDOR_DIR));
      const target = join(h.dir, path);
      if (conflict === '다름') writeFileSync(target, 'other');
      if (conflict === 'folder') mkdirSync(target);
      if (conflict === 'link') symlinkSync(join(h.root, 'none'), target);
      await expect(h.create()).rejects.toMatchObject({
        code: 'input',
        message: STUDIO_MESSAGES.vendorConflict(path),
      });
      expect(readdirSync(h.dir)).toEqual([VENDOR_DIR]);
      expect(readdirSync(join(h.dir, VENDOR_DIR))).toEqual([
        packages[1]!.fileName,
      ]);
    }
  });

  it('정한 이름·파일 이름이 아니면 하나도 쓰지 않고 config 오류', async () => {
    for (const bad of [
      { ...packages[0]!, name: 'left-pad' },
      { ...packages[0]!, fileName: '../x.tgz' },
      { ...packages[0]!, fileName: 'x.tar' },
    ]) {
      const h = setup({
        deps: { runtimePackages: async () => [packages[1]!, bad] },
      });
      await expect(h.create()).rejects.toMatchObject({
        code: 'config',
        message: STUDIO_MESSAGES.badRuntimePackage(bad.fileName),
      });
      expect(h.snapshot().size).toBe(0);
    }
  });
});

describe('프로젝트·방별 설정', () => {
  it('읽기: 프로젝트, 방별 설정, 문제', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    const got = await h.service.project(projectId);
    expect(got.project).toMatchObject({ bot: fixtureProject.bot });
    expect(got.rooms).toEqual(rooms);
    // 방별 설정의 hello · welcome 은 아직 기능이 없다 → 경고
    expect(got.issues.every((issue) => issue.severity === 'warning')).toBe(
      true
    );
  });

  it('방별 설정 파일이 없으면 빈 설정과 문제 하나. 프로젝트 파일이 깨지면 config', async () => {
    const h = setup();
    const projectId = await h.create();
    rmSync(join(h.dir, 'studio/rooms.json'));
    const got = await h.service.project(projectId);
    expect(got.rooms).toEqual({ schemaVersion: 1, rooms: {} });
    expect(got.issues).toHaveLength(1);
    h.write('studio/project.json', '{');
    await expect(h.service.project(projectId)).rejects.toMatchObject({
      code: 'config',
    });
  });

  it('프로젝트 저장: 맞으면 봇에 다시 읽게 하고, 틀려도 저장은 하되 다시 읽게 하지 않는다', async () => {
    const h = setup();
    const projectId = await h.create();
    const project = JSON.parse(h.read('studio/project.json')) as Project;
    expect(
      await h.service.saveProject({
        projectId,
        project: { ...project, bot: { ...project.bot, prefix: '!' } },
      })
    ).toEqual({ issues: [] });
    expect(h.bots.calls).toEqual(['reload:my-bot:project']);
    const bad = { ...project, bot: { ...project.bot, timezone: 'Mars/Base' } };
    const saved = await h.service.saveProject({ projectId, project: bad });
    expect(saved.issues[0]?.code).toBe('P001');
    expect(JSON.parse(h.read('studio/project.json'))).toEqual(bad);
    expect(h.bots.calls).toHaveLength(1);
  });

  it('방별 설정 저장: 내용이므로 다시 시작 없이 반영 (reloaded 는 봇의 답)', async () => {
    const h = setup();
    const projectId = await h.create();
    h.bots.reloadResult = false;
    expect(await h.service.saveRooms({ projectId, rooms })).toMatchObject({
      reloaded: false,
    });
    expect(h.bots.calls).toEqual(['reload:my-bot:rooms']);
    const broken = structuredClone(rooms);
    (
      broken.rooms['18400000000000001'] as { features: Record<string, unknown> }
    ).features.hello = {
      templates: { reply: '{닫히지 않음' },
    };
    const saved = await h.service.saveRooms({ projectId, rooms: broken });
    expect(saved.reloaded).toBe(false);
    expect(saved.issues.some((i) => i.code === 'F002')).toBe(true);
    expect(h.bots.calls).toHaveLength(1);
  });
});

describe('기능 목록', () => {
  it('비어 있으면 빈 목록', async () => {
    const h = setup();
    expect(await h.service.features(await h.create())).toEqual({
      features: [],
    });
  });

  it('Studio 기능의 이름·언제·켜진 방·상태, 코드 기능은 읽기 전용으로', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    h.writeFeature(hello);
    h.writeFeature(welcome);
    h.writeFeature(morningNotice);
    h.bots.commands = [
      { names: ['ping', 'p'], controller: 'PingController', description: '핑' },
      { names: [], controller: 'Empty' },
    ];
    const { features } = await h.service.features(projectId);
    expect(features).toEqual([
      {
        id: 'hello',
        origin: 'studio',
        name: '인사',
        description: '인사에 답합니다',
        triggerLabel: '키워드 "안녕" 외 1',
        managed: 'missing',
        enabledRooms: 1,
        issues: [],
      },
      {
        id: 'morning-notice',
        origin: 'studio',
        name: '아침 공지',
        triggerLabel: '매일 09:00 (월–금)',
        managed: 'missing',
        enabledRooms: 0,
        issues: [],
      },
      {
        id: 'welcome',
        origin: 'studio',
        name: '환영 인사',
        triggerLabel: '입장',
        managed: 'missing',
        enabledRooms: 1,
        issues: [],
      },
      {
        id: 'code:PingController:ping',
        origin: 'code',
        name: 'ping',
        description: '핑',
        triggerLabel: '명령 ping, p',
        issues: [],
      },
      {
        id: 'code:Empty:',
        origin: 'code',
        name: 'Empty',
        triggerLabel: '명령 ',
        issues: [],
      },
    ]);
  });

  it('JSON 이 아닌 파일, 모양이 틀린 파일, 더 새 판, 파일 이름이 다른 파일 (X002), .json 이 아닌 파일은 빼고', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    h.write('studio/features/broken.json', '{');
    h.writeFeature({ ...hello, id: 'shapeless', steps: [] });
    h.writeFeature({ ...hello, id: 'future', schemaVersion: 9 });
    h.writeFeature({ ...hello, id: 'Bad Id', schemaVersion: 9 }, 'odd.json');
    h.writeFeature(hello, 'renamed.json');
    h.write('studio/features/notes.txt', 'memo');
    h.write('studio/features/null.json', 'null');
    const rows = (await h.service.features(projectId)).features;
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get('broken')).toMatchObject({
      name: 'broken',
      triggerLabel: '',
    });
    expect(byId.get('broken')?.issues[0]?.code).toBe('S001');
    expect(byId.get('broken')).not.toHaveProperty('managed');
    expect(byId.get('shapeless')?.issues[0]?.code).toBe('S001');
    expect(byId.get('shapeless')).not.toHaveProperty('managed');
    expect(byId.get('future')).toMatchObject({ managed: 'unsupported' });
    expect(byId.get('odd')).toMatchObject({ managed: 'unsupported' });
    expect(byId.get('odd')?.issues.map((i) => i.code)).toEqual([
      'S002',
      'X002',
    ]);
    expect(byId.get('null')?.issues[0]?.code).toBe('S001');
    const renamed = rows.find(
      (row) => row.issues.some((i) => i.code === 'X002') && row.id === 'hello'
    );
    expect(renamed).toBeDefined();
    expect(rows.map((row) => row.id)).not.toContain('notes');
  });

  it('프로젝트 파일이 깨져 있으면 기능은 모양만 보고 상태를 정하지 않는다', async () => {
    const h = setup();
    const projectId = await h.create();
    h.writeFeature(hello);
    h.write('studio/project.json', '{');
    const [row] = (await h.service.features(projectId)).features;
    expect(row).toMatchObject({ id: 'hello', triggerLabel: '', issues: [] });
    expect(row).not.toHaveProperty('managed');
  });

  it('생성 파일 자리에 폴더가 있으면 unmarked (사람의 것)', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    h.writeFeature(hello);
    mkdirSync(join(h.dir, 'src/studio/generated/hello.ts'));
    expect((await h.service.features(projectId)).features[0]?.managed).toBe(
      'unmarked'
    );
  });

  it('studio/features 가 링크면 읽지 않는다 (프로젝트 밖)', async () => {
    const h = setup();
    const projectId = await h.create();
    const outside = join(h.root, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'hello.json'), JSON.stringify(hello));
    symlinkSync(outside, join(h.dir, 'studio/features'));
    expect(await h.service.features(projectId)).toEqual({ features: [] });
  });
});

describe('기능 하나', () => {
  it('읽기: 원본, 상태, 문제', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    h.writeFeature(hello);
    expect(await h.service.feature({ projectId, featureId: 'hello' })).toEqual({
      feature: hello,
      managed: 'missing',
      issues: [],
    });
  });

  it('경로를 벗어나는 id, 없는 기능, 읽을 수 없는 기능', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    for (const featureId of ['../x', '/etc/passwd', '..', 'a/b', 'C:x']) {
      await expect(
        h.service.feature({ projectId, featureId })
      ).rejects.toMatchObject({
        code: 'input',
        message: STUDIO_MESSAGES.badFeatureId,
      });
    }
    await expect(
      h.service.feature({ projectId, featureId: 'nope' })
    ).rejects.toMatchObject({ message: STUDIO_MESSAGES.noFeature });
    h.write('studio/features/broken.json', '{');
    await expect(
      h.service.feature({ projectId, featureId: 'broken' })
    ).rejects.toMatchObject({ code: 'config' });
  });
});

describe('기능 저장', () => {
  it('새 기능: 저장하고 다시 시작이 필요하다고 알린다. 내용만 바꾸면 다시 시작 없이 다시 읽기', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    expect(await h.service.saveFeature({ projectId, feature: hello })).toEqual({
      issues: [],
      restartRequired: true,
      reloaded: true,
    });
    expect(JSON.parse(h.read('studio/features/hello.json'))).toEqual(hello);
    const content: Feature = {
      ...hello,
      templates: { ...hello.templates, reply: '반가워요 {nickname}님' },
      enabledByDefault: true,
    };
    expect(
      await h.service.saveFeature({ projectId, feature: content })
    ).toMatchObject({
      restartRequired: false,
      reloaded: true,
    });
    const structure: Feature = { ...hello, name: '인사 2' };
    expect(
      (await h.service.saveFeature({ projectId, feature: structure }))
        .restartRequired
    ).toBe(true);
    expect(
      h.bots.calls.filter((c: string) => c === 'reload:my-bot:features')
    ).toHaveLength(3);
  });

  it('오류가 있으면 저장은 하되 봇에 다시 읽게 하지 않는다', async () => {
    const h = setup();
    const projectId = await h.create();
    // 새 프로젝트에는 kakaoLink 설정·비밀값이 없다 → F010 · F011
    const saved = await h.service.saveFeature({
      projectId,
      feature: lookupScore,
    });
    expect(saved.reloaded).toBe(false);
    expect(saved.issues.some((i) => i.severity === 'error')).toBe(true);
    expect(existsSync(join(h.dir, 'studio/features/lookup-score.json'))).toBe(
      true
    );
    expect(h.bots.calls).toEqual([]);
  });

  it('명령 이름이 손코드 명령과 겹치면 X001', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    h.bots.commands = [{ names: ['정산'], controller: 'Mine' }];
    const saved = await h.service.saveFeature({ projectId, feature: codeHook });
    expect(saved.issues.map((i) => i.code)).toContain('X001');
  });

  it('id "index", 코드로 넘긴 id, 더 새 판의 기능은 저장하지 않는다', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    await expect(
      h.service.saveFeature({ projectId, feature: { ...hello, id: 'index' } })
    ).rejects.toMatchObject({
      code: 'input',
      message: STUDIO_MESSAGES.indexId,
    });
    h.write('studio/ejected/hello.json', JSON.stringify(hello));
    await expect(
      h.service.saveFeature({ projectId, feature: hello })
    ).rejects.toMatchObject({
      code: 'denied',
      message: STUDIO_MESSAGES.ejectedId,
    });
    h.writeFeature({ ...welcome, schemaVersion: 9 });
    await expect(
      h.service.saveFeature({ projectId, feature: welcome })
    ).rejects.toMatchObject({ message: STUDIO_MESSAGES.readOnly });
  });

  it('읽을 수 없던 파일은 새 값으로 덮어쓴다 (다시 시작 필요)', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    h.write('studio/features/hello.json', '{');
    expect(
      (await h.service.saveFeature({ projectId, feature: hello }))
        .restartRequired
    ).toBe(true);
  });

  it('프로젝트 파일이 깨져 있으면 config', async () => {
    const h = setup();
    const projectId = await h.create();
    h.write('studio/project.json', '[]');
    await expect(
      h.service.saveFeature({ projectId, feature: hello })
    ).rejects.toMatchObject({ code: 'config' });
  });
});

describe('기능 지우기', () => {
  it('없는 기능이면 deleted: false, 틀린 id 는 input', async () => {
    const h = setup();
    const projectId = await h.create();
    expect(
      await h.service.deleteFeature({ projectId, featureId: 'nope' })
    ).toEqual({
      deleted: false,
    });
    await expect(
      h.service.deleteFeature({ projectId, featureId: '../studio' })
    ).rejects.toMatchObject({ code: 'input' });
  });

  it('생성한 그대로인 코드는 함께 지우고 목록(index.ts)에서 뺀다', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    await h.service.saveFeature({ projectId, feature: hello });
    await h.service.saveFeature({ projectId, feature: welcome });
    await h.service.generate(projectId);
    h.bots.calls.length = 0;
    expect(
      await h.service.deleteFeature({ projectId, featureId: 'hello' })
    ).toEqual({
      deleted: true,
    });
    expect(existsSync(join(h.dir, 'studio/features/hello.json'))).toBe(false);
    expect(existsSync(join(h.dir, 'src/studio/generated/hello.ts'))).toBe(
      false
    );
    expect(h.read('src/studio/generated/index.ts')).not.toContain('./hello');
    expect(h.read('src/studio/generated/index.ts')).toContain('./welcome');
    expect(h.bots.calls).toEqual(['codeChanged:my-bot']);
  });

  it('손으로 고친 코드는 남긴다 (목록에서는 빠진다). 코드가 없던 기능은 코드 변경 없음', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    await h.service.saveFeature({ projectId, feature: hello });
    await h.service.generate(projectId);
    const edited = `${h.read('src/studio/generated/hello.ts')}// 손\n`;
    h.write('src/studio/generated/hello.ts', edited);
    await h.service.deleteFeature({ projectId, featureId: 'hello' });
    expect(h.read('src/studio/generated/hello.ts')).toBe(edited);
    expect(h.read('src/studio/generated/index.ts')).not.toContain('./hello');

    await h.service.saveFeature({ projectId, feature: welcome });
    h.bots.calls.length = 0;
    await h.service.deleteFeature({ projectId, featureId: 'welcome' });
    expect(h.bots.calls).toEqual([]);
  });
});

describe('방별 설정이 없을 때·손으로 고친 기능', () => {
  it('rooms.json 이 없으면 켜진 방 0, 저장도 빈 설정으로 검증한다', async () => {
    const h = setup();
    const projectId = await h.create();
    rmSync(join(h.dir, 'studio/rooms.json'));
    expect(
      (await h.service.saveFeature({ projectId, feature: welcome })).issues
    ).toEqual([]);
    expect(
      (await h.service.features(projectId)).features[0]?.enabledRooms
    ).toBe(0);
  });

  it('직접 고친 기능: 내용은 바꿀 수 있고 구조는 막는다 (표식 없는 파일도 같다)', async () => {
    const h = setup();
    const projectId = await withFixtures(h);
    await h.service.saveFeature({ projectId, feature: hello });
    await h.service.generate(projectId);
    h.write(
      'src/studio/generated/hello.ts',
      `${h.read('src/studio/generated/hello.ts')}// 손\n`
    );
    const content = {
      ...hello,
      templates: { ...hello.templates, reply: '바뀐 문구' },
    };
    expect(
      (await h.service.saveFeature({ projectId, feature: content }))
        .restartRequired
    ).toBe(false);
    await expect(
      h.service.saveFeature({
        projectId,
        feature: { ...hello, name: '구조 바꿈' },
      })
    ).rejects.toMatchObject({
      code: 'denied',
      message: STUDIO_MESSAGES.structureLocked,
    });
    h.write('src/studio/generated/hello.ts', '// 표식 없음\n');
    await expect(
      h.service.saveFeature({
        projectId,
        feature: { ...hello, name: '구조 바꿈' },
      })
    ).rejects.toMatchObject({ message: STUDIO_MESSAGES.structureLocked });
  });
});

describe('예전 판 프로젝트 파일', () => {
  it('schemaVersion 1 의 project.json 은 올려 읽는다 (studio.project 는 2 로 돌려준다)', async () => {
    const h = setup();
    h.write(
      'studio/project.json',
      JSON.stringify({ ...fixtureProject, schemaVersion: 1 })
    );
    const projectId = await h.create();
    const { project, issues } = await h.service.project(projectId);
    expect(project.schemaVersion).toBe(2);
    // 판 때문에 생긴 문제는 없다 (rooms.json 은 이 시험에서 만들지 않았다)
    expect(issues.map((issue) => issue.path)).toEqual(['']);
  });
});

describe('허용 주소 확인 (docs/STUDIO.md 2.6)', () => {
  const hosts = [
    { host: '192.168.0.20' },
    { host: 'nas.home.arpa', ports: [5000] },
  ];

  it('남의 프로젝트를 열면 확인 전, 화면이 보여 준 목록 그대로 확인하면 확인됨, 목록이 바뀌면 다시 확인 전', async () => {
    const h = setup();
    h.write(
      'studio/project.json',
      JSON.stringify({ ...fixtureProject, network: { allowedHosts: hosts } })
    );
    const projectId = await h.create();
    expect((await h.service.project(projectId)).allowedHostsAcknowledged).toBe(
      false
    );
    expect(
      await h.service.acknowledgeAllowedHosts({
        projectId,
        allowedHosts: [hosts[0] as (typeof hosts)[number]],
        confirm: true,
      })
    ).toEqual({ acknowledged: false });
    expect(
      await h.service.acknowledgeAllowedHosts({
        projectId,
        allowedHosts: [...hosts].reverse(),
        confirm: true,
      })
    ).toEqual({ acknowledged: true });
    expect((await h.service.project(projectId)).allowedHostsAcknowledged).toBe(
      true
    );
    // 파일을 밖에서 바꾸면 다시 묻는다
    h.write(
      'studio/project.json',
      JSON.stringify({
        ...fixtureProject,
        network: { allowedHosts: [...hosts, { host: '10.0.0.5' }] },
      })
    );
    expect((await h.service.project(projectId)).allowedHostsAcknowledged).toBe(
      false
    );
  });

  it('허용 주소가 없으면 확인된 것이고, 확인할 것도 없다', async () => {
    const h = setup();
    const projectId = await h.create();
    expect((await h.service.project(projectId)).allowedHostsAcknowledged).toBe(
      true
    );
    expect(
      await h.service.acknowledgeAllowedHosts({
        projectId,
        allowedHosts: [],
        confirm: true,
      })
    ).toEqual({ acknowledged: false });
  });

  it('저장은 확인을 넓히지 않는다: 확인한 목록을 줄인 저장만 확인한 그대로', async () => {
    const h = setup();
    const projectId = await h.create();
    const project = JSON.parse(h.read('studio/project.json')) as Project;
    const save = (allowedHosts: typeof hosts) =>
      h.service.saveProject({
        projectId,
        project: { ...project, network: { allowedHosts } },
      });
    const acknowledged = async () =>
      (await h.service.project(projectId)).allowedHostsAcknowledged;

    // 없던 목록을 저장해도 확인은 따로 (화면의 확인 창 → studio.acknowledgeAllowedHosts)
    await save(hosts);
    expect(await acknowledged()).toBe(false);
    // 확인하지 않은 목록을 줄여도 확인되지 않는다
    await save([hosts[0] as (typeof hosts)[number]]);
    expect(await acknowledged()).toBe(false);

    await save(hosts);
    await h.service.acknowledgeAllowedHosts({
      projectId,
      allowedHosts: hosts,
      confirm: true,
    });
    // 다른 설정만 바꾼 저장, 줄이는 저장은 확인한 그대로
    await save([...hosts].reverse());
    expect(await acknowledged()).toBe(true);
    await save([hosts[1] as (typeof hosts)[number]]);
    expect(await acknowledged()).toBe(true);
    // 넓히면 (포트 하나라도) 다시 확인해야 한다
    await save([{ ...(hosts[1] as (typeof hosts)[number]), ports: [8080] }]);
    expect(await acknowledged()).toBe(false);
  });

  it('프로젝트 파일을 읽지 못하는 상태에서 저장하면 확인한 것으로 치지 않는다', async () => {
    const h = setup();
    const projectId = await h.create();
    const project = JSON.parse(h.read('studio/project.json')) as Project;
    h.write('studio/project.json', '{');
    await h.service.saveProject({
      projectId,
      project: { ...project, network: { allowedHosts: hosts } },
    });
    expect((await h.service.project(projectId)).allowedHostsAcknowledged).toBe(
      false
    );
  });
});
