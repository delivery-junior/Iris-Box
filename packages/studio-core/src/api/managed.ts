// Studio 가 만든 파일과 사람이 고친 파일의 경계 (docs/STUDIO.md "손수정 감지").
// 약속: 손으로 고친 파일은 절대 덮어쓰지 않고, 손으로 쓴 코드는 해석하지 않는다.
// 여기에는 형과 상수만 있다. 구현은 docs/WORK-BREAKDOWN.md WP-05.

/** 생성 파일 맨 위 주석 줄의 표식. 이 줄들은 해시 계산에서 뺀다 */
export const HEADER = {
  managed: '// @studio-managed v1',
  feature: '// @studio-feature ',
  source: '// @studio-source sha256:',
  hash: '// @studio-hash sha256:',
} as const;

export const HEADER_NOTICE =
  'Iris-Box Studio 가 만든 파일입니다. 직접 고치면 Studio 는 이 기능을 "GUI 로 읽을 수 없습니다" 로 표시하고 다시 덮어쓰지 않습니다.';

/** 해시가 무시하는 차이. 이 밖의 차이는 모두 "직접 수정됨" 이다 */
export const IGNORED_DIFFERENCES = [
  'whitespace', // 공백·들여쓰기·줄바꿈(CRLF 포함)·BOM. 단 return/throw/break/continue/yield/async 바로 뒤의 줄바꿈은 뜻이 달라지므로 차이로 본다
  'quote-style', // 안에 따옴표·역슬래시가 없는 문자열의 따옴표 종류 ('a' ↔ "a")
  'trailing-comma', // 닫는 괄호 바로 앞의 쉼표 하나 (값 뒤에 있을 때만)
] as const;

export const MANAGED_STATES = [
  'managed', // 생성한 그대로이고 원본(JSON)과도 맞는다 → GUI 로 편집
  'stale', // 생성한 그대로지만 원본의 구조가 바뀌었다 → 다시 만들면 된다 (덮어써도 안전)
  'missing', // 원본은 있는데 생성 파일이 없다 → 다시 만들기 제안
  'modified', // 표식은 있는데 해시가 다르다 → "GUI 로 읽을 수 없습니다"
  'unmarked', // 생성 파일 자리에 표식 없는 파일이 있다 → modified 와 같게 다룬다
  'unsupported', // 원본의 schemaVersion 이 이 Studio 보다 높다 → 읽기 전용
] as const;
export type ManagedState = (typeof MANAGED_STATES)[number];

/** 덮어써도 되는 상태는 이 셋뿐이다 */
export const WRITABLE_STATES = [
  'managed',
  'stale',
  'missing',
] as const satisfies readonly ManagedState[];

export interface ManagedHeader {
  version: 1;
  featureId: string;
  /** 생성 당시 원본 구조의 해시 (소문자 16진수 64자) */
  sourceHash: string;
  /** 생성 당시 본문의 정규화 해시 */
  bodyHash: string;
}

export interface ManagedInspection {
  featureId: string;
  /** 프로젝트 폴더 기준 경로 */
  file: string;
  state: ManagedState;
  header?: ManagedHeader;
  /** 지금 파일 본문의 정규화 해시 (파일이 있을 때) */
  currentBodyHash?: string;
}

export interface ManifestEntry {
  file: string;
  sourceHash: string;
  bodyHash: string;
  generatorVersion: string;
  /** ISO 8601 */
  generatedAt: string;
}

/** studio/.manifest.json — 편의용 기록이다. 판정은 항상 파일 머리의 해시로 한다 (이 파일이 없어도 판정할 수 있다) */
export interface Manifest {
  schemaVersion: 1;
  features: Record<string, ManifestEntry>;
  /** eject 한 기능: 기능 ID → 옮겨 간 파일 */
  ejected: Record<string, string>;
}

export interface ManagedFiles {
  /** 본문(머리 주석 제외)의 정규화 해시 */
  bodyHash(text: string): string;
  /** 파일 머리를 읽는다. 표식이 없거나 모양이 틀리면 null */
  readHeader(text: string): ManagedHeader | null;
  /** 생성 파일의 현재 글자와 원본 구조 해시로 상태를 판정한다. text 가 null 이면 파일 없음 */
  inspect(
    featureId: string,
    text: string | null,
    currentSourceHash: string
  ): ManagedInspection;
}
