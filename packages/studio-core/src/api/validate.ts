// 기능·프로젝트 검증 결과의 모양과 오류 번호. 문구(한국어)와 규칙 전체는 docs/STUDIO.md "검증 규칙".
// 구현은 docs/WORK-BREAKDOWN.md WP-04.
import type { Feature, Project, Rooms } from './model.ts';

/** 스키마 위반은 S, 뜻(의미) 규칙은 F(기능)·P(프로젝트)·X(기능 사이)로 시작한다 */
export const ISSUE_CODES = [
  'S001', // 모양이 스키마와 다름 (필수 항목 없음, 형 다름, 모르는 항목)
  'S002', // schemaVersion 이 이 Studio 보다 높음
  'F001', // steps·guards 가 쓰는 문구 키가 templates 에 없음
  'F002', // 문구의 변수·서식이 잘못됨 (닫히지 않은 중괄호, 모르는 서식)
  'F003', // 문구가 이 트리거에서 쓸 수 없는 변수를 씀
  'F004', // 스케줄·입장·퇴장 트리거에 reply 를 쓸 수 없는 경우 등 트리거와 단계가 맞지 않음
  'F005', // 스케줄 전용 조건(minActivity, skipIfSameAsLast)을 다른 트리거에 씀
  'F006', // scope.rooms 가 list 인데 roomIds 가 비어 있음
  'F007', // 스케줄인데 보낼 방을 정할 수 없음 (enabledByDefault 로는 방 목록을 알 수 없음)
  'F008', // 정규식 키워드가 잘못됐거나 너무 느릴 수 있음
  'F009', // cron 식·시간대가 잘못됨
  'F010', // kakaolink 를 쓰는데 프로젝트에 kakaoLink 설정이 없음
  'F011', // 비밀값 이름이 프로젝트의 secrets 목록에 없음
  'F012', // http 의 url 이 http(s) 가 아니거나 내부 주소를 가리킴 (프로젝트의 network.allowedHosts 에 있는 사설 주소는 예외)
  'F013', // 같은 변수 이름(output)을 두 번 씀 / 정의 전에 씀
  'F014', // 조건(branch)의 연산자와 right 가 맞지 않음
  'F015', // 같은 종류의 조건(가드)이 두 번 있음
  'F016', // stop 뒤에 단계가 더 있음 (실행되지 않음)
  'P001', // testRoomIds·admins 등 프로젝트 값 문제
  'X001', // 명령·키워드 이름이 다른 기능(코드 기능 포함)과 겹침
  'X002', // 기능 ID 가 겹치거나 파일 이름과 다름
] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];

export interface ValidationIssue {
  code: IssueCode;
  /** error 가 하나라도 있으면 저장은 되지만 코드 생성·실행은 하지 않는다 */
  severity: 'error' | 'warning';
  /** JSON Pointer (예: /steps/2/fallback). 기능 전체에 대한 것이면 '' */
  path: string;
  /** 화면에 그대로 보여 줄 한국어 문장 */
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

export interface ProjectSnapshot {
  project: Project;
  rooms: Rooms;
  features: Feature[];
  /** 실행 중인 봇이 보고한 손코드 명령 이름 (없으면 빈 배열) */
  codeCommandNames: string[];
  /**
   * 이 프로젝트의 접속 프로필이 가리키는 Iris(-EX) 의 호스트(이름 또는 IP, URL 의 hostname 모양).
   * 허용 주소 목록에 있어도 http 단계가 여기로는 요청하지 못한다(F012). 접속 주소는 앱 설정에 있으므로
   * 검증을 부르는 쪽(백엔드)이 채운다. 모르면 비워 둔다 — 실행 중인 봇이 `IRIS_URL` 로 한 번 더 막는다
   */
  irisHosts?: string[];
}

export interface Validator {
  /** 파일에서 읽은 값 그대로. 모양부터 본다 */
  feature(input: unknown, context: ProjectSnapshot): ValidationResult;
  project(input: unknown): ValidationResult;
  rooms(input: unknown, context: { featureIds: string[] }): ValidationResult;
}
