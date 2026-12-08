// @iris-box/backend — NestJS 백엔드. core 와 studio-core 를 모듈로 감싸고, 계약(@iris-box/contract)의 메서드를 처리한다.
// Electron 을 import 하지 않는다: 데스크톱 앱의 utilityProcess 에서도, CLI 가 띄운 headless 프로세스에서도 같은 코드가 돈다.
export * from './api/backend.ts';
export * from './api/tokens.ts';
export * from './create-backend.ts';
export type { BackendActivity } from './activity.ts';
export {
  FOUNDATION,
  type Foundation,
  type ProjectDirectory,
} from './foundation.ts';
// 설정 폴더의 파일. 데스크톱의 backend-host 가 createBackend 의 files 와 Studio 프로젝트 표(ProjectRegistry)에 같은 것을 넘긴다
export { nodeFiles, type BackendFiles } from './config/files.ts';
// 데스크톱의 backend-host 가 main 의 safeStorage 로 가는 통로를 만들 때 쓴다
export { channelSecretStore, type SecretRequest } from './secrets/index.ts';
