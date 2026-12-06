// 코드 생성의 모양 (docs/STUDIO.md "코드 생성"). 구현은 docs/WORK-BREAKDOWN.md WP-05.
// 생성기는 순수 함수다: 파일을 읽거나 쓰지 않고, 무엇을 써야 하는지만 돌려준다.
import type { ManagedState } from './managed.ts';
import type { Feature, Project } from './model.ts';

/** 생성 코드의 모양이 바뀌면 올린다. studio/project.json 의 generator.version 에 적힌다 */
export const GENERATOR_VERSION = '1.0.0';

/** 생성 코드가 import 하는 패키지 */
export const GENERATED_IMPORTS = {
  nodeIris: '@delivery-junior/node-iris',
  runtime: '@iris-box/studio-runtime',
} as const;

export interface GeneratedFile {
  /** 프로젝트 폴더 기준 경로 */
  path: string;
  /** 머리 주석(해시 포함)까지 든 전체 글자 */
  text: string;
  featureId: string;
  sourceHash: string;
  bodyHash: string;
}

export interface CodeGenerator {
  /**
   * 기능의 "구조" 부분만 뽑아 해시한다. 문구·방 목록·한도 값 같은 "내용"은 들어가지 않으므로
   * 내용만 바꾸면 해시가 같고 다시 만들 필요가 없다 (docs/STUDIO.md 의 구조/내용 표).
   */
  sourceHash(feature: Feature, project: Project): string;
  feature(feature: Feature, project: Project): GeneratedFile;
  /** src/studio/generated/index.ts — 등록할 컨트롤러 목록 */
  index(featureIds: readonly string[]): { path: string; text: string };
}

/** 한 번의 "코드 만들기"에서 파일마다 무엇을 했는지 */
export interface WriteDecision {
  featureId: string;
  path: string;
  before: ManagedState;
  action:
    | 'written' // 새로 쓰거나 덮어씀 (managed·stale·missing 일 때만)
    | 'unchanged' // 글자가 같아 건드리지 않음
    | 'skipped'; // 손으로 고친 파일이라 건드리지 않음
}

export interface GenerationReport {
  decisions: WriteDecision[];
  /** 봇을 다시 시작해야 반영되는지 */
  restartRequired: boolean;
}
