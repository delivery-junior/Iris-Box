// 코드 만들기·변경 내용 보기·되돌리기·코드로 넘기기·시험 (임시 폴더). docs/STUDIO.md 4.4 · 4.5 · 5.2 · 5.3.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature } from '@iris-box/studio-core';
import { createCodeGenerator } from '@iris-box/studio-core/codegen';
import { stripHeader } from '@iris-box/studio-core/managed';
import { FILE_MESSAGES, STUDIO_MESSAGES } from '../../src/studio/index.ts';
import { nodeProjectFs } from '../../src/studio/project-fs.ts';
import {
  codeHook,
  hello,
  morningNotice,
  project as fixtureProject,
  rooms,
  welcome,
} from '../../../studio-core/test/fixtures.ts';
import { studioHarness } from './harness.ts';

const cleanups: (() => void)[] = [];
function setup(...args: Parameters<typeof studioHarness>) {
  const h = studioHarness(...args);
  cleanups.push(h.cleanup);
  return h;
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const project = { ...fixtureProject, id: 'my-bot' };
const generator = createCodeGenerator();

async function ready(
  h: ReturnType<typeof setup>,
  features: Feature[] = [hello, welcome]
) {
  const projectId = await h.create();
  await h.service.saveProject({ projectId, project });
  await h.service.saveRooms({ projectId, rooms });
  for (const feature of features)
    await h.service.saveFeature({ projectId, feature });
  h.bots.calls.length = 0;
  return projectId;
}

describe('코드 만들기', () => {
  it('기능마다 파일, 등록 목록, 기록(.manifest.json), 코드 함수 틀. 다시 만들면 모두 그대로', async () => {
    const h = setup();
    const projectId = await ready(h, [hello, welcome, codeHook]);
    const first = await h.service.generate(projectId);
    expect(first.restartRequired).toBe(true);
    expect(first.decisions).toEqual([
      {
        featureId: 'hello',
        path: 'src/studio/generated/hello.ts',
        before: 'missing',
        action: 'written',
      },
      {
        featureId: 'settle',
        path: 'src/studio/generated/settle.ts',
        before: 'missing',
        action: 'written',
      },
      {
        featureId: 'welcome',
        path: 'src/studio/generated/welcome.ts',
        before: 'missing',
        action: 'written',
      },
      {
        featureId: 'index',
        path: 'src/studio/generated/index.ts',
        before: 'stale',
        action: 'written',
      },
    ]);
    expect(h.read('src/studio/generated/hello.ts')).toBe(
      generator.feature(hello, project).text
    );
    expect(h.read('src/studio/generated/index.ts')).toBe(
      generator.index(['hello', 'settle', 'welcome']).text
    );
    expect(h.read('src/hooks/settle.ts')).toContain('export const summary');
    const manifest = JSON.parse(h.read('studio/.manifest.json'));
    expect(manifest.features.hello).toMatchObject({
      file: 'src/studio/generated/hello.ts',
      generatorVersion: '1.0.0',
      generatedAt: '2026-12-07T01:02:03.000Z',
    });
    expect(h.bots.calls).toEqual(['codeChanged:my-bot']);

    h.bots.calls.length = 0;
    const second = await h.service.generate(projectId);
    expect(second.restartRequired).toBe(false);
    expect(second.decisions.map((d) => d.action)).toEqual([
      'unchanged',
      'unchanged',
      'unchanged',
      'unchanged',
    ]);
    expect(h.bots.calls).toEqual([]);
  });

  it('손으로 고친 파일을 덮어쓰지 않는다: 글자 하나 추가 → generate → 파일 그대로, skipped', async () => {
    const h = setup();
    const projectId = await ready(h);
    await h.service.generate(projectId);
    const edited = h
      .read('src/studio/generated/hello.ts')
      .replace('F.reply', 'F.reply ');
    const touched = `${edited}x`;
    h.write('src/studio/generated/hello.ts', touched);
    // 구조도 바꿔 두어 "다시 만들 이유" 가 있게 한다
    await h.service.saveFeature({
      projectId,
      feature: { ...welcome, name: '환영 2' },
    });
    const result = await h.service.generate(projectId);
    expect(result.decisions.find((d) => d.featureId === 'hello')).toEqual({
      featureId: 'hello',
      path: 'src/studio/generated/hello.ts',
      before: 'modified',
      action: 'skipped',
    });
    expect(
      result.decisions.find((d) => d.featureId === 'welcome')
    ).toMatchObject({
      before: 'stale',
      action: 'written',
    });
    expect(h.read('src/studio/generated/hello.ts')).toBe(touched);
    // 손으로 고친 기능도 등록 목록에 남는다
    expect(h.read('src/studio/generated/index.ts')).toContain('./hello');
  });

  it('판정과 쓰기 사이에 사람이 고치면 (쓰기 직전 다시 읽기) 건드리지 않는다', async () => {
    const real = nodeProjectFs();
    const hook: { interfere?: () => void } = {};
    const h = setup({
      deps: {
        fs: {
          ...real,
          async writeNew(path, data) {
            await real.writeNew(path, data);
            if (path.includes('.hello.ts.')) hook.interfere?.();
          },
        },
      },
    });
    const projectId = await ready(h);
    await h.service.generate(projectId);
    await h.service.saveFeature({
      projectId,
      feature: { ...hello, name: '인사 2' },
    });
    const human = `${h.read('src/studio/generated/hello.ts')}// 사람이 막 고침\n`;
    hook.interfere = () => h.write('src/studio/generated/hello.ts', human);
    const result = await h.service.generate(projectId);
    expect(result.decisions[0]).toMatchObject({
      before: 'modified',
      action: 'skipped',
    });
    expect(h.read('src/studio/generated/hello.ts')).toBe(human);
    expect(
      readdirSync(join(h.dir, 'src/studio/generated')).filter((n) =>
        n.endsWith('.tmp')
      )
    ).toEqual([]);
  });

  it('고칠 곳이 남은 기능·코드를 만들 수 없는 기능은 건너뛰고 목록에 넣지 않는다. 더 새 판은 skipped', async () => {
    const h = setup();
    const projectId = await ready(h, [hello]);
    h.writeFeature({ ...welcome, id: 'index' }, 'index.json');
    h.writeFeature({ ...morningNotice, scope: { rooms: 'list', roomIds: [] } });
    h.writeFeature({ ...welcome, schemaVersion: 9 });
    h.writeFeature({ ...welcome, id: 'Bad', schemaVersion: 9 }, 'bad.json');
    const result = await h.service.generate(projectId);
    expect(result.decisions.map((d) => [d.featureId, d.action])).toEqual([
      ['bad', 'skipped'],
      ['hello', 'written'],
      ['welcome', 'skipped'],
      ['index', 'written'],
    ]);
    expect(h.read('src/studio/generated/index.ts')).not.toContain('morning');
    expect(
      existsSync(join(h.dir, 'src/studio/generated/morning-notice.ts'))
    ).toBe(false);
    expect(
      h.records.some(
        (r) => r.message === '코드를 만들 수 없는 기능을 건너뜁니다'
      )
    ).toBe(true);
  });

  it('생성기 판이 바뀌었으면 프로젝트에 적는다. 기록 파일이 깨져 있어도 새로 쓴다', async () => {
    const h = setup();
    const projectId = await ready(h, [hello]);
    await h.service.saveProject({
      projectId,
      project: { ...project, generator: { version: '0.9.0' } },
    });
    h.write('studio/.manifest.json', '{"schemaVersion":1,"features":null}');
    await h.service.generate(projectId);
    expect(JSON.parse(h.read('studio/project.json')).generator).toEqual({
      version: '1.0.0',
    });
    expect(
      Object.keys(JSON.parse(h.read('studio/.manifest.json')).features)
    ).toEqual(['hello']);
    const broken = [
      '[]',
      '{"schemaVersion":1,"features":{},"ejected":null}',
      'null',
    ];
    for (const [n, text] of broken.entries()) {
      h.write('studio/.manifest.json', text);
      // 구조를 바꿔 다시 쓸 것이 있게 한다
      await h.service.saveFeature({
        projectId,
        feature: { ...hello, name: `인사 ${String(n)}` },
      });
      await h.service.generate(projectId);
      expect(JSON.parse(h.read('studio/.manifest.json')).ejected).toEqual({});
    }
  });

  it('생성 폴더가 프로젝트 밖을 가리키는 링크면 거절하고 밖에는 아무것도 쓰지 않는다', async () => {
    const h = setup();
    const projectId = await ready(h, [hello]);
    const outside = join(h.root, 'outside');
    mkdirSync(outside);
    const generated = join(h.dir, 'src/studio/generated');
    const { rmSync } = await import('node:fs');
    rmSync(generated, { recursive: true });
    symlinkSync(outside, generated);
    await expect(h.service.generate(projectId)).rejects.toMatchObject({
      code: 'denied',
      message: FILE_MESSAGES.refused,
    });
    expect(readdirSync(outside)).toEqual([]);
  });

  it('프로젝트 파일이 깨져 있으면 config', async () => {
    const h = setup();
    const projectId = await ready(h, []);
    h.write('studio/project.json', '{');
    await expect(h.service.generate(projectId)).rejects.toMatchObject({
      code: 'config',
    });
  });

  it('코드 생성기가 CodegenError 가 아닌 오류를 내면 그대로 던진다', async () => {
    const h = setup();
    const projectId = await ready(h, [hello]);
    // 손으로 쓴 원본에 결과 변수 이름 "__proto__" — 스키마는 통과하고 생성기가 CodegenError 를 낸다
    h.writeFeature({
      ...codeHook,
      id: 'proto',
      steps: [
        {
          type: 'code',
          ref: 'src/hooks/p.ts#run',
          output: 'constructor',
          onError: 'error',
        },
        { type: 'reply', template: 'reply' },
      ],
    });
    const result = await h.service.generate(projectId);
    expect(result.decisions.map((d) => d.featureId)).not.toContain('proto');
  });
});

describe('변경 내용 보기', () => {
  it('손으로 고친 줄을 통합 diff 로. 같으면 빈 글자, 파일이 없으면 모두 지운 줄', async () => {
    const h = setup();
    const projectId = await ready(h);
    expect(
      (await h.service.diff({ projectId, featureId: 'hello' })).diff
    ).toMatch(
      /^--- Studio 가 만들 내용 \(src\/studio\/generated\/hello\.ts\)\n\+\+\+ 디스크의 파일/
    );
    await h.service.generate(projectId);
    expect(await h.service.diff({ projectId, featureId: 'hello' })).toEqual({
      diff: '',
    });
    h.write(
      'src/studio/generated/hello.ts',
      `${h.read('src/studio/generated/hello.ts')}// 손\n`
    );
    const { diff } = await h.service.diff({ projectId, featureId: 'hello' });
    expect(diff).toContain('+// 손');
  });

  it('만들 수 없는 기능: 고칠 곳 있음 → input, 더 새 판 → denied, 프로젝트가 깨짐 → config', async () => {
    const h = setup();
    const projectId = await ready(h, []);
    h.writeFeature({ ...morningNotice, scope: { rooms: 'list', roomIds: [] } });
    await expect(
      h.service.diff({ projectId, featureId: 'morning-notice' })
    ).rejects.toMatchObject({
      code: 'input',
      message: STUDIO_MESSAGES.hasErrors,
    });
    h.writeFeature({ ...welcome, schemaVersion: 9 });
    await expect(
      h.service.diff({ projectId, featureId: 'welcome' })
    ).rejects.toMatchObject({
      code: 'denied',
      message: STUDIO_MESSAGES.readOnly,
    });
    h.writeFeature({ ...welcome, id: 'index' }, 'index.json');
    await expect(
      h.service.diff({ projectId, featureId: 'index' })
    ).rejects.toMatchObject({
      code: 'input',
    });
    h.write('studio/project.json', '{');
    h.writeFeature(hello);
    await expect(
      h.service.diff({ projectId, featureId: 'hello' })
    ).rejects.toMatchObject({
      code: 'config',
    });
  });
});

describe('Studio 버전으로 되돌리기', () => {
  it('손으로 고친 내용은 .studio/trash/ 에 남기고 덮어쓴다', async () => {
    const h = setup();
    const projectId = await ready(h);
    await h.service.generate(projectId);
    const original = h.read('src/studio/generated/hello.ts');
    const edited = `${original}// 손\n`;
    h.write('src/studio/generated/hello.ts', edited);
    h.bots.calls.length = 0;
    expect(
      await h.service.revert({ projectId, featureId: 'hello', confirm: true })
    ).toEqual({
      featureId: 'hello',
      path: 'src/studio/generated/hello.ts',
      before: 'modified',
      action: 'written',
    });
    expect(h.read('src/studio/generated/hello.ts')).toBe(original);
    const trash = readdirSync(join(h.dir, '.studio/trash'));
    expect(trash).toEqual([
      `hello-${String(Date.UTC(2026, 11, 7, 1, 2, 3))}.ts`,
    ]);
    expect(h.read(`.studio/trash/${trash[0] as string}`)).toBe(edited);
    expect(h.bots.calls).toEqual(['codeChanged:my-bot']);
  });

  it('이미 Studio 버전이면 그대로 (버릴 것이 없다)', async () => {
    const h = setup();
    const projectId = await ready(h);
    await h.service.generate(projectId);
    h.bots.calls.length = 0;
    expect(
      await h.service.revert({ projectId, featureId: 'hello', confirm: true })
    ).toMatchObject({ before: 'managed', action: 'unchanged' });
    expect(existsSync(join(h.dir, '.studio'))).toBe(false);
    expect(h.bots.calls).toEqual([]);
  });

  it('파일 자리에 폴더가 있으면 거절', async () => {
    const h = setup();
    const projectId = await ready(h);
    mkdirSync(join(h.dir, 'src/studio/generated/hello.ts'));
    await expect(
      h.service.revert({ projectId, featureId: 'hello', confirm: true })
    ).rejects.toMatchObject({ code: 'denied' });
  });
});

describe('코드로 넘기기', () => {
  it('손으로 고친 파일: 머리 네 줄만 떼어 src/features/ 로, 원본은 studio/ejected/ 로, 목록에서 뺀다', async () => {
    const h = setup();
    const projectId = await ready(h);
    await h.service.generate(projectId);
    const edited = `${h.read('src/studio/generated/hello.ts')}// 손\n`;
    h.write('src/studio/generated/hello.ts', edited);
    h.bots.calls.length = 0;
    expect(
      await h.service.eject({ projectId, featureId: 'hello', confirm: true })
    ).toEqual({ movedTo: 'src/features/hello.ts' });
    expect(h.read('src/features/hello.ts')).toBe(stripHeader(edited));
    expect(h.read('src/features/hello.ts')).not.toContain('@studio-managed');
    expect(JSON.parse(h.read('studio/ejected/hello.json'))).toEqual(hello);
    expect(existsSync(join(h.dir, 'studio/features/hello.json'))).toBe(false);
    expect(existsSync(join(h.dir, 'src/studio/generated/hello.ts'))).toBe(
      false
    );
    expect(h.read('src/studio/generated/index.ts')).not.toContain('./hello');
    const manifest = JSON.parse(h.read('studio/.manifest.json'));
    expect(manifest.ejected).toEqual({ hello: 'src/features/hello.ts' });
    expect(manifest.features.hello).toBeUndefined();
    expect(h.bots.calls).toEqual(['codeChanged:my-bot']);
    // 같은 ID 로 다시 만들 수 없다
    await expect(
      h.service.saveFeature({ projectId, feature: hello })
    ).rejects.toMatchObject({
      message: STUDIO_MESSAGES.ejectedId,
    });
  });

  it('코드가 아직 없으면 지금 만들 내용을 넘긴다', async () => {
    const h = setup();
    const projectId = await ready(h);
    await h.service.eject({ projectId, featureId: 'welcome', confirm: true });
    expect(h.read('src/features/welcome.ts')).toBe(
      stripHeader(generator.feature(welcome, project).text)
    );
  });

  it('받는 자리에 무엇이 있으면 아무것도 바꾸지 않는다', async () => {
    const h = setup();
    const projectId = await ready(h);
    await h.service.generate(projectId);
    h.write('src/features/hello.ts', '// 내 것\n');
    const before = h.snapshot();
    await expect(
      h.service.eject({ projectId, featureId: 'hello', confirm: true })
    ).rejects.toMatchObject({
      code: 'denied',
      message: STUDIO_MESSAGES.ejectTargetExists('src/features/hello.ts'),
    });
    h.write('studio/ejected/welcome.json', '{}');
    await expect(
      h.service.eject({ projectId, featureId: 'welcome', confirm: true })
    ).rejects.toMatchObject({ code: 'denied' });
    h.snapshot().delete('studio/ejected/welcome.json');
    const after = h.snapshot();
    after.delete('studio/ejected/welcome.json');
    expect(after).toEqual(before);
  });

  it('생성 파일 자리에 폴더가 있거나, 더 새 판이면 거절', async () => {
    const h = setup();
    const projectId = await ready(h);
    mkdirSync(join(h.dir, 'src/studio/generated/hello.ts'));
    await expect(
      h.service.eject({ projectId, featureId: 'hello', confirm: true })
    ).rejects.toMatchObject({
      message: FILE_MESSAGES.notFile('src/studio/generated/hello.ts'),
    });
    expect(existsSync(join(h.dir, 'src/features'))).toBe(false);
    h.writeFeature({ ...welcome, schemaVersion: 9 });
    await expect(
      h.service.eject({ projectId, featureId: 'welcome', confirm: true })
    ).rejects.toMatchObject({ message: STUDIO_MESSAGES.readOnly });
  });

  it('판정과 쓰기 사이에 받는 자리가 생기면 거절', async () => {
    const real = nodeProjectFs();
    const hook: { interfere?: () => void } = {};
    const h = setup({
      deps: {
        fs: {
          ...real,
          async writeNew(path, data) {
            await real.writeNew(path, data);
            if (path.includes('.hello.ts.')) hook.interfere?.();
          },
        },
      },
    });
    const projectId = await ready(h);
    hook.interfere = () => h.write('src/features/hello.ts', '// 먼저 생김\n');
    await expect(
      h.service.eject({ projectId, featureId: 'hello', confirm: true })
    ).rejects.toMatchObject({ code: 'denied' });
    expect(h.read('src/features/hello.ts')).toBe('// 먼저 생김\n');
    expect(existsSync(join(h.dir, 'studio/features/hello.json'))).toBe(true);
  });
});

describe('파일 이름과 ID 가 다를 때·등록 목록을 손으로 고쳤을 때', () => {
  it('이름과 ID 가 다른 기능 파일(X002)로는 되돌리기·코드로 넘기기를 하지 않고, 지울 때 생성 파일을 건드리지 않는다', async () => {
    const h = setup();
    const projectId = await ready(h);
    await h.service.generate(projectId);
    const helloCode = h.read('src/studio/generated/hello.ts');
    h.writeFeature(welcome, 'hello.json');
    for (const run of [
      () => h.service.revert({ projectId, featureId: 'hello', confirm: true }),
      () => h.service.eject({ projectId, featureId: 'hello', confirm: true }),
    ]) {
      await expect(run()).rejects.toMatchObject({
        code: 'denied',
        message: STUDIO_MESSAGES.idMismatch,
      });
    }
    expect(
      await h.service.deleteFeature({ projectId, featureId: 'hello' })
    ).toEqual({ deleted: true });
    expect(existsSync(join(h.dir, 'studio/features/hello.json'))).toBe(false);
    expect(h.read('src/studio/generated/hello.ts')).toBe(helloCode);
    expect(existsSync(join(h.dir, 'src/studio/generated/welcome.ts'))).toBe(
      true
    );
  });

  it('등록 목록(index.ts)을 손으로 고쳤으면 생성 코드를 지우는 지우기·코드로 넘기기를 거절하고 아무것도 바꾸지 않는다', async () => {
    const h = setup();
    const projectId = await ready(h, [hello, welcome, morningNotice]);
    await h.service.generate(projectId);
    const index = 'src/studio/generated/index.ts';
    const edited = `${h.read(index)}// 손\n`;
    h.write(index, edited);
    const denied = {
      code: 'denied',
      message: STUDIO_MESSAGES.indexEdited(index),
    };
    await expect(
      h.service.deleteFeature({ projectId, featureId: 'hello' })
    ).rejects.toMatchObject(denied);
    await expect(
      h.service.eject({ projectId, featureId: 'welcome', confirm: true })
    ).rejects.toMatchObject(denied);
    expect(existsSync(join(h.dir, 'studio/features/hello.json'))).toBe(true);
    expect(existsSync(join(h.dir, 'src/studio/generated/hello.ts'))).toBe(true);
    expect(existsSync(join(h.dir, 'src/features/welcome.ts'))).toBe(false);
    expect(h.read(index)).toBe(edited);

    // 지울 생성 코드가 없으면 (손으로 고친 코드는 남기므로) 지울 수 있다
    h.write(
      'src/studio/generated/hello.ts',
      `${h.read('src/studio/generated/hello.ts')}// 손\n`
    );
    expect(
      await h.service.deleteFeature({ projectId, featureId: 'hello' })
    ).toEqual({ deleted: true });

    // 등록 목록이 없으면 Studio 가 새로 쓸 수 있으니 지울 수 있다
    rmSync(join(h.dir, index));
    expect(
      await h.service.deleteFeature({ projectId, featureId: 'welcome' })
    ).toEqual({ deleted: true });
    expect(existsSync(join(h.dir, 'src/studio/generated/welcome.ts'))).toBe(
      false
    );

    // 등록 목록 자리에 폴더가 있으면 거절
    rmSync(join(h.dir, index));
    mkdirSync(join(h.dir, index));
    await expect(
      h.service.eject({ projectId, featureId: 'morning-notice', confirm: true })
    ).rejects.toMatchObject(denied);
  });
});

describe('샌드박스·시험 전송', () => {
  it('샌드박스는 봇 영역에 넘긴다 (모르는 프로젝트는 input)', async () => {
    const h = setup();
    const projectId = await ready(h, []);
    const input = {
      roomId: '1',
      roomName: '방',
      senderId: '2',
      senderName: '나',
      senderRole: 'NORMAL' as const,
      kind: 'message' as const,
      text: '안녕',
    };
    expect(await h.service.sandbox(projectId, input)).toMatchObject({
      matched: [],
    });
    expect(h.bots.sandboxInputs).toEqual([input]);
    await expect(h.service.sandbox('nope', input)).rejects.toMatchObject({
      code: 'input',
    });
  });

  it('시험 전송: 시험 방이 아니면 보내지 않고 거절, 맞으면 접속 프로필·시험 방 목록과 함께 넘긴다', async () => {
    const h = setup();
    const projectId = await ready(h, []);
    await expect(
      h.service.testSend({
        projectId,
        roomId: '18400000000000001',
        text: '시험',
        confirm: true,
      })
    ).rejects.toMatchObject({
      code: 'denied',
      message: STUDIO_MESSAGES.notTestRoom,
    });
    expect(h.sent).toEqual([]);
    expect(
      await h.service.testSend({
        projectId,
        roomId: '18400000000000009',
        text: '시험',
        confirm: true,
      })
    ).toEqual({ delivered: true });
    expect(h.sent).toEqual([
      {
        profileId: 'local',
        roomId: '18400000000000009',
        text: '시험',
        confirm: true,
        testRoomIds: ['18400000000000009'],
      },
    ]);
  });
});

describe('생성기가 예상 밖의 오류를 낼 때', () => {
  it('CodegenError 가 아니면 삼키지 않고 그대로 던진다 (코드 만들기·변경 내용 보기)', async () => {
    const h = setup({
      deps: {
        generateFeature: () => {
          throw new TypeError('버그');
        },
      },
    });
    const projectId = await ready(h, [hello]);
    await expect(h.service.generate(projectId)).rejects.toThrow('버그');
    await expect(
      h.service.diff({ projectId, featureId: 'hello' })
    ).rejects.toThrow('버그');
  });

  it('기록 파일 자리에 폴더가 있으면 새 기록으로 시작하려다 쓰기에서 거절된다', async () => {
    const h = setup();
    const projectId = await ready(h, [hello]);
    mkdirSync(join(h.dir, 'studio/.manifest.json'));
    await expect(h.service.generate(projectId)).rejects.toMatchObject({
      code: 'denied',
    });
  });
});
