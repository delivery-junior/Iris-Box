// NestJS 주입 토큰. 생성자 인자에는 항상 @Inject(토큰) 을 적는다 — 형 정보로 주입하지 않는다
// (emitDecoratorMetadata 에 기대지 않으므로 어떤 변환기로 빌드·테스트해도 같은 결과가 나온다).
export const TOKENS = {
  /** @iris-box/core 의 System (자식 프로세스·네트워크·파일) */
  system: Symbol('iris-box.system'),
  /** @iris-box/core 의 ProcessHost (오래 사는 자식 프로세스) */
  processHost: Symbol('iris-box.processHost'),
  /** @iris-box/core 의 SecretStore. 데스크톱은 main 프로세스의 safeStorage 로 구현해 넘긴다 */
  secrets: Symbol('iris-box.secrets'),
  /** 앱 데이터 폴더 등 실행 환경 (BackendEnvironment) */
  environment: Symbol('iris-box.environment'),
  /** 지금 시각. 테스트에서 바꾼다 */
  clock: Symbol('iris-box.clock'),
} as const;
