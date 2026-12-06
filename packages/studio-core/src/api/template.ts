// 문구 템플릿: 변수 `{nickname}`, 경로 `{result.items.0.score}`, 서식 `{x|number}`.
// 식을 계산하는 언어가 아니다 — 변수 꺼내기와 정해진 서식만 있다 (docs/STUDIO.md "문구와 변수").
// 화면(미리보기)과 런타임(실제 실행)이 같은 구현을 쓴다. 구현은 docs/WORK-BREAKDOWN.md WP-04.

/** 서식 이름. 인자는 `{x|date:"YYYY년 M월 D일 H시"}` 처럼 콜론 뒤에 */
export const FILTERS = [
  'number', // 천 단위 구분: 12345 → 12,345
  'percent', // 백분율, 인자 = 소수 자릿수: 0.153|percent:1 → 15.3%
  'mask', // 이름 가리기: 홍길동 → 홍*동
  'date', // 날짜, 인자 = 모양. 기본 "YYYY년 M월 D일 H시" (연도 포함)
  'ago', // 지난 시간: 3분 전
  'length', // 목록·문자열 길이
  'default', // 값이 없을 때 대신 쓸 글자
] as const;
export type FilterName = (typeof FILTERS)[number];

/** 어느 트리거에서나 쓸 수 있는 변수 */
export const COMMON_VARS = [
  'room', // 방 이름
  'now', // 지금 시각 (date·ago 서식과 함께)
  '전체보기', // 뒤 내용을 "전체보기"로 접는 보이지 않는 글자
  'config', // 프로젝트 상수: {config.이름}
] as const;

/** 사람이 보낸 메시지가 있는 트리거(command, keyword, join, leave)에서만 */
export const SENDER_VARS = ['nickname', 'nickname_masked'] as const;

/** command 트리거에서만 */
export const COMMAND_VARS = ['command', 'args'] as const;

export type TemplatePart =
  | { kind: 'text'; text: string }
  | {
      kind: 'var';
      /** 점으로 나눈 경로: ['result', 'items', '0', 'score'] */
      path: string[];
      filters: { name: FilterName; arg?: string }[];
      /** 원문에서의 위치 (오류 표시·자동완성용) */
      start: number;
      end: number;
    };

export interface TemplateError {
  start: number;
  end: number;
  message: string;
}

export interface TemplateEngine {
  parse(text: string): { parts: TemplatePart[]; errors: TemplateError[] };
  /** 값이 없는 변수는 빈 글자가 된다 (default 서식으로 바꿀 수 있다). 던지지 않는다 */
  render(
    text: string,
    vars: Readonly<Record<string, unknown>>,
    now: Date
  ): string;
}
