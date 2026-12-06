// 설정과 비밀값. 비밀값(접속 토큰 등)은 설정 파일·프로젝트 파일에 값으로 적지 않고 이름으로만 가리킨다.

/** 설정 폴더: IRIS_BOX_HOME 이 있으면 그것, 없으면 홈 폴더 아래 .iris-box */
export const DEFAULT_HOME_DIRNAME = '.iris-box';

/** ~/.iris-box/.env 의 키 (지금 CLI 가 쓰는 값 그대로) */
export const ENV_KEYS = [
  'IRIS_BOX_IMAGE',
  'IRIS_BOX_NAME',
  'IRIS_BOX_BIND',
  'IRIS_BOX_PORT',
  'IRIS_BOX_MEMORY',
  'IRIS_TOKEN',
] as const;
export type EnvKey = (typeof ENV_KEYS)[number];
export type EnvConfig = Partial<Record<EnvKey, string>>;

/**
 * Iris(-EX) 접속 정보. Studio 프로젝트는 이 프로필을 id 로만 가리킨다 (studio/project.json 의 connection.profile).
 * 토큰 값은 여기에 없다 — SecretStore 에서 tokenSecret 이름으로 읽는다.
 */
export interface ConnectionProfile {
  id: string;
  name: string;
  /** local: 이 앱이 띄운 인스턴스, remote: 다른 곳의 Iris(-EX) */
  kind: 'local' | 'remote';
  url: string;
  tlsFingerprint?: string;
  tokenSecret: string;
}

/**
 * 비밀값 저장소. 데스크톱은 OS 키체인(Electron safeStorage)으로, CLI 는 0600 파일로 구현한다.
 * 값은 로그·오류 메시지·화면(renderer)·MCP 결과에 넣지 않는다.
 */
export interface SecretStore {
  get(name: string): Promise<string | undefined>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
  /** 이름만 돌려준다 */
  list(): Promise<string[]>;
}
