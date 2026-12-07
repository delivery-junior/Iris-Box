// 검증 문구 — docs/STUDIO.md 2.4 의 표와 글자가 같다(표의 `…` 도 글자 그대로 넣는다: 화면이 그 부분을 모노 글꼴로 보인다).
// 표가 "{이유}" 로 비워 둔 곳의 이유 문장은 여기에서 정한다. 테스트가 글자를 확인하므로 바꾸면 테스트도 바꾼다.

export type FileKind = 'feature' | 'project' | 'rooms';

const FILE_NAMES: Record<FileKind, string> = {
  feature: '기능',
  project: '프로젝트',
  rooms: '방별 설정',
};

/** 조건(가드)의 화면 이름 (화면 5 의 "조건" 구획) */
export const GUARD_LABELS = {
  role: '역할',
  botAdmin: '봇 관리자만',
  throttle: '횟수 제한',
  dailyQuota: '하루 한도',
  minActivity: '최소 대화 수',
  skipIfSameAsLast: '같은 내용 건너뛰기',
} as const;

/** S001 의 세부 */
export const SCHEMA_DETAILS = {
  required: '필수 항목입니다.',
  string: '텍스트여야 합니다.',
  maxLength: (n: number) => `${n}자 이하여야 합니다.`,
  minLength: (n: number) => `${n}자 이상이어야 합니다.`,
  unknown: '알 수 없는 항목입니다.',
  integer: '정수여야 합니다.',
  number: '숫자여야 합니다.',
  minimum: (n: number) => `${n} 이상이어야 합니다.`,
  maximum: (n: number) => `${n} 이하여야 합니다.`,
  minItems: (n: number) => `${n}개 이상 있어야 합니다.`,
  maxItems: (n: number) => `${n}개 이하여야 합니다.`,
  uniqueItems: '같은 값이 두 번 있습니다.',
  oneOf: '정해진 값 중 하나여야 합니다.',
} as const;

/** F008 · F009 · F012 · P001 의 {이유} */
export const REASONS = {
  regexSyntax: '정규식 문법이 올바르지 않습니다.',
  regexLength: (max: number) => `${max}자를 넘습니다.`,
  regexNested: '반복 안에 반복이 있어 아주 느려질 수 있습니다.',
  cronFields: (n: number) => `칸이 5개여야 합니다(현재 ${n}개).`,
  cronValue: (field: string, value: string) =>
    `${field} 칸의 \`${value}\`를 읽을 수 없습니다.`,
  cronRange: (field: string, min: number, max: number) =>
    `${field} 칸은 ${min}부터 ${max}까지입니다.`,
  timezone: (zone: string) => `시간대 \`${zone}\`를 찾을 수 없습니다.`,
  urlVariableHost: '주소의 앞부분(어느 서버인지)은 변수로 정할 수 없습니다.',
  urlInvalid: '주소를 읽을 수 없습니다.',
  urlScheme: 'http://나 https://로 시작하는 주소여야 합니다.',
  urlCredentials: '주소에 아이디·비밀번호를 포함할 수 없습니다.',
  urlLocal: '이 컴퓨터를 가리킵니다.',
  urlPrivate:
    '사설망 주소입니다. 설정 → 프로젝트 → 허용 주소에 추가해야 사용할 수 있습니다.',
  urlReserved:
    '링크 로컬·멀티캐스트 같은 특수 용도 주소라 허용 주소에 추가해도 사용할 수 없습니다.',
  urlPortNotAllowed: (port: number) =>
    `허용 주소에 이 포트(${port})가 없습니다.`,
  urlIris: 'Iris 주소입니다. 허용 주소에 추가해도 사용할 수 없습니다.',
  hostUnreadable: (host: string) =>
    `호스트 \`${host}\`를 읽을 수 없습니다. 이름, IP, 또는 \`192.168.0.0/24\` 형식으로 입력해 주세요.`,
  hostTooWide: (host: string) =>
    `\`${host}\`는 범위가 너무 넓습니다. IPv4는 /24, IPv6는 /64보다 좁게 입력해 주세요.`,
  hostNotStart: (host: string, start: string) =>
    `\`${host}\`는 범위의 시작 주소가 아닙니다. \`${start}\`으로 입력해 주세요.`,
  hostNotAllowable: (host: string) =>
    `\`${host}\`는 이 컴퓨터나 특수 용도 주소라 허용할 수 없습니다.`,
  hostPublic: (host: string) =>
    `\`${host}\`는 공개 주소라 추가하지 않아도 요청할 수 있습니다.`,
  hostDuplicate: (host: string) =>
    `\`${host}\`가 두 번 있습니다. 포트는 한 줄에 모아 입력해 주세요.`,
  secretMissing: (name: string) =>
    `비밀값 목록에 \`${name}\`이 없습니다. 설정 → 비밀값에서 추가해 주세요.`,
  unknownFeature: (id: string) => `없는 기능 \`${id}\`의 설정입니다.`,
} as const;

/** P001 의 {항목} */
export const PROJECT_ITEMS = {
  timezone: '시간대',
  kakaoLinkKey: '카카오링크 앱 키',
  kakaoLinkOrigin: '카카오링크 도메인',
  allowedHost: '허용 주소',
  room: (id: string) => `방 \`${id}\``,
} as const;

export const MESSAGES = {
  S001: (item: string, detail?: string) =>
    `\`${item}\`의 값이 올바르지 않습니다.` +
    (detail === undefined ? '' : ` ${detail}`),
  S002: (kind: FileKind) =>
    `더 새로운 Studio에서 만든 ${FILE_NAMES[kind]}입니다. 읽을 수만 있습니다. 앱을 최신 버전으로 업데이트해 주세요.`,
  F001: (key: string) =>
    `문구 \`${key}\`가 없습니다. 문구를 추가하거나 다른 문구를 선택해 주세요.`,
  F002: (key: string, position: number, problem: string) =>
    `문구 \`${key}\`의 ${position}번째 글자: ${problem}`,
  F003: (key: string, variable: string) =>
    `문구 \`${key}\`의 \`${variable}\`는 이 기능에서 값이 없어 빈칸으로 표시됩니다.`,
  F004reply:
    '정해진 때 실행하는 기능에는 "이 방에 답하기"를 사용할 수 없습니다. "다른 방으로 보내기"를 사용하세요.',
  F004card:
    '정해진 때 실행하는 기능에는 "카드 보내기"를 사용할 수 없습니다. "다른 방으로 보내기"를 사용하세요.',
  F005: '"최소 대화 수"와 "같은 내용 건너뛰기"는 정해진 때 실행하는 기능에서만 사용할 수 있습니다.',
  F006: '방을 하나 이상 선택해 주세요.',
  F007: '보낼 방을 정할 수 없습니다. 방 목록을 선택하거나, 방별 설정에서 이 기능을 켠 방이 있어야 합니다.',
  F008: (pattern: string, reason: string) =>
    `정규식 \`${pattern}\`을 사용할 수 없습니다: ${reason}`,
  F009: (reason: string) => `실행 시각을 읽을 수 없습니다: ${reason}`,
  F010: '카드를 보내려면 프로젝트 설정에 카카오링크 앱 키와 도메인이 있어야 합니다.',
  F011: (name: string) =>
    `비밀값 \`${name}\`이 등록되어 있지 않습니다. 설정 → 비밀값에서 추가해 주세요.`,
  F012: (reason: string) => `이 주소로는 요청할 수 없습니다: ${reason}`,
  F013: (name: string, step: number) =>
    `변수 \`${name}\`은 ${step}번째 단계에서 만들어집니다. 그 앞에서는 사용할 수 없습니다.`,
  F013branch: (name: string, step: number) =>
    `변수 \`${name}\`은 ${step}번째 단계의 한 갈래 안에서만 만들어집니다. 그 갈래 밖에서는 사용할 수 없습니다.`,
  F013duplicate: (name: string, step: number) =>
    `변수 \`${name}\`은 이미 ${step}번째 단계에서 만들어집니다. 다른 이름을 사용해 주세요.`,
  F013reserved: (name: string) =>
    `변수 \`${name}\`은 Studio가 정해 둔 이름입니다. 다른 이름을 사용해 주세요.`,
  F014empty: '"비어 있음" 조건에는 비교할 값을 입력하지 않습니다.',
  F014missing: '비교할 값을 입력해 주세요.',
  F015: (kind: string) => `같은 조건이 두 번 있습니다: ${kind}`,
  F016: '이 뒤의 단계는 실행되지 않습니다.',
  P001: (item: string, reason: string) => `${item}: ${reason}`,
  X001: (name: string, other: string) =>
    `명령 \`${name}\`은 이미 \`${other}\`에서 사용 중입니다.`,
  X002: (id: string) => `기능 ID \`${id}\`가 파일 이름과 다릅니다.`,
} as const;

/** X001 에서 손으로 쓴 코드의 명령과 겹칠 때 {다른 기능} 자리에 들어가는 이름 */
export const CODE_FEATURE_LABEL = '코드';
