// 실행 화면(처음 실행 · 홈 · 화면 보기 · 설정)의 문구. 화면 글은 한 곳에 모은다 (docs/STUDIO.md 7장 "글").
// 합니다체, 짧은 문장, 무슨 일이 일어났는지 → 무엇을 하면 되는지. 확인하지 않은 것을 된다고 쓰지 않는다.
import type { MethodOutput } from '@iris-box/contract';
import type { Tone } from '@iris-box/ui';

type Status = MethodOutput<'runtime.status'>;
type Phase = Status['phase'];
type DriverId = Status['driver'];
type ConnectionState =
  MethodOutput<'iris.connections'>['connections'][number]['state'];
type BotState = MethodOutput<'bot.status'>['state'];
type CheckLevel =
  MethodOutput<'runtime.probe'>['probes'][number]['checks'][number]['level'];
type ArtifactId = MethodOutput<'runtime.artifacts'>['artifacts'][number]['id'];

export interface TagText {
  tone: Tone;
  text: string;
}

export const COMMON = {
  designStage: '설계 단계의 앱입니다. 운영에 쓰지 마세요.',
  retry: '다시 시도',
  showLog: '로그 보기',
  notImplemented: '이 판의 백엔드는 아직 이 기능을 처리하지 않습니다.',
  unknownError: '알 수 없는 오류가 났습니다. 로그를 확인해 주세요.',
  waiting: '백엔드와 연결하는 중입니다.',
  unavailable: '이 화면은 Iris-Box 앱 안에서만 백엔드와 연결됩니다.',
  close: '닫기',
  logEmpty: '아직 받은 로그가 없습니다.',
  none: '—',
} as const;

/** 안드로이드 상태 (홈의 첫 칸, 화면 보기) */
export const PHASE: Record<Phase, TagText> = {
  absent: { tone: 'neutral', text: '준비 안 됨' },
  stopped: { tone: 'neutral', text: '꺼짐' },
  starting: { tone: 'neutral', text: '켜는 중' },
  booting: { tone: 'neutral', text: '부팅 중' },
  ready: { tone: 'good', text: '켜짐' },
  stopping: { tone: 'neutral', text: '끄는 중' },
  error: { tone: 'bad', text: '오류' },
};

export const DRIVER_NAME: Record<DriverId, string> = {
  direct: 'direct',
  vm: 'vm',
};

/** 실행 방식 설명 (docs/DESIGN.md 의 드라이버) */
export const DRIVER_TEXT: Record<DriverId, string> = {
  direct:
    '이 컴퓨터의 Linux 커널과 Docker 로 안드로이드를 바로 실행합니다. 커널에 binder 가 있어야 합니다.',
  vm: '작은 Linux VM(QEMU) 을 띄우고 그 안에서 안드로이드를 실행합니다. 가상화 가속(KVM · WHPX · HVF)이 있어야 합니다.',
};

export const CONNECTION_STATE: Record<ConnectionState, TagText> = {
  connected: { tone: 'good', text: '연결됨' },
  unauthorized: { tone: 'bad', text: '토큰 거절' },
  unreachable: { tone: 'bad', text: '응답 없음' },
  'tls-mismatch': { tone: 'bad', text: '인증서 다름' },
};

export const BOT_STATE: Record<BotState, TagText> = {
  stopped: { tone: 'neutral', text: '꺼짐' },
  installing: { tone: 'neutral', text: '설치 중' },
  starting: { tone: 'neutral', text: '시작 중' },
  running: { tone: 'good', text: '실행 중' },
  crashed: { tone: 'bad', text: '멈춤' },
  stopping: { tone: 'neutral', text: '끄는 중' },
};

export const CHECK_LEVEL: Record<CheckLevel, TagText> = {
  ok: { tone: 'good', text: 'ok' },
  warn: { tone: 'warn', text: '주의' },
  fail: { tone: 'bad', text: '실패' },
};

export const ARTIFACT_NAME: Record<ArtifactId, string> = {
  qemu: 'QEMU',
  'guest-image': '게스트 이미지',
  scrcpy: 'scrcpy',
  'iris-ex-apk': 'Iris-EX APK',
};

/** core 의 목록에서 받을 곳을 아직 정하지 않은 항목의 표시 (packages/core/src/artifacts/manifest.ts 의 PENDING) */
export const PENDING_VALUE = '미정';

export const HOME = {
  title: '홈',
  kpiLabel: '실행 상태',
  android: '안드로이드',
  kakaoTalk: '카카오톡',
  irisEx: 'Iris-EX',
  bot: '봇',
  recheck: '다시 점검',
  startSetup: '처음 설정 시작',
  resumeSetup: '처음 설정 이어 하기',
  up: '안드로이드 켜기',
  down: '안드로이드 끄기',
  emptyTitle: '아직 안드로이드가 준비되지 않았습니다',
  emptyDescription:
    '처음 설정에서 이 컴퓨터를 점검하고, 필요한 파일을 받고, 카카오톡을 설치합니다.',
  connections: '연결',
  connectionsCaption: 'Iris-EX 연결',
  connectionsEmpty: '저장한 연결이 없습니다.',
  colName: '이름',
  colOrigin: '주소',
  colState: '상태',
  colBotId: '봇 ID',
  checks: '점검',
  checksEmpty: '점검 결과가 없습니다.',
  activity: '활동 기록',
  activityEmpty: '아직 기록이 없습니다.',
  activityKept: (lines: number) =>
    `새 기록이 위에 옵니다. 최근 ${lines}줄까지 이 컴퓨터에 남깁니다.`,
  openLogs: '전체 로그 보기',
  setupTitle: '처음 설정이 아직 끝나지 않았습니다',
  setupProgress: (done: number, total: number) =>
    `${total}단계 중 ${done}단계를 마쳤습니다. 마지막 단계까지 마치면 홈에 실행 상태가 보입니다.`,
  resumeAt: (number: string, name: string) => `${number} ${name}부터 이어 하기`,
  kakaoNotInstalled: { tone: 'neutral', text: '설치 안 됨' } as TagText,
  kakaoLoggedIn: { tone: 'good', text: '로그인됨' } as TagText,
  kakaoLoggedOut: { tone: 'warn', text: '로그인 전' } as TagText,
  kakaoUnknown: { tone: 'neutral', text: '확인 못 함' } as TagText,
  irisReachable: { tone: 'good', text: '응답함' } as TagText,
  irisUnreachable: { tone: 'neutral', text: '응답 없음' } as TagText,
  botNoProject: '프로젝트 없음',
  botUnknown: '알 수 없음',
  backend: '백엔드',
  updated: (ago: string) => `${ago} 갱신`,
  driverSub: (driver: string, accelerator?: string) =>
    accelerator ? `${driver} · ${accelerator}` : driver,
  realtime: (mode: string) => `감지 방식 ${mode}`,
  project: (name: string) => `프로젝트 ${name}`,
} as const;

export const SETUP = {
  title: '처음 설정',
  stepsLabel: '설정 단계',
  stepDone: '끝남',
  stepNow: '지금',
  back: '이전',
  next: '다음',
  exit: '나중에 하기',
  steps: {
    notice: '알아 둘 것',
    check: '이 컴퓨터 점검',
    download: '받을 것',
    android: '안드로이드 켜기',
    kakao: '카카오톡 설치',
    login: '로그인',
    verify: '연결 확인',
    remote: '이미 있는 Iris 에 연결',
  },
  notice: {
    lead: '시작하기 전에 꼭 읽어 주세요.',
    risk: '카카오톡 데이터를 읽고 자동으로 메시지를 보내는 일은 카카오 이용약관·운영정책에 어긋날 수 있고, 계정이 제한되거나 정지될 수 있습니다.',
    throwaway:
      '잃어도 되는 계정으로 시작하세요. 쓰고 있는 개인 계정이나 업무 계정을 쓰지 마세요.',
    sub: '로그인할 때는 휴대폰을 그대로 둔 채 이 기기를 보조 기기로 붙입니다 — 로그인 화면에서 반드시 "서브로 사용하기"를 고릅니다.',
    unrelated:
      '이 프로젝트는 카카오와 관계가 없습니다. 설계 단계의 앱이라 운영에 쓰지 마세요.',
    apk: '카카오톡 APK 는 앱에 들어 있지 않고 대신 받지도 않습니다. 직접 받은 파일을 5단계에서 고릅니다.',
    host: '안드로이드는 특권 컨테이너로 돌고, direct 방식이면 호스트의 커널 설정 일부를 재부팅할 때까지 바꿉니다. 전용 컴퓨터나 VM 을 권합니다.',
    consent: '위 내용을 읽었고, 잃어도 되는 계정으로 시작합니다.',
  },
  check: {
    lead: '이 컴퓨터에서 안드로이드를 어떤 방식으로 돌릴 수 있는지 봅니다. 아무것도 바꾸지 않습니다.',
    running: '점검하는 중입니다.',
    selected: (driver: string) => `이 컴퓨터는 ${driver} 방식으로 실행합니다.`,
    noneUsable:
      '이 컴퓨터에서는 아직 안드로이드를 실행할 수 없습니다. 아래 방법으로 고친 뒤 다시 점검하세요.',
    choiceNote:
      '자동이면 점검 결과로 고릅니다(둘 다 되면 direct). 직접 고른 방식은 이 컴퓨터에서 쓸 수 없으면 켜지 않습니다.',
    choiceLabel: '실행 방식 고르기',
    choiceAuto: '자동',
    chosenUnusable: (driver: string) =>
      `고른 ${driver} 방식을 이 컴퓨터에서 쓸 수 없습니다. 아래 방법으로 고치거나 다른 방식을 고르세요.`,
    usable: { tone: 'good', text: '쓸 수 있음' } as TagText,
    unusable: { tone: 'bad', text: '쓸 수 없음' } as TagText,
    chosen: '이 방식으로 실행',
    accelerator: (name: string) => `가속 ${name}`,
    fixes: '고치는 방법',
    matrix: '지원 현황',
    matrixCaption: '운영체제와 실행 방식별 확인 현황',
    matrixNote:
      '"일부"는 카카오톡 계정 없이 할 수 있는 확인만 통과했다는 뜻입니다. 카카오톡 로그인·메시지 주고받기는 아직 어느 환경에서도 확인하지 못했습니다.',
    colOs: '운영체제',
    colDriver: '방식',
    colStatus: '확인',
    remoteLead:
      '다른 곳에서 이미 Iris(-EX) 를 돌리고 있으면 그 주소에 연결만 할 수 있습니다.',
    remote: '이미 있는 Iris 에 연결',
    recheck: '다시 점검',
  },
  download: {
    lead: '아래 파일을 내려받습니다. 한 번만 받고, 받은 뒤 해시(SHA-256)를 확인합니다.',
    caption: '받을 것',
    colWhat: '무엇',
    colSize: '크기',
    colLicense: '라이선스',
    colSource: '받는 곳',
    colState: '상태',
    installed: { tone: 'good', text: '받음' } as TagText,
    toDownload: { tone: 'neutral', text: '받을 것' } as TagText,
    pending: { tone: 'warn', text: '받을 곳 미정' } as TagText,
    pendingNote:
      '"받을 곳 미정"인 항목은 아직 주소와 해시가 정해지지 않아 받을 수 없습니다. 이 판에서는 받기가 실패할 수 있습니다.',
    androidImage: '안드로이드 이미지 (redroid)',
    androidImageSize: '약 0.87GB',
    androidImageSource: 'Docker Hub (redroid/redroid)',
    androidImageNote: '이 컴퓨터(또는 VM)의 docker 가 직접 받습니다',
    noKakao: '카카오톡 APK 는 받지 않습니다. 5단계에서 직접 고릅니다.',
    consent:
      '위 파일의 라이선스와 받는 곳을 확인했고, 이 컴퓨터에 내려받는 데 동의합니다.',
    start: '받기 시작',
    done: '필요한 파일을 받았습니다.',
    running: '받는 중',
    sizeUnknown: '미정',
  },
  android: {
    lead: '안드로이드 이미지를 만들고 켠 뒤 부팅을 기다립니다. 몇 분 걸릴 수 있습니다.',
    running: '켜는 중',
    done: '안드로이드가 켜졌습니다.',
    start: '안드로이드 켜기',
    notReady:
      '안드로이드가 켜지지 않았습니다. 로그를 확인한 뒤 다시 시도해 주세요.',
  },
  kakao: {
    lead: '직접 받은 카카오톡 APK 파일을 고릅니다. 분할 APK 면 파일을 모두 고릅니다.',
    pick: 'APK 파일 고르기',
    picking: '파일을 고르는 중입니다.',
    installing: '설치하는 중',
    installed: (version?: string) =>
      version
        ? `카카오톡 ${version} 을 설치했습니다.`
        : '카카오톡을 설치했습니다.',
    notInstalled:
      '설치가 끝났지만 카카오톡이 보이지 않습니다. 카카오톡 APK 가 맞는지 확인해 주세요.',
    noPick: '파일 고르기는 Iris-Box 앱 안에서만 할 수 있습니다.',
    picked: (count: number) => `파일 ${count}개를 골랐습니다.`,
    noDownload:
      '카카오톡 APK 는 앱이 받아 주지 않습니다. 공식 배포처에서 직접 받은 파일을 쓰세요.',
  },
  login: {
    lead: '안드로이드 화면을 열어 카카오톡에 로그인합니다. 휴대폰 카카오톡에 뜨는 인증번호가 필요합니다.',
    must: '꼭 확인',
    warning:
      '로그인 화면에서 반드시 "서브로 사용하기"를 고르세요. 이 선택지가 보이지 않으면 멈추세요 — 휴대폰이 로그아웃될 수 있습니다.',
    throwaway: '잃어도 되는 계정으로 로그인하세요.',
    open: '화면 열기',
    opened:
      '화면 창을 열었습니다. 로그인을 마치면 아래 "로그인 확인"을 누르세요.',
    notOpened: '화면 창이 열리지 않았습니다.',
    fallback:
      '화면이 열리지 않으면: 설정의 점검에서 scrcpy 를 받았는지 확인하고, "화면 보기" 메뉴에서 다시 열어 보세요. 이 컴퓨터에 설치된 scrcpy 가 있으면 그것을 씁니다.',
    confirm: '로그인 확인',
    notYet:
      '아직 로그인이 확인되지 않았습니다. 로그인을 마친 뒤 다시 눌러 주세요.',
    done: '로그인을 확인했습니다.',
  },
  verify: {
    lead: 'Iris-EX 가 응답하는지 확인합니다 — 버전, 실시간 감지 방식, 봇 ID.',
    check: '다시 확인',
    ok: 'Iris-EX 가 응답합니다.',
    notReachable:
      'Iris-EX 가 응답하지 않습니다. 카카오톡 로그인 뒤 Iris-EX 가 뜨기까지 몇 초 걸릴 수 있습니다.',
    version: '버전',
    realtime: '실시간 감지 방식',
    botId: '봇 ID',
    finish: '홈으로',
  },
  remote: {
    lead: '다른 곳에서 돌리는 Iris-EX 의 주소와 토큰을 넣습니다. 3~6단계는 하지 않습니다.',
    saved: '연결을 저장했습니다.',
    finish: '홈으로',
  },
} as const;

export const SCREEN = {
  title: '화면 보기',
  lead: '안드로이드 화면을 별도 창(scrcpy)으로 엽니다. 로그인처럼 직접 눌러야 하는 일에 씁니다.',
  state: '상태',
  open: '화면 열기',
  opened: '화면 창을 열었습니다. 창을 닫으면 adb 연결도 함께 닫힙니다.',
  notOpened: '화면 창이 열리지 않았습니다.',
  what: '열리는 것',
  whatText:
    '안드로이드 화면이 이 앱과 따로 떨어진 창으로 열립니다. 마우스와 키보드로 직접 누르고 입력할 수 있습니다.',
  adb: '화면을 여는 동안만 이 컴퓨터 안(127.0.0.1)에서 adb 를 엽니다. 바깥에서는 접속할 수 없고, 창을 닫으면 함께 닫힙니다.',
  scrcpyReady: (version: string) => `scrcpy ${version} 준비됨`,
  scrcpyMissing: (size: string, license: string) =>
    `scrcpy 를 받아야 합니다 (${size}, ${license}). 처음 설정의 "받을 것" 단계에서 함께 받습니다. 이 컴퓨터에 설치된 scrcpy 가 있으면 그것을 씁니다.`,
  scrcpyUnknown: 'scrcpy 를 받았는지 확인하지 못했습니다.',
  androidOn: '안드로이드 켜짐',
  androidOff: (phase: string) =>
    `안드로이드가 켜져 있지 않아 화면을 열 수 없습니다 (지금: ${phase}). 홈에서 먼저 켜 주세요.`,
} as const;

export const SETTINGS = {
  title: '설정',
  theme: '화면',
  themeRow: '테마',
  themeDescription: '시스템 설정을 따르거나 밝게 · 어둡게로 고정합니다.',
  themeLabel: '테마 고르기',
  driver: '실행 방식',
  driverDescription:
    '이 컴퓨터에서 안드로이드를 돌리는 방식입니다. 자동이면 점검 결과로 정합니다.',
  driverSelected: '지금 방식',
  driverChoice: '고르기',
  driverChoiceDescription:
    '자동이면 점검 결과로 고릅니다. 바꾼 방식은 다음에 안드로이드를 켤 때부터 씁니다(켜져 있으면 끈 뒤에).',
  driverNone: '쓸 수 있는 방식이 없습니다',
  recheck: '다시 점검',
  connections: '연결',
  connectionsDescription:
    'Iris-EX 의 주소와 토큰. 토큰은 저장한 뒤 다시 보여 주지 않습니다.',
  addConnection: '연결 더하기',
  changeToken: '토큰 바꾸기',
  noConnections:
    '저장한 연결이 없습니다. "연결 더하기"로 다른 곳에서 돌리는 Iris-EX 를 넣을 수 있습니다.',
  secrets: '비밀값 보호',
  secretsDescription: '토큰 같은 비밀값을 이 컴퓨터에 어떻게 지키는지입니다.',
  secretsLevel: {
    os: {
      tone: 'good',
      text: '운영체제 키체인',
      detail: '운영체제의 키체인으로 암호화해 저장합니다.',
    },
    weak: {
      tone: 'warn',
      text: '파일 권한만',
      detail:
        '이 컴퓨터에는 운영체제 키체인이 없어, 비밀값 파일은 파일 권한(0600)으로만 보호됩니다.',
    },
    unavailable: {
      tone: 'bad',
      text: '저장할 수 없음',
      detail:
        '이 컴퓨터에서는 비밀값을 암호화해 저장할 수 없습니다. 토큰을 저장하는 기능을 쓸 수 없습니다.',
    },
  } as Record<
    'os' | 'weak' | 'unavailable',
    { tone: Tone; text: string; detail: string }
  >,
  secretsNow: '지금 보호 수준',
  secretsUnknown: '앱 밖에서 열려 알 수 없습니다.',
  runner: '봇 실행',
  runnerDescription:
    '봇의 설치·빌드·실행에 쓸 Node 입니다. 기본은 앱에 든 Node 라 Node.js 를 따로 설치하지 않아도 됩니다.',
  runnerChoice: '실행할 Node',
  runnerChoiceLabel: '실행할 Node 고르기',
  runnerBundled: '앱에 든 Node',
  runnerSystem: '이 컴퓨터의 Node.js',
  runnerApply: '바꾼 것은 다음에 시작하는 봇부터 씁니다.',
  runnerFound: '찾은 Node.js',
  runnerNotFound: '찾지 못함',
  runnerTooOld:
    '찾은 Node.js 가 22.12 보다 낮아 쓸 수 없습니다. 앱에 든 Node 를 쓰거나 Node.js 를 올려 주세요.',
  editors: '편집기',
  editorsDescription: '"편집기로 열기"에 쓸 편집기를 고릅니다.',
  editorsLabel: '편집기 고르기',
  editorsEmpty:
    '찾은 편집기가 없습니다. 편집기로 열 때 운영체제의 파일 관리자로 폴더를 엽니다.',
  editorAuto: '자동 (찾은 순서대로)',
  about: '정보',
  aboutDescription: '이 앱과 함께 든 것, 내려받는 것의 라이선스와 출처입니다.',
  backendVersion: '백엔드 버전',
  licenses: '오픈 소스 라이선스',
  open: '보기',
} as const;

export const CONNECTION_FORM = {
  title: '연결 더하기',
  editTitle: (name: string) => `연결 고치기 — ${name}`,
  name: '이름',
  nameHint: '화면에 보일 이름 (40자까지)',
  url: '주소',
  urlHint: '예: http://127.0.0.1:3000 · 다른 컴퓨터면 https 를 권합니다',
  urlAgain: (origin: string) =>
    `지금: ${origin} — http:// 나 https:// 를 포함해 주소를 다시 넣어 주세요`,
  token: '토큰',
  tokenHint: '저장하면 다시 보여 주지 않습니다.',
  tokenKeep: '저장됨 — 바꿀 때만 입력합니다',
  save: '저장',
  saving: '저장 중',
  saved: '저장됨',
  cancel: '취소',
  nameRequired: '이름을 넣어 주세요.',
  urlRequired: '주소를 넣어 주세요.',
  urlInvalid: '주소는 http:// 나 https:// 로 시작해야 합니다.',
  tokenRequired: '토큰을 넣어 주세요.',
  notSaved: '연결을 저장하지 못했습니다. 주소와 토큰을 확인해 주세요.',
  fingerprintTitle: '서버 인증서 지문 확인',
  fingerprintLead:
    '이 서버의 인증서 지문입니다. Iris-EX 를 돌리는 컴퓨터에서 보이는 지문과 한 글자도 다르지 않은지 확인하세요. 다르면 저장하지 마세요.',
  fingerprintAccept: '이 지문으로 저장',
  fingerprintCancel: '저장하지 않기',
} as const;

export const LICENSES = {
  title: '오픈 소스 라이선스',
  back: '설정으로',
  lead: '이 앱에 든 것과 처음 실행에서 내려받는 것의 라이선스입니다. 고지문 전문은 각 출처에 있습니다.',
  app: '이 앱',
  appText:
    'Iris-Box 는 MIT 라이선스로 공개된 소프트웨어입니다. 카카오와 관계가 없습니다.',
  bundled: '앱에 든 것',
  bundledCaption: '앱에 든 npm 패키지',
  runtime: 'Electron · Chromium',
  electronText: (version: string) =>
    `Electron ${version} (MIT) 위에서 돕니다. Electron 에는 Chromium(BSD-3-Clause 외)과 Node.js(MIT) 가 들어 있고, 그 구성 요소들의 고지문은 Electron 배포물에 함께 든 LICENSES.chromium.html 에 있습니다.`,
  fonts: '글꼴',
  fontsCaption: '앱에 든 글꼴',
  downloaded: '처음 실행에서 내려받는 것',
  downloadedCaption: '내려받는 것',
  downloadedNote:
    '이 파일들은 앱에 넣지 않고, 사용자가 동의한 뒤 각 공식 출처에서 받습니다.',
  scrcpyParts: 'scrcpy 묶음에 함께 든 것',
  scrcpyPartsCaption: 'scrcpy 묶음에 함께 든 구성 요소',
  scrcpyPartsNote:
    'scrcpy 공식 릴리스를 고치지 않고 그대로 씁니다. 라이선스는 각 프로젝트가 밝힌 것이며, 고지문은 각 출처에 있습니다.',
  colName: '이름',
  colVersion: '버전',
  colLicense: '라이선스',
  colSource: '출처',
  artifactsError: '내려받는 것의 목록을 불러오지 못했습니다.',
} as const;

/** 처음 실행 2단계 · 설정의 지원 현황 — docs/VERIFICATION.md 의 현황표를 옮긴 것 (테스트가 문서와 맞는지 본다) */
export const SUPPORT_MATRIX: readonly {
  os: string;
  driver: string;
  status: '일부' | '미검증' | '불가';
  note: string;
}[] = [
  {
    os: 'Linux (x86_64)',
    driver: 'direct',
    status: '일부',
    note: '확인 항목 1~5 통과 (Ubuntu 26.04)',
  },
  {
    os: 'Linux (x86_64)',
    driver: 'vm',
    status: '일부',
    note: '확인 항목 1~4 통과 (Ubuntu 24.04, 중첩 KVM)',
  },
  {
    os: 'Linux (ARM64)',
    driver: 'direct',
    status: '미검증',
    note: '아직 아무도 돌려 보지 않았습니다',
  },
  {
    os: 'macOS (Apple Silicon)',
    driver: 'vm',
    status: '미검증',
    note: 'HVF 로는 아직 아무도 돌려 보지 않았습니다',
  },
  {
    os: 'macOS (Intel)',
    driver: 'vm',
    status: '미검증',
    note: '아직 아무도 돌려 보지 않았습니다',
  },
  {
    os: 'macOS',
    driver: 'Docker Desktop · OrbStack 에서 direct',
    status: '불가',
    note: 'VM 커널에 binder 가 없습니다',
  },
  {
    os: 'Windows 10/11',
    driver: 'vm',
    status: '미검증',
    note: 'WHPX 로는 아직 아무도 돌려 보지 않았습니다',
  },
  {
    os: 'Windows',
    driver: 'WSL2 · Docker Desktop 에서 direct',
    status: '불가',
    note: 'WSL2 공식 커널에 binder 가 없습니다',
  },
];

export const SUPPORT_TONE: Record<
  (typeof SUPPORT_MATRIX)[number]['status'],
  Tone
> = {
  일부: 'warn',
  미검증: 'neutral',
  불가: 'bad',
};

export type HostOs = 'windows' | 'mac' | 'linux';

/** 실행 방식을 쓸 수 없을 때 운영체제별로 고치는 방법 (docs/HOSTS.md, ARCHITECTURE.md 의 처음 실행 흐름) */
export const FIXES: Record<HostOs, Record<DriverId, readonly string[]>> = {
  linux: {
    direct: [
      'Ubuntu: sudo apt install linux-modules-extra-$(uname -r) 뒤 sudo modprobe binder_linux devices="binder,hwbinder,vndbinder"',
      'Docker 를 설치하고, 이 사용자가 docker 를 쓸 수 있게 합니다.',
      '16K 페이지 커널(Raspberry Pi 5 기본 커널 등)에서는 direct 를 쓸 수 없습니다. vm 을 쓰세요.',
    ],
    vm: [
      'BIOS/UEFI 설정에서 가상화(Intel VT-x · AMD-V)를 켭니다.',
      '/dev/kvm 이 있는지 보고, 이 사용자를 kvm 그룹에 넣습니다: sudo usermod -aG kvm $USER (다시 로그인)',
    ],
  },
  windows: {
    direct: [
      'Windows 에서는 direct 를 쓸 수 없습니다(WSL2 공식 커널에 binder 가 없음). vm 을 씁니다.',
    ],
    vm: [
      'BIOS/UEFI 설정에서 가상화(Intel VT-x · AMD-V)를 켭니다.',
      '위의 "가속 켜기" 단추로 "Windows 하이퍼바이저 플랫폼"을 켜고(관리자 권한 창에서 "예") 컴퓨터를 다시 시작합니다.',
      '혼자 쓰는 PC 라면 아래 "제어 채널" 칸에서 "이 PC 는 나 혼자 씁니다 — 제어 채널 켜기"를 체크합니다.',
    ],
  },
  mac: {
    direct: [
      'macOS 에서는 direct 를 쓸 수 없습니다(Docker Desktop · OrbStack 의 VM 커널에 binder 가 없음). vm 을 씁니다.',
    ],
    vm: [
      'Hypervisor.framework 를 씁니다. 따로 켤 것은 없습니다 — 위의 "가상화 가속" 칸이 쓸 수 없다고 하면 그 까닭을 읽어 주세요. macOS 에서는 아직 아무도 확인하지 못했습니다.',
    ],
  },
};

type AccelStatus = MethodOutput<'runtime.accelerator'>;

/** 가상화 가속 (처음 설정의 점검 단계, 설정 → 실행 방식). 관리자 권한이 필요한 일은 운영체제가 묻는다 (UAC) */
export const ACCEL = {
  title: '가상화 가속',
  lead: 'vm 방식은 CPU 의 가상화 기능을 써야 쓸 만한 속도가 납니다.',
  /** 상태 태그 */
  tag: (s: AccelStatus): TagText => {
    if (s.available)
      return s.slow
        ? { tone: 'warn', text: '가속 없음 · 느림' }
        : { tone: 'good', text: '쓸 수 있음' };
    if (s.reason === 'reboot') return { tone: 'warn', text: '다시 시작 필요' };
    if (s.reason === 'unknown') return { tone: 'warn', text: '확인 못 함' };
    return { tone: 'bad', text: '쓸 수 없음' };
  },
  slow: '가속 없이 CPU 를 흉내 냅니다(tcg). 켜지기는 하지만 쓸 수 없을 만큼 느립니다. 설정 파일(.env)의 IRIS_BOX_VM_ACCEL 을 지우면 가속을 씁니다.',
  enable: '가속 켜기 (관리자 권한 창이 뜹니다)',
  enabling:
    '관리자 권한 창(UAC)에서 "예"를 누르세요. 창이 보이지 않으면 작업 표시줄에서 깜빡이는 아이콘을 누르세요.',
  enableNote:
    '처음 한 번만 하면 됩니다. "예"를 누르면 Windows 가 "Windows 하이퍼바이저 플랫폼" 기능을 켭니다.',
  rebootTitle: '다시 시작 필요',
  reboot:
    '가속을 켰습니다. 컴퓨터를 다시 시작해야 쓸 수 있습니다. 열어 둔 작업을 저장한 뒤 시작 → 전원 → 다시 시작을 누르세요. 다시 시작한 뒤 Iris-Box 를 열면 이 화면이 가속을 다시 확인합니다.',
  already: '이미 쓸 수 있습니다. 따로 할 일이 없습니다.',
  recheck: '다시 확인',
  resign:
    '받아 둔 QEMU 에 하이퍼바이저 권한 서명이 없습니다. 안드로이드를 켤 때 Iris-Box 가 자동으로 다시 서명합니다.',
  manualTitle: '직접 하는 방법',
  manualLead: '단추로 켜지 못했으면 아래처럼 직접 할 수 있습니다.',
  steps: {
    'powershell-admin': [
      '화면 왼쪽 아래 시작 단추를 누르고 "PowerShell" 을 검색합니다.',
      '"Windows PowerShell" 에서 "관리자 권한으로 실행"을 누르고, 묻는 창에서 "예"를 누릅니다.',
      '아래 명령을 "복사"로 복사한 뒤, 파란 PowerShell 창에 마우스 오른쪽 단추를 눌러 붙여 넣고 Enter 를 누릅니다.',
      '끝나면 컴퓨터를 다시 시작합니다.',
    ],
    terminal: [
      '터미널을 엽니다.',
      '아래 명령을 복사해 붙여 넣고 Enter 를 누릅니다 (비밀번호를 물으면 이 컴퓨터의 로그인 비밀번호).',
      '로그아웃했다가 다시 로그인한 뒤 "다시 확인"을 누릅니다.',
    ],
  } as const,
  command: '명령',
  copy: '복사',
  copied: '복사했습니다',
  copyFailed:
    '복사하지 못했습니다. 명령을 마우스로 끌어 선택한 뒤 Ctrl+C 로 복사하세요.',
} as const;

/**
 * vm 방식의 제어 채널 (처음 설정의 점검 단계, 설정 → 실행 방식). Windows 에서만 보인다: 앱이 VM 을 다루는 통로를
 * 인증 없는 127.0.0.1 TCP 포트로 열어야 해서, 사용자가 "이 PC 는 나 혼자 쓴다"고 골라야 켠다 (core 의 CONTROL_TEXT).
 */
export const CONTROL = {
  title: '제어 채널',
  lead: 'Windows 에서 vm 방식을 쓰려면 이것을 켜야 합니다. 앱이 안드로이드 VM 을 조종하는 통로를 이 컴퓨터 안의 포트(127.0.0.1)로 엽니다.',
  risk: '이 통로에는 비밀번호가 없어서, 이 PC 에서 도는 어떤 프로그램이든(이 PC 를 함께 쓰는 다른 사람의 Windows 계정에서 도는 것까지) 안드로이드를 조종할 수 있습니다.',
  consent: '이 PC 는 나 혼자 씁니다 — 제어 채널 켜기',
  on: { tone: 'warn', text: '켜짐' } satisfies TagText,
  off: { tone: 'bad', text: '꺼짐' } satisfies TagText,
  offNote:
    '다른 사람과 함께 쓰는 PC 라면 켜지 마세요. 그때는 Windows 에서 vm 방식을 쓸 수 없습니다.',
  onNote:
    '켜 두었습니다. 나중에 이 PC 를 다른 사람과 함께 쓰게 되면 체크를 풀어 끄세요 (안드로이드를 끈 뒤에).',
  saving: '바꾸는 중…',
} as const;

/** 설정 → 프로젝트 → 허용 주소 (docs/STUDIO.md 2.6, 화면 9) */
export const ALLOWED = {
  section: '허용 주소',
  /** Studio(WP-13)의 HTTP 블록이 "설정 → 허용 주소"로 보낼 때 쓰는 자리 이름 */
  anchor: 'allowed-hosts',
  title: '사설망 주소 허용',
  explain: [
    'HTTP 단계는 기본으로 인터넷의 공개 주소로만 요청합니다. 여기에 적은 주소는 집이나 회사 안의 기기라도 요청할 수 있게 됩니다.',
    '대화방의 글이 요청에 들어갈 수 있으므로, 대화방 사람 누구나 봇을 통해 이 기기에 요청을 보낼 수 있다는 뜻입니다.',
    '꼭 필요한 기기 하나와 포트 하나만 적어 주세요. 공유기 관리 화면은 적지 마세요.',
    '이 컴퓨터(127.0.0.1)와 Iris 주소는 적어도 열리지 않습니다.',
  ],
  project: '프로젝트',
  noProject:
    '아직 봇 프로젝트가 없습니다. Studio 에서 프로젝트를 만들면 여기서 허용 주소를 적을 수 있습니다.',
  caption: '허용 주소',
  colHost: '호스트',
  colPorts: '포트',
  colNote: '메모',
  colRemove: '지우기',
  remove: '지우기',
  removeLabel: (host: string) => `${host} 지우기`,
  empty: '허용한 사설망 주소가 없습니다. HTTP 단계는 공개 주소로만 요청합니다.',
  defaultPorts: '80, 443 (기본)',
  add: '추가',
  host: '호스트',
  hostHint:
    '이름 · IP · 범위(예: nas.home.arpa, 192.168.0.20, 192.168.10.0/24)',
  ports: '포트',
  portsHint: '쉼표로 나눕니다. 비우면 80 과 443 만',
  note: '메모',
  hostInvalid:
    '이름, IP, 또는 192.168.0.0/24 모양으로 적어 주세요. 별표(*)는 받지 않습니다.',
  hostDuplicate: '이미 있는 호스트입니다. 포트는 한 줄에 모아 적어 주세요.',
  portsInvalid: '포트는 1~65535 의 숫자를 10개까지, 쉼표로 나눠 적어 주세요.',
  full: '허용 주소는 20개까지 적을 수 있습니다.',
  save: '저장',
  saving: '저장 중',
  saved: '저장했습니다.',
  dirty: '저장하지 않은 변경이 있습니다.',
  confirmTitle: '이 주소들을 허용할까요?',
  confirmLead:
    '아래 주소로 봇이 요청할 수 있게 됩니다. 대화방 사람 누구나 봇을 통해 이 기기에 요청을 보낼 수 있습니다.',
  confirmAccept: '허용하고 저장',
  confirmCancel: '취소',
  issueError: '오류',
  issueWarning: '주의',
  ackTitle: '이 프로젝트에 허용 주소가 있습니다',
  ackLead:
    '이 앱에서 처음 여는 프로젝트입니다. 다른 사람이 만든 프로젝트라면 이 주소가 내 망의 기기를 가리킬 수 있습니다. 목록을 확인한 뒤에 봇을 시작하세요.',
  ackAccept: '이 주소들을 허용합니다',
  ackStale:
    '그 사이 프로젝트 파일의 허용 주소가 바뀌어 확인을 남기지 않았습니다. 바뀐 목록을 다시 읽었으니 확인해 주세요.',
} as const;
