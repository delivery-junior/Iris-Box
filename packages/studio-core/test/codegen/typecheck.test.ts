// 생성 결과가 Studio 없이 도는 평범한 node-iris 프로젝트인지: 실제 node-iris 1.8.3 의 형과 런타임 인터페이스에 대고
// 실제 TypeScript 로 형 검사한다 (docs/WORK-BREAKDOWN.md WP-05 완료 확인).
import { describe, expect, it } from 'vitest';
import {
  createCodeGenerator,
  hookStub,
  scaffoldProject,
} from '@iris-box/studio-core/codegen';
import {
  everyShape,
  project,
  random,
  randomFeature,
  runtimeDeclaration,
  typecheck,
} from './support.ts';

const generator = createCodeGenerator();

/** 새 프로젝트 + 기능들 + 코드 함수 틀 */
function botProject(features = everyShape) {
  const files = new Map(
    scaffoldProject(project, { runtimeVersion: '0.0.1' }).map((file) => [
      file.path,
      file.text,
    ])
  );
  const seen = new Set<string>();
  for (const feature of features) {
    const out = generator.feature(feature, project);
    files.set(out.path, out.text);
    for (const step of JSON.stringify(feature.steps).matchAll(
      /"ref":"([^"]+)"/g
    )) {
      const ref = step[1] as string;
      if (seen.has(ref)) continue;
      seen.add(ref);
      const stub = hookStub(ref);
      // 같은 파일에 함수가 여럿이면 틀을 이어 붙인다 (Studio 는 파일이 없을 때 한 번만 쓰므로 실제로는 사람이 더한다)
      const before = files.get(stub.path);
      files.set(
        stub.path,
        before === undefined
          ? stub.text
          : before +
              stub.text.replace(/^import type .*\n/, '').replace(/^\n/, '')
      );
    }
  }
  const index = generator.index(features.map((feature) => feature.id));
  files.set(index.path, index.text);
  return [...files].map(([path, text]) => ({ path, text }));
}

/**
 * 알고 있는 오류: 배포된 node-iris 1.8.3 에는 Iris-EX 접속 옵션(BotOptions.token · tlsFingerprint)이 아직 없다.
 * node-iris 저장소의 main 에는 있고 CHANGELOG 의 "다음 버전 (미배포)" 에 있다. 새 판이 나와 개발 의존성을 올리면
 * 이 오류가 사라지므로 아래 테스트가 실패한다 — 그때 이 목록을 비우고 NODE_IRIS_VERSION 을 올린다.
 */
const NODE_IRIS_RELEASE_GAP =
  /^src\/app\.ts:\d+ Object literal may only specify known properties, and 'token' does not exist in type 'BotOptions'\.$/;

function expectOnlyKnownGap(errors: string[]): void {
  expect(errors.filter((error) => !NODE_IRIS_RELEASE_GAP.test(error))).toEqual(
    []
  );
  expect(
    errors.filter((error) => NODE_IRIS_RELEASE_GAP.test(error))
  ).toHaveLength(1);
}

describe('생성 결과의 형 검사 (node-iris 1.8.3 + 런타임 인터페이스)', () => {
  it('블록 종류를 모두 쓰는 기능들 + 프로젝트 틀 + 코드 함수 틀이 오류 없이 형 검사를 통과한다 (app.ts 의 알려진 공백 하나 빼고)', () => {
    expectOnlyKnownGap(typecheck(botProject()));
  }, 60_000);

  it('생성 폴더(src/studio/generated)와 코드 함수 틀만 놓고 보면 오류가 하나도 없다', () => {
    const files = botProject().filter(
      (file) =>
        file.path.startsWith('src/studio/') ||
        file.path.startsWith('src/hooks/') ||
        file.path === 'tsconfig.json'
    );
    expect(typecheck(files)).toEqual([]);
  }, 60_000);

  it('난수로 만든 기능 스무 개도 통과한다', () => {
    const next = random(20261207);
    const features = Array.from({ length: 20 }, (_, i) =>
      randomFeature(next, `r${String(i)}`)
    );
    expectOnlyKnownGap(typecheck(botProject(features)));
  }, 60_000);

  it('형 검사가 실제로 검사한다: 틀린 호출과 없는 이름은 오류가 난다', () => {
    const files = botProject();
    const hello = files.find((f) => f.path.endsWith('/hello.ts'));
    if (hello === undefined) throw new Error('hello.ts 가 없습니다');
    hello.text = hello.text
      .replace('F.reply(context,', 'F.reply(null,')
      .replace('OnMessage,', 'OnMessage, NoSuchDecorator,');
    const errors = typecheck(files).join('\n');
    expect(errors).toContain('src/studio/generated/hello.ts');
    expect(errors).toMatch(/null/);
    expect(errors).toMatch(/NoSuchDecorator/);
  }, 60_000);

  it('코드 함수의 모양이 CodeHook 과 다르면 빌드 오류로 드러난다', () => {
    const files = botProject();
    const calc = files.find((f) => f.path === 'src/hooks/calc.ts');
    if (calc === undefined) throw new Error('calc.ts 가 없습니다');
    calc.text = calc.text.replace(
      'export const log: CodeHook = async ({ context, vars, secret }) => {',
      'export const log = async (n: number) => {'
    );
    expect(typecheck(files).join('\n')).toMatch(/src\/studio\/generated/);
  }, 60_000);

  it('런타임의 형 선언은 실제 인터페이스 파일에서 만든다 (code 단계 포함)', () => {
    const declaration = runtimeDeclaration();
    expect(declaration).toContain('code(');
    expect(declaration).toContain(
      'export declare const studio: StudioRuntime;'
    );
  });
});
