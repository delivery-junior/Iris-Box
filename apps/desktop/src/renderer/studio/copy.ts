// Studio 화면(기능 목록 · 기능 편집 · 샌드박스 · "직접 수정됨" 카드 · 봇 로그)의 글을 한 곳에 모은다 (docs/STUDIO.md "글").
// 용어와 표기는 docs/COPY.md 를 따른다. 합니다체, 버튼은 동사 그대로. 개발 용어 대신: 트리거 → 언제, 가드 → 조건, 스텝 → 동작, 템플릿 → 문구, eject → 코드로 넘기기.
import type { KakaoRole, StepType, TriggerType } from '@iris-box/studio-core';

export const COMMON = {
  retry: '다시 시도',
  loading: '불러오는 중',
  cancel: '취소',
  close: '닫기',
  none: '없음',
  dash: '—',
  loadFailed: '불러오지 못했습니다.',
  noClient: '백엔드에 연결되면 표시됩니다.',
  noClientDetail: '백엔드를 시작하는 중이거나 앱 외부에서 열었습니다.',
} as const;

export const PROJECT = {
  emptyTitle: '아직 봇 프로젝트가 없습니다',
  emptyDescription:
    '새 봇을 만들거나 기존 봇 폴더를 열어 주세요. 봇은 이 컴퓨터의 폴더에 일반 node-iris 프로젝트로 저장됩니다.',
  noPicker: '폴더 선택 창은 앱에서만 열 수 있습니다.',
  pick: '프로젝트',
  region: '봇 프로젝트',
  create: '새 봇 만들기',
  open: '기존 폴더 열기',
  openShort: '폴더 열기',
  opening: '여는 중…',
  opened: '프로젝트를 열었습니다',
  openFailed: '폴더를 열지 못했습니다',
  created: (name: string) => `"${name}" 봇을 만들었습니다`,
  createdNext:
    '다음 단계: "기능 만들기"로 첫 기능을 만들고 "코드 만들기"를 누른 뒤 봇을 시작해 보세요.',
} as const;

// ── 새 봇 만들기 창 ──────────────────────────────────────────────────
export const CREATE_PROJECT = {
  title: '새 봇 만들기',
  name: '봇 이름',
  namePlaceholder: '예: 우리 방 봇',
  nameHint:
    '이 앱에서 사용하는 이름입니다 (최대 40자). 카카오톡에 표시되는 이름은 바뀌지 않습니다.',
  nameRequired: '봇 이름을 입력해 주세요.',
  folder: '폴더 이름',
  folderHint: '선택한 위치 아래에 이 이름으로 새 폴더를 만듭니다.',
  folderInvalid:
    '폴더 이름으로 사용할 수 없습니다. / \\ : * ? " < > | 문자를 빼고, 점이나 공백으로 시작하거나 끝나지 않게 입력해 주세요.',
  connection: '연결할 Iris',
  connectionHint:
    '봇이 메시지를 주고받을 대상입니다. 보통 "이 컴퓨터"(이 앱에서 시작한 안드로이드)를 선택합니다.',
  local: '이 컴퓨터',
  where:
    '"위치 선택 후 만들기"를 누르면 폴더 선택 창이 문서 › Iris-Box 위치에서 열립니다. 그대로 "열기"(Windows에서는 "폴더 선택")를 누르면 됩니다.',
  network:
    '봇을 처음 시작할 때 필요한 구성 요소(node-iris 등)를 인터넷에서 다운로드합니다. 몇 분 정도 걸릴 수 있습니다.',
  submit: '위치 선택 후 만들기',
  creating: '만드는 중…',
  pickCanceled:
    '위치를 선택하지 않아 아무것도 만들지 않았습니다. 다시 누르면 폴더 선택 창이 열립니다.',
  failed: '봇을 만들지 못했습니다',
} as const;

// ── 봇 켜기·끄기 (프로젝트 띠) ───────────────────────────────────────
export const BOT_BAR = {
  label: '봇',
  start: '봇 시작',
  stop: '봇 중지',
  logs: '로그 보기',
  installing:
    '처음 한 번, 필요한 구성 요소를 다운로드해 설치하는 중입니다. 인터넷 연결이 필요하며 몇 분 정도 걸릴 수 있습니다.',
  starting: '코드를 빌드하고 봇을 시작하는 중입니다.',
  lastLine: '마지막 로그',
  crashedHint:
    '설치 중에 중단되었다면 인터넷 연결을 확인한 뒤 다시 시작해 보세요. 자세한 내용은 로그에서 확인할 수 있습니다.',
  startFailed: '봇을 시작하지 못했습니다',
  stopFailed: '봇을 중지하지 못했습니다',
} as const;

// ── 화면 4: 기능 목록 ──────────────────────────────────────────────
export const LIST = {
  title: '기능',
  description: '화면에서 만든 기능과 코드로 작성한 기능을 함께 표시합니다.',
  count: (n: number) => `기능 ${n}개`,
  refresh: '기능 목록 새로고침',
  generate: '코드 만들기',
  create: '기능 만들기',
  search: '기능 검색',
  searchPlaceholder: '이름 · 언제 · ID로 검색 (Ctrl+K)',
  caption: '기능 목록',
  colName: '이름',
  colTrigger: '언제',
  colRooms: '켜진 방',
  colState: '상태',
  open: (name: string) => `${name} 편집`,
  emptyTitle: '아직 기능이 없습니다',
  emptyDescription: '자주 쓰는 기능부터 만들어 보세요.',
  noMatch: (q: string) => `"${q}"에 해당하는 기능이 없습니다.`,
} as const;

/** 목록의 상태 태그 (docs/STUDIO.md 화면 4 의 표) */
export const STATE_TAG = {
  managed: '정상',
  stale: '다시 만들기 필요',
  handEdited: '직접 수정됨',
  issues: (n: number) => `수정 필요 ${n}`,
  unsupported: '읽기 전용',
  code: '코드',
} as const;

export const APPLY = {
  band: (n: number) =>
    n > 0
      ? `코드를 다시 만들고 봇을 다시 시작해야 적용되는 변경 사항이 ${n}개 있습니다.`
      : '봇을 다시 시작해야 적용되는 변경 사항이 있습니다.',
  apply: '적용',
  applying: '적용 중',
  generated: (written: number, skipped: number) =>
    skipped > 0
      ? `코드 ${written}개를 만들었습니다 · ${skipped}개는 직접 수정된 파일이라 건너뛰었습니다`
      : `코드 ${written}개를 만들었습니다`,
  unchanged: (n: number) => `변경 없는 파일 ${n}개`,
  restarted: '봇을 다시 시작했습니다. 변경한 기능이 이제 적용됩니다.',
  notRunning:
    '봇이 중지되어 있어 다시 시작하지 않았습니다. 봇을 시작하면 적용됩니다.',
  failed: '적용하지 못했습니다',
  generateFailed: '코드를 만들지 못했습니다',
} as const;

/** 시작 틀 (빈 상태 · 기능 만들기) */
export const STARTERS = {
  keyword: { label: '키워드에 답하기', hint: '"안녕" 같은 메시지에 답합니다' },
  command: { label: '명령 만들기', hint: '/도움 같은 명령에 답합니다' },
  join: { label: '입장 환영', hint: '새 참여자가 들어오면 인사합니다' },
  schedule: { label: '정해진 시각 공지', hint: '매일 같은 시각에 보냅니다' },
} as const;

export const CREATE = {
  title: '기능 만들기',
  name: '이름',
  namePlaceholder: '예: 인사',
  id: '기능 ID',
  idHint:
    '파일 이름으로 사용됩니다. 영문 소문자로 시작하고 영문 소문자 · 숫자 · 하이픈(-)만 사용할 수 있습니다.',
  idInvalid:
    '영문 소문자로 시작하고 영문 소문자 · 숫자 · 하이픈(-)만 최대 40자까지 사용할 수 있습니다.',
  idTaken: (id: string) => `기능 ID \`${id}\`는 이미 사용 중입니다.`,
  nameRequired: '이름을 입력해 주세요.',
  starter: '시작 틀',
  submit: '만들기',
} as const;

// ── 화면 5: 기능 편집 ──────────────────────────────────────────────
export const SECTION = {
  when: '언제',
  guards: '조건',
  steps: '동작',
  templates: '문구',
  rooms: '방',
} as const;
export type SectionKey = keyof typeof SECTION;

export const EDITOR = {
  tabs: '기능 편집 탭',
  newSubtitle: '새 기능 (저장하면 파일이 만들어집니다)',
  loadFailed: '기능을 불러오지 못했습니다.',
  structureChanged: '구조가 변경되었습니다. 저장한 뒤 "적용"을 눌러야 합니다.',
  contentOnly: '내용만 변경되었습니다. 저장하면 봇에 바로 적용됩니다.',
  saved: '저장했습니다',
  savedReloaded: '봇에 바로 적용했습니다.',
  savedRestart: '코드를 다시 만들고 봇을 다시 시작해야 적용됩니다.',
  savedWithErrors: (n: number) =>
    `수정할 항목이 ${n}개 있어, 해결할 때까지 이 기능은 실행되지 않습니다.`,
  saveFailed: '저장하지 못했습니다',
  readOnly:
    '더 최신 버전의 Studio에서 만든 기능이라 읽기만 가능합니다. 앱을 최신 버전으로 업데이트해 주세요.',
  locked:
    '코드를 직접 수정한 기능이라 언제 · 조건 · 동작의 구조는 여기에서 변경할 수 없습니다. 문구와 값은 변경할 수 있습니다.',
  issuesTitle: '수정할 항목',
  general: '기능 정보',
  name: '이름',
  description: '설명',
  category: '분류',
  helpShow: '도움말에 표시',
  delete: '기능 삭제',
  deleteTitle: '이 기능을 삭제합니다',
  deleteBody: (name: string) =>
    `"${name}"의 원본 파일을 삭제합니다. 만든 코드는 다음 "코드 만들기" 때 정리됩니다.`,
  deleteConfirm: '삭제',
  deleted: '기능을 삭제했습니다',
  fallbackMissing:
    '카드의 "보내지 못했을 때 문구"를 선택해 주세요. 비어 있으면 저장할 수 없습니다.',
} as const;

export const TRIGGER_LABEL: Record<TriggerType, string> = {
  command: '명령',
  keyword: '키워드',
  join: '입장',
  leave: '퇴장',
  schedule: '정해진 때',
};

export const TRIGGER = {
  type: '종류',
  names: '명령 이름',
  namesHint: '첫 번째가 대표 이름이고 나머지는 별칭입니다.',
  nameAdd: '명령 이름 추가',
  prefix: '접두사',
  prefixDefault: (p: string) => `프로젝트 기본값 (${p || '없음'})`,
  prefixCustom: '직접 입력',
  prefixValue: '접두사 문자',
  args: '명령 뒤 내용',
  argsNone: '없음',
  argsOptional: '선택',
  argsRequired: '필수',
  match: '일치 방식',
  matchExact: '완전 일치',
  matchStartsWith: '앞부분 일치',
  matchContains: '포함',
  matchRegex: '정규식',
  patterns: '키워드',
  patternAdd: '키워드 추가',
  ignoreCase: '대소문자 구분 안 함',
  joinNote: '누군가 방에 들어오면 실행합니다. 추가로 설정할 항목은 없습니다.',
  systemEventsOff:
    '연결된 Iris에서 시스템 이벤트가 꺼져 있어 입장 · 퇴장 기능이 동작하지 않습니다.',
  leaveKinds: '퇴장 유형',
  leaveLeft: '스스로 나감',
  leaveKicked: '강제 퇴장',
  when: '주기',
  whenInterval: '간격',
  whenDaily: '매일',
  whenCron: 'cron',
  minutes: '간격 (분)',
  align: '정각에 맞추기',
  alignHint: '60분으로 설정하면 매시 정각에 보냅니다.',
  at: '시각',
  days: '요일',
  daysHint: '하나도 선택하지 않으면 매일 실행합니다.',
  cron: 'cron 식',
  cronHint: '분 시 일 월 요일 (5개 항목). 예: 0 9 * * 1-5는 평일 9시입니다.',
  timezone: '시간대',
  timezoneHint: (zone: string) =>
    `비워 두면 프로젝트 시간대(${zone})를 사용합니다.`,
  exclude: '보내지 않을 시간대',
  excludeAdd: '시간대 추가',
  excludeFrom: '시작',
  excludeTo: '종료',
  excludeRemove: (i: number) => `${i}번째 시간대 삭제`,
} as const;

export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export const GUARD = {
  intro:
    '위에서부터 순서대로 검사하며, 처음 막힌 조건에서 멈춥니다. 막혔을 때 문구가 없으면 응답 없이 무시합니다.',
  role: '역할',
  roleHint: '오픈채팅에서의 역할입니다.',
  allowNonOpenChat: '일반 채팅방에서는 허용',
  onDenied: '막혔을 때 문구',
  onLimited: '한도를 넘었을 때 문구',
  onLimitedHint: '문구에서 {seconds}로 남은 시간(초)을 표시할 수 있습니다.',
  key: '기준',
  keyUser: '사용자',
  keyRoom: '방',
  keyRoomUser: '방별 사용자',
  max: '횟수',
  window: '기간 (초)',
  dailyMax: '하루 횟수',
  messages: '최소 대화 수',
  scheduleOnly: '정해진 때 실행하는 기능에서만 사용할 수 있습니다.',
  botAdminHint: '프로젝트 설정의 봇 관리자만 사용할 수 있습니다.',
  skipHint: '직전에 보낸 메시지와 내용이 같으면 건너뜁니다.',
  minActivityHint:
    '마지막으로 보낸 뒤 해당 방에 이 수만큼 대화가 있어야 보냅니다.',
} as const;

export const ROLE_LABEL: Record<KakaoRole, string> = {
  HOST: '방장',
  MANAGER: '부방장',
  NORMAL: '일반',
};

export const STEP_LABEL: Record<StepType, string> = {
  reply: '이 방에 답하기',
  send: '다른 방으로 보내기',
  kakaolink: '카드 보내기',
  http: 'HTTP 요청',
  code: '코드 함수 호출',
  branch: '조건 분기',
  stop: '종료',
};

export const STEP = {
  add: '동작 추가',
  addKind: '추가할 동작',
  addCase: '경우 추가',
  moveUp: (i: number) => `${i}번째 동작 위로 이동`,
  moveDown: (i: number) => `${i}번째 동작 아래로 이동`,
  remove: (i: number) => `${i}번째 동작 삭제`,
  template: '문구',
  newTemplate: '새 문구',
  imageUrl: '이미지 주소',
  imageUrlHint: 'https 주소를 입력합니다. 비워 두면 텍스트만 보냅니다.',
  target: '보낼 방',
  targetScope: '기능 적용 방',
  targetAdmin: '운영진 방',
  targetRoom: '선택한 방',
  targetRoomId: '방',
  targetRoomManual: '방 ID 직접 입력',
  templateId: '카드 템플릿 ID',
  templateIdHint: '카카오 개발자 콘솔의 메시지 템플릿 번호입니다.',
  cardArgs: '카드 인자',
  argName: '이름',
  argValue: '값 (변수 사용 가능)',
  argAdd: '인자 추가',
  fallback: '보내지 못했을 때 문구 (필수)',
  fallbackHint:
    '카드 전송은 자주 실패합니다. 실패하면 이 문구를 텍스트로 대신 보냅니다.',
  method: '메서드',
  url: '주소',
  urlHint: '이 컴퓨터 · 사설망 주소로는 요청할 수 없습니다.',
  query: '쿼리',
  headers: '헤더',
  rowName: '이름',
  rowValue: '값',
  rowSecret: '비밀값',
  rowKind: '값 종류',
  rowKindText: '텍스트',
  rowKindSecret: '비밀값',
  rowAdd: (what: string) => `${what} 추가`,
  rowRemove: (what: string, name: string) =>
    `${what} ${name || '(이름 없음)'} 삭제`,
  noSecrets: '등록된 비밀값이 없습니다. 설정 → 비밀값에서 추가해 주세요.',
  timeout: '제한 시간 (밀리초)',
  output: '결과 이름',
  outputHint: '이후 문구에서 {결과이름.항목} 형식으로 사용합니다.',
  onError: '실패했을 때 문구',
  codeRef: '파일#함수',
  codeRefHint:
    'src/hooks 아래의 파일과 함수 이름입니다. 파일이 없으면 "코드 만들기" 때 기본 틀을 한 번 만듭니다.',
  codeWarn:
    '이 동작은 직접 작성한 코드를 실행합니다. 해당 코드가 하는 일은 Studio가 막을 수 없습니다.',
  openCode: '편집기로 열기',
  branchWhen: (i: number) => `경우 ${i}`,
  branchLeft: '비교 대상',
  branchOp: '비교 방식',
  branchRight: '비교할 값',
  branchDo: '이 경우 실행할 동작',
  branchOtherwise: '해당하는 경우가 없으면',
  branchRemoveCase: (i: number) => `경우 ${i} 삭제`,
  stopNote: '여기에서 종료합니다. 이후 동작은 실행하지 않습니다.',
  empty: '동작이 없습니다. 하나 이상 추가해 주세요.',
} as const;

export const OP_LABEL = {
  eq: '같음',
  ne: '다름',
  gt: '초과',
  gte: '이상',
  lt: '미만',
  lte: '이하',
  empty: '비어 있음',
  notEmpty: '비어 있지 않음',
} as const;

export const BODY = {
  label: '본문 (JSON)',
  hint: '본문은 문구 문법을 따릅니다. JSON의 중괄호는 {{ 와 }}로 입력하고, 변수는 {이름}으로 입력합니다.',
  paste: 'JSON 붙여넣기',
  pasteTitle: 'JSON 붙여넣기',
  pasteHelp:
    '일반 JSON을 붙여 넣으세요. 문자열 값 안의 {이름}은 변수로 유지하고, 나머지 중괄호는 {{ }}로 변환합니다.',
  pasteField: '붙여 넣을 JSON',
  pasteSubmit: '변환해 붙여넣기',
  pasteInvalid: 'JSON 형식이 올바르지 않습니다. 따옴표와 쉼표를 확인해 주세요.',
  okJson: '전송 시 올바른 JSON 형식입니다.',
  notJson:
    '변수를 채운 뒤에도 JSON 형식이 올바르지 않습니다. 중괄호를 {{ }}로 입력했는지 확인해 주세요.',
  preview: '보낼 본문 미리보기',
} as const;

/** HTTP 블록의 허용 주소 안내. 목록을 고치는 화면은 설정 → 허용 주소(WP-12)다 */
export const HOSTS = {
  open: '설정 → 허용 주소',
  summary: (n: number) =>
    n === 0
      ? '허용된 사설망 주소가 없습니다.'
      : `사설망 주소 ${n}개를 허용했습니다.`,
} as const;

/** 허용 주소를 이 컴퓨터에서 확인하기 전에는 봇을 켜지 않는다 (docs/STUDIO.md 2.6) */
export const HOSTS_GATE = {
  title: '먼저 허용 주소를 확인해 주세요',
  message:
    '이 프로젝트는 사설망 주소로 요청할 수 있습니다. 설정 → 허용 주소에서 목록을 확인한 뒤 봇을 시작할 수 있습니다.',
} as const;

export const TEMPLATES = {
  intro:
    '보낼 메시지입니다. 중괄호 안의 내용만 값으로 바뀝니다. 중괄호 자체를 쓰려면 {{ 와 }}를 입력하세요.',
  key: '문구 이름',
  keyHint: '영문 소문자로 시작하고 영문 · 숫자 · 밑줄(_)만 사용할 수 있습니다.',
  keyInvalid:
    '영문 소문자로 시작하고 영문 · 숫자 · 밑줄(_)만 최대 40자까지 사용할 수 있습니다.',
  keyTaken: '같은 이름의 문구가 이미 있습니다.',
  add: '문구 추가',
  remove: (key: string) => `문구 ${key} 삭제`,
  unused: '미사용',
  vars: '변수',
  filters: '서식',
  filterInsert: (name: string) => `|${name} 삽입`,
  preview: '미리보기',
  previewNote: (room: string, nickname: string) =>
    `미리보기는 방 "${room}", 보낸 사람 "${nickname}" 기준으로 표시합니다. 샌드박스에서 테스트하면 그때 입력한 값으로 바뀝니다.`,
  empty: '문구가 없습니다.',
} as const;

export const ROOMS = {
  scope: '실행할 방',
  scopeEnabled: '켠 방',
  scopeList: '선택한 방만',
  scopeEnabledHint: '아래 표에서 켠 방에서 실행합니다.',
  scopeListHint: '선택한 방에서만 실행합니다. 방별 켜짐 설정과는 무관합니다.',
  enabledByDefault: '새 방에서 켜진 상태로 시작',
  enabledByDefaultHint: '꺼짐을 기본값으로 권장합니다.',
  caption: '방별 켜짐',
  colRoom: '방',
  colEnabled: '켜짐',
  colTemplates: '이 방 전용 문구',
  changed: '변경됨',
  followsDefault: '기본값 사용',
  toggle: (room: string) => `${room}에서 켜기`,
  pick: '방 선택',
  pickSearch: '방 검색',
  pickPlaceholder: '방 이름 또는 ID',
  manual: '목록에 없는 방 ID',
  manualHint:
    'Iris-EX 0.3.0 이전 버전은 최근 대화가 있었던 방만 알려 줍니다. 목록에 없는 방은 ID를 직접 입력하세요.',
  manualAdd: '방 추가',
  manualInvalid: '방 ID는 숫자만 입력할 수 있습니다.',
  noRooms:
    '확인된 방이 없습니다. Iris에 연결되어 있으면 봇이 참여한 방이 여기에 표시됩니다.',
  irisFailed:
    'Iris에서 방 목록을 불러오지 못했습니다. ID를 직접 입력할 수 있습니다.',
  unknownRoom: (id: string) => `방 ${id}`,
  roomsFailed: '방별 설정을 저장하지 못했습니다',
} as const;

// ── 화면 7: "직접 수정됨" 카드 ─────────────────────────────────────
export const HAND = {
  openEditor: '편집기로 열기',
  viewDiff: '변경 내용 보기',
  revert: 'Studio 버전으로 되돌리기',
  eject: '코드로 넘기기',
  diffTitle: '변경 내용',
  diffSubtitle: 'Studio가 만들었을 내용(-)과 현재 파일(+)의 차이입니다.',
  diffFailed: '변경 내용을 불러오지 못했습니다.',
  revertTitle: 'Studio 버전으로 되돌립니다',
  revertBody:
    '직접 수정한 내용이 사라지고 Studio가 만든 코드로 바뀝니다. 되돌리기 전 내용은 프로젝트의 .studio/trash/에 보관됩니다.',
  revertConfirm: '되돌리기',
  reverted: '되돌렸습니다. 이제 화면에서 편집할 수 있습니다.',
  ejectTitle: '코드로 넘깁니다',
  ejectBody:
    '이 기능은 앞으로 Studio가 관리하지 않습니다. 코드 파일은 src/features/로 이동하고 원본 JSON은 studio/ejected/에 보관됩니다.',
  ejectConfirm: '넘기기',
  ejected: (to: string) => `코드로 넘겼습니다: ${to}`,
  actionFailed: '작업을 완료하지 못했습니다',
  saveFirst: '저장한 뒤에 되돌리거나 넘길 수 있습니다.',
  openedFolder:
    '편집기를 찾지 못해 폴더를 열었습니다. VS Code를 설치하면 여기에서 바로 열 수 있습니다.',
  openFailed: '편집기로 열지 못했습니다',
} as const;

/** 생성 파일의 자리 (docs/STUDIO.md 3장) */
export const generatedFile = (featureId: string) =>
  `src/studio/generated/${featureId}.ts`;

// ── 화면 6: 샌드박스 ───────────────────────────────────────────────
export const SANDBOX = {
  title: '샌드박스',
  description:
    '이 방에서 이 사람이 이 메시지를 보냈을 때 봇이 어떻게 동작하는지 확인합니다.',
  nothingSent: '아무것도 보내지 않습니다',
  inputTitle: '테스트 입력',
  resultTitle: '결과',
  room: '방',
  roomManual: '방 ID',
  sender: '보낸 사람',
  senderManual: '보낸 사람 이름',
  role: '역할',
  kind: '종류',
  text: '메시지',
  textPlaceholder: '/점수 홍길동',
  schedule: '정해진 때 기능 바로 실행',
  scheduleNone: '사용 안 함 (위 입력으로 테스트)',
  recent: '최근 메시지에서 선택',
  recentTitle: '최근 메시지',
  recentEmpty: '이 방의 최근 메시지가 없습니다.',
  recentFailed: '최근 메시지를 불러오지 못했습니다.',
  recentPick: (name: string) => `${name}의 메시지로 채우기`,
  run: '테스트',
  running: '테스트 중',
  runHint: 'Ctrl+Enter로도 테스트할 수 있습니다.',
  matched: '일치한 기능',
  matchedNone: '일치한 기능이 없습니다. 봇은 아무 동작도 하지 않습니다.',
  caption: '단계별 기록',
  colAt: '단계',
  colOutcome: '결과',
  colMs: '소요 시간',
  colNote: '비고',
  sends: '전송 예정 메시지',
  sendsNone: '전송할 메시지가 없습니다.',
  sendText: (room: string) => `텍스트 → ${room}`,
  sendImage: (room: string) => `이미지 → ${room}`,
  sendCard: (id: number, room: string) => `카드 #${id} → ${room}`,
  codeNotIncluded: '직접 작성한 코드는 이 테스트에 포함되지 않습니다.',
  codeRan: '이 기능은 직접 작성한 코드를 실행합니다',
  idle: '왼쪽에서 입력을 설정하고 "테스트"를 누르세요.',
  failed: '테스트하지 못했습니다.',
  botOffTitle: '봇이 실행 중일 때 테스트할 수 있습니다',
  botOffDescription: '먼저 "코드 만들기"를 실행하고 봇을 시작해 주세요.',
  botStart: '봇 시작',
  botCrashed: '봇이 비정상 종료되었습니다. 빌드에 실패했을 수 있습니다.',
  viewLogs: '로그 보기',
  testSend: '테스트 방으로 실제 전송…',
  noTestRooms: '설정에서 테스트 방을 지정하면 실제로 보내 볼 수 있습니다.',
  textRequired: '보낼 메시지를 입력해 주세요.',
} as const;

export const SENDER_ROLE_LABEL = {
  HOST: '방장',
  MANAGER: '부방장',
  NORMAL: '일반',
  REAL_PROFILE: '일반 채팅방',
} as const;

export const KIND_LABEL = {
  message: '메시지',
  join: '입장',
  leave: '퇴장',
  kicked: '강제 퇴장',
} as const;

export const OUTCOME = {
  pass: { text: '통과', tone: 'good' },
  block: { text: '막힘', tone: 'warn' },
  ran: { text: '실행됨', tone: 'neutral' },
  error: { text: '오류', tone: 'bad' },
  skipped: { text: '건너뜀', tone: 'neutral' },
} as const;

export const TEST_SEND = {
  title: '테스트 방으로 실제 전송',
  warn: '실제 카카오톡 방으로 전송됩니다.',
  room: '테스트 방',
  text: '보낼 메시지',
  count: (n: number) => `${n.toLocaleString('ko-KR')} / 2,000자`,
  tooLong: '2,000자 이하로 줄여 주세요.',
  onlyText:
    '텍스트만 보낼 수 있습니다. 카드 · 이미지 테스트 전송은 아직 지원하지 않습니다.',
  confirm: '보내기',
  sending: '보내는 중',
  delivered: '전송 확인됨',
  deliveredBody: '봇이 보낸 메시지가 방에 도착한 것을 확인했습니다.',
  unconfirmed: '전송 미확인',
  unconfirmedBody:
    '5초 안에 메시지가 방에 도착했는지 확인하지 못했습니다. 늦게 도착할 수 있습니다.',
  failed: '보내지 못했습니다',
  /** Iris-EX 0.2.0 이상이 알려 준 결과 (delivered 는 위의 전송 확인됨) */
  timeout: '전송 확인 시간 초과',
  timeoutBody:
    'Iris-EX가 정해진 시간 안에 메시지가 방에 도착한 것을 확인하지 못했습니다. 늦게 도착할 수 있습니다.',
  rejected: '전송 실패',
  rejectedBody:
    'Iris-EX가 메시지를 보내지 못했습니다. 로그 화면의 Iris-EX 로그에서 원인을 확인해 주세요.',
  pending: '전송 확인 중',
  pendingBody:
    '메시지가 아직 전송 대기열에 있습니다. 잠시 뒤 방에서 직접 확인해 주세요.',
} as const;

// ── 방 화면 ───────────────────────────────────────────────────────
export const ROOM_SCREEN = {
  title: '방',
  description:
    '봇이 참여한 방과 멤버입니다. 방 이름과 닉네임은 그 방 사람이 정한 값입니다.',
  refresh: '새로고침',
  connectionFailed: '연결 끊김',
  connectionFailedBody:
    '프로젝트의 연결 정보로 Iris에 연결하지 못했습니다. 홈에서 연결 상태를 확인해 주세요.',
  textReplyOk: '답장 정상',
  textReplyDegraded: '답장 주의',
  textReplyDegradedBody:
    'Iris-EX가 최근 보낸 메시지의 도착을 확인하지 못하고 있습니다. 답장이 방에 도착하지 않을 수 있습니다.',
  listAll: '최근 대화가 없는 방까지 모두 표시합니다.',
  listRecent:
    '최근 대화가 있었던 방만 표시합니다. 모든 방을 보려면 Iris-EX 0.3.0 이상이 필요합니다.',
  caption: '방 목록',
  colName: '방 이름',
  colType: '종류',
  colMembers: '인원',
  colUpdated: '최근 대화',
  colId: '방 ID',
  colAction: '멤버',
  noName: '(이름 없음)',
  showMembers: (room: string) => `${room} 멤버 보기`,
  members: '멤버 보기',
  more: '더 보기',
  loadingMore: '불러오는 중',
  empty: '확인된 방이 없습니다.',
  count: (n: number, more: boolean) =>
    `방 ${n.toLocaleString('ko-KR')}개${more ? ' 이상' : ''}`,
  memberCountHint:
    '인원은 카카오톡이 기록한 참고값입니다. 방 종류에 따라 봇이 포함되거나 실제 인원과 다를 수 있습니다.',
  membersTitle: (room: string) => `${room} 멤버`,
  membersCaption: '멤버 목록',
  colNickname: '닉네임',
  colRole: '역할',
  colUserId: '사용자 ID',
  membersEmpty: '확인된 멤버가 없습니다.',
  rolesHint: '역할은 오픈채팅방에서만 표시됩니다.',
  rolesNeedVersion:
    '방장 · 부방장 같은 역할을 보려면 Iris-EX 0.3.0 이상이 필요합니다.',
  membersFailed: '멤버를 불러오지 못했습니다',
  closeMembers: '닫기',
  moreFailed: '방 목록을 더 불러오지 못했습니다',
} as const;

/** chat_rooms.type 값 → 화면의 말. 모르는 값은 그대로 보여 준다 */
export const ROOM_TYPE_LABEL: Readonly<Record<string, string>> = {
  DirectChat: '1:1',
  MultiChat: '그룹',
  MemoChat: '나와의 채팅',
  OM: '오픈채팅',
  OD: '오픈채팅 1:1',
};

/** 오픈채팅 역할 (Iris-EX 0.3.0) */
export const MEMBER_ROLE_LABEL = {
  HOST: '방장',
  MANAGER: '부방장',
  NORMAL: '일반',
  BOT: '봇',
  UNKNOWN: '기타',
} as const;

export const MEMBER_EVENTS = {
  title: '닉네임 변경 알림',
  description:
    '오픈채팅 멤버가 닉네임을 바꾸면 Iris-EX가 봇에 알립니다. 봇 코드에서는 studio.onNicknameChange로 받습니다.',
  toggle: '닉네임 변경 알림',
  needVersion: '닉네임 변경 알림은 Iris-EX 0.3.0 이상에서 사용할 수 있습니다.',
  confirmTitle: '닉네임 변경 알림 켜기',
  confirm: '켜기',
  confirmBody:
    '이 설정은 이 Iris-EX에 연결된 모든 봇과 프로그램에 적용됩니다. 켜 두면 Iris-EX가 몇 초마다 오픈채팅 멤버 목록을 읽습니다.',
  confirmClients:
    '알림에는 일반 메시지의 본문이 없어 일부 프로그램이 처리하지 못할 수 있습니다. 함께 쓰는 프로그램을 먼저 확인해 주세요.',
  enabled: '닉네임 변경 알림을 켰습니다',
  disabled: '닉네임 변경 알림을 껐습니다',
  notSaved:
    'Iris-EX가 설정을 저장하지 못했습니다. Iris-EX를 다시 시작하면 이전 설정으로 돌아갑니다.',
  failed: '닉네임 변경 알림 설정을 변경하지 못했습니다',
} as const;

export const IRIS_LOGS = {
  description:
    'Iris-EX가 기록한 최근 로그입니다. 비밀값과 메시지 본문은 Iris-EX가 가린 상태로 표시됩니다.',
  needVersion: 'Iris-EX 로그를 보려면 Iris-EX 0.2.0 이상이 필요합니다.',
  notConnected: 'Iris에 연결되어 있지 않아 Iris-EX 로그를 불러올 수 없습니다.',
  refresh: '새로고침',
  list: 'Iris-EX 로그',
  empty: '아직 로그가 없습니다.',
  gap: '일부 로그는 Iris-EX 버퍼에서 밀려나 표시되지 않습니다.',
  failed: 'Iris-EX 로그를 불러오지 못했습니다',
  kept: (n: number) => `최근 ${n.toLocaleString('ko-KR')}줄까지 표시합니다.`,
  error: '오류',
  info: '출력',
} as const;

// ── 화면 8: 봇 로그 ───────────────────────────────────────────────
export const LOGS = {
  title: '로그',
  views: '로그 보기 방식',
  viewLog: '로그',
  viewTrace: '실행 기록',
  viewIris: 'Iris-EX 로그',
  clear: '비우기',
  privacy:
    '이 로그에는 대화 내용이 포함되어 있습니다. 이 컴퓨터 밖으로 전송하지 않습니다.',
  filter: '수준',
  filterAll: '전체',
  filterErrors: '오류 출력만',
  search: '로그 검색',
  searchPlaceholder: '검색어',
  follow: '자동 스크롤',
  list: '봇 로그',
  empty: '아직 로그가 없습니다.',
  noMatch: '검색어가 포함된 줄이 없습니다.',
  kept: (n: number) => `최근 ${n.toLocaleString('ko-KR')}줄까지 표시합니다.`,
  traceCaption: '실행 기록',
  colTime: '시각',
  colFeature: '기능',
  colAt: '위치',
  colOutcome: '결과',
  colNote: '비고',
  traceEmpty:
    '아직 실행 기록이 없습니다. 봇이 기능을 실행하면 여기에 표시됩니다.',
  offTitle: '봇이 중지되어 있습니다',
  offDescription: '봇을 시작하면 여기에서 로그를 확인할 수 있습니다.',
  start: '봇 시작',
  restart: '다시 시작',
  crashed: (code: number | null | undefined) =>
    code === null || code === undefined
      ? '비정상 종료'
      : `비정상 종료 (종료 코드 ${code})`,
  startFailed: '봇을 시작하지 못했습니다',
  stderr: '오류',
  stdout: '출력',
  /** 표준 오류로 나왔지만 npm 의 안내·경고인 줄 (npm notice · npm warn) */
  notice: '알림',
  warning: '경고',
} as const;

export const BOT_STATE_LABEL = {
  stopped: '중지됨',
  installing: '설치 중',
  starting: '시작 중',
  running: '실행 중',
  crashed: '비정상 종료',
  stopping: '중지 중',
} as const;
