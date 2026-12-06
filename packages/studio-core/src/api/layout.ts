// Studio 가 다루는 봇 프로젝트의 파일 배치 (docs/STUDIO.md "만들어지는 프로젝트").
// 경로는 프로젝트 폴더 기준이며 항상 '/' 로 적는다. 생성기·백엔드·런타임이 같은 값을 쓴다.
import { PATTERNS } from './model.ts';

export const PROJECT_FILE = 'studio/project.json';
export const ROOMS_FILE = 'studio/rooms.json';
export const MANIFEST_FILE = 'studio/.manifest.json';
export const FEATURES_DIR = 'studio/features';
export const EJECTED_DIR = 'studio/ejected';
/** Studio 가 만드는 코드. 이 폴더 밖의 src/ 는 사람의 것이며 Studio 는 읽지도 쓰지도 않는다 */
export const GENERATED_DIR = 'src/studio/generated';
export const GENERATED_INDEX = 'src/studio/generated/index.ts';
/** 코드 함수(혼합형) 스텁을 처음 한 번만 만드는 곳. 만든 뒤에는 사람의 것 */
export const HOOKS_DIR = 'src/hooks';
/** eject 한 기능이 옮겨 가는 곳 */
export const USER_FEATURES_DIR = 'src/features';
/** 실행 중 상태(횟수 제한 기록 등). git 에 넣지 않는다 */
export const STATE_DIR = '.studio';

const FEATURE_ID = new RegExp(PATTERNS.featureId);

export function isFeatureId(value: string): boolean {
  return FEATURE_ID.test(value);
}

function checked(featureId: string): string {
  if (!isFeatureId(featureId)) {
    throw new RangeError(`기능 ID 로 쓸 수 없는 값입니다: ${featureId}`);
  }
  return featureId;
}

export function featureFile(featureId: string): string {
  return `${FEATURES_DIR}/${checked(featureId)}.json`;
}

export function generatedFile(featureId: string): string {
  return `${GENERATED_DIR}/${checked(featureId)}.ts`;
}

/** 생성되는 컨트롤러 클래스 이름: lookup-score → Studio_lookup_score */
export function controllerClassName(featureId: string): string {
  return `Studio_${checked(featureId).replaceAll('-', '_')}`;
}

/** node-iris @Schedule 의 ID: studio:<기능 ID> */
export function scheduleId(featureId: string): string {
  return `studio:${checked(featureId)}`;
}
