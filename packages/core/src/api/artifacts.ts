// 처음 실행할 때 내려받는 것들(QEMU, 게스트 이미지, scrcpy, Iris-EX APK)의 목록과 무결성 검사.
// 앱에 함께 넣지 않고 내려받는 이유(크기, 라이선스)는 docs/ARCHITECTURE.md "묶는 것과 내려받는 것" 에 있다.
// 카카오톡 APK 는 이 목록에 넣지 않는다 — 사용자가 직접 받은 파일만 설치한다.

export const ARTIFACT_IDS = [
  'qemu',
  'guest-image',
  'scrcpy',
  'iris-ex-apk',
] as const;
export type ArtifactId = (typeof ARTIFACT_IDS)[number];

export interface ArtifactSpec {
  id: ArtifactId;
  version: string;
  platform: NodeJS.Platform | 'any';
  arch: string | 'any';
  /** https 주소만 */
  url: string;
  /** 소문자 16진수 64자. 다르면 설치하지 않고 지운다 */
  sha256: string;
  bytes: number;
  /** SPDX 식별자 */
  license: string;
  /** 소스·고지문을 볼 수 있는 주소 (GPL 등) */
  sourceUrl: string;
  /** 사용자에게 보일 라이선스·소스 고지 (짧게). 화면과 CLI 가 받기 전에 보여 준다 */
  notice: string;
}

export interface ArtifactState {
  id: ArtifactId;
  installed: boolean;
  version?: string;
  path?: string;
}

export interface ArtifactStore {
  /** 이 컴퓨터에 필요한 것만 */
  required(): ArtifactSpec[];
  state(id: ArtifactId): Promise<ArtifactState>;
  /** 내려받아 sha256 을 확인한 뒤에만 설치 위치로 옮긴다 */
  install(
    spec: ArtifactSpec,
    onProgress?: (receivedBytes: number, totalBytes: number) => void,
    signal?: AbortSignal
  ): Promise<ArtifactState>;
  remove(id: ArtifactId): Promise<void>;
}
