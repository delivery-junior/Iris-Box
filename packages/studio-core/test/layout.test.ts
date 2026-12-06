import { describe, expect, it } from 'vitest';
import {
  BOT_ENV,
  FEATURES_DIR,
  FILTERS,
  GENERATED_DIR,
  GENERATED_IMPORTS,
  GENERATED_INDEX,
  GENERATOR_VERSION,
  HEADER,
  HEADER_NOTICE,
  IGNORED_DIFFERENCES,
  ISSUE_CODES,
  MANAGED_STATES,
  MANIFEST_FILE,
  PROJECT_FILE,
  ROOMS_FILE,
  WRITABLE_STATES,
  controllerClassName,
  featureFile,
  generatedFile,
  isFeatureId,
  scheduleId,
} from '@iris-box/studio-core';

describe('프로젝트 파일 배치', () => {
  it('기능 ID 에서 경로·이름을 만든다', () => {
    expect(featureFile('lookup-score')).toBe(
      'studio/features/lookup-score.json'
    );
    expect(generatedFile('lookup-score')).toBe(
      'src/studio/generated/lookup-score.ts'
    );
    expect(controllerClassName('lookup-score')).toBe('Studio_lookup_score');
    expect(scheduleId('morning-notice')).toBe('studio:morning-notice');
  });

  it('경로를 벗어나는 ID 는 받지 않는다', () => {
    expect(isFeatureId('hello')).toBe(true);
    for (const bad of ['../x', 'a/b', 'A', '', '1abc', 'a'.repeat(41), 'a.b']) {
      expect(isFeatureId(bad)).toBe(false);
      expect(() => generatedFile(bad)).toThrow(RangeError);
      expect(() => featureFile(bad)).toThrow(RangeError);
      expect(() => controllerClassName(bad)).toThrow(RangeError);
      expect(() => scheduleId(bad)).toThrow(RangeError);
    }
  });

  it('Studio 가 쓰는 곳은 studio/ 와 src/studio/generated/ 뿐이다', () => {
    expect(PROJECT_FILE).toBe('studio/project.json');
    expect(ROOMS_FILE).toBe('studio/rooms.json');
    expect(MANIFEST_FILE).toBe('studio/.manifest.json');
    expect(FEATURES_DIR).toBe('studio/features');
    expect(GENERATED_DIR).toBe('src/studio/generated');
    expect(GENERATED_INDEX.startsWith(`${GENERATED_DIR}/`)).toBe(true);
  });
});

describe('손수정 감지 상수', () => {
  it('덮어써도 되는 상태는 managed, stale, missing 뿐이다', () => {
    expect(WRITABLE_STATES).toEqual(['managed', 'stale', 'missing']);
    for (const state of ['modified', 'unmarked', 'unsupported'] as const) {
      expect(MANAGED_STATES).toContain(state);
      expect((WRITABLE_STATES as readonly string[]).includes(state)).toBe(
        false
      );
    }
  });

  it('머리 주석 표식은 모두 주석 줄이다', () => {
    for (const marker of Object.values(HEADER)) {
      expect(marker.startsWith('// @studio-')).toBe(true);
    }
    expect(HEADER_NOTICE).toContain('GUI 로 읽을 수 없습니다');
    expect(IGNORED_DIFFERENCES).toEqual([
      'whitespace',
      'quote-style',
      'trailing-comma',
    ]);
  });
});

describe('그 밖의 약속', () => {
  it('오류 번호·서식 이름은 겹치지 않는다', () => {
    expect(new Set(ISSUE_CODES).size).toBe(ISSUE_CODES.length);
    expect(new Set(FILTERS).size).toBe(FILTERS.length);
    expect(FILTERS).toContain('mask');
  });

  it('생성 코드는 node-iris 와 런타임만 import 한다', () => {
    expect(GENERATED_IMPORTS).toEqual({
      nodeIris: '@delivery-junior/node-iris',
      runtime: '@iris-box/studio-runtime',
    });
    expect(GENERATOR_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(BOT_ENV.managed).toBe('IRIS_BOX_STUDIO');
  });
});
