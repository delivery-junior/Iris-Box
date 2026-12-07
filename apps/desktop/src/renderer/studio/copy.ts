// Studio 화면(기능 목록 · 기능 편집 · 샌드박스 · "직접 수정됨" 카드 · 봇 로그)의 글을 한 곳에 모은다 (docs/STUDIO.md "글").
// 합니다체, 버튼은 동사 그대로. 개발 용어 대신: 트리거 → 언제, 가드 → 조건, 스텝 → 동작, 템플릿 → 문구, eject → 코드로 넘기기.
import type { KakaoRole, StepType, TriggerType } from '@iris-box/studio-core';

export const COMMON = {
  retry: '다시 시도',
  loading: '불러오는 중',
  cancel: '취소',
  close: '닫기',
  none: '없음',
  dash: '—',
  loadFailed: '불러오지 못했습니다.',
  noClient: '백엔드와 연결되면 보여 드립니다.',
  noClientDetail: '백엔드가 시작되는 중이거나 앱 밖에서 열었습니다.',
} as const;

export const PROJECT = {
  emptyTitle: '아직 봇 프로젝트가 없습니다',
  emptyDescription:
    '새 봇을 만들거나, 전에 만든 봇 폴더를 열어 주세요. 봇은 이 컴퓨터의 폴더에 평범한 node-iris 프로젝트로 저장됩니다.',
  noPicker: '폴더 고르기 창은 앱에서만 열립니다.',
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
    '다음: "기능 만들기"로 첫 기능을 만들고 "코드 만들기"를 누른 뒤 봇을 켜 보세요.',
} as const;

// ── 새 봇 만들기 창 ──────────────────────────────────────────────────
export const CREATE_PROJECT = {
  title: '새 봇 만들기',
  name: '봇 이름',
  namePlaceholder: '예: 우리 방 봇',
  nameHint:
    '이 앱에서 부르는 이름입니다 (40자까지). 카카오톡에 보이는 이름은 바뀌지 않습니다.',
  nameRequired: '봇 이름을 적어 주세요.',
  folder: '폴더 이름',
  folderHint: '고른 곳 아래에 이 이름의 새 폴더를 만듭니다.',
  folderInvalid:
    '폴더 이름으로 쓸 수 없습니다. / \\ : * ? " < > | 를 빼고, 점이나 빈칸으로 시작하거나 끝나지 않게 적어 주세요.',
  connection: '연결할 Iris',
  connectionHint:
    '봇이 메시지를 주고받을 곳입니다. 보통 "이 컴퓨터"(이 앱이 켠 안드로이드)를 고릅니다.',
  local: '이 컴퓨터',
  where:
    '"만들 곳 고르기"를 누르면 폴더 고르기 창이 문서 › Iris-Box 에서 열립니다. 그대로 "열기"(Windows 는 "폴더 선택")를 누르면 됩니다.',
  network:
    '봇을 처음 켤 때 필요한 것(node-iris 등)을 인터넷에서 내려받습니다. 몇 분 걸릴 수 있습니다.',
  submit: '만들 곳 고르고 만들기',
  creating: '만드는 중…',
  pickCanceled:
    '만들 곳을 고르지 않아 아무것도 만들지 않았습니다. 다시 누르면 고르기 창이 열립니다.',
  failed: '봇을 만들지 못했습니다',
} as const;

// ── 봇 켜기·끄기 (프로젝트 띠) ───────────────────────────────────────
export const BOT_BAR = {
  label: '봇',
  start: '봇 켜기',
  stop: '봇 끄기',
  logs: '로그 보기',
  installing:
    '처음 한 번 필요한 것을 내려받아 설치하는 중입니다. 인터넷이 필요하고 몇 분 걸릴 수 있습니다.',
  starting: '코드를 빌드하고 봇을 띄우는 중입니다.',
  lastLine: '마지막 줄',
  crashedHint:
    '설치 중에 멈췄다면 인터넷 연결을 확인한 뒤 다시 켜 보세요. 자세한 내용은 로그에 있습니다.',
  startFailed: '봇을 켜지 못했습니다',
  stopFailed: '봇을 끄지 못했습니다',
} as const;

// ── 화면 4: 기능 목록 ──────────────────────────────────────────────
export const LIST = {
  title: '기능',
  description: '클릭으로 만든 기능과 코드로 쓴 기능을 함께 보여 줍니다.',
  count: (n: number) => `기능 ${n}개`,
  refresh: '기능 목록 새로고침',
  generate: '코드 만들기',
  create: '기능 만들기',
  search: '기능 찾기',
  searchPlaceholder: '이름 · 언제 · ID 로 찾기 (Ctrl+K)',
  caption: '기능 목록',
  colName: '이름',
  colTrigger: '언제',
  colRooms: '켜진 방',
  colState: '상태',
  open: (name: string) => `${name} 편집`,
  emptyTitle: '아직 기능이 없습니다',
  emptyDescription: '가장 흔한 것부터 만들어 보세요.',
  noMatch: (q: string) => `"${q}" 와 맞는 기능이 없습니다.`,
} as const;

/** 목록의 상태 태그 (docs/STUDIO.md 화면 4 의 표) */
export const STATE_TAG = {
  managed: '정상',
  stale: '다시 만들기 필요',
  handEdited: '직접 수정됨',
  issues: (n: number) => `고칠 곳 ${n}`,
  unsupported: '읽기 전용',
  code: '코드',
} as const;

export const APPLY = {
  band: (n: number) =>
    n > 0
      ? `코드를 다시 만들고 봇을 다시 시작해야 반영되는 변경이 ${n}개 있습니다.`
      : '봇을 다시 시작해야 반영되는 변경이 있습니다.',
  apply: '적용',
  applying: '적용 중',
  generated: (written: number, skipped: number) =>
    skipped > 0
      ? `코드 ${written}개를 만들었습니다 · ${skipped}개는 직접 수정되어 건너뛰었습니다`
      : `코드 ${written}개를 만들었습니다`,
  unchanged: (n: number) => `바뀌지 않은 파일 ${n}개`,
  restarted: '봇을 다시 시작했습니다. 이제 바뀐 기능이 동작합니다.',
  notRunning: '봇이 꺼져 있어 다시 시작하지 않았습니다. 봇을 켜면 반영됩니다.',
  failed: '적용하지 못했습니다',
  generateFailed: '코드를 만들지 못했습니다',
} as const;

/** 시작 틀 (빈 상태 · 기능 만들기) */
export const STARTERS = {
  keyword: { label: '키워드에 답하기', hint: '"안녕" 같은 말에 답합니다' },
  command: { label: '명령 만들기', hint: '/도움 같은 명령에 답합니다' },
  join: { label: '입장 환영', hint: '누가 들어오면 인사합니다' },
  schedule: { label: '정해진 시각 공지', hint: '매일 같은 시각에 보냅니다' },
} as const;

export const CREATE = {
  title: '기능 만들기',
  name: '이름',
  namePlaceholder: '예: 인사',
  id: '기능 ID',
  idHint:
    '파일 이름이 됩니다. 영어 소문자로 시작하고 소문자 · 숫자 · - 만 씁니다.',
  idInvalid:
    '영어 소문자로 시작하고 소문자 · 숫자 · - 만 40자까지 쓸 수 있습니다.',
  idTaken: (id: string) => `기능 ID \`${id}\` 는 이미 있습니다.`,
  nameRequired: '이름을 적어 주세요.',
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
  tabs: '기능 편집 구획',
  newSubtitle: '새 기능 — 저장하면 파일이 생깁니다',
  loadFailed: '기능을 불러오지 못했습니다.',
  structureChanged: '구조가 바뀌었습니다 — 저장 뒤 "적용"이 필요합니다',
  contentOnly: '내용만 바뀌었습니다 — 저장하면 봇에 바로 반영됩니다',
  saved: '저장했습니다',
  savedReloaded: '봇에 바로 반영했습니다.',
  savedRestart: '코드를 다시 만들고 봇을 다시 시작해야 반영됩니다.',
  savedWithErrors: (n: number) =>
    `고칠 곳이 ${n}개 있어 이 기능은 고칠 때까지 실행되지 않습니다.`,
  saveFailed: '저장하지 못했습니다',
  readOnly:
    '더 새로운 Studio 에서 만든 기능입니다. 읽을 수만 있습니다. 앱을 최신으로 바꿔 주세요.',
  locked:
    '코드를 직접 고친 기능이라 언제 · 조건 · 동작의 구조는 여기서 바꿀 수 없습니다. 문구와 값은 바꿀 수 있습니다.',
  issuesTitle: '고칠 곳',
  general: '기능 정보',
  name: '이름',
  description: '설명',
  category: '분류',
  helpShow: '도움말에 보이기',
  delete: '기능 지우기',
  deleteTitle: '이 기능을 지웁니다',
  deleteBody: (name: string) =>
    `"${name}" 의 원본 파일을 지웁니다. 만든 코드는 다음 "코드 만들기" 때 정리됩니다.`,
  deleteConfirm: '지우기',
  deleted: '기능을 지웠습니다',
  fallbackMissing:
    '카드의 "못 보낼 때 문구"를 골라 주세요. 비어 있으면 저장할 수 없습니다.',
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
  namesHint: '첫째가 대표 이름이고 나머지는 별칭입니다.',
  nameAdd: '명령 이름 추가',
  prefix: '접두사',
  prefixDefault: (p: string) => `프로젝트 기본 (${p || '없음'})`,
  prefixCustom: '직접',
  prefixValue: '접두사 글자',
  args: '뒤에 붙는 글',
  argsNone: '없음',
  argsOptional: '있어도 됨',
  argsRequired: '꼭 있어야 함',
  match: '비교',
  matchExact: '정확히',
  matchStartsWith: '시작',
  matchContains: '포함',
  matchRegex: '정규식',
  patterns: '키워드',
  patternAdd: '키워드 추가',
  ignoreCase: '대소문자 무시',
  joinNote: '누가 방에 들어오면 실행합니다. 더 정할 것이 없습니다.',
  systemEventsOff:
    '연결한 Iris 에서 시스템 이벤트가 꺼져 있어 입장 · 퇴장 기능이 동작하지 않습니다.',
  leaveKinds: '나간 방식',
  leaveLeft: '스스로 나감',
  leaveKicked: '내보내짐',
  when: '때',
  whenInterval: '간격',
  whenDaily: '매일',
  whenCron: 'cron',
  minutes: '간격 (분)',
  align: '정각에 맞추기',
  alignHint: '60분이면 매시 00분에 보냅니다.',
  at: '시각',
  days: '요일',
  daysHint: '하나도 고르지 않으면 매일입니다.',
  cron: 'cron 식',
  cronHint: '분 시 일 월 요일 (5칸). 예: 0 9 * * 1-5 는 평일 9시입니다.',
  timezone: '시간대',
  timezoneHint: (zone: string) =>
    `비워 두면 프로젝트의 시간대(${zone})를 씁니다.`,
  exclude: '보내지 않을 시간대',
  excludeAdd: '시간대 추가',
  excludeFrom: '부터',
  excludeTo: '까지',
  excludeRemove: (i: number) => `${i}번째 시간대 지우기`,
} as const;

export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export const GUARD = {
  intro:
    '위에서부터 검사하고, 처음 막힌 곳에서 멈춥니다. 막혔을 때 문구가 없으면 조용히 무시합니다.',
  role: '역할',
  roleHint: '오픈채팅의 역할입니다.',
  allowNonOpenChat: '일반 단톡방에서는 허용',
  onDenied: '막혔을 때 문구',
  onLimited: '한도에 닿았을 때 문구',
  onLimitedHint: '문구에서 {seconds} 로 남은 초를 쓸 수 있습니다.',
  key: '대상',
  keyUser: '사람',
  keyRoom: '방',
  keyRoomUser: '방의 사람',
  max: '횟수',
  window: '구간 (초)',
  dailyMax: '하루 횟수',
  messages: '최소 대화 수',
  scheduleOnly: '정해진 때 실행하는 기능에서만 쓸 수 있습니다.',
  botAdminHint: '프로젝트 설정의 봇 관리자만 쓸 수 있습니다.',
  skipHint: '직전에 보낸 것과 글이 같으면 건너뜁니다.',
  minActivityHint: '마지막으로 보낸 뒤 그 방에 대화가 이만큼 있어야 보냅니다.',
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
  code: '코드 함수 부르기',
  branch: '나누기',
  stop: '끝내기',
};

export const STEP = {
  add: '동작 추가',
  addKind: '추가할 동작',
  addCase: '경우 추가',
  moveUp: (i: number) => `${i}번째 동작 위로`,
  moveDown: (i: number) => `${i}번째 동작 아래로`,
  remove: (i: number) => `${i}번째 동작 지우기`,
  template: '문구',
  newTemplate: '새 문구',
  imageUrl: '이미지 주소',
  imageUrlHint: 'https 주소. 비워 두면 글만 보냅니다.',
  target: '보낼 곳',
  targetScope: '범위의 방',
  targetAdmin: '운영진 방',
  targetRoom: '고른 방',
  targetRoomId: '방',
  targetRoomManual: '방 ID 직접 넣기',
  templateId: '카드 템플릿 ID',
  templateIdHint: '카카오 개발자 콘솔의 메시지 템플릿 번호입니다.',
  cardArgs: '카드 인자',
  argName: '이름',
  argValue: '값 (변수 사용 가능)',
  argAdd: '인자 추가',
  fallback: '못 보낼 때 문구 (꼭 있어야 함)',
  fallbackHint:
    '카드는 자주 실패합니다. 실패하면 이 문구를 글로 대신 보냅니다.',
  method: '방식',
  url: '주소',
  urlHint: '이 컴퓨터 · 사설망 주소로는 요청할 수 없습니다.',
  query: '쿼리',
  headers: '헤더',
  rowName: '이름',
  rowValue: '값',
  rowSecret: '비밀값',
  rowKind: '값 종류',
  rowKindText: '글',
  rowKindSecret: '비밀값',
  rowAdd: (what: string) => `${what} 추가`,
  rowRemove: (what: string, name: string) =>
    `${what} ${name || '(이름 없음)'} 지우기`,
  noSecrets: '등록한 비밀값이 없습니다. 설정 → 비밀값에서 추가해 주세요.',
  timeout: '시간 제한 (밀리초)',
  output: '결과 이름',
  outputHint: '뒤의 문구에서 {결과이름.항목} 으로 씁니다.',
  onError: '실패했을 때 문구',
  codeRef: '파일#함수',
  codeRefHint:
    'src/hooks 아래 파일과 함수 이름입니다. 파일이 없으면 "코드 만들기" 때 틀을 한 번 만듭니다.',
  codeWarn:
    '이 동작은 직접 쓴 코드를 실행합니다. 그 코드가 하는 일은 Studio 가 막을 수 없습니다.',
  openCode: '편집기로 열기',
  branchWhen: (i: number) => `경우 ${i}`,
  branchLeft: '왼쪽 식',
  branchOp: '비교',
  branchRight: '비교할 값',
  branchDo: '이때 할 동작',
  branchOtherwise: '어느 것도 아니면',
  branchRemoveCase: (i: number) => `경우 ${i} 지우기`,
  stopNote: '여기서 끝냅니다. 뒤의 동작은 실행하지 않습니다.',
  empty: '동작이 없습니다. 하나 이상 있어야 합니다.',
} as const;

export const OP_LABEL = {
  eq: '같음',
  ne: '다름',
  gt: '보다 큼',
  gte: '이상',
  lt: '보다 작음',
  lte: '이하',
  empty: '비어 있음',
  notEmpty: '비어 있지 않음',
} as const;

export const BODY = {
  label: '본문 (JSON)',
  hint: '본문은 문구 문법을 따릅니다. JSON 의 중괄호는 {{ 와 }} 로 적고, 변수는 {이름} 으로 적습니다.',
  paste: 'JSON 붙여넣기',
  pasteTitle: 'JSON 붙여넣기',
  pasteHelp:
    '보통의 JSON 을 붙여 넣으세요. 글자 값 안의 {이름} 은 변수로 두고, 나머지 중괄호는 {{ }} 로 바꿔 넣습니다.',
  pasteField: '붙여 넣을 JSON',
  pasteSubmit: '바꿔 넣기',
  pasteInvalid: 'JSON 으로 읽을 수 없습니다. 따옴표와 쉼표를 확인해 주세요.',
  okJson: '보낼 때 JSON 모양이 맞습니다.',
  notJson:
    '변수를 채운 뒤에도 JSON 모양이 아닙니다. 중괄호를 {{ }} 로 적었는지 확인해 주세요.',
  preview: '보낼 본문 미리보기',
} as const;

/** HTTP 블록의 허용 주소 안내. 목록을 고치는 화면은 설정 → 허용 주소(WP-12)다 */
export const HOSTS = {
  open: '설정 → 허용 주소',
  summary: (n: number) =>
    n === 0
      ? '사설망 주소는 허용하지 않았습니다.'
      : `사설망 주소 ${n}개를 허용했습니다.`,
} as const;

/** 허용 주소를 이 컴퓨터에서 확인하기 전에는 봇을 켜지 않는다 (docs/STUDIO.md 2.6) */
export const HOSTS_GATE = {
  title: '먼저 허용 주소를 확인해 주세요',
  message:
    '이 프로젝트는 사설망 주소에 요청할 수 있습니다. 설정 → 허용 주소에서 목록을 확인한 뒤에 봇을 시작합니다.',
} as const;

export const TEMPLATES = {
  intro: '보낼 글입니다. 중괄호 안만 바뀝니다. 중괄호 자체를 쓰려면 {{ 와 }}.',
  key: '문구 이름',
  keyHint: '영어 소문자로 시작하고 영어 · 숫자 · _ 만 씁니다.',
  keyInvalid:
    '영어 소문자로 시작하고 영어 · 숫자 · _ 만 40자까지 쓸 수 있습니다.',
  keyTaken: '같은 이름의 문구가 있습니다.',
  add: '문구 추가',
  remove: (key: string) => `문구 ${key} 지우기`,
  unused: '쓰지 않음',
  vars: '변수',
  filters: '서식',
  filterInsert: (name: string) => `|${name} 넣기`,
  preview: '미리보기',
  previewNote: (room: string, nickname: string) =>
    `미리보기는 방 "${room}", 보낸 이 "${nickname}" 으로 채웁니다. 샌드박스에서 시험하면 그 입력으로 바뀝니다.`,
  empty: '문구가 없습니다.',
} as const;

export const ROOMS = {
  scope: '어느 방에서',
  scopeEnabled: '켠 방',
  scopeList: '고른 방만',
  scopeEnabledHint: '아래 표에서 켠 방에서 실행합니다.',
  scopeListHint: '고른 방에서만 실행합니다. 방별 켜짐과 무관합니다.',
  enabledByDefault: '새 방에서 켜진 채로 시작',
  enabledByDefaultHint: '기본은 꺼짐을 권합니다.',
  caption: '방별 켜짐',
  colRoom: '방',
  colEnabled: '켜짐',
  colTemplates: '이 방 전용 문구',
  changed: '바뀜',
  followsDefault: '기본값을 따름',
  toggle: (room: string) => `${room} 에서 켜기`,
  pick: '방 고르기',
  pickSearch: '방 찾기',
  pickPlaceholder: '방 이름 또는 ID',
  manual: '목록에 없는 방 ID',
  manualHint:
    'Iris 는 최근 대화가 있던 방만 알려 줍니다. 목록에 없는 방은 ID 를 직접 넣으세요.',
  manualAdd: '방 추가',
  manualInvalid: '방 ID 는 숫자만 씁니다.',
  noRooms:
    '알고 있는 방이 없습니다. Iris 에 연결되어 있으면 최근 대화가 있던 방이 여기에 나옵니다.',
  irisFailed:
    'Iris 에서 방 목록을 불러오지 못했습니다. ID 를 직접 넣을 수 있습니다.',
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
  diffSubtitle: 'Studio 가 만들었을 내용(-)과 지금 파일(+)의 차이입니다.',
  diffFailed: '변경 내용을 불러오지 못했습니다.',
  revertTitle: 'Studio 버전으로 되돌립니다',
  revertBody:
    '직접 고친 내용이 사라지고 Studio 가 만든 코드로 바뀝니다. 지우기 전 내용은 프로젝트의 .studio/trash/ 에 남습니다.',
  revertConfirm: '되돌리기',
  reverted: '되돌렸습니다. 이제 GUI 로 편집할 수 있습니다.',
  ejectTitle: '코드로 넘깁니다',
  ejectBody:
    '이 기능은 이제 Studio 가 관리하지 않습니다. 코드 파일은 src/features/ 로 옮겨지고 원본 JSON 은 studio/ejected/ 에 보관됩니다.',
  ejectConfirm: '넘기기',
  ejected: (to: string) => `코드로 넘겼습니다: ${to}`,
  actionFailed: '하지 못했습니다',
  saveFirst: '저장한 뒤에 되돌리거나 넘길 수 있습니다.',
  openedFolder:
    '편집기를 찾지 못해 폴더를 열었습니다. VS Code 를 설치하면 여기서 바로 열 수 있습니다.',
  openFailed: '편집기로 열지 못했습니다',
} as const;

/** 생성 파일의 자리 (docs/STUDIO.md 3장) */
export const generatedFile = (featureId: string) =>
  `src/studio/generated/${featureId}.ts`;

// ── 화면 6: 샌드박스 ───────────────────────────────────────────────
export const SANDBOX = {
  title: '샌드박스',
  description:
    '이 방에서 이 사람이 이 글을 보냈다면 봇이 무엇을 하는지 봅니다.',
  nothingSent: '아무것도 보내지 않습니다',
  inputTitle: '가짜 수신',
  resultTitle: '결과',
  room: '방',
  roomManual: '방 ID',
  sender: '보낸 이',
  senderManual: '보낸 이 이름',
  role: '역할',
  kind: '종류',
  text: '글',
  textPlaceholder: '/점수 홍길동',
  schedule: '정해진 때 기능을 지금 실행',
  scheduleNone: '하지 않음 (위의 수신으로 시험)',
  recent: '최근 메시지에서 고르기',
  recentTitle: '최근 메시지',
  recentEmpty: '이 방의 최근 메시지가 없습니다.',
  recentFailed: '최근 메시지를 불러오지 못했습니다.',
  recentPick: (name: string) => `${name} 의 메시지로 채우기`,
  run: '시험',
  running: '시험 중',
  runHint: 'Ctrl+Enter 로도 시험합니다.',
  matched: '맞은 기능',
  matchedNone: '맞은 기능이 없습니다. 봇은 아무것도 하지 않습니다.',
  caption: '단계별 기록',
  colAt: '단계',
  colOutcome: '결과',
  colMs: '걸린 시간',
  colNote: '비고',
  sends: '보내려던 것',
  sendsNone: '보내려던 것이 없습니다.',
  sendText: (room: string) => `글 → ${room}`,
  sendImage: (room: string) => `이미지 → ${room}`,
  sendCard: (id: number, room: string) => `카드 #${id} → ${room}`,
  codeNotIncluded: '손으로 쓴 코드는 이 시험에 포함되지 않습니다.',
  codeRan: '이 기능은 직접 쓴 코드를 실행합니다',
  idle: '왼쪽에서 수신을 꾸미고 "시험"을 누르세요.',
  failed: '시험하지 못했습니다.',
  botOffTitle: '봇이 실행 중일 때 시험할 수 있습니다',
  botOffDescription: '먼저 "코드 만들기"를 하고 봇을 시작해 주세요.',
  botStart: '봇 시작',
  botCrashed: '봇이 멈췄습니다. 빌드에 실패했을 수 있습니다.',
  viewLogs: '로그 보기',
  testSend: '시험 방으로 실제 전송…',
  noTestRooms: '설정에서 시험 방을 정하면 실제로 보내 볼 수 있습니다.',
  textRequired: '보낼 글을 적어 주세요.',
} as const;

export const SENDER_ROLE_LABEL = {
  HOST: '방장',
  MANAGER: '부방장',
  NORMAL: '일반',
  REAL_PROFILE: '일반 단톡방',
} as const;

export const KIND_LABEL = {
  message: '메시지',
  join: '입장',
  leave: '퇴장',
  kicked: '내보냄',
} as const;

export const OUTCOME = {
  pass: { text: '통과', tone: 'good' },
  block: { text: '막힘', tone: 'warn' },
  ran: { text: '실행', tone: 'neutral' },
  error: { text: '오류', tone: 'bad' },
  skipped: { text: '건너뜀', tone: 'neutral' },
} as const;

export const TEST_SEND = {
  title: '시험 방으로 실제 전송',
  warn: '실제 카카오톡 방에 보냅니다.',
  room: '시험 방',
  text: '보낼 글',
  count: (n: number) => `${n.toLocaleString('ko-KR')} / 2,000자`,
  tooLong: '2,000자 이하로 줄여 주세요.',
  onlyText: '글만 보낼 수 있습니다. 카드 · 이미지 시험 전송은 아직 없습니다.',
  confirm: '보내기',
  sending: '보내는 중',
  delivered: '보냄 확인',
  deliveredBody: '봇이 보낸 메시지가 방에 올라온 것을 확인했습니다.',
  unconfirmed: '확인하지 못함',
  unconfirmedBody:
    '5초 안에 방에 올라온 것을 확인하지 못했습니다. 늦게 도착할 수 있습니다.',
  failed: '보내지 못했습니다',
} as const;

// ── 화면 8: 봇 로그 ───────────────────────────────────────────────
export const LOGS = {
  title: '로그',
  views: '로그 보기 방식',
  viewLog: '로그',
  viewTrace: '실행 기록',
  clear: '지우기',
  privacy:
    '이 로그에는 대화 내용이 들어 있습니다. 이 컴퓨터 밖으로 보내지 않습니다.',
  filter: '수준',
  filterAll: '전체',
  filterErrors: '오류 출력만',
  search: '로그에서 찾기',
  searchPlaceholder: '찾을 글자',
  follow: '따라가기',
  list: '봇 로그',
  empty: '아직 로그가 없습니다.',
  noMatch: '찾는 글자가 든 줄이 없습니다.',
  kept: (n: number) => `최근 ${n.toLocaleString('ko-KR')}줄까지 보여 줍니다.`,
  traceCaption: '실행 기록',
  colTime: '시각',
  colFeature: '기능',
  colAt: '어디서',
  colOutcome: '결과',
  colNote: '비고',
  traceEmpty:
    '아직 실행 기록이 없습니다. 봇이 기능을 실행하면 여기에 쌓입니다.',
  offTitle: '봇이 꺼져 있습니다',
  offDescription: '봇을 시작하면 여기에서 로그를 볼 수 있습니다.',
  start: '봇 시작',
  restart: '다시 시작',
  crashed: (code: number | null | undefined) =>
    code === null || code === undefined ? '멈춤' : `멈춤 (종료 코드 ${code})`,
  startFailed: '봇을 시작하지 못했습니다',
  stderr: '오류',
  stdout: '출력',
} as const;

export const BOT_STATE_LABEL = {
  stopped: '꺼짐',
  installing: '설치 중',
  starting: '시작 중',
  running: '실행 중',
  crashed: '멈춤',
  stopping: '끄는 중',
} as const;
